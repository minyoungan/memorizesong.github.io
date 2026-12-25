import { db, hasDb } from '../lib/db.js';
import { handler, json } from '../lib/http.js';

export const GET = handler(async () => {
  let database = 'not configured';
  if (hasDb) {
    try { await db().query('SELECT 1 FROM users LIMIT 1'); database = 'ok'; }
    catch (e) { console.error(e); database = 'error'; }
  }
  return json({ database, lyrics: process.env.RAPIDAPI_KEY ? 'genius' : 'lrclib' }, { status: database === 'error' ? 503 : 200 });
});
