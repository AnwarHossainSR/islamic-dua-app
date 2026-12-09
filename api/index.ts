import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApi } from '../server/app.js';

/**
 * Minimal shapes for the Vercel Node request/response we actually use. Avoids a
 * dependency on `@vercel/node` (and its vulnerable transitive tree) since we
 * only need `req.body` on top of the standard Node http types.
 */
type VercelRequest = IncomingMessage & { body?: unknown; query?: Record<string, unknown> };
type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => VercelResponse;
};

/**
 * Single Vercel function targeted by the explicit `/api/:path*` rewrite.
 * Production requires TURSO_DATABASE_URL + TURSO_AUTH_TOKEN and JWT_SECRET.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });
  const forwardedPath = req.query?.__path ?? url.searchParams.get('__path');
  const path =
    (url.pathname === '/api/index' || url.pathname === '/api') && typeof forwardedPath === 'string'
      ? `/api/${forwardedPath}`
      : url.pathname;
  delete query.__path;

  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    headers[key.toLowerCase()] = Array.isArray(value) ? value.join(',') : value;
  }

  const response = await handleApi({
    method: req.method ?? 'GET',
    path,
    query,
    body: req.body,
    headers,
  });

  res.status(response.status).json(response.body);
}
