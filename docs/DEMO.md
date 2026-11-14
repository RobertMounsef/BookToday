# Monday demo, Nov 16, 2026

Slot: 3:20 to 3:35 PM ET. Aim to be demo-ready by Nov 12, even though the slot is Nov 16. No slides. This page is the walkthrough.

About five minutes of explanation, then the commands below.

## What to say first

BookToday lets a clinic hold a time, then confirm it. A patient only sees their own appointments. Staff only see their clinic. A missing or bad token is 401. Someone else's appointment is 404, so the id does not leak.

The dangerous version reads a slot and writes a hold without a row lock. Fifty callers can all get 201. The protected version locks the row. One caller gets 201 and the other forty-nine get 409.

The booking is a Postgres row in the `booktoday-pg` volume, not data kept in the API process. `docs/RESTART.md` is the kill-and-start proof if there is time.

## 1. Start the stack

From the BookToday folder, with `.env` copied from `.env.example`:

```bash
docker compose up --build
```

Wait for `BookToday API listening on port 3000`. That start runs migrations and the seed.

In a second terminal, install the page once, then start it:

```bash
npm install --prefix web
npm run dev --prefix web
```

Open http://localhost:5173.

## 2. One booking on the test page

Sign in as Ada. Choose Intake, then Nora Chen, then an open time. Click **Hold this time**, then **Confirm hold**. Click **Confirm hold** again. The second click reuses the same Idempotency-Key, so the page says the appointment was returned again and a second appointment is not created. Then cancel it.

## 3. Naive race

Stop the stack with Ctrl+C. Start the unsafe mode.

Bash:

```bash
HOLDS_LOCKING=naive docker compose up --build
```

PowerShell:

```powershell
$env:HOLDS_LOCKING='naive'; docker compose up --build
```

When the API is listening, in another terminal:

```bash
npm run race:holds
```

Many of the 50 calls come back 201. That is the race.

## 4. Protected result

Stop the stack. Start it in protected mode. `HOLDS_LOCKING` in `.env.example` is already `protected`.

Bash:

```bash
HOLDS_LOCKING=protected docker compose up --build
```

PowerShell:

```powershell
$env:HOLDS_LOCKING='protected'; docker compose up --build
```

Run the same script:

```bash
npm run race:holds
```

The protected result is one 201 and forty-nine 409s. One `held` row is left for that slot.

## 5. A 401

This request has no token. The body is valid, so the 401 is the auth check.

Bash:

```bash
curl -i -X POST http://localhost:3000/v1/holds \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-401" \
  -d '{"practitionerId":"30000000-0000-4000-8000-000000000001","serviceId":"20000000-0000-4000-8000-000000000001","startsAt":"2026-11-16T15:00:00.000Z"}'
```

PowerShell:

```powershell
curl.exe -i -X POST http://localhost:3000/v1/holds -H "Content-Type: application/json" -H "Idempotency-Key: demo-401" -d "{\"practitionerId\":\"30000000-0000-4000-8000-000000000001\",\"serviceId\":\"20000000-0000-4000-8000-000000000001\",\"startsAt\":\"2026-11-16T15:00:00.000Z\"}"
```

The status is 401 and the body is `application/problem+json`.

## 6. A 404 for someone else's appointment

Sign in as Ada on the test page and confirm a hold. Copy the appointment id from the page.

Log in as Ben and read Ada's id with his token.

Bash:

```bash
ADA=$(curl -s -X POST http://localhost:3000/v1/auth/token -H "Content-Type: application/json" -d '{"email":"ada.patient@booktoday.local","password":"demo-patient"}')
BEN=$(curl -s -X POST http://localhost:3000/v1/auth/token -H "Content-Type: application/json" -d '{"email":"ben.patient@booktoday.local","password":"demo-patient"}')
```

Use the appointment id from the page as `APPOINTMENT_ID`, and Ben's `accessToken`:

```bash
curl -i http://localhost:3000/v1/appointments/APPOINTMENT_ID -H "Authorization: Bearer BEN_TOKEN"
```

PowerShell: the same two POSTs, then:

```powershell
curl.exe -i http://localhost:3000/v1/appointments/APPOINTMENT_ID -H "Authorization: Bearer BEN_TOKEN"
```

Ben is a patient at the same clinic, and the appointment is Ada's. The status is 404 `not_found`, not 403.
