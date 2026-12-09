import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import bcrypt from 'bcryptjs';

test('upload artifact is standalone WAL SQLite with seeded login and unchanged source', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'idua-upload-'));
  const source = join(folder, 'source.db').replaceAll('\\', '/');
  const output = join(folder, 'upload.db').replaceAll('\\', '/');
  const env = {
    ...process.env,
    DATABASE_URL: `file:${source}`,
    TURSO_DATABASE_URL: '',
    ADMIN_EMAIL: 'upload@example.com',
    ADMIN_PASSWORD: 'UploadTestPassword123!',
  };
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/db-setup.mjs'], { env });
  const original = createClient({ url: `file:${source}` });
  const sourceCounts = await original.execute('SELECT count(*) AS c FROM duas');
  original.close();
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/db-prepare-upload.mjs', output], {
    env,
  });
  const header = readFileSync(output);
  assert.equal(header.subarray(0, 16).toString(), 'SQLite format 3\0');
  assert.equal(header[18], 2, 'WAL write format persists in file');
  assert.equal(header[19], 2, 'WAL read format persists in file');
  const db = createClient({ url: `file:${output}` });
  try {
    assert.equal((await db.execute('PRAGMA journal_mode')).rows[0].journal_mode, 'wal');
    assert.equal((await db.execute('PRAGMA integrity_check')).rows[0].integrity_check, 'ok');
    assert.equal((await db.execute('PRAGMA foreign_key_check')).rows.length, 0);
    assert.equal(
      (await db.execute('SELECT count(*) AS c FROM duas')).rows[0].c,
      sourceCounts.rows[0].c
    );
    const admin = (
      await db.execute(
        "SELECT u.password_hash, a.role FROM auth_users u JOIN admin_users a ON a.user_id = u.id WHERE u.email = 'upload@example.com'"
      )
    ).rows[0];
    assert.equal(admin.role, 'super_admin');
    assert.ok(await bcrypt.compare(env.ADMIN_PASSWORD, String(admin.password_hash)));
  } finally {
    db.close();
  }
  assert.throws(
    () =>
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/db-prepare-upload.mjs', output], {
        env,
        stdio: 'pipe',
      }),
    'existing uploads must not be overwritten'
  );
});
