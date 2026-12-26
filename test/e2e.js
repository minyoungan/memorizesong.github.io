// Browser tests. They need Playwright with Chromium and a throwaway Postgres:
//   TEST_DATABASE_URL=postgres://... npm run test:e2e
// Lyrics and translations come from the fakes below, so nothing external is contacted.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, describe, test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
delete process.env.RAPIDAPI_KEY;

const LINES = ['Should auld acquaintance be forgot', 'And never brought to mind', 'And <img src=x onerror=window.pwned=1> days of auld lang syne'];
const LYRICS = `[Verse]\n${LINES[0]}\n${LINES[1]}\nOh yes\n${LINES[0]}\n${LINES[2]}`;
let browser, server, base, pool;

before(async () => {
  globalThis.fetch = async (url) => (String(url).includes('/search')
    ? Response.json([{ id: 7, trackName: 'Auld <b>Lang</b> Syne', artistName: 'Robert Burns', plainLyrics: LYRICS }])
    : Response.json({ plainLyrics: LYRICS }));
  ({ server } = await import('../scripts/dev.js'));
  pool = (await import('../lib/db.js')).db();
  await pool.query(await readFile(new URL('../lib/schema.sql', import.meta.url), 'utf8'));
  await pool.query('TRUNCATE users, rate_limits CASCADE');
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await pool?.end(); });

// A fresh "device". Page errors fail the test that caused them.
async function device(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, serviceWorkers: 'block', ...options });
  await context.route('**/api.mymemory.translated.net/**', (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill({ json: { responseStatus: 200, responseData: { translatedText: `[${q.get('langpair')}] it&#39;s ${q.get('q').slice(0, 8)}` } }, headers: { 'access-control-allow-origin': '*' } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await page.goto(base);
  await page.getByRole('button', { name: 'Sign up' }).waitFor();
  return page;
}

async function openAuld(page) {
  await page.fill('#search-input', 'auld');
  await page.locator('#suggestions button').click();
  await page.locator('.lyric-row').first().waitFor();
}
async function paste(page, title, lyrics) {
  await page.getByRole('button', { name: 'Paste your own' }).click();
  await page.fill('#paste-form [name=title]', title);
  await page.fill('#paste-form [name=lyrics]', lyrics);
  await page.getByRole('button', { name: 'Save song' }).click();
  await page.locator('.lyric-row').first().waitFor();
}
async function auth(page, button, email, password = 'password1') {
  await page.locator('#account').getByRole('button', { name: button }).click();
  await page.fill('#auth-form [name=email]', email);
  await page.fill('#auth-form [name=password]', password);
  await page.click('#auth-submit');
}
async function saveCode(page) {
  await page.locator('#code-dialog').waitFor();
  const code = await page.textContent('#recovery-code');
  await page.getByRole('button', { name: "I've saved it" }).click();
  return code;
}
async function answer(page, right = true) {
  const [a, z] = (await page.textContent('#quiz-prompt')).split('______');
  const line = LINES.find((l) => l.startsWith(a) && l.endsWith(z));
  await page.fill('#quiz-answer', right ? line.slice(a.length, line.length - z.length).toUpperCase() : 'zzz');
  await page.keyboard.press('Enter');
  return page.textContent('#feedback');
}
// Rewrites saved reviews, as if time had passed.
const setReviews = (page, change) => page.evaluate((c) => {
  const s = JSON.parse(localStorage['lyrics:v1']);
  for (const lines of Object.values(s.reviews)) for (const r of Object.values(lines)) Object.assign(r, c);
  localStorage['lyrics:v1'] = JSON.stringify(s);
}, change);

describe('browser', { concurrency: 4 }, () => {
  test('guest: search, study, quiz, keep progress', async (t) => {
    const p = await device(t);
    await openAuld(p);
    assert.equal(await p.locator('.lyric-row').count(), 5);
    await p.waitForFunction(() => [...document.querySelectorAll('.trans-line')].every((x) => x.textContent.startsWith("[en|ko] it's")));
    await p.click('#tab-quiz');
    assert.match(await answer(p), /^Correct! Next review in 1 minute/);
    await p.keyboard.press('Enter');
    assert.equal(await p.textContent('#quiz-prev'), `♪ ${LINES[0]}`);
    assert.match(await answer(p, false), /Not quite/);
    await p.keyboard.press('Enter');
    await p.getByRole('button', { name: 'Hint' }).click();
    assert.match(await p.textContent('#feedback'), /Starts with: ./);
    assert.match(await answer(p), /Correct/);
    assert.match(await p.textContent('#stats'), /Learned: 1 of 3/);
    await p.reload();
    await p.locator('.lyric-row').first().waitFor();
    assert.equal(await p.locator('.mastery', { hasText: 'Learned' }).count(), 2);
    assert.equal(await p.evaluate(() => window.pwned), undefined);
  });

  test('later levels ask for the rest of the line, then all of it', async (t) => {
    const p = await device(t);
    await openAuld(p);
    await p.click('#tab-quiz');
    for (let i = 0; i < 3; i++) { await answer(p); await p.keyboard.press('Enter'); }
    for (const [level, placeholder] of [[2, 'Type the rest of the line'], [4, 'Type the whole line']]) {
      await setReviews(p, { level, nextReview: 0 });
      await p.reload();
      await p.click('#tab-quiz');
      assert.equal(await p.getAttribute('#quiz-answer', 'placeholder'), placeholder);
      assert.match(await answer(p), /Correct/);
    }
  });

  test('practice after catching up leaves the schedule alone', async (t) => {
    const p = await device(t);
    await openAuld(p);
    await p.click('#tab-quiz');
    for (let i = 0; i < 3; i++) { await answer(p); await p.keyboard.press('Enter'); }
    const saved = () => p.evaluate(() => JSON.stringify(JSON.parse(localStorage['lyrics:v1']).reviews));
    const before = await saved();
    await p.getByRole('button', { name: 'Practice anyway' }).click();
    for (const right of [true, false, true]) { await answer(p, right); await p.keyboard.press('Enter'); }
    assert.equal(await p.textContent('#quiz-prompt'), 'You got 2 of 3 right.');
    assert.equal(await saved(), before);
    await p.getByRole('button', { name: 'Practice again' }).click();
    assert.match(await answer(p), /Correct/);
  });

  test('hiding the words shows first letters until a line is tapped', async (t) => {
    const p = await device(t);
    await openAuld(p);
    await p.check('#hide-lyrics');
    assert.equal(await p.getByText(LINES[1]).count(), 0);
    await p.locator('.reveal').nth(1).click();
    assert.equal(await p.locator('.orig-line').nth(1).textContent(), LINES[1]);
    assert.equal(await p.locator('.reveal').count(), 4);
  });

  test('opens and quizzes with no connection', async (t) => {
    const p = await device(t, { serviceWorkers: 'allow' });
    await openAuld(p);
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.context().setOffline(true);
    await p.reload();
    await p.locator('.lyric-row').first().waitFor();
    await p.click('#tab-quiz');
    assert.match(await answer(p), /Correct/);
    await p.context().setOffline(false);
    await p.getByRole('button', { name: 'Sign up' }).waitFor();
  });

  test('review mixes due lines from every song, and still works offline', async (t) => {
    const p = await device(t);
    await openAuld(p);
    await p.click('#tab-quiz');
    await answer(p);
    await p.goto(base);
    await paste(p, 'Second', LINES[1]);
    await p.click('#tab-quiz');
    await answer(p);
    await setReviews(p, { nextReview: 0 });
    await p.goto(base);
    await p.reload();
    await p.route('**/api/**', (r) => r.abort());
    await p.getByRole('link', { name: 'Review 2 due lines' }).click();
    const titles = [];
    for (let i = 0; i < 2; i++) {
      await p.locator('#quiz-answer').waitFor();
      titles.push(await p.textContent('#quiz-song'));
      assert.match(await answer(p), /Correct/);
      await p.keyboard.press('Enter');
    }
    assert.deepEqual(titles.sort(), ['Auld <b>Lang</b> Syne', 'Second']);
    assert.match(await p.textContent('#quiz-prompt'), /All caught up/);
  });

  test('editing pasted lyrics keeps progress on unchanged lines', async (t) => {
    const p = await device(t);
    await paste(p, 'Mine', LINES[0]);
    await p.click('#tab-quiz');
    await answer(p);
    await p.click('#edit-btn');
    await p.fill('#paste-form [name=lyrics]', `${LINES[1]}\n${LINES[0]}`);
    await p.getByRole('button', { name: 'Save song' }).click();
    await p.locator('.lyric-row').nth(1).waitFor();
    assert.deepEqual(await p.locator('.mastery').allTextContents(), ['New', 'Learned']);
  });

  test('backup and restore', async (t) => {
    const p = await device(t);
    await paste(p, 'Keep me', LINES[0]);
    await p.click('#tab-quiz');
    await answer(p);
    await p.goto(base);
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#backup-btn')]);
    const file = await download.path();
    await p.locator('.remove').click();
    await p.locator('.library li').waitFor({ state: 'detached' });
    await p.setInputFiles('#restore-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"songs":[]}') });
    await p.getByText('not a Lyric Memorizer backup').waitFor();
    await p.setInputFiles('#restore-file', file);
    await p.getByText('Restored 1 song.').waitFor();
    await p.getByRole('link', { name: 'Keep me' }).click();
    await p.locator('.mastery', { hasText: 'Learned' }).waitFor();
  });

  test('accounts: sign up, sync two devices, change password, delete', async (t) => {
    const a = await device(t);
    await openAuld(a);
    await a.click('#tab-quiz');
    await answer(a);
    await a.goto(base);
    await a.getByRole('button', { name: 'Create a free account' }).click();
    await a.fill('#auth-form [name=email]', 'e@example.com');
    await a.fill('#auth-form [name=password]', 'password1');
    await a.click('#auth-submit');
    await saveCode(a);
    await a.getByText('e@example.com').waitFor();
    assert.equal(await a.locator('#signup-note').isVisible(), false);

    const b = await device(t, { viewport: { width: 375, height: 700 } });
    await auth(b, 'Sign in', 'e@example.com', 'bad-password');
    await b.getByText('Wrong email or password').waitFor();
    await b.fill('#auth-form [name=password]', 'password1');
    await b.click('#auth-submit');
    await b.getByText('Up to date').waitFor();
    await paste(b, '내 노래', '나는 오늘 노래를 부른다');
    await b.selectOption('#target-lang', 'en');
    await b.locator('.trans-line', { hasText: '[ko|en]' }).waitFor();
    assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits on a phone');
    await Promise.all([b.waitForResponse('**/api/sync'), b.waitForTimeout(1600)]);

    // Returning to the tab later picks up the other device's song without a reload.
    await a.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 60_000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await a.getByText('내 노래').waitFor();
    await a.getByText('e@example.com').click();
    await a.getByRole('button', { name: 'Change password' }).click();
    await a.fill('#auth-form [name=password]', 'password1');
    await a.fill('#auth-form [name=newPassword]', 'password2');
    await a.click('#auth-submit');
    await a.getByText('Password changed.').waitFor();
    await b.reload();
    await b.getByRole('button', { name: 'Sign in' }).waitFor();

    await a.getByText('e@example.com').click();
    await a.getByRole('button', { name: 'Delete account' }).click();
    await a.fill('#auth-form [name=password]', 'password2');
    await a.click('#auth-submit');
    await a.getByRole('button', { name: 'Sign up' }).waitFor();
    assert.equal(await a.evaluate(() => localStorage.length), 0);
    const { rows } = await pool.query("SELECT 1 FROM users WHERE email = 'e@example.com'");
    assert.equal(rows.length, 0);
  });

  test('forgotten password: reset with the recovery code', async (t) => {
    const p = await device(t);
    await auth(p, 'Sign up', 'forgot@example.com');
    const code = await saveCode(p);
    await p.getByText('forgot@example.com').click();
    await p.getByRole('button', { name: 'Sign out' }).click();
    await p.locator('#account').getByRole('button', { name: 'Sign in' }).click();
    await p.getByRole('button', { name: 'Forgot your password?' }).click();
    await p.fill('#auth-form [name=email]', 'forgot@example.com');
    await p.fill('#auth-form [name=code]', code);
    await p.fill('#auth-form [name=newPassword]', 'brand-new-pass');
    await p.check('#auth-show');
    assert.equal(await p.getAttribute('#auth-form [name=newPassword]', 'type'), 'text');
    await p.click('#auth-submit');
    assert.notEqual(await saveCode(p), code);
    await p.getByText('forgot@example.com').waitFor();
  });

  test("a second account never receives the first one's data", async (t) => {
    const p = await device(t);
    await paste(p, 'Secret of one', LINES[0]);
    await auth(p, 'Sign up', 'one@example.com');
    await saveCode(p);
    await p.getByText('one@example.com').waitFor();
    await p.context().clearCookies(); // session lost without signing out
    await p.goto(base);
    await p.reload();
    await paste(p, 'Never uploaded', LINES[1]);
    await p.goto(base);
    await auth(p, 'Sign up', 'two@example.com');
    await saveCode(p);
    await p.getByText('two@example.com').waitFor();
    await p.waitForFunction(() => !document.querySelector('.library li'));
    const { rows } = await pool.query("SELECT 1 FROM songs JOIN users u ON u.id = user_id WHERE u.email = 'two@example.com'");
    assert.equal(rows.length, 0);
  });

  test('an edit from a device with a slow clock is not lost', async (t) => {
    const p = await device(t);
    await paste(p, 'Clock', LINES[0]);
    await auth(p, 'Sign up', 'clock@example.com');
    await saveCode(p);
    await p.getByText('clock@example.com').waitFor();
    await p.addInitScript(() => { const now = Date.now; Date.now = () => now() - 3_600_000; });
    await p.reload();
    await p.getByText('clock@example.com').waitFor();
    await p.locator('.lyric-row').first().waitFor();
    await p.waitForFunction(() => !document.querySelector('#account').textContent.includes('Syncing'));
    await p.selectOption('#target-lang', 'fr');
    const saved = async () => (await pool.query("SELECT target FROM songs JOIN users u ON u.id = user_id WHERE u.email = 'clock@example.com'")).rows[0].target;
    for (let i = 0; i < 25 && await saved() !== 'fr'; i++) await p.waitForTimeout(200);
    assert.equal(await saved(), 'fr');
    assert.equal(await p.inputValue('#target-lang'), 'fr');
  });
});
