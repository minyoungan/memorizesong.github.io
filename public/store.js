// Local-first storage. Everything works signed out; signing in syncs the same data.

const KEY = 'lyrics:v1';
const empty = () => ({ owner: null, songs: {}, reviews: {} }); // reviews[songKey][lineKey]

function load() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return empty(); }
}

let state = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
// Another tab may have written: pick its changes up rather than overwriting them.
addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) state = load(); });

export const songs = () => Object.values(state.songs).filter((s) => !s.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
export const song = (key) => (state.songs[key]?.deleted ? null : state.songs[key]) || null;
export const reviews = (songKey) => state.reviews[songKey] || {};

export function putSong(data) {
  state.songs[data.key] = { ...data, deleted: false, updatedAt: Date.now(), dirty: true };
  save();
  scheduleSync();
}

export function removeSong(key) {
  Object.assign(state.songs[key], { deleted: true, lyrics: null, updatedAt: Date.now(), dirty: true });
  delete state.reviews[key];
  save();
  scheduleSync();
}

export function putReview(songKey, lineKey, { level, nextReview }) {
  (state.reviews[songKey] ||= {})[lineKey] = { level, nextReview, updatedAt: Date.now(), dirty: true };
  save();
  scheduleSync();
}

export function clear() {
  state = empty();
  for (const k of Object.keys(localStorage)) if (k === KEY || k.startsWith('tr:')) localStorage.removeItem(k);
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

let onSync = () => {};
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
  const r = Object.entries(state.reviews).flatMap(([songKey, lines]) =>
    Object.entries(lines).filter(([, v]) => v.dirty).map(([lineKey, v]) => ({ songKey, lineKey, ...v })));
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
