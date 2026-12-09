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

## Export one SQL file

Stop local writes while preparing the migration. With the local database selected:

```powershell
npm run db:setup
npm run db:export
```

Output: `data/turso-import.sql`. To choose another output path:

```powershell
npm run db:export -- data/turso-import-next.sql
```

Export refuses to overwrite an existing output. The file contains schema,
indexes, baseline data and all existing application rows, including accounts
and password hashes. It excludes temporary passkey challenges. Keep it private.
Export is a consistent database snapshot. It is not a PostgreSQL/Supabase export.

## Import and deploy

Import the SQL file into a **new, empty Turso database**. Do not run the old
`complete-database-schema-part*.sql` files: those target PostgreSQL/Supabase.
With the Turso CLI, PowerShell can pipe the UTF-8 file into the database shell:

```powershell
Get-Content -Raw -Encoding utf8 .\data\turso-import.sql | turso db shell YOUR_DATABASE_NAME
```

Ensure your shell sends UTF-8 (PowerShell 7 defaults to UTF-8). An alternative
is importing the local `data/local.db` file when creating a Turso database.
See [Turso import guide](https://turso.tech/blog/migrating-and-importing-sqlite-to-turso-just-got-easier).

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
