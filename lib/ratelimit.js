import { createHash } from 'node:crypto';
import { db, hasDb } from './db.js';
import { HttpError } from './http.js';

export const clientIp = (request) => (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();

// Fixed-window counter. Keys are hashed so no IPs or emails are stored.
export async function rateLimit(name, id, max, seconds) {
  if (!hasDb) return;
  const key = createHash('sha256').update(`${name}:${id}`).digest('hex');
  const { rows } = await db().query(
    `INSERT INTO rate_limits AS r VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN r.resets_at < now() THEN 1 ELSE r.count + 1 END,
       resets_at = CASE WHEN r.resets_at < now() THEN excluded.resets_at ELSE r.resets_at END
     RETURNING count`, [key, seconds]);
  if (rows[0].count > max) throw new HttpError(429, 'Too many requests. Please wait a few minutes and try again.');
}

// Search and lyrics should keep working even if the database is down.
export async function rateLimitSoft(...args) {
  try { await rateLimit(...args); } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error('Rate limiter unavailable', e);
  }
}
