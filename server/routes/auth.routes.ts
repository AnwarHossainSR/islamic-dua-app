import { hashPassword, signToken, verifyPassword } from '../auth.js';
import { batch, one } from '../db.js';
import { ApiError, type ApiRequest, type Router, requireUser } from '../http.js';
import { nowIso, uuid } from '../util.js';

interface AuthUserRow {
  id: string;
  email: string;
  password_hash: string;
}

/**
 * Bootstrap only: the very first registered account becomes super_admin so the
 * admin panel is reachable on a fresh database. Every subsequent signup is a
 * regular user with NO admin_users row — admin membership must be granted
 * explicitly by an admin via the users endpoints.
 */
function credentials(body: unknown, signup = false) {
  const data = (body ?? {}) as Record<string, unknown>;
  if (typeof data.email !== 'string' || typeof data.password !== 'string')
    throw new ApiError(400, 'Email and password are required');
  const email = data.email.trim().toLowerCase();
  const password = data.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    throw new ApiError(400, 'Valid email is required');
  if (!password || Buffer.byteLength(password) > 72 || (signup && password.length < 8))
    throw new ApiError(400, 'Password must contain 8–72 bytes');
  return { email, password };
}

export function registerAuthRoutes(router: Router) {
  router.post('/auth/signup', async (req: ApiRequest) => {
    const { email, password } = credentials(req.body, true);
    const setting = await one<{ value: string }>(
      "SELECT value FROM app_settings WHERE key = 'allow_signups'"
    );
    if (setting?.value === 'false') throw new ApiError(403, 'Signups are disabled');

    const existing = await one('SELECT id FROM auth_users WHERE lower(trim(email)) = ?', [email]);
    if (existing) throw new ApiError(409, 'A user with this email already exists');

    const id = uuid();
    const hash = await hashPassword(password);
    const user = { id, email };
    const token = signToken(user);
    const statements = [
      {
        sql: `INSERT INTO auth_users (id, email, password_hash, email_confirmed, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`,
        args: [id, email, hash, nowIso(), nowIso()],
      },
    ];
    // Production admin is seeded explicitly; public registration never claims it.
    if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL)
      statements.push({
        sql: `INSERT INTO admin_users (id, user_id, email, role, is_active) SELECT ?, ?, ?, 'super_admin', 1 WHERE NOT EXISTS (SELECT 1 FROM admin_users)`,
        args: [uuid(), id, email],
      });
    try {
      await batch(statements);
    } catch (error) {
      if (String(error).includes('UNIQUE'))
        throw new ApiError(409, 'A user with this email already exists');
      throw error;
    }
    return { user, token };
  });

  router.post('/auth/signin', async (req: ApiRequest) => {
    const { email, password } = credentials(req.body);

    const row = await one<AuthUserRow>('SELECT * FROM auth_users WHERE lower(trim(email)) = ?', [
      email,
    ]);
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      throw new ApiError(401, 'Invalid email or password');
    }

    const user = { id: row.id, email: row.email };
    return { user, token: signToken(user) };
  });

  // Stateless JWT: sign-out is a client-side token drop. Endpoint kept for parity.
  router.post('/auth/signout', async () => ({ success: true }));

  router.get('/auth/session', async (req: ApiRequest) => {
    if (!req.user) return { user: null };
    const row = await one<AuthUserRow>('SELECT id, email FROM auth_users WHERE id = ?', [
      req.user.id,
    ]);
    return { user: row ? { id: row.id, email: row.email } : null };
  });

  router.get('/auth/user', async (req: ApiRequest) => {
    const user = requireUser(req);
    return { user };
  });
}
