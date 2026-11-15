# Demo lines

Ctrl+click a link to open that line.

## Sign in

- [Missing or bad token is 401](/src/interface/requireActor.ts#L12)
- [401 in the status table](/src/interface/problem.ts#L13)
- [Token lasts 30 minutes](/src/domain/tokens.ts#L10)
- [Login returns the token](/src/domain/auth.ts#L47)

## Hold

- [Hold this time on the page](/web/src/App.tsx#L133)
- [POST /v1/holds](/src/interface/app.ts#L82)
- [Handler: first success is 201](/src/interface/holdsController.ts#L24-L33)
- [Hold lasts 10 minutes](/src/domain/naiveHolds.ts#L11)
- [Patient id comes from the token, naive path](/src/domain/naiveHolds.ts#L141)
- [Patient id comes from the token, protected path](/src/domain/protectedHolds.ts#L163)

## Hold again

- [Page reuses one Idempotency-Key](/web/src/submitKey.ts#L1-L7)
- [Same key and body is 200](/src/interface/holdsController.ts#L33)
- [Stored response is compared](/src/domain/protectedHolds.ts#L143-L148)
- [Hash of the body](/src/domain/requestHash.ts#L5)
- [Same key, different body is 422](/src/domain/protectedHolds.ts#L185-L188)

## Confirm

- [Confirm hold on the page](/web/src/App.tsx#L164)
- [POST /v1/appointments](/src/interface/app.ts#L84-L87)
- [Lock the hold, check Ada owns it, insert the appointment, mark the slot booked](/src/domain/appointments.ts#L111-L167)
- [Confirming again is 200](/src/interface/appointmentsController.ts#L26-L28)

## Staff can see it, Ben cannot

- [Who is allowed. Anyone else is 404, not 403](/src/domain/appointments.ts#L75-L78)
- [Staff list keeps only rows that person can see](/src/domain/appointments.ts#L237-L239)
- [Ben's read of Ada's appointment](/src/domain/appointments.ts#L242-L248)

## Cancel

- [Cancel checks the actor, then the version](/src/domain/appointments.ts#L251-L266)
- [SQL updates only when the version matches](/src/data/pgAppointmentRepository.ts#L6-L10)
- [The slot is opened again](/src/data/pgAppointmentRepository.ts#L88-L96)

## The race

- [Naive mode is chosen here](/src/domain/holds.ts#L37-L47)
- [HOLDS_LOCKING=naive is the only unsafe value](/src/config.ts#L39-L46)
- [Compose sends that value into the API. Default is protected](/docker-compose.yml#L30)
- [The one-second wait that makes the race visible](/src/domain/naiveHolds.ts#L59-L63)
- [Read, wait, then write with no lock](/src/domain/naiveHolds.ts#L128-L144)
- [Plain UPDATE. No SELECT FOR UPDATE](/src/data/pgNaiveHoldRepository.ts#L84-L99)

## The lock

- [Decide the slot is free only after the lock returns](/src/domain/protectedHolds.ts#L142-L159)
- [SELECT … FOR UPDATE](/src/data/pgNaiveHoldRepository.ts#L194-L201)
- [The other callers get 409](/src/domain/protectedHolds.ts#L191-L195)
- [Booked times cannot overlap in the database](/migrations/002_versions_exclusion_idempotency.sql#L18-L24)

## The 50 requests

- [Fifty attempts, sent together](/scripts/concurrent-holds.ts#L25)
- [The parallel sends](/scripts/concurrent-holds.ts#L40-L45)
- [The checks button starts that script](/web/demoRace.ts#L21-L24)
- [Passed only for 1×201 and 49×409, or 50×201, with one held row](/web/src/raceVerdict.ts#L8-L27)
