# BookToday

BookToday is a hold-then-confirm appointment booking API for small multi-practitioner clinics.

Founders: Robert Mounsef and Noah Afriat.

Stack: Node.js 20, TypeScript, Express, PostgreSQL 16, Docker Compose, OpenAPI 3.1.

Course: SOEN 387, Fall 2026, Concordia.

Setup and run instructions will be added with the milestone demo docs.

## Run with Docker

Copy `.env.example` to `.env`. The database name, user, and password in that file are for local development only.

```bash
docker compose up --build
```

`docker compose down` stops the stack. The next `docker compose up` does not need extra cleanup. The named volume keeps the database data.
