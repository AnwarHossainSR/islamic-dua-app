# Islamic Dua App - React 19

Modern React 19 build of the Islamic Dua App using Vite, TypeScript, and a
self-hosted SQLite/Turso backend.

## Features

- **React 19**: Latest React features including `use()`, `useActionState`, `useOptimistic`
- **Vite**: Fast build tool and dev server
- **TypeScript**: Full type safety
- **Tailwind CSS 4**: Latest styling with `@import "tailwindcss"`
- **SQLite / Turso backend**: Own REST API (`/api/*`) backed by libSQL — runs
  against a local SQLite file or a hosted [Turso](https://turso.tech) database
- **JWT auth**: Email/password auth with bcrypt hashing and JWT sessions
- **React Router 6**: Client-side routing

## Architecture

The app used to talk to Supabase directly from the browser. It now ships with
its own backend so the database is never exposed to the client:

- `server/` — framework-agnostic API (libSQL client, JWT auth, route handlers).
  The same handlers run both as a **Vercel serverless function** (`api/[...path].ts`)
  and as **Vite dev middleware** (`server/vite-plugin.ts`), so `npm run dev`
  needs no external services.
- `src/lib/api/http.ts` + `src/lib/auth/session.ts` — the client HTTP + session
  layer that replaced the Supabase client. The `src/api/*.ts` modules keep the
  same method signatures and call `/api/*`.

### Database target (pick one)

`@libsql/client` reads the target from env, so the exact same code works for
both hosting modes:

- **Local SQLite file** (default): `DATABASE_URL=file:./data/local.db`
- **Turso**: `TURSO_DATABASE_URL=libsql://…` + `TURSO_AUTH_TOKEN=…`

## Setup

See [SQLite/Turso migration and SQL export](docs/SQLITE_TURSO.md) for the current
setup, admin seeding, one-file Turso import, and production environment variables.

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   ```bash
   cp .env.example .env
   ```

   Set `JWT_SECRET`. Leave the database vars unset to use a local SQLite file,
   or set the Turso vars to use a hosted database.

3. **Create the schema (and optional seed data)**

   ```bash
   npm run db:setup
   # optionally seed a super_admin:
   # ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=secret npm run db:setup
   ```

4. **Run development server**
   ```bash
   npm run dev
   ```

## Project Structure

```
src/
├── components/        # Reusable components
│   ├── Layout.tsx    # Main layout with navigation
│   └── ProtectedRoute.tsx
├── lib/
│   ├── auth/         # Auth context
│   ├── supabase/     # Supabase client
│   ├── types/        # TypeScript types
│   └── utils/        # Utility functions
├── pages/
│   ├── auth/         # Login/signup
│   ├── dashboard/    # Dashboard
│   ├── challenges/   # Challenges pages
│   ├── activities/   # Activities pages
│   └── duas/         # Duas pages
└── App.tsx           # Main app with routes
```

## React 19 Features Used

### `use()` Hook

Data fetching in components:

```tsx
const data = use(fetchData());
```

### `useActionState` Hook

Form handling with automatic pending states:

```tsx
const [state, formAction, isPending] = useActionState(loginAction, null);
```

### `useOptimistic` Hook

Optimistic UI updates:

```tsx
const [optimisticData, setOptimisticData] = useOptimistic(data);
```

## Pages Implemented

- ✅ Login Page
- ✅ Dashboard
- ✅ Challenges List
- ✅ Challenge Detail
- ✅ Activities List
- ✅ Duas List

## Tech Stack

- React 19.0.0
- Vite 6
- TypeScript 5
- Tailwind CSS 4
- React Router 6
- Supabase
- Lucide React (icons)

## Development

```bash
npm run dev          # Start dev server
npm run build        # Build for production
npm run preview      # Preview production build
npm run lint         # Run Biome linter
npm run lint:fix     # Run Biome linter with auto-fix
npm run format       # Format code with Biome
npm run format:check # Check code formatting
npm run type-check   # Run TypeScript type checking
npm run validate     # Run all quality checks
npm run check        # Run Biome check (lint + format + organize imports)
```

## Commit Conventions

This project follows [Conventional Commits](https://www.conventionalcommits.org/) specification.

### Commit Message Format

```
<type>(<scope>): <subject>
```

**Types**: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`

**Examples**:

```bash
feat(auth): add Google OAuth login
fix(dashboard): resolve data loading issue
docs(readme): update installation steps
```

See [COMMIT_CONVENTION.md](./docs/COMMIT_CONVENTION.md) for detailed guidelines.

### Pre-commit Hooks

Automated checks run before each commit:

- ✅ Biome (lint + format + organize imports)
- ✅ Commit message validation

To bypass (not recommended):

```bash
git commit --no-verify -m "your message"
```

## Code Quality

- **Husky**: Git hooks automation
- **Biome**: Fast linter and formatter (replaces ESLint + Prettier)
- **commitlint**: Validate commit messages
- **TypeScript**: Type safety

## Production Deployment

See [PRODUCTION_DEPLOYMENT.md](./docs/PRODUCTION_DEPLOYMENT.md) for comprehensive deployment guide including:

- Pre-deployment checklist
- Build and optimization
- Environment configuration
- Deployment to Vercel/Netlify/Custom servers
- Monitoring and logging
- Rollback procedures
- Security best practices
- CI/CD pipeline setup

## Project Documentation

- [COMMIT_CONVENTION.md](./docs/COMMIT_CONVENTION.md) - Commit message guidelines
- [PRODUCTION_DEPLOYMENT.md](./docs/PRODUCTION_DEPLOYMENT.md) - Deployment guide
- [PROJECT_STRUCTURE.md](./docs/PROJECT_STRUCTURE.md) - Project structure
- [PERFORMANCE.md](./docs/PERFORMANCE.md) - Performance optimization

## Contributing

We welcome contributions! Please see our [Contributing Guidelines](./docs/CONTRIBUTING.md) for details on how to submit pull requests, report issues, and our code of conduct.
