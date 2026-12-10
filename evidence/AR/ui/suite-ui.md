# AR-U + M6-U suites UI (Playwright, 360 px, stubbed worker)

- PASS A Timeline: Add to suite sits next to Open in API Workspace for a GET: GET row shows both buttons
- PASS A non-GET (POST) shows why instead of a button: Add to suite is not available: suites run GET requests only in this version, and this request is POST.
- PASS B sheet: name prefilled, Will send, suggested checks in words, first-suite name suggested; Save creates the suite: suite "Courses smoke" saved with 2 checks, source captured
- PASS B non-2xx sample: Save stays disabled until the QA confirms the expected status: added to the existing suite with "Expect HTTP 404" only after the confirm tick
- PASS B session-cookie warning shown in the sheet and kept on the step: warning + warnings:["session-cookie"] + optional field check
- PASS A Workspace: Add to suite uses the request exactly as sent, even if the draft was edited afterwards: draft edited to page=2 after the Send; step stored page=1
- PASS C Suites view: list, open, steps with request + checks, masked value inputs and Run disabled until filled: steps list = the requests Run sends; masked header needs a value first
- PASS C rename suite and step, edit query and expected status, remove a step (confirm): renamed, edited, removed; ids unchanged
- PASS C Run: one click is one run (double click), Stop shows done vs remaining, results are distinct states: Stopped: 2 of 3 done, 1 not run · states failed,passed,not-run · suite.run called once
- PASS C Run result: first failure + reason first, expected/actual per check, evidence collapsed, HTTP 200 never PASS by itself: first failure "Expected a list, received an object. HTTP 200."; FAIL/BLOCKED/PASS
- PASS C masked values: used for one run only, cleared after, never saved: replacements only on suite.run; field cleared; absent from other messages, DOM and IndexedDB
