# BookToday

BookToday is a hold-then-confirm appointment booking API for small multi-practitioner clinics.

Founders: Robert Mounsef and Noah Afriat.

Stack: Node.js 20, TypeScript, Express, PostgreSQL 16, Docker Compose, OpenAPI 3.1.

Requests travel interface to domain to data. `src/interface` turns HTTP into a service call and the result back into HTTP. `src/domain` holds the rules and stable error codes and does not import Express. `src/data` holds SQL and repositories. The domain calls repository interfaces. Controllers map a domain code to an HTTP status. They do not choose a status by reading SQL text.

Course: SOEN 387, Fall 2026, Concordia.

Setup and run instructions will be added with the milestone demo docs.

## Run with Docker

Copy `.env.example` to `.env`. The database name, user, and password in that file are for local development only.

```bash
docker compose up --build
```

`docker compose down` stops the stack. The next `docker compose up` does not need extra cleanup. The named volume keeps the database data.

## Show the hold race

`HOLDS_LOCKING=naive` is demo-only and unsafe. Either founder can run this from the repo root after copying `.env.example` to `.env`:

```bash
HOLDS_LOCKING=naive docker compose up --build
npm run race:holds
```

On PowerShell, set the flag with `$env:HOLDS_LOCKING='naive'; docker compose up --build`.

The script sends 50 holds at one open slot. If the API is down it exits with an error and does not count that failure as 409. The naive run's output is in `scripts/race-naive.txt`.

The default path locks the slot row. A run of the same command with `HOLDS_LOCKING` unset is in `scripts/race-protected.txt`: one 201, forty-nine 409s, and one held row.
