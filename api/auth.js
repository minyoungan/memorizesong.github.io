import { clearedCookie, createSession, currentUser, endSession, hashPassword, requireUser, verifyPassword } from '../lib/auth.js';
import { db, hasDb } from '../lib/db.js';
import { handler, HttpError, json, readJson } from '../lib/http.js';
import { clientIp, rateLimit } from '../lib/ratelimit.js';

export const GET = handler(async (request) => {
  const user = hasDb ? await currentUser(request) : null;
  return json({ accounts: hasDb, email: user?.email ?? null });
});

function credentials({ email, password }) {
  if (typeof email !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Enter an email and password.');
  email = email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (password.length > 200) throw new HttpError(400, 'That password is too long.');
  return { email, password };
}

const actions = {
  async signup(request, body) {
    const { email, password } = credentials(body);
    if (password.length < 8) throw new HttpError(400, 'Use at least 8 characters for your password.');
    await rateLimit('signup', clientIp(request), 10, 3600);
    const { rows } = await db().query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
      [email, await hashPassword(password)]);
    if (!rows.length) throw new HttpError(409, 'That email already has an account. Sign in instead.');
    return json({ email }, { headers: { 'Set-Cookie': await createSession(rows[0].id) } });
  },
  async login(request, body) {
    const { email, password } = credentials(body);
    const ip = clientIp(request);
    await rateLimit('login-ip', ip, 50, 900);
    await rateLimit('login', `${ip}:${email}`, 10, 900);
    const { rows } = await db().query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    if (!await verifyPassword(password, rows[0]?.password_hash)) throw new HttpError(401, 'Wrong email or password.');
    return json({ email }, { headers: { 'Set-Cookie': await createSession(rows[0].id) } });
  },
  async logout(request) {
    await endSession(request);
    return json({}, { headers: { 'Set-Cookie': clearedCookie } });
  },
  async password(request, body) {
    const user = await requireUser(request);
    await rateLimit('password', user.id, 10, 900);
    const { password } = credentials({ email: user.email, password: body.password });
    const { password: next } = credentials({ email: user.email, password: body.newPassword });
    if (next.length < 8) throw new HttpError(400, 'Use at least 8 characters for your new password.');
    if (!await verifyPassword(password, user.password_hash)) throw new HttpError(403, 'Wrong current password.');
    await db().query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(next)]);
    // Sign every device out, then keep this one signed in.
    await db().query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    return json({ email: user.email }, { headers: { 'Set-Cookie': await createSession(user.id) } });
  },
  async delete(request, body) {
    const user = await requireUser(request);
    await rateLimit('delete', user.id, 10, 900);
    if (typeof body.password !== 'string' || body.password.length > 200 || !await verifyPassword(body.password, user.password_hash)) {
      throw new HttpError(403, 'Wrong password.');
    }
    await db().query('DELETE FROM users WHERE id = $1', [user.id]);
    return json({}, { headers: { 'Set-Cookie': clearedCookie } });
  },
};

export const POST = handler(async (request) => {
  const body = await readJson(request);
  if (!Object.hasOwn(actions, body.action)) throw new HttpError(400, 'Unknown action.');
  return actions[body.action](request, body);
});
