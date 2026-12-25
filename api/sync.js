import { requireUser } from '../lib/auth.js';
import { transaction } from '../lib/db.js';
import { handler, HttpError, json, readJson } from '../lib/http.js';

const MAX_SONGS = 200;
const MAX_REVIEWS = 2000;

const str = (v, max) => typeof v === 'string' && v.length <= max && !v.includes('\0');
const time = (v) => Number.isSafeInteger(v) && v >= 0;
const KEY = /^(genius|lrclib):\d{1,12}$|^custom:[\w-]{1,64}$/;
const LANG = /^[a-z]{2}(-[A-Z]{2})?$|^auto$/;

const validSong = (s) => s && str(s.key, 80) && KEY.test(s.key) && str(s.title, 300) && str(s.artist, 300)
  && (s.lyrics === null || (s.key.startsWith('custom:') && str(s.lyrics, 20000)))
  && LANG.test(s.source) && LANG.test(s.target) && typeof s.deleted === 'boolean' && time(s.updatedAt);
const validReview = (r) => r && str(r.songKey, 80) && KEY.test(r.songKey) && /^[0-9a-f]{14}$/.test(r.lineKey)
  && Number.isInteger(r.level) && r.level >= 0 && r.level <= 100 && time(r.nextReview) && time(r.updatedAt);

// ON CONFLICT cannot touch the same row twice in one statement, so keep only the newest of each.
function newest(items, keyOf) {
  const map = new Map();
  for (const i of items) if (!(map.get(keyOf(i))?.updatedAt >= i.updatedAt)) map.set(keyOf(i), i);
  return [...map.values()];
}

// Applies the client's changes (last write wins) and returns the user's full state.
export const POST = handler(async (request) => {
  const user = await requireUser(request);
  const { songs = [], reviews = [] } = await readJson(request);
  if (!Array.isArray(songs) || !Array.isArray(reviews) || songs.length > MAX_SONGS || reviews.length > MAX_REVIEWS
    || !songs.every(validSong) || !reviews.every(validReview)) throw new HttpError(400, 'Invalid sync data.');

  // A device with a fast clock must not be able to win every future conflict.
  const now = Date.now();
  const clamp = (i) => ({ ...i, updatedAt: Math.min(i.updatedAt, now) });
  const songRows = newest(songs.map(clamp), (s) => s.key);
  const reviewRows = newest(reviews.map(clamp), (r) => `${r.songKey}/${r.lineKey}`);

  return json(await transaction(async (c) => {
    // Serialise syncs per user, so two devices cannot deadlock or read half a merge.
    await c.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    await c.query(
      `INSERT INTO songs AS s SELECT $1, * FROM jsonb_to_recordset($2)
         AS x(key text, title text, artist text, lyrics text, source text, target text, deleted boolean, "updatedAt" bigint)
       ON CONFLICT (user_id, key) DO UPDATE SET title = excluded.title, artist = excluded.artist, lyrics = excluded.lyrics,
         source = excluded.source, target = excluded.target, deleted = excluded.deleted, updated_at = excluded.updated_at
       WHERE excluded.updated_at > s.updated_at`, [user.id, JSON.stringify(songRows)]);
    await c.query(
      `INSERT INTO reviews AS r SELECT $1, * FROM jsonb_to_recordset($2)
         AS x("songKey" text, "lineKey" text, level int, "nextReview" bigint, "updatedAt" bigint)
       ON CONFLICT (user_id, song_key, line_key) DO UPDATE SET level = excluded.level,
         next_review = excluded.next_review, updated_at = excluded.updated_at
       WHERE excluded.updated_at > r.updated_at`, [user.id, JSON.stringify(reviewRows)]);
    // Removing a song forgets its progress and any pasted text; the tombstone stays for other devices.
    await c.query(
      `DELETE FROM reviews r USING songs s WHERE r.user_id = $1 AND s.user_id = $1
         AND s.key = r.song_key AND s.deleted AND r.updated_at <= s.updated_at`, [user.id]);
    await c.query('UPDATE songs SET lyrics = NULL WHERE user_id = $1 AND deleted AND lyrics IS NOT NULL', [user.id]);

    const s = await c.query(
      `SELECT key, title, artist, lyrics, source, target, deleted, updated_at::float8 AS "updatedAt" FROM songs WHERE user_id = $1`, [user.id]);
    const r = await c.query(
      `SELECT song_key AS "songKey", line_key AS "lineKey", level, next_review::float8 AS "nextReview", updated_at::float8 AS "updatedAt"
       FROM reviews WHERE user_id = $1`, [user.id]);
    return { songs: s.rows, reviews: r.rows };
  }));
});
