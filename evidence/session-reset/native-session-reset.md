# Session reset native acceptance (real Chrome, real side panel, real runner, local fixture)

Chrome product: Chrome/159.0.8154.6
Fixture: http://127.0.0.1:56827 (fixtures/session-reset.mjs).

- PASS 0 Local runner installed for this extension ID (temporary LOCALAPPDATA), JMeter available: existing registered runner reused (not modified)
- PASS A1 Session A: record GET /api/quality/<token> with x-dqa-account, Send, Test performance: one step, secret variables path-3 and x-dqa-account: 1 step "GET /api/quality/%7B%7Bredacted:path-3%7D%7D"; secret inputs path-3 + x-dqa-account; fixture quality hits so far 2
- PASS A2 Add to suite "A" from the Timeline: suite A, 1 step
- PASS A3 Same session: reopening the panel keeps the open request with its edited draft and the Lab step; typed secret values are not kept: draft /api/quality/{{redacted:path-3}}/probe restored; Lab step kept
- PASS B1 Clear session: API Workspace is at home with no draft, Performance Lab has 0 steps: workspace home (no draft), Lab: 0 steps, working scenario gone
- PASS B2 Session B: record GET /courses, Send, Test performance: What will run lists only /courses; no inputs for path-3 or x-dqa-account: steps: GET /courses; secret inputs: none; What will run: "What will run GET /courses Host 127.0.0.1:56827 · target http://127.0.0.1:56827 · think time 0 ms Engine JMeter (default"
- PASS B3 Run locally (JMeter): the fixture receives only /courses: fixture received 73 /courses and 0 /api/quality requests during the run
- PASS C Suite "A" from Suites still opens and runs after Clear: suite A ran after Clear (passed); asked for the masked value

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "extensionId": "agcdipblmgkaomniiifemeaoeippnbmi",
  "runner": "existing registered runner reused (not modified)",
  "sessionA": "f01ece70-0ad7-4ae4-9a95-d657562abf4c",
  "runReached": {
    "courses": 73,
    "quality": 0
  }
}
```
