import * as core from './core.js';
import * as store from './store.js';
import { cachedTranslations, translateSong } from './translate.js';

const $ = (id) => document.getElementById(id);
const LANGS = { en: 'English', ko: 'Korean', ja: 'Japanese', 'zh-CN': 'Chinese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian', vi: 'Vietnamese', id: 'Indonesian' };

// Builds elements with textContent only, so lyrics and titles can never inject markup.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let current = null; // { key, lines, cards, translations, abort }
let deck = [];      // cards being quizzed: { key, text, prev, songKey, songTitle? }
let quiz = null;    // { card, q, hinted, answered }
let practice = null; // { queue, right, total } while practising without affecting the schedule
let refreshTimer;
let reviewId = 0;   // increases on every navigation, so a slow load can tell it is stale

// ---- Routing: "#song=<key>" opens a saved song, "#review" the mixed review, anything else is home ----

function songKeyFromHash() {
  try { return decodeURIComponent(/^#song=(.+)$/.exec(location.hash)?.[1] || ''); } catch { return ''; }
}

function route() {
  const review = location.hash === '#review';
  const song = store.song(songKeyFromHash());
  current?.abort.abort();
  current = null;
  reviewId++;
  stopQuiz();
  if (!song && !review && location.hash) history.replaceState(null, '', location.pathname);
  $('home-view').hidden = Boolean(song) || review;
  $('song-view').hidden = !song;
  $('quiz-view').hidden = !review;
  $('review-title').hidden = !review;
  $('review-status').textContent = '';
  $('quiz-form').hidden = $('stats').hidden = false;
  $('header').classList.toggle('compact', Boolean(song) || review || store.songs().length > 0);
  document.title = song ? `${song.title} | Lyric Memorizer` : review ? 'Review | Lyric Memorizer' : 'Lyric Memorizer';
  if (song) openSong(song);
  else if (review) openReview();
  else renderHome();
}
addEventListener('hashchange', route);

function goTo(key) {
  const hash = `#song=${encodeURIComponent(key)}`;
  if (location.hash === hash) route();
  else location.hash = hash;
}

// ---- Library ----

function renderHome() {
  const now = Date.now();
  const songs = store.songs();
  const dueTotal = songs.reduce((n, s) => n + dueKeys(s, now).length, 0);
  $('review-link').hidden = !dueTotal;
  $('review-link').textContent = `Review ${dueTotal} due line${dueTotal === 1 ? '' : 's'}`;
  $('signup-note').hidden = !songs.length || !account.accounts || Boolean(account.email);
  $('backup-btn').hidden = !songs.length;
  $('library-title').hidden = !songs.length;
  $('library').replaceChildren(...songs.map((s) => {
    const reviews = Object.values(store.reviews(s.key));
    const due = dueKeys(s, now).length;
    const badge = !reviews.length ? 'Not started' : due ? `${due} to review` : 'Up to date';
    return el('li', {},
      el('a', { className: 'open', href: `#song=${encodeURIComponent(s.key)}` },
        el('span', {}, s.title, el('small', { textContent: s.artist })),
        el('span', { className: `badge${due ? ' due' : ''}`, textContent: badge })),
      el('button', {
        className: 'remove', textContent: '✕', ariaLabel: `Remove ${s.title}`,
        onclick: () => { if (confirm(`Remove "${s.title}" and its progress?`)) { store.removeSong(s.key); route(); } },
      }));
  }));
}

// ---- Search ----

let searchTimer, searchId = 0;

function closeSuggestions() {
  clearTimeout(searchTimer);
  searchId++;
  $('suggestions').hidden = true;
}

function showSuggestions(...nodes) {
  $('suggestions').replaceChildren(...nodes);
  $('suggestions').hidden = false;
}

async function search() {
  clearTimeout(searchTimer);
  const q = $('search-input').value.trim();
  const id = ++searchId;
  if (q.length < 2) return closeSuggestions();
  showSuggestions(el('p', { textContent: 'Searching...' }));
  try {
    const { songs } = await store.api(`search?q=${encodeURIComponent(q)}`);
    if (id !== searchId) return;
    showSuggestions(...(songs.length ? songs.map((s) => el('button', { type: 'button', onclick: () => pick(s) },
      el('b', { textContent: s.title }), el('span', { className: 'muted', textContent: ` by ${s.artist}` })))
      : [el('p', { textContent: 'No songs found. You can paste the lyrics yourself instead.' })]));
  } catch (e) {
    if (id === searchId) showSuggestions(el('p', { textContent: e.message }));
  }
}

function pick({ key, title, artist }) {
  clearSearch();
  if (!store.song(key)) store.putSong({ key, title, artist, lyrics: null, source: 'auto', target: defaultTarget() });
  goTo(key);
}

const defaultTarget = () => store.songs()[0]?.target || 'ko';

function clearSearch() {
  $('search-input').value = '';
  $('clear-btn').hidden = true;
  closeSuggestions();
}

$('search-input').addEventListener('input', (e) => {
  $('clear-btn').hidden = !e.target.value;
  clearTimeout(searchTimer);
  if (e.target.value.trim().length < 2) closeSuggestions();
  else searchTimer = setTimeout(search, 400);
});
$('search-form').addEventListener('submit', (e) => { e.preventDefault(); search(); });
$('search-form').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSuggestions(); });
$('clear-btn').addEventListener('click', () => { clearSearch(); $('search-input').focus(); });
document.addEventListener('click', (e) => { if (!$('search-form').contains(e.target)) closeSuggestions(); });

// ---- Song ----

async function openSong(song) {
  const view = current = { key: song.key, lines: [], cards: [], translations: {}, abort: new AbortController() };
  $('song-title').textContent = song.title;
  $('song-artist').textContent = song.artist;
  $('edit-btn').hidden = song.lyrics === null;
  $('source-lang').value = song.source;
  $('target-lang').value = song.target;
  $('lyrics-list').replaceChildren();
  $('retry-btn').hidden = true;
  $('tab-quiz').disabled = true;
  setMode('study');
  $('song-status').textContent = 'Loading lyrics...';
  try {
    const text = await store.lyrics(song);
    if (view !== current) return;
    view.lines = core.parseLyrics(text);
    if (!view.lines.length) throw new Error('No lyrics found for this song.');
    view.cards = core.uniqueCards(view.lines);
    $('song-status').textContent = '';
    $('tab-quiz').disabled = false;
    renderStudy();
    translate();
  } catch (e) {
    if (view !== current) return;
    $('song-status').textContent = e.message;
    $('retry-btn').hidden = false;
  }
}
$('retry-btn').addEventListener('click', route);

const languageOf = (source, text) => (source === 'auto' ? core.detectLanguage(text) : source);

// Review has no lyrics language at hand, so try each cached source language for "auto".
function translationsFor(songKey, source, target) {
  if (source !== 'auto') return cachedTranslations(songKey, source, target);
  return Object.assign({}, ...Object.keys(LANGS).map((l) => cachedTranslations(songKey, l, target)));
}

function translate() {
  const view = current;
  const { source, target } = store.song(view.key);
  view.abort.abort();
  view.abort = new AbortController();
  view.translations = {};
  $('song-status').textContent = '';
  const from = languageOf(source, view.lines.map((l) => l.text).join('\n'));
  if (from === target) return;
  translateSong({
    songKey: view.key, lines: view.lines, source: from, target, signal: view.abort.signal,
    onLine(key, text) {
      view.translations[key] = text;
      for (const node of document.querySelectorAll(`[data-line="${key}"] .trans-line`)) node.textContent = text;
      if (quiz?.card.key === key) $('quiz-hint').textContent = text;
    },
    onLimit(message) { $('song-status').textContent = message; },
  });
}

for (const [id, field] of [['source-lang', 'source'], ['target-lang', 'target']]) {
  if (field === 'source') $(id).append(new Option('Auto-detect', 'auto'));
  $(id).append(...Object.entries(LANGS).map(([v, label]) => new Option(label, v)));
  $(id).addEventListener('change', (e) => {
    const song = store.song(current.key);
    if (!song) return route();
    store.putSong({ ...song, [field]: e.target.value });
    if (!current.lines.length) return;
    translate();
    renderStudy();
    if (quiz) $('quiz-hint').textContent = translationOf(quiz.card);
  });
}

function masteryLabel(line, reviews) {
  if (!line.quizzable) return 'Too short to quiz';
  const level = reviews[line.key]?.level || 0;
  return level >= core.MASTERED ? 'Mastered' : level ? 'Learned' : reviews[line.key] ? 'Learning' : 'New';
}

function renderStudy() {
  const reviews = store.reviews(current.key);
  $('lyrics-list').replaceChildren(...current.lines.map((l) => {
    const line = el('div', { className: 'orig-line', textContent: l.text });
    if ($('hide-lyrics').checked) {
      line.replaceChildren(el('button', {
        className: 'reveal', textContent: core.firstLetters(l.text), ariaLabel: `Reveal line starting ${core.firstLetters(l.text)}`,
        onclick: () => { line.textContent = l.text; line.tabIndex = -1; line.focus(); },
      }));
    }
    const row = el('div', { className: 'lyric-row' },
      el('div', { className: 'line' }, line,
        el('div', { className: 'trans-line', textContent: current.translations[l.key] || '' })),
      el('div', { className: 'mastery', textContent: masteryLabel(l, reviews) }));
    row.dataset.line = l.key;
    return row;
  }));
}

$('hide-lyrics').addEventListener('change', () => renderStudy());

// ---- Quiz ----

function setMode(mode) {
  const isQuiz = mode === 'quiz';
  $('tab-study').setAttribute('aria-pressed', !isQuiz);
  $('tab-quiz').setAttribute('aria-pressed', isQuiz);
  $('study-view').hidden = isQuiz;
  $('quiz-view').hidden = !isQuiz;
  stopQuiz();
  $('practice-btn').hidden = true;
  if (!current.lines.length) return;
  if (isQuiz) startQuiz(current.cards.map((c) => ({ ...c, songKey: current.key })));
  else renderStudy();
}
$('tab-study').addEventListener('click', () => setMode('study'));
$('tab-quiz').addEventListener('click', () => setMode('quiz'));

const reviewOf = (card) => store.reviews(card.songKey)[card.key];

function stopQuiz() {
  clearTimeout(refreshTimer);
  deck = [];
  quiz = practice = null;
}

function startQuiz(cards) {
  $('practice-btn').textContent = 'Practice anyway';
  deck = cards;
  showQuestion();
}

function translationOf(card) {
  if (current) return current.translations[card.key] || '';
  const { source, target } = store.song(card.songKey) || {};
  return translationsFor(card.songKey, source, target)[card.key] || '';
}

const INSTRUCTIONS = { word: 'Type the missing word', phrase: 'Type the rest of the line', line: 'Type the whole line' };

function showQuestion() {
  clearTimeout(refreshTimer);
  const now = Date.now();
  const card = practice ? practice.queue.shift() : core.nextCard(deck, reviewOf, now);
  $('feedback').textContent = '';
  $('quiz-answer').hidden = $('quiz-action').hidden = $('quiz-clue').hidden = !card;
  $('practice-btn').hidden = Boolean(card) || !deck.length;
  $('quiz-song').textContent = card?.songTitle || '';
  $('quiz-prev').textContent = card?.prev ? `♪ ${card.prev}` : '';
  renderStats();
  if (!card) {
    quiz = null;
    if (practice) return finishPractice();
    const { nextAt } = core.stats(deck, reviewOf, now);
    $('quiz-prompt').textContent = deck.length || !current ? '🎉 All caught up!' : 'These lines are too short to quiz.';
    $('quiz-hint').textContent = nextAt ? `Next review in ${core.untilText(nextAt - now)}.` : '';
    if (nextAt) refreshTimer = setTimeout(showQuestion, Math.min(Math.max(nextAt - now, 1000), 30_000));
    return;
  }
  const q = core.makeQuestion(card.text, reviewOf(card)?.level || 0);
  quiz = { card, q, hinted: false, answered: false };
  $('quiz-prompt').textContent = `${q.before}______${q.after}`;
  $('quiz-hint').textContent = translationOf(card);
  const input = $('quiz-answer');
  input.value = '';
  input.readOnly = false;
  input.placeholder = INSTRUCTIONS[q.kind];
  input.ariaLabel = INSTRUCTIONS[q.kind];
  input.classList.toggle('wide', q.kind !== 'word');
  input.focus();
  $('quiz-action').textContent = 'Check';
}

function finishPractice() {
  $('quiz-prompt').textContent = `You got ${practice.right} of ${practice.total} right.`;
  $('quiz-hint').textContent = 'Practice does not change your review schedule.';
  $('practice-btn').textContent = 'Practice again';
  practice = null;
  $('practice-btn').focus();
}

$('practice-btn').addEventListener('click', () => {
  practice = { queue: [...deck], right: 0, total: deck.length };
  showQuestion();
});

$('quiz-clue').addEventListener('click', () => {
  quiz.hinted = true;
  $('quiz-clue').hidden = true;
  $('feedback').className = 'feedback-msg';
  $('feedback').textContent = `Starts with: ${core.firstLetters(quiz.q.answer)}`;
  $('quiz-answer').focus();
});

$('quiz-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!quiz) return;
  if (quiz.answered) return showQuestion();
  const given = $('quiz-answer').value;
  if (!given.trim()) return $('quiz-answer').focus();
  const { card, q, hinted } = quiz;
  const right = core.isCorrect(given, q.answer);
  let praise = 'Correct!';
  if (practice) {
    if (right) practice.right++;
  } else {
    const now = Date.now();
    const result = core.grade(reviewOf(card)?.level || 0, !right ? 'wrong' : hinted ? 'hint' : 'correct', now);
    store.putReview(card.songKey, card.key, result);
    praise += ` Next review in ${core.untilText(result.nextReview - now)}.`;
  }
  quiz.answered = true;
  $('quiz-prompt').textContent = card.text;
  $('feedback').className = `feedback-msg ${right ? 'correct' : 'wrong'}`;
  $('feedback').textContent = right ? praise : `Not quite. The answer was "${q.answer}".`;
  $('quiz-answer').readOnly = true;
  $('quiz-clue').hidden = true;
  $('quiz-action').textContent = 'Next';
  renderStats();
});

function renderStats() {
  const s = core.stats(deck, reviewOf, Date.now());
  $('stats').replaceChildren(...[`Due: ${s.due}`, `Learned: ${s.learned} of ${s.total}`, `Mastered: ${s.mastered}`]
    .map((t) => el('span', { textContent: t })));
}

// ---- Review: every due line, across all songs ----

const dueKeys = (song, now) => Object.entries(store.reviews(song.key)).filter(([, r]) => r.nextReview <= now).map(([k]) => k);

async function openReview() {
  const id = ++reviewId;
  const now = Date.now();
  const songs = store.songs().filter((s) => dueKeys(s, now).length);
  $('quiz-form').hidden = $('stats').hidden = $('practice-btn').hidden = true;
  $('review-status').textContent = 'Loading your lines...';
  let failed = 0;
  const cards = [];
  // A few songs at a time, so a big library doesn't flood the lyrics service.
  for (let i = 0; i < songs.length; i += 4) {
    const parts = await Promise.all(songs.slice(i, i + 4).map(async (s) => {
      try {
        const due = new Set(dueKeys(s, now));
        return core.uniqueCards(core.parseLyrics(await store.lyrics(s))).filter((c) => due.has(c.key))
          .map((c) => ({ ...c, songKey: s.key, songTitle: s.title }));
      } catch { failed++; return []; }
    }));
    if (id !== reviewId) return;
    cards.push(...parts.flat());
  }
  $('review-status').textContent = failed ? `Could not load ${failed} song${failed === 1 ? '' : 's'}. Those lines are not included.` : '';
  $('quiz-form').hidden = $('stats').hidden = false;
  startQuiz(cards);
}

// ---- Dialogs ----

for (const d of document.querySelectorAll('dialog')) {
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
}

let editing = null; // key of the pasted song being edited, or null for a new one

function openPaste(song = null) {
  editing = song?.key || null;
  const form = $('paste-form');
  $('paste-title').textContent = song ? 'Edit lyrics' : 'Paste your own lyrics';
  form.querySelector('.form-error').textContent = '';
  if (song) for (const name of ['title', 'artist', 'lyrics']) form.elements[name].value = song[name];
  else form.reset();
  $('paste-dialog').showModal();
}
$('paste-btn').addEventListener('click', () => openPaste());
$('edit-btn').addEventListener('click', () => openPaste(store.song(current.key)));
$('paste-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const { title, artist, lyrics } = Object.fromEntries(new FormData(form));
  const problem = !title.trim() ? 'Enter a title.' : !core.parseLyrics(lyrics).length ? 'Enter at least one line of lyrics.' : '';
  form.querySelector('.form-error').textContent = problem;
  if (problem) return;
  const existing = editing && store.song(editing);
  const key = existing?.key || `custom:${crypto.randomUUID()}`;
  store.putSong({ source: 'auto', target: defaultTarget(), ...existing, key, title: title.trim(), artist: artist.trim(), lyrics });
  form.reset();
  $('paste-dialog').close();
  goTo(key);
});

// ---- Backup ----

$('backup-btn').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([store.backup()], { type: 'application/json' }));
  el('a', { href: url, download: `lyric-memorizer-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
$('restore-btn').addEventListener('click', () => $('restore-file').click());
$('restore-file').addEventListener('change', async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  try {
    const n = store.restore(await file.text());
    route();
    $('backup-status').textContent = `Restored ${n} song${n === 1 ? '' : 's'}.`;
  } catch (err) {
    $('backup-status').textContent = err.message;
  }
  e.target.value = '';
});

// ---- Accounts ----

let account = { accounts: false, email: null };
let authMode;

// `fields` are the inputs each form shows; everything shown is required.
const AUTH = {
  login: { title: 'Sign in', note: 'Pick up your songs and progress on any device.', submit: 'Sign in', fields: ['email', 'password'], switch: 'New here? Create an account' },
  signup: { title: 'Create an account', note: 'Your songs and progress on this device will be saved to it. Use at least 8 characters for the password.', submit: 'Create account', fields: ['email', 'password'], switch: 'Already have an account? Sign in' },
  recover: { title: 'Reset your password', note: 'Use the recovery code you saved when you signed up. This signs you out on your other devices.', submit: 'Reset password', fields: ['email', 'code', 'newPassword'], switch: 'Back to sign in' },
  password: { title: 'Change password', note: 'This signs you out on your other devices.', submit: 'Change password', fields: ['password', 'newPassword'] },
  newcode: { title: 'New recovery code', note: 'Your old code will stop working. Enter your password to confirm.', submit: 'Get new code', fields: ['password'] },
  delete: { title: 'Delete account', note: 'This permanently deletes your account, songs and progress. Enter your password to confirm.', submit: 'Delete account', fields: ['password'] },
};
const AUTH_LABELS = { email: 'auth-email', password: 'auth-password', code: 'auth-code', newPassword: 'auth-new' };

function showPasswords(show) {
  $('auth-show').checked = show;
  for (const name of ['password', 'newPassword']) $('auth-form').elements[name].type = show ? 'text' : 'password';
}
$('auth-show').addEventListener('change', (e) => showPasswords(e.target.checked));

function openAuth(mode) {
  authMode = mode;
  const text = AUTH[mode];
  $('auth-title').textContent = text.title;
  $('auth-note').textContent = text.note;
  $('auth-submit').textContent = text.submit;
  $('auth-switch').textContent = text.switch || '';
  $('auth-switch').hidden = !text.switch;
  $('auth-forgot').hidden = mode !== 'login';
  $('auth-password-label').textContent = mode === 'password' ? 'Current password' : 'Password';
  const inputs = $('auth-form').elements;
  for (const [name, label] of Object.entries(AUTH_LABELS)) {
    const shown = text.fields.includes(name);
    $(label).hidden = !shown;
    inputs[name].required = shown;
    inputs[name].disabled = !shown; // keeps hidden fields out of validation and the request
    if (name !== 'email') inputs[name].value = '';
  }
  inputs.password.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  inputs.password.minLength = mode === 'signup' ? 8 : 0;
  inputs.newPassword.minLength = 8;
  showPasswords(false);
  $('auth-form').querySelector('.form-error').textContent = '';
  if (!$('auth-dialog').open) $('auth-dialog').showModal();
  inputs[text.fields[0]].focus();
}

function showRecoveryCode(code) {
  $('recovery-code').textContent = code;
  $('copy-code').textContent = 'Copy';
  $('code-dialog').showModal();
}
$('copy-code').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('recovery-code').textContent);
    $('copy-code').textContent = 'Copied';
  } catch { getSelection().selectAllChildren($('recovery-code')); }
});
$('code-dialog').addEventListener('close', () => { $('recovery-code').textContent = ''; });
$('auth-forgot').addEventListener('click', () => openAuth('recover'));
$('signup-btn').addEventListener('click', () => openAuth('signup'));
$('auth-switch').addEventListener('click', () => openAuth(authMode === 'login' ? 'signup' : 'login'));

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  $('auth-submit').disabled = true;
  try {
    const { email, recoveryCode } = await store.api('auth', { action: authMode, ...Object.fromEntries(new FormData(form)) });
    $('auth-dialog').close();
    form.reset();
    if (recoveryCode) showRecoveryCode(recoveryCode);
    if (authMode === 'newcode') return;
    if (authMode === 'delete') signedOut();
    else if (authMode === 'password') renderAccount('Password changed.');
    else await signedIn(email);
  } catch (err) {
    form.querySelector('.form-error').textContent = err.message;
  } finally {
    $('auth-submit').disabled = false;
  }
});

function renderAccount(note = '') {
  const button = (textContent, onclick, className = 'link') => el('button', { className, textContent, onclick });
  const status = el('span', { className: 'muted', role: 'status', textContent: note });
  if (!account.accounts) return $('account').replaceChildren(status);
  if (!account.email) return $('account').replaceChildren(status, button('Sign in', () => openAuth('login')), button('Sign up', () => openAuth('signup'), 'btn'));
  const menu = el('details', {}, el('summary', { textContent: account.email }), el('div', { className: 'menu' },
    button('Change password', () => openAuth('password')), button('New recovery code', () => openAuth('newcode')), button('Sign out', signOut), button('Delete account', () => openAuth('delete'))));
  menu.addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') menu.open = false; });
  $('account').replaceChildren(status, menu);
}
document.addEventListener('click', (e) => {
  const menu = $('account').querySelector('details[open]');
  if (menu && !menu.contains(e.target)) menu.open = false;
});

async function signedIn(email) {
  account.email = email;
  store.setOwner(email);
  store.setSignedIn(true);
  renderAccount('Syncing...');
  $('signup-note').hidden = true;
  await store.sync().catch(() => {});
  if (atHome()) route();
}

function signedOut() {
  account.email = null;
  store.setSignedIn(false);
  store.clear();
  renderAccount();
  history.replaceState(null, '', '#');
  route();
}

async function signOut() {
  try {
    // Upload anything pending first. The second pass covers edits made during a sync already in flight.
    await store.sync();
    await store.sync();
    await store.api('auth', { action: 'logout' });
    signedOut();
  } catch (e) {
    if (e.status !== 401) alert(`Could not sign out: ${e.message}`);
  }
}

store.onSyncChange((error) => {
  if (error?.status === 401) {
    account.email = null;
    renderAccount('Your session expired.');
  } else renderAccount(!error ? '' : error.local ? error.message : 'Not synced yet. Your progress is safe on this device.');
});

let connectedAt = 0;

// Finds out who is signed in and pulls their latest data. Failing is fine: the app works offline.
async function connect() {
  connectedAt = Date.now();
  try {
    account = await store.api('auth');
    if (account.email) await signedIn(account.email);
    else {
      store.setSignedIn(false);
      renderAccount();
      if (atHome()) renderHome();
    }
  } catch { connectedAt = 0; }
}

const atHome = () => !$('home-view').hidden;

// Coming back to the tab, or back online: pick up progress made on other devices.
function resume() {
  if (document.hidden || !navigator.onLine) return;
  if (atHome()) renderHome();
  if (Date.now() - connectedAt > 30_000) connect();
}
document.addEventListener('visibilitychange', resume);
addEventListener('online', () => { connectedAt = 0; resume(); });

route();
connect();
navigator.serviceWorker?.register('/sw.js').catch(() => {});
