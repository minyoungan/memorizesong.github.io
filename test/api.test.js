// Needs a throwaway Postgres: TEST_DATABASE_URL=postgres://... npm test
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let base, server, pool;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  ({ server } = await import('../scripts/dev.js'));
  pool = (await import('../lib/db.js')).db();
  const schema = await readFile(new URL('../lib/schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  await pool.query(schema); // must be safe to re-run
  await pool.query('TRUNCATE users, rate_limits CASCADE');
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => { server?.close(); await pool?.end(); });

async function post(path, body, cookie = '', headers = {}) {
  const res = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const signup = async (email) => (await post('auth', { action: 'signup', email, password: 'password1' })).cookie;
const song = (o = {}) => ({ key: 'lrclib:1', title: 'T', artist: 'A', lyrics: null, source: 'auto', target: 'ko', deleted: false, updatedAt: 1000, ...o });
const review = (o = {}) => ({ songKey: 'lrclib:1', lineKey: '0123456789abcd', level: 1, nextReview: 5000, updatedAt: 1000, ...o });

test('account lifecycle', opts, async () => {
  const cookie = await signup('Life@Example.com');
  const me = async (c) => (await fetch(`${base}/api/auth`, { headers: { cookie: c } })).json();
  assert.deepEqual(await me(cookie), { accounts: true, email: 'life@example.com' });
  assert.equal((await post('auth', { action: 'signup', email: 'life@example.com', password: 'password1' })).status, 409);
  assert.equal((await post('auth', { action: 'signup', email: 'x@example.com', password: 'short' })).status, 400);
  assert.equal((await post('auth', { action: 'login', email: 'life@example.com', password: 'wrong' })).status, 401);
  assert.equal((await post('auth', { action: 'login', email: 'nobody@example.com', password: 'wrong' })).status, 401);
  const second = (await post('auth', { action: 'login', email: 'LIFE@example.com', password: 'password1' })).cookie;
  await post('auth', { action: 'logout' }, cookie);
  assert.equal((await me(cookie)).email, null);
  assert.equal((await post('auth', { action: 'delete', password: 'nope' }, second)).status, 403);
  assert.equal((await post('auth', { action: 'delete', password: 'password1' }, second)).status, 200);
  assert.equal((await me(second)).email, null);
});

test('changing the password signs out other devices', opts, async () => {
  const email = 'pw@example.com';
  const here = await signup(email);
  const other = (await post('auth', { action: 'login', email, password: 'password1' })).cookie;
  const change = (o) => post('auth', { action: 'password', password: 'password1', newPassword: 'password2', ...o }, here);
  assert.equal((await post('auth', { action: 'password', password: 'password1', newPassword: 'password2' })).status, 401);
  assert.equal((await change({ password: 'wrong' })).status, 403);
  assert.equal((await change({ newPassword: 'short' })).status, 400);
  assert.equal((await change({ newPassword: undefined })).status, 400);
  const { status, cookie } = await change({});
  assert.equal(status, 200);
  assert.deepEqual([(await post('sync', {}, other)).status, (await post('sync', {}, here)).status, (await post('sync', {}, cookie)).status], [401, 401, 200]);
  assert.equal((await post('auth', { action: 'login', email, password: 'password1' })).status, 401);
  assert.equal((await post('auth', { action: 'login', email, password: 'password2' })).status, 200);
});

test('a recovery code resets the password once', opts, async () => {
  const email = 'rec@example.com';
  const made = await post('auth', { action: 'signup', email, password: 'password1' });
  const code = made.body.recoveryCode;
  assert.match(code, /^([2-9A-HJ-NP-Z]{5}-){3}[2-9A-HJ-NP-Z]{5}$/);
  const recover = (o) => post('auth', { action: 'recover', email, code, newPassword: 'password2', ...o });
  assert.equal((await recover({ code: 'AAAAA-AAAAA-AAAAA-AAAAA' })).status, 401);
  assert.equal((await recover({ email: 'a@example.com' })).status, 401);
  assert.equal((await recover({ code: undefined })).status, 400);
  assert.equal((await recover({ newPassword: 'short' })).status, 400);
  const done = await recover({ code: ` ${code.toLowerCase().replaceAll('-', ' ')} ` });
  assert.equal(done.status, 200);
  assert.equal((await post('sync', {}, made.cookie)).status, 401);
  assert.equal((await post('sync', {}, done.cookie)).status, 200);
  assert.equal((await recover({})).status, 401);
  assert.equal((await post('auth', { action: 'newcode', password: 'wrong' }, done.cookie)).status, 403);
  const fresh = await post('auth', { action: 'newcode', password: 'password2' }, done.cookie);
  assert.equal((await recover({ code: done.body.recoveryCode })).status, 401);
  assert.equal((await recover({ code: fresh.body.recoveryCode, newPassword: 'password3' })).status, 200);
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
  assert.ok(!JSON.stringify(rows).includes(code));
});

test('sync: newest change wins, users are isolated, removal clears progress', opts, async () => {
  const a = await signup('a@example.com');
  const b = await signup('b@example.com');
  assert.equal((await post('sync', {})).status, 401);
  await post('sync', { songs: [song()], reviews: [review(), review({ level: 3, updatedAt: 2000 })] }, a);
  let r = await post('sync', { songs: [song({ target: 'fr', updatedAt: 500 })], reviews: [review({ level: 9, updatedAt: 1500 })] }, a);
  assert.deepEqual(r.body, { songs: [song()], reviews: [review({ level: 3, updatedAt: 2000 })] });
  assert.deepEqual((await post('sync', {}, b)).body, { songs: [], reviews: [] });
  r = await post('sync', { songs: [song({ deleted: true, updatedAt: 3000 })] }, a);
  assert.deepEqual(r.body, { songs: [song({ deleted: true, updatedAt: 3000 })], reviews: [] });
});

test('sync: clamps future clocks and rejects bad data', opts, async () => {
  const c = await signup('c@example.com');
  const r = await post('sync', { songs: [song({ updatedAt: Date.now() + 1e10 })] }, c);
  assert.ok(r.body.songs[0].updatedAt <= Date.now());
  for (const bad of [{ songs: [song({ key: 'x' })] }, { songs: [song({ lyrics: 'not custom' })] }, { songs: [null] }, { songs: [song({ target: 'auto' })] }, { reviews: [review({ lineKey: ['0123456789abcd'] })] }, { reviews: [review({ level: -1 })] }, { reviews: 'x' }]) {
    assert.equal((await post('sync', bad, c)).status, 400);
  }
});

test('sync: concurrent devices do not fail', opts, async () => {
  const c = await signup('d@example.com');
  const many = Array.from({ length: 200 }, (_, i) => review({ lineKey: i.toString(16).padStart(14, '0') }));
  const res = await Promise.all(Array.from({ length: 6 }, (_, i) => post('sync', { songs: [song()], reviews: i % 2 ? many : many.toReversed() }, c)));
  assert.ok(res.every((r) => r.status === 200 && r.body.reviews.length === 200));
});

test('refuses cross-site posts, form posts and login guessing', opts, async () => {
  const body = { action: 'login', email: 'guess@example.com', password: 'wrongwrong' };
  assert.equal((await post('auth', body, '', { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('auth', body, '', { 'Content-Type': 'text/plain' })).status, 415);
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await post('auth', body)).status);
  assert.deepEqual([codes[9], codes[10]], [401, 429]);
});

test('health reports the database', opts, async () => {
  assert.equal((await (await fetch(`${base}/api/health`)).json()).database, 'ok');
});
