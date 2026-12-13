# Court Scheduler

A guest books a tennis or pickleball court without choosing a club or a court. They pick a sport and a day in Denver, see each open time once, and give a name and a US phone number. The app then names the club and court. Bookings for that browser session live under **My bookings**, where they can be cancelled.

Two clubs sit behind that one flow: Northside Racquet Club and Riverside Sports Center. Their APIs do not match, so adapters translate both into the same booking model. When the same start and duration is open at both clubs, it appears as one time. The server picks the quieter club, and names the court only after the booking is confirmed.

## Stack

This is a pnpm Turborepo.

| Piece | Where | What it does |
| --- | --- | --- |
| Web | `apps/web` | Next.js 16, React 19, Tailwind 4, and the shared UI package. TanStack Query loads availability. React Hook Form checks the booking sheet. |
| API | `apps/api` | Hono on Node. Guest cookie sessions, availability, booking, and cancellation. Drizzle talks to Postgres. |
| Domain | `packages/domain` | Shared Zod types and the court-time rules: phone numbers, overlap, and collapsing duplicate slots. |
| UI | `packages/ui` | Shared components and styles. |

The browser only calls `/api` on the same origin. Next.js rewrites those requests to the API, so the session cookie stays on the site’s own domain.

## Deployment

| Service | Host | Role |
| --- | --- | --- |
| Web | [Vercel](https://annie-take-home-agvf.vercel.app) | The Next.js app. The Vercel project root is `apps/web`. |
| API | Railway | The Hono server in `apps/api`. |
| Database | Neon | Postgres. Railway reads it through `DATABASE_URL`. |

On Vercel, `API_ORIGIN` is the Railway API URL. Next.js forwards `/api/*` there. `COURT_API_KEY` and `DATABASE_URL` live on the API only and never reach the browser.

Northside and Riverside are the clubs’ own APIs. They are separate from this deployment. Their base URLs are in `apps/api/.env.example`.

## Run it locally

You need Node.js 22 or newer, pnpm 10.17.1, and PostgreSQL.

```bash
corepack enable
corepack prepare pnpm@10.17.1 --activate
pnpm install
```

Create the two databases, then copy the env file and set `COURT_API_KEY`:

```bash
createdb court_scheduler
createdb court_scheduler_test
cp apps/api/.env.example apps/api/.env
```

Apply the schema and load both clubs’ courts:

```bash
pnpm --filter @annie/api db:migrate
pnpm --filter @annie/api db:sync
pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:8080

`db:sync` calls the live club APIs, so the key has to be valid. Locally, `/api` is rewritten to `http://localhost:8080` and you do not need `API_ORIGIN`.

## Environment

Put API variables in `apps/api/.env`. The example file already has local database URLs and the club base URLs.

| Name | Where | Purpose |
| --- | --- | --- |
| `COURT_API_KEY` | API | Shared key for both clubs. |
| `DATABASE_URL` | API | Postgres connection string. Locally `postgresql://localhost:5432/court_scheduler`. On Railway this is the Neon URL. |
| `TEST_DATABASE_URL` | Tests | `postgresql://localhost:5432/court_scheduler_test`. Integration tests skip when this is unset. |
| `NORTHSIDE_BASE_URL` | API | Northside. Defaults to the club’s published URL. |
| `RIVERSIDE_BASE_URL` | API | Riverside. Defaults to the club’s published URL. |
| `API_ORIGIN` | Vercel | Railway API origin. Used by the Next.js `/api` rewrite. |

## Scripts

From the repo root:

```bash
pnpm dev      # web and API
pnpm test     # Vitest across the workspace
pnpm build
pnpm lint
```

Database commands run in the API package:

```bash
pnpm --filter @annie/api db:generate   # write a Drizzle migration
pnpm --filter @annie/api db:migrate    # apply migrations
pnpm --filter @annie/api db:sync       # refresh clubs, courts, and reservation types
```
