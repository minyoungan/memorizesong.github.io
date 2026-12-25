import pg from 'pg';
import { HttpError } from './http.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
export const hasDb = Boolean(url);

let pool;
export function db() {
  if (!url) throw new HttpError(503, 'Accounts are not available right now.');
  if (!pool) {
    pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on('error', (e) => console.error('Idle database client error', e));
  }
  return pool;
}

export async function transaction(fn) {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
