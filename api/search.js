import { handler, HttpError, json, query } from '../lib/http.js';
import { searchSongs } from '../lib/providers.js';
import { clientIp, rateLimitSoft } from '../lib/ratelimit.js';

export const GET = handler(async (request) => {
  const q = (query(request).get('q') || '').trim();
  if (q.length < 2 || q.length > 120) throw new HttpError(400, 'Search needs 2 to 120 characters.');
  await rateLimitSoft('search', clientIp(request), 120, 600);
  return json({ songs: await searchSongs(q) }, { headers: { 'Cache-Control': 'public, s-maxage=3600' } });
});
