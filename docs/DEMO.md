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

## After the Nov 16 milestone

The steps above are the first demo. The work after that adds notifications, reschedule, health checks, rate limits, and correlation logs. Premade buttons live at http://localhost:5173/#checks. The commands below assume the stack is already up.

## 7. Liveness and readiness

No bearer token:

```bash
curl -i http://localhost:3000/healthz
curl -i http://localhost:3000/readyz
```

PowerShell:

```powershell
curl.exe -i http://localhost:3000/healthz
curl.exe -i http://localhost:3000/readyz
```

`/healthz` is 200 when the API process is up. `/readyz` is 200 only when Postgres is reachable and every migration has been applied.

## 8. Notification happy path

Confirm a booking on the test page (Ada → hold → confirm). The booking response does not wait on the provider. The worker delivers in the background.

```powershell
docker compose logs worker --tail 40
```

Look for `notification_sent` with the appointment id and a `correlationId`. The mock provider on port 4000 only logs that it is listening; it does not print each send. Use the worker logs as the proof.

## 9. Failed notifications and the circuit breaker

Restart with a failing mock:

```powershell
$env:MOCK_STATUS='500'; docker compose up --build -d
```

Confirm a booking again. Watch the worker:

```powershell
docker compose logs worker --tail 40 -f
```

You should see `notification_delivery_failed` with `outcome: retry`, then `provider_circuit_opened`, then `outcome: failed` after the last attempt. Booking responses still succeed while the provider is down.

Sign in as staff on http://localhost:5173 (`staff@booktoday.local` / `demo-staff`) and click **Refresh failed notifications**. Or call the API. PowerShell needs a JSON body file or `Invoke-RestMethod` so the login body is not broken by escaping:

```powershell
$tok = (Invoke-RestMethod http://localhost:3000/v1/auth/token -Method Post -ContentType application/json -Body '{"email":"staff@booktoday.local","password":"demo-staff"}').accessToken
curl.exe -i http://localhost:3000/v1/notifications/failed -H "Authorization: Bearer $tok"
```

Put the provider back:

```powershell
$env:MOCK_STATUS='200'; docker compose up --build -d
```

## 10. Fast reminder

Reminders are due 24 hours before the visit. For the demo, send one a few seconds after confirm:

```powershell
$env:REMINDER_DEMO_DELAY_MS='5000'; docker compose up --build -d
```

Confirm a booking, wait about five seconds, then check the worker for another `notification_sent` on the same appointment. Clear the override when done:

```powershell
$env:REMINDER_DEMO_DELAY_MS=''; docker compose up --build -d
```

## 11. Reschedule

On http://localhost:5173, sign in as Ada. Hold and confirm a time. Under **Reschedule**, pick a different open slot, then click **Reschedule appointment**. The page shows the new start time and a bumped version. Staff can still see the moved booking; Ben still cannot read Ada's id (404).

## 12. preferredChannel on confirm

Confirm still works with the old body. An optional `preferredChannel` of `email` or `sms` is stored and used for confirmation, reminder, and cancellation notifications. The test page defaults to email. The OpenAPI field is on the confirm request; clients that omit it keep working.

## 13. Rate limit (429)

Lower the hold limit and recreate:

```powershell
$env:HOLD_RATE_LIMIT_PER_MIN='2'; docker compose up --build -d
```

Create holds until a response is 429 with `code` `rate_limited`. Reset:

```powershell
$env:HOLD_RATE_LIMIT_PER_MIN=''; docker compose up --build -d
```

## 14. Correlation logs

After any authenticated request:

```powershell
docker compose logs api --tail 30
```

Each line is JSON. Matching `correlationId` values tie the HTTP request to worker delivery events for the same booking.

## 15. Automated checks (optional)

With Postgres on port 5433 and the API up:

```powershell
npm.cmd test
npm.cmd run contract:schemathesis
```

Schemathesis needs a one-time install: `python -m pip install schemathesis`.
