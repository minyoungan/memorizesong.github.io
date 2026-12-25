import { readFile } from 'node:fs/promises';
import { db, hasDb } from '../lib/db.js';

if (!hasDb) {
  console.log('No DATABASE_URL: skipping migration. The app will run in guest mode only.');
} else {
  await db().query(await readFile(new URL('../lib/schema.sql', import.meta.url), 'utf8'));
  await db().end();
  console.log('Database schema is up to date.');
}
