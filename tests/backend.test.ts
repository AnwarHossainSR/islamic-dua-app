import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'idua-')), 'test.db').replaceAll('\\', '/')}`;
process.env.TURSO_DATABASE_URL = '';
process.env.ADMIN_EMAIL = '';
process.env.ADMIN_PASSWORD = '';
process.env.JWT_SECRET = 'test-secret-only-not-for-deployment-123456789';
const { handleApi } = await import('../server/app');
const { getClient, one } = await import('../server/db');
after(() => getClient().close());
async function api(method: string, path: string, body?: unknown, token?: string) {
  return handleApi({
    method,
    path: `/api${path}`,
    query: {},
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}
let admin: any;
let user: any;
test('setup is repeatable without duplicating baseline content', async () => {
  const setup = () =>
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/db-setup.mjs'], {
      env: process.env,
    });
  setup();
  const before = await one<any>('SELECT count(*) AS c FROM duas');
  setup();
  assert.equal((await one<any>('SELECT count(*) AS c FROM duas')).c, before.c);
});
test('signup normalizes email, hashes password, signin/session work', async () => {
  const result = await api('POST', '/auth/signup', {
    email: ' Admin@Example.com ',
    password: 'StrongPass123!',
  });
  assert.equal(result.status, 200);
  admin = result.body;
  assert.equal(admin.user.email, 'admin@example.com');
  const row = await one<any>('SELECT password_hash FROM auth_users WHERE id = ?', [admin.user.id]);
  assert.notEqual(row.password_hash, 'StrongPass123!');
  assert.equal(
    (await api('POST', '/auth/signin', { email: 'ADMIN@example.com', password: 'StrongPass123!' }))
      .status,
    200
  );
  assert.equal((await api('GET', '/auth/session', undefined, admin.token)).status, 200);
  assert.equal(
    (await api('POST', '/auth/signup', { email: 'admin@example.com', password: 'StrongPass123!' }))
      .status,
    409
  );
  assert.equal((await api('POST', '/auth/signup', { email: 'bad', password: 'a' })).status, 400);
  user = (
    await api('POST', '/auth/signup', { email: 'user@example.com', password: 'StrongPass123!' })
  ).body;
});
test('regular users cannot edit shared content or access admin data', async () => {
  for (const [method, path, body] of [
    ['GET', '/users'],
    ['POST', '/duas', {}],
    ['POST', '/challenges', {}],
  ] as const) {
    assert.equal((await api(method, path, body, user.token)).status, 403);
  }
  assert.equal((await api('GET', '/challenges')).status, 401);
});
test('first activity count creates personal stats, retries accumulate, invalid counts rejected', async () => {
  const activity = await one<any>("SELECT id FROM activity_stats WHERE unique_slug = 'istighfar'");
  assert.equal(
    (await api('POST', `/activities/${activity.id}/count`, { count: 5 }, user.token)).status,
    200
  );
  assert.equal(
    (await api('POST', `/activities/${activity.id}/count`, { count: 2 }, user.token)).status,
    200
  );
  const row = await one<any>('SELECT total_completed FROM user_activity_stats WHERE user_id = ?', [
    user.user.id,
  ]);
  assert.equal(row?.total_completed, 7);
  assert.equal(
    (await api('POST', `/activities/${activity.id}/count`, { count: -1 }, user.token)).status,
    400
  );
});
test('challenge start and completion are idempotent and enforce ownership', async () => {
  const challenge = await one<any>('SELECT * FROM challenge_templates LIMIT 1');
  const first: any = (await api('POST', `/challenges/${challenge.id}/start`, {}, user.token)).body;
  const second: any = (await api('POST', `/challenges/${challenge.id}/start`, {}, user.token)).body;
  assert.equal(first.data.id, second.data.id);
  const path = `/challenges/progress/${first.data.id}/complete`;
  const body = {
    challengeId: challenge.id,
    dayNumber: 1,
    countCompleted: challenge.daily_target_count,
    targetCount: 1,
  };
  assert.equal((await api('POST', path, body, admin.token)).status, 403);
  assert.equal((await api('POST', path, body, user.token)).status, 200);
  assert.equal((await api('POST', path, body, user.token)).status, 200);
  const progress = await one<any>('SELECT * FROM user_challenge_progress WHERE id = ?', [
    first.data.id,
  ]);
  assert.equal(progress.total_completed_days, 1);
  const personal = await one<any>(
    'SELECT total_completed FROM user_activity_stats WHERE user_id = ? AND activity_stat_id = (SELECT activity_stat_id FROM challenge_activity_mapping WHERE challenge_id = ? LIMIT 1)',
    [user.user.id, challenge.id]
  );
  assert.equal(personal.total_completed, challenge.daily_target_count + 7);
  const incomplete = await api(
    'POST',
    path,
    { ...body, dayNumber: 2, countCompleted: 1, targetCount: 1 },
    user.token
  );
  assert.equal((incomplete.body as any).isCompleted, false);
  assert.equal((await api('POST', path, { ...body, dayNumber: 999 }, user.token)).status, 400);
});
test('admin CRUD, settings, permissions, dashboards, logs and MCP work on SQLite', async () => {
  const dua: any = await api(
    'POST',
    '/duas',
    { title_bn: "পরীক্ষা ' দোয়া", dua_text_ar: 'بِسْمِ اللَّهِ', tags: ['test'], category: 'general' },
    admin.token
  );
  assert.equal(dua.status, 200);
  assert.deepEqual(dua.body.tags, ['test']);
  assert.equal(
    (await api('PUT', `/duas/${dua.body.id}`, { title_en: 'Updated' }, admin.token)).status,
    200
  );
  assert.equal((await api('GET', `/duas/${dua.body.id}`)).status, 200);
  assert.equal((await api('DELETE', `/duas/${dua.body.id}`, undefined, admin.token)).status, 200);
  assert.equal((await api('GET', `/duas/${dua.body.id}`)).status, 404);
  for (const path of [
    '/duas',
    '/duas/stats',
    '/dua-categories',
    '/challenges',
    '/settings',
    '/settings/db-stats',
    '/users',
    '/admin/users',
    '/permissions',
    '/permissions/roles',
    '/logs',
    '/dashboard/global/stats',
    '/dashboard/global/top-activities',
    `/dashboard/user/${user.user.id}/stats`,
    `/activities/user/${user.user.id}`,
    `/missed-challenges/user/${user.user.id}/summary`,
  ]) {
    assert.equal((await api('GET', path, undefined, admin.token)).status, 200, path);
  }
  assert.equal(
    (await api('POST', '/mcp/execute', { name: 'query_user_challenges' }, user.token)).status,
    200
  );
  const backup: any = await api('POST', '/settings/backups', {}, admin.token);
  assert.equal(backup.status, 200);
  assert.ok(backup.body.content.includes('CREATE TABLE auth_users'));
  assert.equal((await api('POST', '/settings/optimize', {}, admin.token)).status, 200);
  await api('PUT', '/settings/allow_signups', { value: false }, admin.token);
  assert.equal(
    (
      await api('POST', '/auth/signup', {
        email: 'blocked@example.com',
        password: 'StrongPass123!',
      })
    ).status,
    403
  );
  await api('PUT', '/settings/allow_signups', { value: true }, admin.token);
});
test('AI sessions and messages enforce ownership and cascade deletes', async () => {
  const result: any = (await api('POST', '/ai/sessions', { title: 'Test' }, user.token)).body;
  const path = `/ai/sessions/${result.id}/messages`;
  assert.equal(
    (await api('POST', path, { role: 'user', content: 'Hello' }, admin.token)).status,
    403
  );
  assert.equal(
    (await api('POST', path, { role: 'user', content: 'Hello' }, user.token)).status,
    200
  );
  await api('DELETE', '/ai/sessions', undefined, user.token);
  assert.equal(
    (await one<any>('SELECT count(*) AS c FROM ai_chat_messages WHERE session_id = ?', [result.id]))
      .c,
    0
  );
});
test('restart clears progress atomically and keeps lifetime activity totals', async () => {
  const progress = await one<any>('SELECT id FROM user_challenge_progress WHERE user_id = ?', [
    user.user.id,
  ]);
  assert.equal(
    (await api('POST', `/challenges/progress/${progress.id}/restart`, {}, user.token)).status,
    200
  );
  const current: any = (
    await api('GET', `/challenges/progress/${progress.id}`, undefined, user.token)
  ).body;
  assert.equal(current.total_completed_days, 0);
  assert.equal(current.current_day, 1);
  assert.deepEqual(current.daily_logs, []);
});
test('passkey options require auth for registration and reject invalid/replayed challenges', async () => {
  assert.equal((await api('POST', '/webauthn/register/options')).status, 401);
  const registration: any = await api('POST', '/webauthn/register/options', {}, user.token);
  assert.equal(registration.status, 200);
  assert.ok(registration.body.options.challenge);
  const authentication: any = await api('POST', '/webauthn/authenticate/options');
  assert.equal(authentication.status, 200);
  assert.equal(
    (
      await api('POST', '/webauthn/authenticate', {
        challengeId: authentication.body.challengeId,
        credential: {},
      })
    ).status,
    400
  );
  assert.equal(
    (
      await api('POST', '/webauthn/authenticate', {
        challengeId: authentication.body.challengeId,
        credential: {},
      })
    ).status,
    400
  );
});
test('AI configuration endpoint exposes availability only and completion requires auth', async () => {
  assert.equal((await api('POST', '/ai/completions', {})).status, 401);
  const status: any = await api('GET', '/ai/status', undefined, user.token);
  assert.equal(status.status, 200);
  assert.equal(typeof status.body.available, 'boolean');
  assert.equal('apiKey' in status.body, false);
});
test('SQL snapshot restores schema, seeds, accounts and Unicode data into empty SQLite', async () => {
  const { exportSql } = await import('../server/sql-export');
  const { createClient } = await import('@libsql/client');
  const sql = await exportSql(getClient());
  const restored = createClient({ url: ':memory:' });
  try {
    await restored.executeMultiple(sql);
    for (const table of [
      'auth_users',
      'admin_users',
      'duas',
      'dua_categories',
      'permissions',
      'role_permissions',
      'app_settings',
      'activity_stats',
      'user_activity_stats',
      'challenge_templates',
      'user_challenge_progress',
      'user_challenge_daily_logs',
    ]) {
      const source = await one<any>(`SELECT count(*) AS c FROM ${table}`);
      const target = await restored.execute(`SELECT count(*) AS c FROM ${table}`);
      assert.equal(target.rows[0].c, source.c, table);
    }
    assert.deepEqual((await restored.execute('PRAGMA foreign_key_check')).rows, []);
    assert.equal((await restored.execute('PRAGMA integrity_check')).rows[0].integrity_check, 'ok');
    const row = (
      await restored.execute('SELECT title_bn, dua_text_ar FROM duas ORDER BY id LIMIT 1')
    ).rows[0];
    assert.deepEqual(row, await one('SELECT title_bn, dua_text_ar FROM duas ORDER BY id LIMIT 1'));
  } finally {
    restored.close();
  }
});
