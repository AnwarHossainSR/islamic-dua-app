import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { resolveDatabaseConfig } from '../server/database-config.ts';

const config = resolveDatabaseConfig();
if (!config.url.startsWith('file:'))
  throw new Error('Upload preparation requires a local SQLite database.');
const source = resolve(config.url.slice(5));
const output = resolve(process.argv[2] || 'data/turso-upload.db');
if (!existsSync(source)) throw new Error('Local database missing. Run npm run db:setup first.');
if (source === output || existsSync(output))
  throw new Error('Output already exists; choose a new filename.');
mkdirSync(dirname(output), { recursive: true });

// VACUUM INTO copies a consistent snapshot, including committed WAL data.
const db = createClient(config);
try {
  await db.execute({ sql: 'VACUUM INTO ?', args: [output.replaceAll('\\', '/')] });
} finally {
  db.close();
}

const upload = createClient({ url: `file:${output.replaceAll('\\', '/')}` });
try {
  assert.equal((await upload.execute('PRAGMA journal_mode=WAL')).rows[0].journal_mode, 'wal');
  // Never migrate pending authentication challenges to a different deployment.
  await upload.execute('DELETE FROM webauthn_challenges');
  assert.equal((await upload.execute('PRAGMA integrity_check')).rows[0].integrity_check, 'ok');
  assert.equal((await upload.execute('PRAGMA foreign_key_check')).rows.length, 0);
  const checkpoint = (await upload.execute('PRAGMA wal_checkpoint(TRUNCATE)')).rows[0];
  assert.equal(Number(checkpoint.busy), 0, 'WAL checkpoint must finish before upload');
} finally {
  upload.close();
}

// Verify the actual closed file, not just an open connection's journal setting.
const header = readFileSync(output).subarray(0, 20);
assert.equal(header.subarray(0, 16).toString(), 'SQLite format 3\0');
assert.equal(header[18], 2);
assert.equal(header[19], 2);
console.log(`Upload-ready SQLite: ${output}`);
console.log('Verified: WAL format, checkpoint complete, integrity OK, zero foreign-key errors.');
console.log('Upload only this .db file. It includes private account data; keep it out of git.');
