# T05 D1 onboarding, mode, Create profile, No match (Playwright, 360 px)

Chrome: 159.0.8154.6

- PASS 1 first run, no profiles stored: mode reads monitoring-only: mode "Monitoring only: no assertions run"; dropdown ["No profile (monitoring only)"]; Create profile button visible next to Start
- PASS 2 Create profile with no events: hint: hint "Record once, then pick a JSON request to map." shown
- PASS 3 record the Flow A sample (no profile), Findings says no assertions ran: Findings: "No assertions ran: monitoring only, no profile was selected before Start. This is not a pass. Create or choose a profile, then start a new session."; summary line: Assertions: custom assertions were not executed (monitoring only: no profile was selected before Start). HTTP status is not an assertion result
- PASS 4 Create profile lists the JSON request /catalog/:redacted/list; non-JSON rows have no Map action: list: GET localhost:62272/catalog/:redacted/list | GET localhost:62272/ledger/check
- PASS 5 map + 3 assertions + save: profile in dropdown, mode switches to Validating: dropdown ["No profile (monitoring only)","Fixture inventory"]; mode "Validating: profile Fixture inventory · 3 assertions · matches GET localhost:62272/catalog/:redacted/list"
- PASS 6 not-started with the profile: screenshot, then run: known FAIL (#2 wrong type) appears: 7 same-route requests; FAIL card for request ["f00e8ece-f786-45a9-839... (expected "array", actual "string") visible in Findings
- PASS 7 edit the profile, reload the panel: still there and reusable: after reload dropdown ["No profile (monitoring only)","Fixture inventory v2"]; selectable; mode "Validating: profile Fixture inventory v2 · 3 assertions · matches GET localhost:62272/catalog/:redacted/list"
- PASS 8 No match: Flow A profile used on Flow B shows requests seen and why: "No match yet: no assertions ran 14 requests seen; none matched profile Fixture inventory v2. This is not a pass: nothing was checked. Profile expects GET localhost:62272/catalog/:redacted/list Seen: GET 127.0.0.1:62273/reservations/32/manifest · GET 127.0.0.1:62273/allocations/summary · GET 127.0.0.1:62273/outside Pick a sample "

RESULT: all checks passed
