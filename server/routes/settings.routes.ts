import { requireAdmin } from '../authz.js';
import { all, count, getClient, run } from '../db.js';
import { ApiError, type ApiRequest, type Router, requireUser } from '../http.js';
import { exportSql } from '../sql-export.js';
import { coerceBooleansAll, nowIso, safeIdentifier } from '../util.js';

export function registerSettingsRoutes(router: Router) {
  // Unauthenticated callers only see public settings; authenticated users see all.
  router.get('/settings', async (req: ApiRequest) => {
    const category = req.query.category;
    const publicOnly = req.user ? '' : ' AND is_public = 1';
    const rows = category
      ? await all(`SELECT * FROM app_settings WHERE category = ?${publicOnly}`, [category])
      : await all(`SELECT * FROM app_settings${req.user ? '' : ' WHERE is_public = 1'}`);
    return coerceBooleansAll(rows, ['is_public']);
  });

  router.put('/settings/:key', async (req: ApiRequest, params) => {
    await requireAdmin(req);
    const { value } = (req.body ?? {}) as { value?: unknown };
    await run('UPDATE app_settings SET value = ?, updated_at = ? WHERE key = ?', [
      JSON.stringify(value),
      nowIso(),
      params.key,
    ]);
    return { success: true };
  });

  router.get('/settings/db-stats', async (req: ApiRequest) => {
    await requireAdmin(req);
    const duasCount = await count('SELECT count(*) AS c FROM duas');
    const challengesCount = await count('SELECT count(*) AS c FROM challenge_templates');
    const activeUsers = await count('SELECT count(*) AS c FROM user_challenge_progress');
    const adminsCount = await count('SELECT count(*) AS c FROM admin_users');
    return {
      totalRecords: duasCount + challengesCount + activeUsers + adminsCount,
      duasCount,
      challengesCount,
      activeUsers,
      adminsCount,
      dbSize: 'N/A',
    };
  });

  router.get('/settings/credentials', async (req: ApiRequest) => {
    const user = requireUser(req);
    return all(
      'SELECT id, credential_id, device_name, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC',
      [user.id]
    );
  });

  router.delete('/settings/credentials/:credentialId', async (req: ApiRequest, params) => {
    const user = requireUser(req);
    await run('DELETE FROM webauthn_credentials WHERE credential_id = ? AND user_id = ?', [
      params.credentialId,
      user.id,
    ]);
    return { success: true };
  });

  // Backups: generate a portable SQL dump directly from the DB. Cloud storage
  // (Supabase Storage) is not available; the client downloads the SQL text.
  router.get('/settings/backups', async (req: ApiRequest) => {
    await requireAdmin(req);
    // No external storage backend — kept for UI parity.
    return [];
  });

  router.post('/settings/backups', async (req: ApiRequest) => {
    await requireAdmin(req);
    const sql = await exportSql(getClient());
    const filename = `islamic-dua-app-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;
    return { filename, content: sql };
  });

  router.post('/settings/optimize', async (req: ApiRequest) => {
    await requireAdmin(req);
    await run('PRAGMA optimize');
    return { success: true };
  });

  // Raw table export for the Settings > Data Export feature (whitelisted).
  const EXPORTABLE = new Set(['challenge_templates', 'duas', 'app_settings']);
  router.get('/settings/export/:table', async (req: ApiRequest, params) => {
    await requireAdmin(req);
    if (!EXPORTABLE.has(params.table)) {
      throw new ApiError(400, 'Table is not exportable');
    }
    return all(`SELECT * FROM ${safeIdentifier(params.table)}`);
  });
}
