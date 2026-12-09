# M4 + M5 native rehearsal (real Chrome, real side panel, real JMeter and k6 on the downloaded plans)

Chrome product: Chrome/159.0.8154.6
Production manifest: no host_permissions. Fixtures: http://localhost:63686/ , http://127.0.0.1:63687/ (synthetic data).

- PASS M4-1 open the native panel, Start, capture the Flow D GET (limit=1): recording; the limit=1 request is in the timeline
- PASS M4-2 tab context line: recorded tab, another tab, back: recorded tab: "You are viewing the recorded tab."; other tab: "Currently viewing: Fixture API work items. Recording remains attached to the original tab."; Return to recorded tab works
- PASS M4-3 Open in API Workspace; Authorize shown; real Chrome prompt answered Allow: prompt answered "Allow"; origin line: Origin: http://localhost:63686 · authorized
- PASS M4-4 change limit 1 → 2, fill masked values, Send once, read the diff: limit=2 reached the fixture once; diff: Status 200 → 200 Duration 3 → 4 ms Added items.1 {"id":2,"label":"Beta"} Not comparable apiToken masked or una
- PASS M4-5 save the request ("UAT list"): Saved “UAT list”. Values typed for placeholders were not saved.
- PASS M5-1 same request → scenario: 2 VUs, 2 s ramp-up, 10 s, think 250 ms, p95 ≤ 1000 ms, error rate ≤ 5 %: 1 step (UAT list); secret variables: token, x-api-key
- PASS M5-2 Export JMX from the panel: preview, command, Copy, download: downloaded performance-scenario.jmx (3116 bytes, sha256 0fbc9c96284abd4e26aaf2c73ffe371a6bf5ba29cec6fd11389bd5b0b98c6948); copy: Command copied.; command: jmeter -n -t performance-scenario.jmx -l result.jtl -Jtoken="<value>" -Jx-api-key="<value>"; secrets to pass: token, x-api-key
- PASS M5-3 run JMeter 5.6.3 non-GUI on THAT downloaded file against the local fixture: 5.6.3; 73 requests reached the fixture, all with limit=2 and the runtime x-api-key; JTL sha256 8f4095719599a1a8bbb61698dd58a8851974009ecb47db2f6d9a84e979799dd7
- PASS M5-4 import that JTL in the panel; read p95, error rate, verdicts; reconcile with an independent computation: panel: 73 samples, 0 errors, 0 %, p95 3 ms, 7.36 samples/s; independent: 73/0/0.0000 %/p95 3 ms/7.36 per s; verdicts: ✓ PASS · p95 response time Expected ≤ 1000 ms · actual 3 ms · 73 samples | ✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 73 samples
- PASS M5-5 k6: export from the panel, run k6 v2.4.0 on THAT file, import the CSV, reconcile: k6.exe v2.4.0 (commit/dd9395906d, go1.26.11, windows/amd64); 68 requests reached the fixture; CSV sha256 b054135affb9127aa674a2fdb5506d7dfb708d518f50fc0e7c50142e15cb7287; panel 68/0/0 %/p95 1.245 ms/7.56 samples/s = independent 68/0/0.0000 %/1.2453/7.56; verdicts: ✓ PASS · p95 response time Expected ≤ 1000 ms · actual 1.2453 ms · 68 samples | ✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 68 samples
- PASS Stop recording: issue summary appears; Export JSON from the summary equals the UI: summary 0 groups / 0 occurrences; "No issues found by: Technical detectors: HTTP 4xx/5xx, network failure, console …"; downloaded web-session-aec858ff-8fb.json equals the shown JSON and the UI counts; no fixture secret

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "jmxSha": "0fbc9c96284abd4e26aaf2c73ffe371a6bf5ba29cec6fd11389bd5b0b98c6948",
  "jmeterVersion": "5.6.3",
  "jmeterCommand": "jmeter -n -t performance-scenario.jmx -l result.jtl -Jtoken=\"<value>\" -Jx-api-key=\"<value>\"   (run as: D:\\DevTools\\perf\\apache-jmeter-5.6.3\\bin\\jmeter.bat -n -t performance-scenario.jmx -l result.jtl -Jtoken=\"<value>\" -Jx-api-key=\"<value>\", each <value> = synthetic fixture value, JAVA_HOME=D:\\DevTools\\perf\\jdk-21.0.13.1+2-jre)",
  "jtlContainsQuerySecret": true,
  "jtlSha": "8f4095719599a1a8bbb61698dd58a8851974009ecb47db2f6d9a84e979799dd7",
  "jmeterRequests": 73,
  "runExportSecretFree": true,
  "jmeter": {
    "panel": {
      "samples": "73",
      "errors": "0",
      "errorRate": "0 %",
      "p95": "3 ms",
      "throughput": "7.36 samples/s"
    },
    "independent": {
      "samples": 73,
      "errors": 0,
      "ratePct": 0,
      "p95": 3,
      "throughput": 7.362581946545639,
      "labels": {
        "UAT list": 73
      }
    },
    "verdicts": [
      "✓ PASS · p95 response time Expected ≤ 1000 ms · actual 3 ms · 73 samples",
      "✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 73 samples"
    ],
    "perStep": [
      [
        "UAT list",
        "73"
      ]
    ]
  },
  "k6BaseUrlWorkaround": "http://[::1]:63686",
  "k6Sha": "6870281817ccb9eea91116825b300c0ea11f1cc9e7c2790cafe8bd779e5ca9fe",
  "k6Version": "k6.exe v2.4.0 (commit/dd9395906d, go1.26.11, windows/amd64)",
  "k6Command": "k6 run --out csv=result.csv -e token=\"<value>\" -e QAW_x_api_key=\"<value>\" performance-scenario.k6.js   (run as: D:\\DevTools\\perf\\k6-v2.4.0-windows-amd64\\k6.exe run --out csv=result.csv -e token=\"<value>\" -e QAW_x_api_key=\"<value>\" performance-scenario.k6.js, each <value> = synthetic fixture value)",
  "k6Requests": 68,
  "k6CsvContainsQuerySecret": false,
  "k6CsvSha": "b054135affb9127aa674a2fdb5506d7dfb708d518f50fc0e7c50142e15cb7287",
  "k6": {
    "panel": {
      "samples": "68",
      "errors": "0",
      "errorRate": "0 %",
      "p95": "1.245 ms",
      "throughput": "7.56 samples/s"
    },
    "independent": {
      "samples": 68,
      "errors": 0,
      "ratePct": 0,
      "p95": 1.2453,
      "throughput": 7.5550233182628705
    },
    "verdicts": [
      "✓ PASS · p95 response time Expected ≤ 1000 ms · actual 1.2453 ms · 68 samples",
      "✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 68 samples"
    ]
  }
}
```
