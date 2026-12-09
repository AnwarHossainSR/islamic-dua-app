import { requireAdmin, requireSuperAdmin } from '../authz.js';
import { all, one, run } from '../db.js';
import { ApiError, type ApiRequest, type Router } from '../http.js';
import { coerceBooleansAll, nowIso } from '../util.js';

export function registerAdminRoutes(router: Router) {
  router.get('/admin/users', async (req: ApiRequest) => {
    await requireAdmin(req);
    const rows = await all('SELECT * FROM admin_users ORDER BY created_at DESC');
    return coerceBooleansAll(rows, ['is_active']);
  });

  // Role is stored on admin_users (the source of truth for the permission
  // system). userId is the auth user id (admin_users.user_id). Assigning or
  // changing to/from super_admin requires super_admin; other role changes
  // require admin.
  router.put('/admin/users/:userId/role', async (req: ApiRequest, params) => {
    const { role } = (req.body ?? {}) as { role?: string };
    if (!role || !['editor', 'admin', 'super_admin'].includes(role))
      throw new ApiError(400, 'Invalid role');
    const target = await one<{ role: string }>('SELECT role FROM admin_users WHERE user_id = ?', [
      params.userId,
    ]);
    if (!target) throw new ApiError(404, 'Admin not found');
    if (role === 'super_admin' || target.role === 'super_admin') {
      await requireSuperAdmin(req);
    } else {
      await requireAdmin(req);
    }
    await run('UPDATE admin_users SET role = ?, updated_at = ? WHERE user_id = ?', [
      role ?? 'editor',
      nowIso(),
      params.userId,
    ]);
    return { success: true };
  });

  router.get('/admin/logs', async (req: ApiRequest) => {
    await requireAdmin(req);
    return all('SELECT * FROM api_logs ORDER BY timestamp DESC LIMIT 100');
  });

  router.get('/admin/permissions', async (req: ApiRequest) => {
    await requireAdmin(req);
    return all('SELECT * FROM permissions');
  });
}
