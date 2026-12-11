# Court Scheduler — Implementation Plan

Status: Phases 0–9 are done. Adapters live in `apps/api/src/adapters`. Riverside availability is calculated from the full-day schedule. A lost Riverside create still cannot be attributed. The schema is in `apps/api/src/db`, migrated on local databases `court_scheduler` and `court_scheduler_test`. Configuration sync loaded both clubs. Guest sessions are `POST /api/session` and `GET /api/session`. Member resolution reuses one phone-and-name match, creates when the phone is absent, and stops when the directory is ambiguous or stale. `GET /api/configuration` and `GET /api/availability` return one Denver date list for a sport. `POST /api/bookings` requires a session, commits the booking before calling a club, chooses the least-loaded court, retries only a documented slot conflict, and leaves a lost response as `unknown`. `GET /api/bookings` and `GET /api/bookings/:id` return only that session's rows. `POST /api/bookings/:id/cancel` marks `cancelled` only after the club confirms, leaves a timeout as `unknown`, and keeps a Riverside 403 on `confirmed`. An unknown Riverside booking stays unknown. The web app is a same-origin Court time flow: a Denver day list, a booking sheet, confirmation that names the club and court, and my bookings with a cancel question. Phase 10 is next.

The current Turborepo is the base: Next.js, Hono, TypeScript, Tailwind, and the shared UI package.

Both live OpenAPI documents were read on 10 Dec 2026:

- Northside: `https://club-a-production.up.railway.app/openapi.yaml`
- Riverside: `https://club-b-production.up.railway.app/openapi.yaml`

The published base URLs override the placeholder servers in those documents. The specs disagree with the engineering brief in ways that change member matching, Riverside booking fallback, and whether Riverside availability is computable.

Start with Phase 1 after the decisions below are approved. That phase needs no API key.

## Decisions to confirm

1. **Hono routes plus a shared Zod package.** The product contract is a small set of domain operations with cookie sessions and explicit error categories. A `packages/domain` package imported by both apps gives end-to-end types without making the transport part of the domain.

2. **Riverside's directory gets its own table.** `people` contains only people who book through this app. Syncing every Riverside member into `people` would invent an identity for strangers. A `club_members` cache is the search index. `external_memberships` records a verified link from one of our people to a club member id.

3. **Time math uses Temporal.** Both clubs operate on America/Denver calendar dates. Northside returns UTC instants. Riverside's examples use a local offset. `@js-temporal/polyfill` makes the daylight-saving tests honest.

4. **Court choice is least-loaded, then stable.** Among still-eligible options for the same start and end, pick the club with fewer locally confirmed overlapping bookings. Tie-break `northside`, then `riverside`, then court id. Automatic retry happens only for a documented slot conflict. For Northside that is HTTP 409 with `error.code === "slot_unavailable"`. Riverside 400 and 422 stay validation failures until a live probe shows a real conflict reason.

5. **A lost provider response stops the workflow.** The booking becomes `unknown`. It is not sent to the other club. Local idempotency covers duplicate clicks. It does not make the provider exactly-once.

## What the specs change

Northside matches the brief closely.

- Reservation types, courts, and availability are discovered rather than hardcoded.
- Search filters are AND. At least `phone` or `lastName` is required, so a search that also sends `firstName` can hide a real member.
- Duplicate creates return 409 with `error.memberId`.
- Cancel is idempotent: deleting an already cancelled booking returns 204.
- `GET /bookings/{bookingId}` exists and is the reconciliation tool the brief's endpoint table omitted.
- Slots that have already started are omitted. Dates only go 90 days out.
- Member and booking ids are strings.
- Phone on create is a 10-digit US number. The stored value is E.164.
- Error bodies are `{ error: { code, message, memberId? } }`.

Riverside is the risk.

- `GET /v1/schedule` is described as every reservation on every court. The API intro also says reservations are visible only to our key. If the schedule is key-scoped, other members' games are invisible and a calculated open slot can double-book.
- Schedule rows omit `memberNumber`, so a lost create cannot be confidently matched to us from the schedule alone. There is no get-by-id.
- 422 means the length does not match the activity. 400 is a generic invalid request (`outside_hours` is the sample reason). No court-conflict status is documented.
- Activities have `code` and `label`, not a sport. Court `lines` are free-form strings. Opening-hour keys are an unspecified map.
- Example starts are local times with an offset (`2026-12-15T09:15:00-07:00`). Sending a `Z` instant is an assumption until we try it.
- Member numbers and reservation ids are integers. Phones are stored as entered at the desk.
- Active status is `booked`, not `confirmed`. Anything other than `cancelled` blocks the court.
- Error bodies are `{ status: "error", reason, detail }`.

Those live questions are Phase 0. Phase 1 can proceed with fixtures shaped like the spec while that probe is outstanding.

## Architecture

```text
apps/web
  Next.js booking UI
  browser calls same-origin /api
        |
        | Next rewrite
        v
apps/api
  Hono
  session middleware
  availability / member / booking / cancellation services
  NorthsideAdapter | RiversideAdapter
        |
        v
packages/domain
  types, Zod, phone, overlap, slot generation, dedup, selection policy
        |
        v
PostgreSQL
  configuration, people, club directory, bookings, attempts, idempotency, sessions
```

The frontend receives `AvailableSlot` values. A visible time keeps every physical option in `options`. Grouping compares the UTC instant and duration, so a 60-minute 10:00 and a 45-minute 10:00 stay separate. Adapters own authentication, HTTP, response parsing, and error translation. Services own orchestration. Pure functions own the math.

For two clubs, both calls run together with `Promise.allSettled` and a per-club timeout. One failure returns the other club's slots plus an `incomplete` entry. Both failures are an error, never an empty day. Slot results are not cached. Confirmed bookings are stored because "my bookings" has to survive a provider outage. Availability remains the provider's.

Adding a third club later means a new adapter and a registry entry. The dedup, selection policy, and booking state machine stay. A pool of 50 would add a concurrency limit and a per-provider timeout around that same registry. Circuit breakers, slot caches, and background reconciliation are extension points, not part of this build.

Production browser traffic goes to Next, and Next rewrites `/api` to the Railway service. That keeps the session cookie first-party. Locally, `localhost:3000` and `localhost:8080` are already the same site. The API key lives in `COURT_API_KEY` on the API only.

Suggested adapter surface:

```ts
interface ClubAdapter {
  getConfiguration(): Promise<ClubConfiguration>;
  getAvailability(date: string, sport: Sport): Promise<AvailableSlot[]>;
  findMember(input: MemberLookup): Promise<MemberMatch>;
  getMember(externalId: string): Promise<ExternalMember>;
  createMember(input: CreateMemberInput): Promise<ExternalMember>;
  createBooking(input: CreateBookingInput): Promise<ExternalBooking>;
  cancelBooking(externalId: string): Promise<void>;
}
```

`getAvailability` on Riverside may also need the day's schedule and facility hours internally. Those provider concepts stay inside the adapter. The shared domain model does not grow a Riverside hours map or a Northside `typeId` field.

### Domain rules that are fixed before coding

- Phone numbers normalize to E.164. A match requires that phone plus a case-insensitive full name. Same name and a different phone is not a match.
- Overlap is half-open: `[start, end)`. Touching at a boundary is allowed.
- Riverside candidate starts fall on 15-minute local boundaries, use the activity's configured duration, and must fit inside that day's opening hours.
- A Riverside reservation blocks every sport on that physical court.
- Grouping key is sport + start instant + end instant.
- Booking states are `pending`, `booking`, `confirmed`, `failed`, `unknown`, `cancelling`, and `cancelled`. Rows are never deleted.
- The database transaction commits before any provider HTTP call.

## Phase 0 — Contract probes

**Goal.** Answer the questions the OpenAPI documents leave open, with read-only calls.

**Scope.** A short `docs/provider-contracts.md` and a throwaway script. No schema and no UI.

**Tasks.**

- Call Northside `GET /courts`, `/reservation-types`, and `/availability` for tennis and pickleball.
- Call Riverside `GET /v1/facility`, `/v1/activities`, and `/v1/schedule`.
- Record hour-map keys, activity codes, court line strings, timestamp formats, and whether the schedule contains reservations we did not create.
- Record one Northside and one Riverside error body.
- Do not create members or bookings in this phase.

**Files.** `docs/provider-contracts.md`, `apps/api/scripts/probe-providers.ts`.

**Decisions.** If the Riverside schedule is key-scoped, availability for that club cannot be offered until the provider changes. The UI would show Northside only and mark Riverside incomplete, with that limitation written in the README.

**Depends on.** The shared API key.

**Acceptance.** The doc states the observed activity-to-sport mapping, hour keys, schedule visibility, and sample error bodies.

**Tests.** None. The output is evidence. Later adapter tests use fixtures copied from it.

**Edge cases.** A 401 means the key or header is wrong. An empty schedule does not prove the endpoint is global.

## Phase 1 — Pure domain and slot math

**Goal.** Make "one shared time appears once" true and testable with no network.

**Scope.** Types, Zod schemas, phone normalization, half-open overlap, Riverside candidate generation, and cross-club grouping.

**Tasks.**

- Define `Sport`, `ClubId`, `ClubConfiguration`, `AvailableSlot`, `BookingError`, and the result types for member matching.
- Normalize US phones to E.164. Reject anything that is not a 10-digit number or an 11-digit number starting with 1.
- Generate Riverside starts on 15-minute local boundaries. A candidate must start at or after open, end at or before close, and use the activity's configured duration.
- Ignore `cancelled` reservations. Every other status blocks that physical court for every sport.
- Group by sport, start instant, and end instant. Preserve every option. Sort by start, then end.
- Represent each club result as success or failure so the merge can tell "no courts" from "the call failed."

**Files.** `packages/domain/src/*`, `packages/domain/package.json`, `packages/domain/vitest.config.ts`.

**Decisions.** The calculator receives facility hours and the activity duration as arguments. It does not fetch them. Northside's timezone is the documented `America/Denver` constant because that API never returns a timezone. Riverside's timezone comes from the facility payload once the adapter exists.

**Depends on.** Nothing.

**Acceptance.**

- Identical 10:00–11:00 slots from both clubs collapse to one slot with two options.
- A 45-minute and a 60-minute slot that share a start remain two rows.
- A Riverside tennis booking blocks pickleball on that court.
- A reservation ending at 10:00 leaves 10:00 bookable.

**Tests.** Vitest table tests for back-to-back intervals, partial overlap, multiple courts, open and close boundaries, 15-minute alignment, a skipped spring-forward time, an ambiguous fall-back time, past slots on today, one provider failure, and both providers failing.

**Edge cases.** Close minus duration lands off a 15-minute grid. A slot that started one minute ago is excluded. An unknown Riverside status blocks the court.

## Phase 2 — Provider adapters

**Goal.** Hide both HTTP contracts behind one adapter interface.

**Scope.** Fetch, auth headers, Zod parsing, timeouts, and error translation. Live calls stay behind an env flag.

**Tasks.**

- `NorthsideAdapter`: bearer auth, courts, reservation types, availability, member search, member get/create, booking create, booking get, cancel.
- `RiversideAdapter`: `X-Api-Key`, facility, activities, schedule, paginated members, `updatedSince`, member get/create, reservation create, cancel.
- Map Northside `error.code` and Riverside `reason` into `BookingError`.
- Format Riverside starts as Denver local time with a numeric offset after the Phase 0 result. Until that probe, the adapter test fixture uses the spec's offset example.
- Stringify Riverside integer ids at the boundary. The domain uses strings.

**Files.** `apps/api/src/adapters/club-adapter.ts`, `northside.ts`, `riverside.ts`, `errors.ts`, `apps/api/src/adapters/*.test.ts`.

**Decisions.** Adapter `getAvailability` for Riverside calls the pure calculator. Northside passes through `/availability` for the discovered type id of that sport. If a sport has more than one activity, each duration is returned as its own slot. The code will not pick a duration silently.

**Depends on.** Phase 1. Sign-off waits on Phase 0 for the activity, hours, and schedule-scope mappings.

**Acceptance.**

- Mocked responses produce domain objects.
- A Northside 409 `member_exists` returns the existing member id.
- A Northside 409 `slot_unavailable` is `SLOT_UNAVAILABLE`.
- Riverside 422 is `INVALID_REQUEST`.
- A timeout is `PROVIDER_UNAVAILABLE`.

**Tests.** Header assertions, schema rejection, duplicate-member 409, slot 409, cancel 204 and 200, Riverside pagination `hasMore`, cancelled rows ignored by the adapter's availability method, and a 500 that does not become an empty slot list.

**Edge cases.** Northside type ids might not be the strings `tennis` and `pickleball`. Search with no `phone` and no `lastName` is a 400 we should not send. Cancel of an unknown Northside booking is 404.

## Phase 3 — Database and configuration

**Goal.** Persist our own booking history and a reloadable copy of courts and reservation types.

**Scope.** Drizzle, migrations, and an upsert from the adapters. Availability is still not stored.

**Tasks.**

- Add the brief's tables, plus `club_members` for the Riverside directory.
- Store external ids as text.
- Unique `(club_id, external_member_id)` on memberships and on `club_members`.
- Index `people.normalized_phone`, `bookings.session_id`, and `bookings.external_booking_id`.
- Upsert clubs, courts, court sports, and reservation types from `getConfiguration`.
- Seed only the two club ids, display names, and provider base URLs.

**Tables.**

- `clubs`, `courts`, `court_sports`, `reservation_types`
- `people`, `external_memberships`, `club_members`, `member_sync_state`
- `bookings`, `booking_attempts`, `idempotency_keys`
- `user_sessions`

**Files.** `apps/api/src/db/schema.ts`, `apps/api/src/db/client.ts`, `apps/api/drizzle.config.ts`, `apps/api/src/db/migrations/*`, `apps/api/src/services/configuration-sync.ts`.

**Decisions.** Bookings reference local court and reservation-type rows so a later name change does not erase history. Those rows are a cache. A missing court on sync is disabled, not deleted, if a booking points at it.

**Depends on.** Phases 1 and 2.

**Acceptance.** `pnpm --filter @annie/api db:migrate` on an empty database, then a sync, reproduces both clubs' courts and types. A second sync does not duplicate them.

**Tests.** Migration plus upsert integration test against a local Postgres, or Testcontainers if Docker is available. If Docker is not available, the integration test uses a documented `DATABASE_URL` and is skipped in unit runs.

**Edge cases.** A provider omits a court that already has bookings. A reservation type changes duration. Sync fails halfway through one club and leaves the other club's rows intact.

## Phase 4 — Guest sessions

**Goal.** Tie later reads and cancellations to the browser that created the booking.

**Scope.** Session issue and validation. No accounts.

**Tasks.**

- `POST /api/session` creates a 32-byte token, stores its SHA-256, and sets an `HttpOnly` cookie.
- `GET /api/session` reports whether the cookie is valid.
- Middleware hashes the cookie and loads the session. Expired or unknown tokens are anonymous.
- Default lifetime is 30 days.
- `GET /api/bookings` without a session returns 401.

**Files.** `apps/api/src/auth/session.ts`, `apps/api/src/routes/session.ts`, `apps/api/src/db/schema.ts`.

**Decisions.** The raw token is never stored or logged. A phone number does not authenticate anyone. Booking ownership is `session_id`, checked on the server.

**Depends on.** Phase 3.

**Acceptance.** A new session round-trips through the cookie. A tampered cookie is anonymous. An expired row is anonymous.

**Tests.** Create, reuse, tamper, and expiry.

**Edge cases.** Missing cookie, reused token after logout is not in scope because there is no logout requirement. Expiry is based on `expires_at`, not on a sliding clock, unless we explicitly choose sliding expiry during implementation. Default is a fixed 30 days from creation.

## Phase 5 — Member identity

**Goal.** Reuse a club member when we are sure, create one when we are sure nobody matches, and stop when we are not sure.

**Scope.** Northside live search and Riverside local directory. No booking yet.

**Tasks.**

- Northside: search by phone alone. One row whose name matches case-insensitively is a verified match. Zero rows leads to create. A 409 follows `error.memberId`, then `GET /members/{id}`.
- Two phone hits, or one phone hit with a different name, is ambiguous. Stop.
- Riverside: page until `hasMore` is false, upsert `club_members`, and move `member_sync_state.last_successful_sync_at` only after the last page. Incremental sync uses `updatedSince` with a one-minute overlap.
- Before a Riverside create, refuse if the last successful sync is older than 15 minutes, run a sync, then search the local table.
- A caller-supplied member id must include `clubId`. Load that member from the provider and link them only when the returned phone or, if the phone is empty, the full name matches the form. Use the id only when the selected club is that club.

**Files.** `apps/api/src/services/members.ts`, `apps/api/src/services/riverside-sync.ts`, `apps/api/tests/members.test.ts`.

**Decisions.** Riverside has no documented duplicate protection, so a stale directory blocks create instead of risking a second member. The 15-minute freshness window is a product choice and can be tightened after the probe.

**Depends on.** Phases 2 and 3.

**Acceptance.** These outcomes are explicit return values: verified, not found, ambiguous, created, duplicate-409 reused, and stale directory.

**Tests.** AND-search fixture where adding `firstName` would have hidden the member. Pagination. A failed mid-sync that does not advance the watermark. An incremental update. A supplied id whose phone disagrees with the form. One person linked to both clubs.

**Edge cases.** Northside search cap of 20. Phone formatting differences. Riverside phone stored as `(303) 555-0142`. Two directory rows with the same normalized phone and the same name but different member numbers stay ambiguous.

## Phase 6 — Availability API

**Goal.** One list for a date and a sport, with honest failure.

**Scope.** `GET /api/configuration` and `GET /api/availability?date=&sport=`.

**Tasks.**

- Validate the date as a Denver calendar date inside the 90-day window, and the sport as `tennis` or `pickleball`.
- Query both adapters together.
- Merge with the Phase 1 function.
- Return `{ date, sport, timezone, slots, incomplete }`.
- If both clubs fail, respond 503.

**Files.** `apps/api/src/services/availability.ts`, `apps/api/src/routes/availability.ts`, `apps/api/src/routes/configuration.ts`.

**Decisions.** Configuration for the UI is club display names, sports, and the bookable date range. It does not include court inventory. The member never chooses a court.

**Depends on.** Phases 1 and 2. The database is unnecessary for this response.

**Acceptance.**

- Two clubs with the same interval produce one slot and two options.
- One failed club still returns the other's slots and names the failure in `incomplete`.
- Both failing does not return `slots: []` with HTTP 200.

**Tests.** Service tests with fake adapters for the availability cases in the brief. Route test for a bad date and a bad sport.

**Edge cases.** Today in Denver when UTC is already the next day. A club that returns slots for the wrong sport. Duplicate options for the same court.

## Phase 7 — Booking orchestration

**Goal.** Book a time without asking the member to pick a club, and record what happened when the provider is ambiguous.

**Scope.** `POST /api/bookings`, selection policy, member resolution, idempotency, attempt history.

**Tasks.**

- Require a session. Validate name, phone, slot start/end, sport, and the optional member id plus club.
- Insert the idempotency row and a `pending` booking, then commit, before any provider call.
- Re-read availability for the selected option when the adapter can do it cheaply. Northside can. Riverside can recompute the day.
- Resolve the member at the chosen club, move to `booking`, and submit.
- On Northside `slot_unavailable`, write a `booking_attempt`, choose the next option, and try once more per remaining option.
- On timeout or a response we cannot parse after the request was sent, set `unknown` and return that state.
- On a local write failure after the provider succeeded, set `unknown` and keep the external id if we received it.
- Same idempotency key and same body returns the stored result. The same key and a different body returns 409.

**Files.** `apps/api/src/services/booking.ts`, `apps/api/src/services/selection-policy.ts`, `apps/api/src/routes/bookings.ts`.

**Decisions.** The database transaction closes before HTTP. Neither spec documents a provider idempotency key, so we do not invent one. A correlation id goes on every log line for the request. Logs include club, court, outcome, and error category. They omit the API key, cookie, and phone.

**Depends on.** Phases 3 through 6.

**Acceptance.**

- A successful booking returns club name, court name, sport, and the UTC interval.
- A Northside conflict followed by a Riverside success returns Riverside and keeps both attempts.
- Two clubs rejecting a documented conflict returns `SLOT_UNAVAILABLE`.
- A timeout does not create a second reservation.

**Tests.** Each success path, first-club conflict then success, all options exhausted, invalid body, 401 from a provider, timeout, lost response, database failure after success, duplicate submit, mismatched idempotency payload, and two in-process callers racing the same option.

**Edge cases.** The availability list changed between the click and the POST. The supplied member id belongs to the club we did not select. The policy's first choice disappears on recheck. Riverside returns 400 `outside_hours`, which must not trigger fallback.

## Phase 8 — Cancellation and booking history

**Goal.** The same session can see and cancel only its own bookings.

**Scope.** `GET /api/bookings`, `GET /api/bookings/:id`, `POST /api/bookings/:id/cancel`.

**Tasks.**

- List upcoming and past rows for the session, with club and court names.
- Set `cancelling`, call the adapter, then set `cancelled` only after Northside 204 or a Riverside body with `status: cancelled`.
- A timeout becomes `unknown` and stays visible as needing attention.
- Keep the row and the attempt history.

**Files.** `apps/api/src/services/cancellation.ts`, extensions to `routes/bookings.ts`.

**Decisions.** Northside's idempotent 204 is success even if we already marked it cancelled locally. Riverside 403 is a hard failure and does not change a `confirmed` row to `cancelled`. `unknown` and `cancelling` are not cancellable again until a reconcile read. Northside reconcile uses `GET /bookings/{id}`. Riverside reconcile uses that day's schedule only when Phase 0 showed we can identify our reservation. Otherwise it stays `unknown`.

**Depends on.** Phases 4 and 7.

**Acceptance.** Another session's booking id returns 404. A confirmed booking cancels at the provider and locally. A cancel timeout is not reported as cancelled.

**Tests.** Ownership, already cancelled, Northside 204, Riverside 200, Riverside 403, and timeout.

**Edge cases.** Cancel during `booking` or `pending`. Double-click cancel. Provider says 404 because the id was never theirs.

## Phase 9 — Booking UI

**Goal.** A member can pick a sport and a date, see each playable interval once, book it, and later cancel it.

**Scope.** The three screens in the brief. The browser talks to same-origin `/api`.

**Tasks.**

- Sport control, Denver date control limited to 90 days, and a single list of times with duration.
- Loading, empty, and partial-failure states. Partial failure still shows the slots we have and says which club could not be checked.
- Booking sheet: first name, last name, phone, optional member id, and the club that issued that id. The club control is labeled as the issuer of the id.
- Success states the club and court for the first time.
- My bookings splits upcoming and past, and asks before cancel.
- A short activity line uses the attempt history: "Northside was taken, so this was booked at Riverside." It does not show HTTP codes.

**Files.** `apps/web/src/app/page.tsx`, `apps/web/src/app/bookings/page.tsx`, `apps/web/src/components/*`, `apps/web/next.config.mjs` rewrite, form dependencies added back to `apps/web/package.json`.

**Decisions.** TanStack Query holds server state. React Hook Form and the shared Zod schemas validate the sheet. Visual design uses the existing shadcn package: restrained club colors, strong time typography, and no dashboard chrome. Court inventory stays off the screen until confirmation.

**Depends on.** Phases 6, 7, and 8.

**Acceptance.** Tennis and pickleball can each be booked and cancelled in a desktop and a mobile viewport. A duplicated time from the fixture API renders once. The form cannot be submitted without a name and a valid US phone.

**Tests.** Component tests for deduped rendering, empty, partial failure, and confirmation copy. Playwright comes in Phase 10.

**Edge cases.** The slot disappears between render and submit. `unknown` booking copy. An ambiguous member message that tells the person what to correct. Session cookie missing after a reload.

## Phase 10 — Proof, docs, and deployment

**Goal.** A reviewer can run the tests, read why the system is shaped this way, and use a deployed build.

**Scope.** Playwright, opt-in live tests, README, and deploy configs.

**Tasks.**

- Playwright: select tennis, book, see the club, open my bookings, cancel. Repeat for pickleball.
- Live adapter tests gated by `RUN_LIVE_PROVIDER_TESTS=1`.
- README covering setup, env vars, migrations, architecture, provider differences, identity resolution, failure handling, and the test plan.
- Vercel for the web app, Railway for the API, Neon or Railway Postgres. The rewrite target is the Railway URL.

**Files.** `apps/web/playwright.config.ts`, `apps/web/e2e/*`, `README.md`, `.env.example`, Railway and Vercel config.

**Depends on.** Phase 9, plus Phase 0 evidence in the README.

**Acceptance.** The deployed site completes the tennis path. The README lists every env var and tells a reviewer how to migrate an empty database.

**Tests.** The e2e path above, run against the local stack with recorded provider fixtures so CI does not depend on the clubs. One manual live pass against the deployed URLs.

**Edge cases.** Cross-origin cookie dropped because the rewrite was bypassed. A live club 409 during the walkthrough. A migration applied twice.

## Environment variables

| Name | Where | Purpose |
| --- | --- | --- |
| `COURT_API_KEY` | API only | Shared key for both clubs. Never `NEXT_PUBLIC_`. |
| `NORTHSIDE_BASE_URL` | API | Defaults to the Northside Railway URL. |
| `RIVERSIDE_BASE_URL` | API | Defaults to the Riverside Railway URL. |
| `DATABASE_URL` | API | Postgres connection string. |
| `RUN_LIVE_PROVIDER_TESTS` | Test only | Set to `1` to hit the real clubs. |

## Out of scope

Payments, admin, notifications, account registration, Redis, queues, and a distributed lock. Two concurrent bookings for the last court are allowed to race. The provider's conflict response decides the loser.

## First step

Phase 1 is the first implementation. It is the rule the product is graded on, it has no external dependencies, and Phases 2, 6, and 7 all call it.

Before any code:

1. Approve the five decisions at the top, or mark the ones to change.
2. Share the API key when Phase 0 should run. The Riverside adapter is not signed off until the schedule-visibility probe is answered.
