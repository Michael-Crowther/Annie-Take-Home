# Provider contract notes

Read-only probes run on 10 Dec 2026 against the live Northside and Riverside APIs. No members or bookings were created. The API key stays in `apps/api/.env` and is not recorded here.

Our key had no Northside bookings on the dates below. Riverside still returned other people' reservations, so its schedule is the full court day, not a private list of our own bookings.

## Northside Racquet Club

Base URL: `https://club-a-production.up.railway.app`

Authentication header: `Authorization: Bearer <key>`

| Call | Result |
| --- | --- |
| `GET /courts` | 200. Four dedicated courts: `A-T1`, `A-T2` (tennis) and `A-P1`, `A-P2` (pickleball). |
| `GET /reservation-types` | 200. `tennis` is 60 minutes. `pickleball` is 45 minutes. The type id is the sport name, discovered from this endpoint. |
| `GET /availability?date=&typeId=` | 200. Each slot is `{ courtId, start, end }` with UTC `Z` timestamps. Slots that have already started are omitted. |
| `GET /bookings?date=2026-12-15` | 200 and an empty list for this key. |
| `GET /availability` with no date | 400 `invalid_date`. Body is `{ error: { code, message } }`. |
| `GET /members` with no phone or last name | 400 `search_too_broad`. Search requires phone or last name. |
| `GET /courts` with no key | 401 `unauthorized`. |

A date must be from 7 days ago through 90 days ahead. `2027-03-10` succeeded. `2027-03-11` returned 400 `date_out_of_range`.

## Riverside Sports Center

Base URL: `https://club-b-production.up.railway.app`

Authentication header: `X-Api-Key: <key>`

| Call | Result |
| --- | --- |
| `GET /v1/facility` | 200. Timezone `America/Denver`. Three hard courts. Every court has lines `tennis` and `pickleball`. |
| `GET /v1/activities` | 200. `TN` tennis, 60 minutes. `PB` pickleball, 45 minutes. `PB90` pickleball, 90 minutes. |
| `GET /v1/schedule?date=` | 200. Reservations for every court, including ones this key did not create. |
| `GET /v1/members?page=1&pageSize=3` | 200. `hasMore` is true. `memberNumber` is an integer. Phones are stored as `000-000-0000`. |
| `GET /v1/schedule` with no date | 400 `invalid_date`. Body is `{ status: "error", reason, detail }`. |
| `GET /v1/members/999999999` | 404 `not_found`. |
| `GET /v1/facility` with no key | 401 `unauthorized`. |

Opening hours use lowercase weekday keys. Monday through Friday are `07:00`–`22:00`. Saturday and Sunday are `08:00`–`20:00`.

Schedule rows contain `reservationId`, `courtNumber`, `activity`, `start`, `length`, and `status`. They do not contain `memberNumber`. Status values seen were `booked` and `cancelled`. Every sampled row's `length` matched its activity: `TN` 60, `PB` 45, `PB90` 90.

`start` is a facility-local time with a numeric UTC offset, for example `2026-12-10T07:15:00-07:00`. Member `createdAt` values in summer use `-06:00`, so the offset follows daylight saving. Sending a `Z` instant on create was not tested, because this pass did not create reservations.

The same 7-day-back and 90-day-ahead window applies. Out of range returns 400 `date_out_of_range`.

Sampled schedule sizes, all including reservations this key did not make:

| Date | Reservations | Booked | Cancelled |
| --- | --- | --- | --- |
| 2026-12-10 | 26 | 24 | 2 |
| 2026-12-12 | 20 | 18 | 2 |
| 2026-12-15 | 23 | 22 | 1 |
| 2026-12-19 | 14 | 13 | 1 |

## What this changes

Riverside availability can be calculated. The schedule shows the whole day's reservations, and a `cancelled` row is present alongside `booked` rows. Anything other than `cancelled` still blocks that physical court for both sports.

A lost Riverside create still cannot be tied back to us. The schedule has no member number, and there is no get-by-id. That attempt stays `unknown` and is not retried at the other club.

Pickleball is two products at Riverside and one at Northside. A 45-minute slot and a 90-minute slot that share a start stay on separate rows. The adapter must not pick `PB` and drop `PB90`.

No court-conflict status was observed. Riverside 400 reasons seen here are `invalid_date` and `date_out_of_range`. Those stay validation errors. Automatic fallback remains limited to Northside's documented slot conflict until a real Riverside conflict is captured during booking tests.

Hour-map keys, court lines, and activity codes above are safe to code against. They came from the live payloads, not from guesses.
