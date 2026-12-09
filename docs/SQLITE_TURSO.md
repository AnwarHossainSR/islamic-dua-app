# SQLite locally, Turso in production

Use Node.js 22.12+ and install dependencies with `npm ci`.
Mobile still uses its previous backend; this migration covers the web app.

## Local setup

Copy `.env.example` to `.env`. Set a private, random `JWT_SECRET` and keep
`DATABASE_URL=file:./data/local.db`. Database files and `.env` are ignored by git.

```powershell
npm run db:setup
npm run dev
```

Setup creates tables and repeatable baseline seeds: 3 duas, 3 categories,
1 challenge, 3 activities, 9 permissions, role mappings and 9 settings.
Existing rows are preserved. The challenge is linked to its activity.

The first local signup gets super-admin access for development. Production
signup creates regular users only. Before exporting, create your production
admin by setting `ADMIN_EMAIL` and `ADMIN_PASSWORD` and running setup again.
Do not use a public demo password. Signup requires at least 8 characters and
at most 72 UTF-8 bytes. Email/password auth does not send verification or reset emails.

## Prepare one database file for upload

With the local database selected, prepare a consistent upload snapshot:

```powershell
npm run db:setup
npm run db:prepare-upload
```

Upload **only `data/turso-upload.db`** to Turso's database upload/import.
It contains schema, seed content, settings, permissions and existing accounts.
The preparation script checks integrity and foreign keys, enables WAL mode,
checkpoints pending WAL data into the main file, closes the database and verifies
its WAL header. No separate `.sql`, `-wal` or `-shm` file is needed for this snapshot.
The source `data/local.db` remains your development database.

Preparation refuses to overwrite an existing upload. For a later snapshot:

```powershell
npm run db:prepare-upload -- data/turso-upload-next.db
```

Keep database files and `data/admin-credentials.txt` private. The latter holds
the generated initial admin login; never upload it to Turso or commit it.
The upload includes bcrypt hashes, not plaintext passwords, and excludes pending
passkey challenges. Older duplicate SQL dumps and obsolete Supabase SQL scripts
were removed; a private recovery archive is in `.local-backups/sql-before-upload-cleanup.zip`.
Keep `server/schema.sql`: local setup and runtime require it.

## Import and deploy

Upload `data/turso-upload.db` through Turso's database import flow, or create
a database using the Turso CLI:

```powershell
turso db import .\data\turso-upload.db
```

Do not send a `.sql` text file to the binary database upload endpoint.
See [Turso import guide](https://turso.tech/blog/migrating-and-importing-sqlite-to-turso-just-got-easier).

Optional SQL backups remain available through `npm run db:export` and the app's
backup feature. SQL text must be executed through a SQL shell, not binary upload.

Set these **server-side** production variables:

```dotenv
TURSO_DATABASE_URL=libsql://YOUR_DATABASE.turso.io
TURSO_AUTH_TOKEN=YOUR_TOKEN
JWT_SECRET=YOUR_LONG_RANDOM_SECRET
WEBAUTHN_ORIGIN=https://YOUR_APP_DOMAIN
# Optional:
OPENAI_API_KEY=YOUR_OPENAI_KEY
```

Remove `DATABASE_URL` from production. A shell-provided `DATABASE_URL` has
priority, allowing an explicit local target even when `.env` contains Turso
variables. Production rejects local-file databases. Vercel packages the schema
through `vercel.json` and serves `/api/*` with the included Node handler.
The handler is `api/index.ts`; an explicit rewrite forwards nested API routes.
Backend relative imports use `.js` extensions so Vercel's compiled Node ESM
output can resolve them. Vercel uses Node.js 22.x as declared in `package.json`.
Local `.env` changes are not deployed automatically: configure production
variables in Vercel Project Settings and redeploy after changing them.
`npm run preview` serves static frontend output; use `npm run dev` for local API work.

Keep `JWT_SECRET` stable if you want previously issued sessions to survive.
Passwords migrate as bcrypt hashes. Passkeys bind to an exact origin/domain;
localhost credentials cannot be used on a production domain. Register them again
on the final domain. Signout clears the browser token; JWTs otherwise expire
after 30 days. AI stays unavailable until its server key is configured.

After import, check `PRAGMA foreign_key_check`, sign in with a migrated account,
and verify dashboard/content counts. Remote Turso, AI billing/API credentials,
and physical passkey devices require deployment-specific checks.

## Verification

```powershell
npm test
npm run type-check
npm run build
```

Tests use temporary SQLite databases, exercise auth and authorization, content,
settings, challenge retries/restart, activity counts, chat ownership, passkey
challenge validation, and restore the SQL export into an empty database.
