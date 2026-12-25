import { handler, json, query } from '../lib/http.js';
import { getLyrics } from '../lib/providers.js';
import { clientIp, rateLimitSoft } from '../lib/ratelimit.js';

export const GET = handler(async (request) => {
  await rateLimitSoft('lyrics', clientIp(request), 60, 600);
  return json({ lyrics: await getLyrics(query(request).get('key') || '') }, { headers: { 'Cache-Control': 'public, s-maxage=86400' } });
});
