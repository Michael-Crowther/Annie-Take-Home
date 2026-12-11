# Routes

File-based App Router in `apps/web`. There is no router config file.

| URL | File | Layout | What it renders |
| --- | --- | --- | --- |
| `/` | `apps/web/src/app/page.tsx` | `apps/web/src/app/layout.tsx` | Placeholder: “Turborepo / Take-home shell / Next.js, TypeScript, and Hono.” This route becomes the court finder. |
| `/bookings` | not created yet | root layout | My bookings. Upcoming, past, unknown, and cancel confirmation. |

`next.config.mjs` only transpiles `@annie/ui`. A same-origin `/api` rewrite is part of the booking UI and is not in the config yet.

The API already serves `GET /api/configuration`, `GET /api/availability`, `POST /api/session`, `POST /api/bookings`, `GET /api/bookings`, `GET /api/bookings/:id`, and `POST /api/bookings/:id/cancel`.
