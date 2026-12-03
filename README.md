# BookToday

BookToday is the company and the product. It is a hold-then-confirm appointment booking API for small multi-practitioner clinics.

Founders: Robert Mounsef and Noah Afriat.

Course: SOEN 387, Fall 2026, Concordia.

Stack: Node.js 20, TypeScript, Express, PostgreSQL 16, Docker Compose, OpenAPI 3.1, React (test page only).

Requests travel interface to domain to data. `src/interface` turns HTTP into a service call and the result back into HTTP. `src/domain` holds the rules and stable error codes and does not import Express. `src/data` holds SQL and repositories. The domain calls repository interfaces. Controllers map a domain code to an HTTP status. They do not choose a status by reading SQL text.

## Features

- `POST /v1/auth/token` issues a 30-minute HS256 token. There is no signup.
- Public discovery of practitioners and open times.
- Hold (`POST /v1/holds`), then confirm (`POST /v1/appointments`). `GET /v1/appointments` lists them. `POST /v1/appointments/{id}/reschedule` moves one.
- Holds, confirm, and reschedule require an Idempotency-Key. The same key and body replay. A missing key is 400 `invalid_request`. A reused key with a different body is 422.
- Confirm accepts an optional `preferredChannel` (`email` or `sms`; the default is email).
- `HOLDS_LOCKING=naive` shows the double-book race. `protected` locks the row so one hold wins.
- Patients read and cancel only their own appointments. Staff do that only inside their clinic. Anyone else gets 404.
- Cancel uses the appointment version. A stale version is 409.
- Staff can inspect failed deliveries at `GET /v1/notifications/failed` and `GET /v1/notifications/failed/{id}`.
- Holds are rate-limited per caller, and discovery is rate-limited per IP. Crossing the limit is 429 `rate_limited`.
- The demo clinic, users, and slots are seeded on startup. The seeded accounts are staff, Ada (patient), and Ben (patient).
- A plain React page in `web` exercises the API.

## Setup

Requires Node.js 20 or newer, npm, and Docker.

```bash
cp .env.example .env
npm install
```

On PowerShell:

```powershell
Copy-Item .env.example .env
npm install
```

`.env.example` is local development only. `JWT_SECRET` must be at least 32 characters. Postgres is published on host port **5433**.

## Run

```bash
docker compose up --build
```

Wait for `BookToday API listening on port 3000`. Startup waits for Postgres, runs pending migrations, then seeds the demo clinic. A second start does not duplicate that data. The same command starts the notification worker and a mock provider on port 4000. A booking response does not call the provider. `MOCK_DELAY_MS` delays the mock, and `MOCK_STATUS` makes it return that HTTP status. Set `PROVIDER_URL` to point the worker at a different provider without changing the booking transaction. `MOCK_STATUS=500` makes the mock fail. Five failures in a row open the worker's circuit breaker for 60 seconds. While it is open the worker does not call the provider, and a booking request still gets its normal response. Confirming an appointment also writes a reminder. It is due 24 hours before the visit. A reminder that is still unsent within one hour of the start is dropped, and cancelling the visit drops it too. Set `REMINDER_DEMO_DELAY_MS=5000` to send that reminder 5 seconds after booking. Set it to `0` to drop the reminder immediately. The reminder uses the same worker, timeout, and provider idempotency key.

`docker compose down` stops the stack and keeps the `booktoday-pg` volume. `docker compose down -v` deletes the volume.

Check liveness and readiness without a bearer token:

```bash
curl http://localhost:3000/healthz
curl http://localhost:3000/readyz
```

`/healthz` returns `200` when the Node process is up. `/readyz` returns `200` only when Postgres is reachable and every file in `migrations/` has been applied; otherwise it returns `503`.

The test page, from a second terminal:

```bash
npm install --prefix web
npm run dev --prefix web
```

Open http://localhost:5173. The page calls the API on port 3000.

Without Docker, after Postgres is already up and `DATABASE_URL` points at it:

```bash
npm run dev
```

That process also migrates and seeds.

## Tests, contract, migrations, seed, concurrency

```bash
npm test
npm run lint
npm run build
npm run lint:openapi
npm run migrate
```

`npm test` is Vitest. It needs Postgres running (`docker compose up`, with `DATABASE_URL` pointing at port 5433 as in `.env.example`). Some tests talk to the database. `npm run lint:openapi` checks `openapi.yaml`. `npm run migrate` runs `node-pg-migrate up` and applies the pending SQL files in `migrations/`. `docker compose up` and `npm run dev` already migrate on their own. The seed is not a separate command: those two call it after migrations. Demo passwords are in `.env.example`.

The concurrency script needs the API up and `DATABASE_URL` on port 5433. Raise `HOLD_RATE_LIMIT_PER_MIN` first, as `.env.example` says, and recreate the API container; otherwise many of the 50 calls will be 429:

```bash
npm run race:holds
```

`HOLDS_LOCKING` defaults to `protected`. For the unsafe race, set it and recreate the API container.

Bash:

```bash
HOLDS_LOCKING=naive docker compose up --build
```

PowerShell:

```powershell
$env:HOLDS_LOCKING='naive'; docker compose up --build
```

Put `protected` back the same way before the locked run. The restart proof is `npx tsx scripts/restart-demo.ts`, described in `docs/RESTART.md`. The demo walkthrough is `docs/DEMO.md`.

## Contract check

With the API already listening, Schemathesis calls the running service and compares it with `openapi.yaml`. Install it once with `python -m pip install schemathesis`, then:

```bash
npm run contract:schemathesis
```

A failure is a contract bug. Do not loosen `openapi.yaml` to hide it. Schemathesis still passes after the additive `preferredChannel` change (migration 007).

## Code freeze

The Dec 3, 2026 freeze checklist is `docs/FINAL_CHECKLIST.md`. The `final` tag marks the submission. `docs/AI_LOG.md` holds the AI log examples.
