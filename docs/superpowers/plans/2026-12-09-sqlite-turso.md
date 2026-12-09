# Web SQLite/Turso implementation

Scope: web application first; mobile migration deferred by user choice.

Keep existing libSQL client and REST API. Share database configuration between setup and runtime, load environment files, make seeding repeatable, package schema for serverless deployment. Require remote Turso credentials in production.

Verify against isolated SQLite databases: signup/signin/session, authorization, content CRUD, challenge start/completion/restart, activity counts, dashboard, settings, permissions, logs, AI chat ownership. Fix failing paths with regression tests. Run browser smoke checks plus frontend/backend type checks and production build.

Optional external features require real credentials/hardware for live verification. Production Turso must be verified separately against an explicitly supplied test database.
