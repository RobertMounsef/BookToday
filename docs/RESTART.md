# Restart durability

A booking is a row in Postgres. It is in the database volume, not in process memory. Docker Compose stores that database in the named volume `booktoday-pg`. Killing the API container and the database container removes the processes. The volume stays, so the next `docker compose up` opens the same database and the row is still there.

Run this from the BookToday folder after `docker compose up --build` has reached `BookToday API listening on port 3000`.

```bash
npx tsx scripts/restart-demo.ts
```

That script runs these commands, in order:

1. `POST /v1/auth/token`, then `POST /v1/holds`, to create one hold.
2. `docker compose exec -T db psql ... SELECT id, state FROM time_slots WHERE id = '<hold id>'`
3. `docker compose kill api db`
4. `docker compose up -d`
5. The same `SELECT` again, after the API answers.

Paste the output of that run below. Leave this section blank in git. The output has to come from the machine that ran the script.

## Output
