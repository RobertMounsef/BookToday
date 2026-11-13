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
