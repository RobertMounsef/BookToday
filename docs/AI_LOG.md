# AI collaboration log

Robert Mounsef and Noah Afriat fill this in as they review the work. The course report needs 3 to 5 real examples. This file is only the form. Do not invent past corrections.

Copy the blank entry for each real case. Record one of these when it actually happens:

- Idempotency that checks the header but does not hash the body.
- A read-then-insert race.
- Authorization in the route handler.
- A provider retry without an idempotency key.

## Blank entry

- Date:
- Author:
- Prompt summary:
- What the assistant produced:
- What was wrong:
- What was changed:
- Test that shows the fix:

## Examples

The entries below are real corrections from our Cursor sessions and PR reviews during the term. Prompt wording is summarized where the full chat was long. Each case names what was wrong and what we kept or still need to fix.

### Example 1 - Unknown emails skipped the password check (Noah)

Prompt: Add JWT login without revealing whether an email exists.

AI output: Returned the same error message for both cases, but skipped the scrypt check when the email wasn't found.

Fix: The faster response leaked which emails are registered. We now always run the check, using a dummy hash for unknown emails.

Test: test/auth.test.ts.

Evidence: [PR #45](https://github.com/RobertMounsef/BookToday/pull/45), first login [4a9849d](https://github.com/RobertMounsef/BookToday/commit/4a9849d), fix [9a504d9](https://github.com/RobertMounsef/BookToday/commit/9a504d9).

### Example 2 - Holdability lived in the data layer (Robert)

Prompt: Show a double-booking race, then protect holds with a row lock.

AI output: A locked path using SELECT … FOR UPDATE, but with the isHoldable rule inside the repository and only in-memory tests, so removing the lock would still pass.

Fix: We moved the rule into the domain and added a real Postgres test where two simultaneous holds produce one winner. npm run race:holds gives 50 × 201 under naive locking and 1 × 201 + 49 × 409 under protected.

Test: test/holds.lock.test.ts.

Evidence: [PR #48 review](https://github.com/RobertMounsef/BookToday/pull/48#pullrequestreview-5899338821), fix [8a1c202](https://github.com/RobertMounsef/BookToday/commit/8a1c202).

### Example 3 - Same idempotency key arriving twice at once (Robert)

Prompt: Add Idempotency-Key with a body hash on POST /v1/holds.

AI output: Looked up the key with SELECT … FOR UPDATE, which locks nothing when the row doesn't exist yet.

Fix: Two concurrent requests with the same key returned 409 instead of a replay, or 500 instead of 422. We now take an advisory lock on the key first and map unique-constraint errors to a replay or 422.

Test: test/holds.idempotency.test.ts.

Evidence: [PR #49 review](https://github.com/RobertMounsef/BookToday/pull/49#pullrequestreview-5899339927), fix [8410eae](https://github.com/RobertMounsef/BookToday/commit/8410eae).

### Example 4 - Provider timeouts not handled as timeouts (Noah)

Prompt: Retry the notification provider with a timeout and a cap.

AI output: A 3-second timeout, backoff capped at six attempts, and the notification id as the idempotency key.

Issue: Review caught that Node's AbortSignal.timeout throws TimeoutError, not AbortError, so timeouts are logged as generic failures. They are still retried, but this isn't fixed yet in src/domain/httpProvider.ts.

Test: test/providerRetries.test.ts.

Evidence: [PR #64](https://github.com/RobertMounsef/BookToday/pull/64). The TimeoutError handling is still not on main.

### Example 5 - Reminder timing and cancelled visits (Noah)

Prompt: Schedule reminders, with a short delay for demos.

AI output: Reminder time = startsAt minus a lead time, and cancel didn't touch pending reminders.

Fix: A shorter lead actually pushed the reminder later, and cancelled visits still got reminders. Demos now use a delay from the current time, and cancel drops pending reminders in the same transaction.

Test: test/reminders.test.ts.

Evidence: [PR #66](https://github.com/RobertMounsef/BookToday/pull/66), fix [a4a2b4f](https://github.com/RobertMounsef/BookToday/commit/a4a2b4f).

How we used AI overall. Cursor drafted layered code, tests, and OpenAPI snippets quickly, and we treated those drafts as proposals. The failures that mattered were almost always subtle invariants, such as login timing, which layer owns a rule, idempotency under concurrent retries, timeout error handling, and reminder side effects, rather than missing endpoints. We also used AI for demo ergonomics (PowerShell-safe curls, the checks page, and DEMO.md extensions). Those sessions were useful but secondary to the corrections above.
