# T01 path redaction

Branch `m1-capture`, base `64b750d`. Chrome for Testing 159.0.8154.6 on Windows.

- The normalizer checks decoded path segments and emits `:redacted` for credential patterns and values after sensitive names. Short ordinary segments and plain numeric IDs remain readable. Long ordinary segments that resemble credentials can also be masked.
- Main frame, cross-site iframe and nested cross-site iframe each matched 3/3 expected masked routes for a JWT, an encoded email, and a value after `api-key`. The fixture server recorded expected masked paths from its own route table. Stored IndexedDB events and the exported capture matched exactly.
- The literal marker scan across `evidence/` and the stored and exported events found zero matches, including the URL-encoded marker.
- `npm test` passed 9/9. `npm run test:e2e` passed five consecutive runs (1 PASS, 2 PASS, 3 PASS, 4 PASS, 5 PASS). `npm run test:e2e:panel` passed once using a temporary checkout copy to preserve the existing T02 evidence.

See [comparison.md](comparison.md), [captured-events.json](captured-events.json), and [fixture-log.json](fixture-log.json).
