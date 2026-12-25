import * as core from './core.js';
import * as store from './store.js';
import { translateSong } from './translate.js';

const $ = (id) => document.getElementById(id);
const LANGS = { en: 'English', ko: 'Korean', ja: 'Japanese', 'zh-CN': 'Chinese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian', vi: 'Vietnamese', id: 'Indonesian' };

// Builds elements with textContent only, so lyrics and titles can never inject markup.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let current = null; // { key, lines, cards, translations, abort }
let quiz = null;    // { card, cloze, answered }
let refreshTimer;

// ---- Routing: "#song=<key>" opens a saved song, anything else is home ----

function route() {
  const key = decodeURIComponent(/^#song=(.+)$/.exec(location.hash)?.[1] || '');
  const song = key && store.song(key);
  current?.abort.abort();
  clearTimeout(refreshTimer);
  current = quiz = null;
  if (key && !song) return history.replaceState(null, '', '#'), route();
  $('home-view').hidden = Boolean(song);
  $('song-view').hidden = !song;
  $('header').classList.toggle('compact', Boolean(song) || store.songs().length > 0);
  document.title = song ? `${song.title} | Lyric Memorizer` : 'Lyric Memorizer';
  if (song) openSong(song);
  else renderLibrary();
}
addEventListener('hashchange', route);

function goTo(key) {
  const hash = `#song=${encodeURIComponent(key)}`;
  if (location.hash === hash) route();
  else location.hash = hash;
}

// ---- Library ----

function renderLibrary() {
  const now = Date.now();
  const songs = store.songs();
  $('library-title').hidden = !songs.length;
  $('library').replaceChildren(...songs.map((s) => {
    const reviews = Object.values(store.reviews(s.key));
    const due = reviews.filter((r) => r.nextReview <= now).length;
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
  $('source-lang').value = song.source;
  $('target-lang').value = song.target;
  $('lyrics-list').replaceChildren();
  $('retry-btn').hidden = true;
  $('tab-quiz').disabled = true;
  setMode('study');
  $('song-status').textContent = 'Loading lyrics...';
  try {
    const text = song.lyrics ?? (await store.api(`lyrics?key=${encodeURIComponent(song.key)}`)).lyrics;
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

function translate() {
  const view = current;
  const { source, target } = store.song(view.key);
  view.abort.abort();
  view.abort = new AbortController();
  view.translations = {};
  $('song-status').textContent = '';
  const from = source === 'auto' ? core.detectLanguage(view.lines.map((l) => l.text).join('\n')) : source;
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
    if (quiz) $('quiz-hint').textContent = current.translations[quiz.card.key] || '';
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
    const row = el('div', { className: 'lyric-row' },
      el('div', {}, el('div', { className: 'orig-line', textContent: l.text }),
        el('div', { className: 'trans-line', textContent: current.translations[l.key] || '' })),
      el('div', { className: 'mastery', textContent: masteryLabel(l, reviews) }));
    row.dataset.line = l.key;
    return row;
  }));
}

// ---- Quiz ----

function setMode(mode) {
  const isQuiz = mode === 'quiz';
  $('tab-study').setAttribute('aria-pressed', !isQuiz);
  $('tab-quiz').setAttribute('aria-pressed', isQuiz);
  $('study-view').hidden = isQuiz;
  $('quiz-view').hidden = !isQuiz;
  clearTimeout(refreshTimer);
  quiz = null;
  if (!current.lines.length) return;
  if (isQuiz) showQuestion();
  else renderStudy();
}
$('tab-study').addEventListener('click', () => setMode('study'));
$('tab-quiz').addEventListener('click', () => setMode('quiz'));

function showQuestion() {
  clearTimeout(refreshTimer);
  const now = Date.now();
  const reviews = store.reviews(current.key);
  const card = core.nextCard(current.cards, reviews, now);
  $('feedback').textContent = '';
  $('quiz-answer').hidden = $('quiz-action').hidden = !card;
  renderStats();
  if (!card) {
    quiz = null;
    const { nextAt } = core.stats(current.cards, reviews, now);
    $('quiz-prompt').textContent = current.cards.length ? '🎉 All caught up!' : 'These lines are too short to quiz.';
    $('quiz-hint').textContent = nextAt ? `Next review in ${core.untilText(nextAt - now)}.` : '';
    if (nextAt) refreshTimer = setTimeout(showQuestion, Math.min(Math.max(nextAt - now, 1000), 30_000));
    return;
  }
  const cloze = core.makeCloze(card.text);
  quiz = { card, cloze, answered: false };
  $('quiz-prompt').textContent = `${cloze.before}______${cloze.after}`;
  $('quiz-hint').textContent = current.translations[card.key] || '';
  $('quiz-answer').value = '';
  $('quiz-answer').readOnly = false;
  $('quiz-answer').focus();
  $('quiz-action').textContent = 'Check';
}

$('quiz-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!quiz) return;
  if (quiz.answered) return showQuestion();
  const given = $('quiz-answer').value;
  if (!given.trim()) return $('quiz-answer').focus();
  const { card, cloze } = quiz;
  const correct = core.isCorrect(given, cloze.answer);
  const now = Date.now();
  const result = core.grade(store.reviews(current.key)[card.key]?.level || 0, correct, now);
  store.putReview(current.key, card.key, result);
  quiz.answered = true;
  $('quiz-prompt').textContent = card.text;
  $('feedback').className = `feedback-msg ${correct ? 'correct' : 'wrong'}`;
  $('feedback').textContent = correct ? `Correct! Next review in ${core.untilText(result.nextReview - now)}.` : `Not quite. The word was "${cloze.answer}".`;
  $('quiz-answer').readOnly = true;
  $('quiz-action').textContent = 'Next';
  renderStats();
});

function renderStats() {
  const s = core.stats(current.cards, store.reviews(current.key), Date.now());
  $('stats').replaceChildren(...[`Due: ${s.due}`, `Learned: ${s.learned} of ${s.total}`, `Mastered: ${s.mastered}`]
    .map((t) => el('span', { textContent: t })));
}

// ---- Dialogs ----

for (const d of document.querySelectorAll('dialog')) {
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
}

$('paste-btn').addEventListener('click', () => $('paste-dialog').showModal());
$('paste-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const { title, artist, lyrics } = Object.fromEntries(new FormData(form));
  const problem = !title.trim() ? 'Enter a title.' : !core.parseLyrics(lyrics).length ? 'Enter at least one line of lyrics.' : '';
  form.querySelector('.form-error').textContent = problem;
  if (problem) return;
  const key = `custom:${crypto.randomUUID()}`;
  store.putSong({ key, title: title.trim(), artist: artist.trim(), lyrics, source: 'auto', target: defaultTarget() });
  form.reset();
  $('paste-dialog').close();
  goTo(key);
});

// ---- Accounts ----

let account = { accounts: false, email: null };
let authMode;

const AUTH = {
  login: { title: 'Sign in', note: 'Pick up your songs and progress on any device.', submit: 'Sign in', switch: 'New here? Create an account' },
  signup: { title: 'Create an account', note: 'Your songs and progress on this device will be saved to it. Use at least 8 characters for the password.', submit: 'Create account', switch: 'Already have an account? Sign in' },
  delete: { title: 'Delete account', note: 'This permanently deletes your account, songs and progress. Enter your password to confirm.', submit: 'Delete account', switch: '' },
};

function openAuth(mode) {
  authMode = mode;
  const text = AUTH[mode];
  $('auth-title').textContent = text.title;
  $('auth-note').textContent = text.note;
  $('auth-submit').textContent = text.submit;
  $('auth-switch').textContent = text.switch;
  $('auth-switch').hidden = !text.switch;
  $('auth-email').hidden = mode === 'delete';
  const { email, password } = $('auth-form').elements;
  email.required = mode !== 'delete';
  password.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  password.minLength = mode === 'signup' ? 8 : 0;
  password.value = '';
  $('auth-form').querySelector('.form-error').textContent = '';
  if (!$('auth-dialog').open) $('auth-dialog').showModal();
}
$('auth-switch').addEventListener('click', () => openAuth(authMode === 'login' ? 'signup' : 'login'));

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  $('auth-submit').disabled = true;
  try {
    const { email } = await store.api('auth', { action: authMode, ...Object.fromEntries(new FormData(form)) });
    $('auth-dialog').close();
    form.reset();
    if (authMode === 'delete') signedOut();
    else await signedIn(email);
  } catch (err) {
    form.querySelector('.form-error').textContent = err.message;
  } finally {
    $('auth-submit').disabled = false;
  }
});

function renderAccount(note = '') {
  const button = (label, onclick) => el('button', { className: 'link', textContent: label, onclick });
  $('account').replaceChildren(...(!account.accounts ? [] : account.email
    ? [el('span', { className: 'muted', textContent: note || account.email }), button('Sign out', signOut), button('Delete account', () => openAuth('delete'))]
    : [el('span', { className: 'muted', textContent: note }), button('Sign in', () => openAuth('login'))]));
}

async function signedIn(email) {
  account.email = email;
  store.setOwner(email);
  store.setSignedIn(true);
  renderAccount('Syncing...');
  await store.sync().catch(() => {});
  if (!current) route();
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
  } else renderAccount(error ? 'Not synced yet. Your progress is safe on this device.' : '');
});

route();
try {
  account = await store.api('auth');
  if (account.email) await signedIn(account.email);
  else renderAccount();
} catch { /* offline or API down: guest mode still works */ }
