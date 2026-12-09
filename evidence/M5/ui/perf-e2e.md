# M5 Performance Lab and summary end to end (real worker, fixtures C/D/E, real JMeter and k6 result files, panel at 360 px)

- PASS a. Flow C monitoring-only: after Stop the summary lists the technical groups; custom assertions not run (no profile): 5 groups / 5 occurrences (console-error, http-4xx, http-5xx, network-failure, uncaught-exception); ran = technical detectors only; "Custom assertions: not run (no profile selected)"
- PASS a2. Flow C: every group opens its evidence (network row and console row): http-5xx → network row, console-error → console row, both highlighted
- PASS d1. Flow C export: JSON parses, counts equal the UI, evidence refs resolve, 0 fake-token hits; Markdown too: web-session-189bee6c-19d.json + web-session-189bee6c-19d.md: 5 groups/5 occurrences, 20 timeline ids, every evidence ref resolves, no fixture token
- PASS b. repeated 500s on one endpoint become ONE group (x3); other endpoints stay separate; totals ignore filters; reload = no duplicates: groups 4, occurrences 6: 5xx x3 in ONE group, 404, 401 and network failure separate; unchanged by filter and by reload
- PASS b2. clicking the 500 group opens its three evidence rows: three distinct /error rows opened
- PASS d2. Flow E export JSON: refs resolve; the 3x group is one group; filter active = whole export + note: scope.kind all with the filter note; 3 occurrences in one group; no fixture token
- PASS c1. JMeter: real result.jtl with STRICT thresholds fails at once; numbers equal the independent computation and verification.md: 70 samples, 17 errors, 24.2857 %, p95 3 ms, 7.12/s = independent calc; p95 and error rate FAIL; 3 groups / 19 occurrences
- PASS c2. JMeter wide thresholds PASS; threshold not configured → NOT EVALUATED with reason: PASS ×2 with expected/actual/samples; with no limits: NOT EVALUATED ×2, reason "not configured", listed under not concluded
- PASS c3. k6: real result.csv, strict then wide thresholds; numbers equal the independent computation: 68 samples, 17 errors, 25 %, p95 1.351 ms (independent 1.351); strict FAIL, wide PASS
- PASS c4. wrong engine for the file and header-only file are reported, not guessed: wrong engine: "⚠ Import failed at line 1: Line 1: Expected k6 CSV columns metric_name, timestamp, metric_value, name, status and url."; header-only JTL: NOT EVALUATED (no samples)
- PASS d3. Export of the imported run: JSON parses, counts equal the UI, units present, no fixture token: 3 groups / 19 occurrences = UI; every evidence ref resolves; Markdown scoped to 70 samples
- PASS d4. CLEAN session (Flow D, 200 only) exports; wording is scoped to the checks that ran: 0 groups; UI: "No issues found by: Technical detectors: HTTP 4xx/5xx, network failure, console error, unc…"; JSON + Markdown exported ("No issues observed in the checks that ran.")
- PASS e. M4 → M5: a saved M4 request becomes a scenario step; saved request and capture are unchanged by scenario edits; tab isolation: saved request → step (source saved, label/think/extraction edited); saved request and capture byte-identical; other tab hit the server but not the capture; JMX and k6 plans exported with no secret; IndexedDB has no fixture token
- PASS regression: M4-T context line and sticky strip are intact in the lab: strip 88 px tall with the recording-context line

Chrome for Testing Chrome/159.0.8154.6; dist sha256 (manifest, panel.js/html/css, background) dff0566793f541ec228a76ff2372a69ad70408b957ed1c712bcc6e8c31d4f019
