# M4 + M5 native rehearsal (real Chrome, real side panel, real JMeter and k6 on the downloaded plans)

Chrome product: Chrome/159.0.8154.6
Production manifest: no host_permissions. Fixtures: http://localhost:57815/ , http://127.0.0.1:57816/ (synthetic data).

- FAIL M4-1 open the native panel, Start, capture the Flow D GET (limit=1): ui.ps1 action failed: Test Chrome (pid 1032) could not be brought to the foreground; foreground pid is 27680
- FAIL M4-2 tab context line: recorded tab, another tab, back: Timed out: viewing recorded (Cannot read properties of undefined (reading 'text'))
- FAIL M4-3 Open in API Workspace; Authorize shown; real Chrome prompt answered Allow: Cannot read properties of undefined (reading 'clickWhere')
- FAIL M4-4 change limit 1 → 2, fill masked values, Send once, read the diff: Cannot read properties of undefined (reading 'eval')
- FAIL M4-5 save the request ("UAT list"): Cannot read properties of undefined (reading 'fill')
- FAIL M5-1 same request → scenario: 2 VUs, 2 s ramp-up, 10 s, think 250 ms, p95 ≤ 1000 ms, error rate ≤ 5 %: Cannot read properties of undefined (reading 'clickSel')
- FAIL M5-2 Export JMX from the panel: preview, command, Copy, download: Cannot read properties of undefined (reading 'clickSel')
- FAIL M5-3 run JMeter 5.6.3 non-GUI on THAT downloaded file against the local fixture: Cannot read properties of undefined (reading 'match')
- FAIL M5-4 import that JTL in the panel; read p95, error rate, verdicts; reconcile with an independent computation: Cannot read properties of undefined (reading 'setSelect')
- FAIL M5-5 k6: export from the panel, run k6 v2.4.0 on THAT file, import the CSV, reconcile: Cannot read properties of undefined (reading 'clickSel')
- FAIL Stop recording: issue summary appears; Export JSON from the summary equals the UI: Cannot read properties of undefined (reading 'clickSel')

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6"
}
```
