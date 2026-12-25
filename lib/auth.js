import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';
import { HttpError } from './http.js';

const scryptAsync = promisify(scrypt);
const DAYS = 30;
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 64, PARAMS)).toString('hex')}`;
}

// With no stored hash we still do the work, so timing doesn't reveal which emails exist.
export async function verifyPassword(password, stored) {
  const [salt, hash] = (stored || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':').map((h) => Buffer.from(h, 'hex'));
  const ok = timingSafeEqual(await scryptAsync(password, salt, 64, PARAMS), hash);
  return ok && Boolean(stored);
}

// A recovery code resets a forgotten password. It is 100 random bits, so a fast hash is enough.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0, 1, I or O
export function newRecoveryCode() {
  const chars = Array.from({ length: 20 }, () => ALPHABET[randomInt(32)]).join('');
  return chars.match(/.{5}/g).join('-');
}
export const hashRecoveryCode = (code) => sha(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));

const cookie = (value, maxAge) =>
  `session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.VERCEL ? '; Secure' : ''}`;
export const clearedCookie = cookie('', 0);

function sessionToken(request) {
  return /(?:^|;\s*)session=([\w-]+)/.exec(request.headers.get('cookie') || '')?.[1];
}

export async function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  // Signing in is rare enough to double as cleanup, so no scheduled job is needed.
  await db().query('DELETE FROM sessions WHERE expires_at < now()');
  await db().query('DELETE FROM rate_limits WHERE resets_at < now()');
  await db().query('INSERT INTO sessions VALUES ($1, $2, now() + make_interval(days => $3))', [sha(token), userId, DAYS]);
  return cookie(token, DAYS * 86400);
}

export async function endSession(request) {
  const token = sessionToken(request);
  if (token) await db().query('DELETE FROM sessions WHERE token_hash = $1', [sha(token)]);
}

export async function currentUser(request) {
  const token = sessionToken(request);
  if (!token) return null;
  const { rows } = await db().query(
    `SELECT u.id, u.email, u.password_hash FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha(token)]);
  return rows[0] || null;
}

export async function requireUser(request) {
  const user = await currentUser(request);
  if (!user) throw new HttpError(401, 'Please sign in.');
  return user;
}
