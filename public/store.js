import { validReview, validSong } from './validate.js';

// Local-first storage. Everything works signed out; signing in syncs the same data.

const KEY = 'lyrics:v1';
let onSync = () => {};
const empty = () => ({ owner: null, songs: {}, reviews: {} }); // reviews[songKey][lineKey]

function load() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return empty(); }
}

let state = load();
const cacheKeys = () => Object.keys(localStorage).filter((k) => /^(tr|ly):/.test(k));

function save() {
  const data = JSON.stringify(state);
  try { localStorage.setItem(KEY, data); } catch {
    // Storage is full: progress matters more than cached lyrics and translations.
    try {
      cacheKeys().forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(KEY, data);
    } catch { onSync(Object.assign(new Error('This browser could not save your progress. Its storage may be full or blocked.'), { local: true })); }
  }
}

// Always later than the version being replaced, so an edit wins even if this device's clock is slow.
const stamp = (previous) => Math.max(Date.now(), (previous?.updatedAt || 0) + 1);

// Another tab may have written: pick its changes up rather than overwriting them.
addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) state = load(); });

export const songs = () => Object.values(state.songs).filter((s) => !s.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
export const song = (key) => (state.songs[key]?.deleted ? null : state.songs[key]) || null;
export const reviews = (songKey) => state.reviews[songKey] || {};

export function putSong(data) {
  state.songs[data.key] = { ...data, deleted: false, updatedAt: stamp(state.songs[data.key]), dirty: true };
  save();
  scheduleSync();
}

export function removeSong(key) {
  Object.assign(state.songs[key], { deleted: true, lyrics: null, updatedAt: stamp(state.songs[key]), dirty: true });
  delete state.reviews[key];
  for (const k of cacheKeys()) if (k === `ly:${key}` || k.startsWith(`tr:${key}:`)) localStorage.removeItem(k);
  save();
  scheduleSync();
}

export function putReview(songKey, lineKey, { level, nextReview }) {
  const lines = (state.reviews[songKey] ||= {});
  lines[lineKey] = { level, nextReview, updatedAt: stamp(lines[lineKey]), dirty: true };
  save();
  scheduleSync();
}

export function clear() {
  state = empty();
  for (const k of [KEY, ...cacheKeys()]) localStorage.removeItem(k);
}

// Lyrics of searched songs are cached on this device only; they are never synced.
export async function lyrics(song) {
  if (song.lyrics !== null) return song.lyrics;
  const k = `ly:${song.key}`;
  const cached = localStorage.getItem(k);
  if (cached) return cached;
  const { lyrics: text } = await api(`lyrics?key=${encodeURIComponent(song.key)}`);
  try { localStorage.setItem(k, text); } catch { /* storage full: just not cached */ }
  return text;
}

// ---- Backup ----

const allReviews = () => Object.entries(state.reviews).flatMap(([songKey, lines]) =>
  Object.entries(lines).map(([lineKey, r]) => ({ songKey, lineKey, ...r })));

export function backup() {
  const clean = ({ dirty, ...x }) => x;
  return JSON.stringify({ app: 'lyric-memorizer', version: 1, songs: songs().map(clean), reviews: allReviews().filter((r) => song(r.songKey)).map(clean) });
}

// Merges a backup into what is here; the newer version of each item wins. Returns the number of songs in it.
export function restore(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (data?.app !== 'lyric-memorizer' || !Array.isArray(data.songs) || !Array.isArray(data.reviews)
    || !data.songs.every(validSong) || !data.reviews.every(validReview)) throw new Error('That is not a Lyric Memorizer backup file.');
  for (const { key, title, artist, lyrics: text, source, target, updatedAt } of data.songs) {
    const mine = state.songs[key];
    // Restoring brings removed songs back, so a removal never counts as newer.
    if (mine && !mine.deleted && mine.updatedAt >= updatedAt) continue;
    state.songs[key] = { key, title, artist, lyrics: text, source, target, deleted: false, updatedAt: mine ? stamp(mine) : updatedAt, dirty: true };
  }
  for (const { songKey, lineKey, level, nextReview, updatedAt } of data.reviews) {
    const lines = (state.reviews[songKey] ||= {});
    if (!(lines[lineKey]?.updatedAt >= updatedAt)) lines[lineKey] = { level, nextReview, updatedAt, dirty: true };
  }
  save();
  scheduleSync(0);
  return data.songs.length;
}

// ---- API ----

export async function api(path, body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('You appear to be offline. Please try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
  return data;
}

// ---- Sync ----

let timer, running;
export const onSyncChange = (fn) => { onSync = fn; };

// Data left by one account must never be merged into another.
export function setOwner(email) {
  if (state.owner && state.owner !== email) clear();
  state.owner = email;
  save();
}

let signedIn = false;
export const setSignedIn = (v) => { signedIn = v; if (!v) clearTimeout(timer); };

function scheduleSync(delay = 1500) {
  if (!signedIn) return;
  clearTimeout(timer);
  timer = setTimeout(() => sync().catch(() => {}), delay);
}

function dirtyItems() {
  const s = Object.values(state.songs).filter((x) => x.dirty);
  const r = allReviews().filter((x) => x.dirty);
  return { songs: s.slice(0, 50), reviews: r.slice(0, 2000), more: s.length > 50 || r.length > 2000 };
}

export function sync() {
  running ||= run().finally(() => { running = null; });
  return running;
}

async function run() {
  try {
    let batch;
    do {
      const owner = state.owner;
      batch = dirtyItems();
      const strip = ({ dirty, ...x }) => x;
      const remote = await api('sync', { songs: batch.songs.map(strip), reviews: batch.reviews.map(strip) });
      if (!signedIn || state.owner !== owner) return;
      merge(remote, batch);
    } while (batch.more);
    onSync(null);
  } catch (e) {
    if (e.status === 401) setSignedIn(false);
    onSync(e);
    throw e;
  }
}

// The server's answer wins, except for anything edited here since the batch was sent.
function merge(remote, sent) {
  const sentSongs = new Map(sent.songs.map((s) => [s.key, s.updatedAt]));
  const sentReviews = new Map(sent.reviews.map((r) => [`${r.songKey}/${r.lineKey}`, r.updatedAt]));
  const nextSongs = Object.fromEntries(remote.songs.map((s) => [s.key, s]));
  const nextReviews = {};
  for (const { songKey, lineKey, ...r } of remote.reviews) (nextReviews[songKey] ||= {})[lineKey] = r;
  for (const s of Object.values(state.songs)) {
    if (s.dirty && sentSongs.get(s.key) !== s.updatedAt) nextSongs[s.key] = s;
  }
  for (const [songKey, lines] of Object.entries(state.reviews)) {
    for (const [lineKey, r] of Object.entries(lines)) {
      if (r.dirty && sentReviews.get(`${songKey}/${lineKey}`) !== r.updatedAt) (nextReviews[songKey] ||= {})[lineKey] = r;
    }
  }
  state.songs = nextSongs;
  state.reviews = nextReviews;
  save();
}
