import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadEnvFile } from 'node:process';

// Shell/deployment variables win; local overrides win over the shared .env.
const providedEnvironment = { ...process.env };
for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) loadEnvFile(file);
}
Object.assign(process.env, providedEnvironment);

export function resolveDatabaseConfig(): { url: string; authToken?: string } {
  const production = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const url =
    providedEnvironment.DATABASE_URL ||
    providedEnvironment.TURSO_DATABASE_URL ||
    (production
      ? process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL
      : process.env.DATABASE_URL) ||
    'file:./data/local.db';
  const remote = !url.startsWith('file:') && url !== ':memory:';
  if ((process.env.NODE_ENV === 'production' || process.env.VERCEL) && !remote) {
    throw new Error(
      'Production requires a remote Turso database; set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.'
    );
  }
  if (remote && !process.env.TURSO_AUTH_TOKEN)
    throw new Error('TURSO_AUTH_TOKEN is required for Turso.');
  if (url.startsWith('file:')) mkdirSync(dirname(url.slice(5)), { recursive: true });
  return { url, ...(remote ? { authToken: process.env.TURSO_AUTH_TOKEN } : {}) };
}
