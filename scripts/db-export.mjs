import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { resolveDatabaseConfig } from '../server/database-config.ts';
import { exportSql } from '../server/sql-export.ts';

const output = resolve(process.argv[2] || 'data/turso-import.sql');
const db = createClient(resolveDatabaseConfig());
try {
  const sql = await exportSql(db);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, sql, { encoding: 'utf8', flag: 'wx' });
  console.log(`SQL export saved: ${output}`);
  console.log(
    'Private snapshot: includes accounts and password hashes. Import into an empty Turso database.'
  );
} finally {
  db.close();
}
