# Session report UI (Playwright, 360 px, real extension, stubbed RI worker)

- PASS M1 Settings: Toolbar click Full / Lite, shown with its meaning, sent as ui.setMode, switches back: two radios with their meaning; Lite then Full sent as ui.setMode
- PASS R1 Stop in Full lands on the report of the session just stopped; "Finishing…" while the worker flushes, then the report: report for the stopped session; site, time, "3 issue groups · 11 occurrences"
- PASS R2 Each group: error, endpoint, Investigate failure (primary), View timeline, Open evidence; "Custom assertions did not run" listed: buttons present; Copy report and export kept
- PASS R3 Investigate (origin + value needed): plan first, Send disabled until authorized and typed; double click = ONE investigate.run; typed value not kept: plan shows needs; authorize + value enable Send; one run call with the sessionId + groupKey captured at render; typed value not stored
- PASS R4 Verdict card: Not reproduced on this attempt; original and this attempt separate; masked excerpt; checks; Open in API Workspace and Add to suite: headline, original vs this attempt, excerpt, PASS check, Open in API Workspace, Add to suite
- PASS R5 Reproduced (assertion): expected, actual and the check that ran; no origin or value asked: FAIL with expected "an array" / actual "an object"
- PASS R6 Not replayed (console): one click, 0 requests sent, reason, Open evidence: "0 requests sent" and Open evidence
- PASS R7 Inconclusive: the authentication sentence is shown as given: auth sentence shown
- PASS R8 Reopening the panel shows the earlier verdicts again (investigate.list): 3 stored verdicts shown after reload
- PASS R9 Open evidence leaves the report for the Timeline; the Report tab returns: timeline row opened; Report tab returns
- PASS R10 Clean session: "No issues found by the checks that ran" and the list of what was checked: clean message + checked list
- PASS R11 Lite intent: the panel opens on the report of the intent session (ui.takeIntent): report shown from the intent
- PASS R12 Report error is explained with a retry (no blank panel): error text + Try again
- PASS B1 Finding card buttons: clear border on Open in API Workspace; Add to suite readable; hover and :focus-visible differ; 360 px: Show full id: text 16.6:1, border 4.5:1; Copy id: text 16.6:1, border 4.5:1; Show full id: text 16.6:1, border 4.5:1; Copy id: text 16.6:1, border 4.5:1; Show full id: text 16.6:1, border 4.5:1; Copy id: text 16.6:1, border 4.5:1; Mark as bug: text 16.6:1, border 4.5:1; Take screenshot: text 16.6:1, border 4.5:1; Copy report: text 5.1:1, border 1.0:1; Open in API Workspace: text 16.6:1, border 4.5:1; Add to suite: text 5.1:1, border 1.5:1; Map this request: text 5.1:1, border 1.5:1; Show full id: text 16.6:1, border 4.5:1; Copy id: text 16.6:1, border 4.5:1; Map this request: text 5.1:1, border 1.5:1; Show full id: text 16.6:1, border 4.5:1; Copy id: text 16.6:1, border 4.5:1; Map this request: text 5.1:1, border 1.5:1
