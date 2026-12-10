# M5-R native run (real Chrome, real side panel, real runner, real JMeter and k6)

Chrome product: Chrome/159.0.8154.6
Fixture (synthetic): http://localhost:60263/ , http://127.0.0.1:60264/. Runner installed into a temporary LOCALAPPDATA and removed at the end.

- PASS N1 Performance Lab before setup: runner not connected, permission missing; exact extension ID and full setup command shown: extension ID agcdipblmgkaomniiifemeaoeippnbmi; command "npm run runner:setup -- --extension-id agcdipblmgkaomniiifemeaoeippnbmi"; Run disabled
- PASS N2 The production build already holds nativeMessaging (required permission): no prompt, hello says "not installed" before setup: permission present in the manifest; hello: not-installed - "Set up the local runner for this extension ID, then connect again."
- PASS N3 Run the setup command for this extension ID (temporary install), Check again: Runner connected with engine versions: ✓ JMeter 5.6.3 ✓ k6 v2.4.0; Allowed targets: this computer only (localhost, 127.0.0.0/8, [::1]). Limits: 10 users, ramp-up ≤ 30 s, duration ≤ 60 s, hard stop after 90 s.
  aw-13-test-performance: 360x821 CSS px, 3 call-outs
- PASS 1 Flow D: capture GET /inventory?limit=1, edit to limit=2, Send, edit to limit=3 UNSENT, Test performance: one step with limit=2, no Save: captured limit=1,{{redacted:token}}; sent limit=2 (fixture saw /inventory?limit=2 once); unsent limit=3; scenario: 1 step "GET /inventory" limit=2, source sent, demo preset 2/2/10, base http://localhost:60263; saved requests: 0
- PASS 1b Set thresholds p95 ≤ 1000 ms and error rate ≤ 0 % (the demo preset has none): thresholds set
  pl-8-run-prerun: 360x646 CSS px, 4 call-outs
  pl-9-run-result: 360x642 CSS px, 3 call-outs
- PASS 2 Run locally with JMeter: pre-run confirmation, double click = ONE run, result in the panel with no download/import, reconciled with the run directory: one run dir (486cd0a1-7603-48a6-a6e4-5df094b66c6c); panel 58 samples / 0 errors / 0 % / p95 28 ms / 5.99 samples/s = result.jtl 58/0/0.0000 %/28 ms/5.99 per s; error rate 0 % PASSES ≤ 0 %; no download or import
- PASS 3 k6: change the Base URL to http://[::1]:<port>, the pre-run screen shows that target, run, reconcile with result.csv: target http://[::1]:60263 shown before Run and in the result; panel 68/0/0 %/p95 1.535 ms/7.55 samples/s = result.csv 68/0/0.0000 %/1.535/7.55
- PASS 4 Known-error route /inventory/error: Test performance asks Add/Cancel; Cancel changes nothing; Add appends; JMeter run gives threshold FAIL and an issue summary: Cancel left the scenario unchanged; Add made 2 steps with step 1 identical; 73 samples, 36 errors (49.3151 %) = result.jtl 73/36; thresholds FAIL; summary: Issue summary for this run 2 issue groups · 37 occurrences Filters do not change these totals. The summary always covers the whole run. PERF
- PASS 5a Stop mid-run: Canceled, partial data range, engine processes gone: Canceled with 28 partial samples; stop marker present; engine pid 26616 exited
- PASS 5b Engine fails (k6 path points to a program that exits non-zero): Failed, exit code, short message, no fabricated result: Failed: No samples were collected. The engine ended before producing a result. Exit code 1 The engine exited with code 1.
- PASS 5c Engine missing: JMeter unavailable shows the fix; the engine selection moves to k6: ✗ JMeter not available — Java unavailable. Run npm run runner:setup -- --extension-id <id> --java <dir>. ✓ k6 v2.4.0
- PASS 5d Target not allowed: a non-local Base URL is blocked before Run, with the exact runner:allow command; nothing is sent: Run is blocked (2): http://192.0.2.1:4713 is not an allowed load-test target. Sending a request from API Workspace does not allow it. Fix: Run on this computer: npm run runner:allow -- http://192.0.2.1:4713 Value needed for: token, x-api-ke
- PASS 6 Original capture, saved requests, earlier step unchanged; fake secrets absent from IndexedDB, exports, panel text and runner files: capture limit=1 intact; 0 saved requests; step 1 byte-identical; IndexedDB 2 DBs / 11 stores: no QAW_FAKE_SECRET_7781; export, panel text: none; runner dir 32 files: 0 hits
- PASS 7 The guide opens from Performance Lab at the Run locally section (new screenshots are verified by native-help and help-ui): guide sections: What is this feature? | When should a QA use it? | How to use it (8 steps) | Run locally (after a one-time setup) | The same workflow with k6 (short guide) | How to read the result | Common issues
- PASS 5e Runner removed (npm run runner:uninstall): panel says it is not connected and shows the setup step again; manual path still present: registry keys removed; panel shows the setup step; Export plan and Import result still there

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "distManifestSha256": "026208cdaa20d9996cce49c89111d49c1f39d541cf2c568ecd237729ec4b52e0",
  "extensionId": "agcdipblmgkaomniiifemeaoeippnbmi",
  "setupOutput": "Installed com.qaworkbench.runner for agcdipblmgkaomniiifemeaoeippnbmi\njmeter — 5.6.3\nk6 — v2.4.0",
  "allowed": "Allowed targets: this computer only (localhost, 127.0.0.0/8, [::1]). Limits: 10 users, ramp-up ≤ 30 s, duration ≤ 60 s, hard stop after 90 s.",
  "jmeter": {
    "runId": "486cd0a1-7603-48a6-a6e4-5df094b66c6c",
    "panel": {
      "samples": "58",
      "errors": "0",
      "errorRate": "0 %",
      "p95": "28 ms",
      "throughput": "5.99 samples/s"
    },
    "independent": {
      "samples": 58,
      "errors": 0,
      "ratePct": 0,
      "p95": 28,
      "throughput": 5.986787778695293,
      "labels": {
        "GET /inventory": 58
      }
    },
    "runDirFiles": [
      "plan.jmx",
      "result.jtl",
      "status.json"
    ],
    "fixtureRequests": 58
  },
  "k6ErrorCodes": {},
  "k6": {
    "runId": "e1773d3c-6f02-4bc8-ad85-c6140f16ab01",
    "panel": {
      "samples": "68",
      "errors": "0",
      "errorRate": "0 %",
      "p95": "1.535 ms",
      "throughput": "7.55 samples/s"
    },
    "independent": {
      "samples": 68,
      "errors": 0,
      "ratePct": 0,
      "p95": 1.5352,
      "throughput": 7.554817780381691
    },
    "target": "GET http://[::1]:60263/inventory?limit=2&token=%5Bredacted%5D"
  },
  "errorRun": {
    "runId": "e0000f0d-65e5-46e9-a013-97471b4a9efa",
    "panel": {
      "samples": "73",
      "errors": "36",
      "errorRate": "49.3151 %",
      "p95": "3 ms",
      "throughput": "7.37 samples/s"
    },
    "independent": {
      "samples": 73,
      "errors": 36,
      "ratePct": 49.31506849315068,
      "p95": 3,
      "throughput": 7.372992627007373,
      "labels": {
        "GET /inventory": 37,
        "GET /inventory/error": 36
      }
    },
    "verdicts": [
      "✓ PASS · p95 response time Expected ≤ 1000 ms · actual 3 ms · 73 samples",
      "✗ FAIL · Error rate Expected ≤ 0 % · actual 49.315068 % · 73 samples"
    ]
  },
  "canceled": {
    "runId": "a2886889-c73d-45b0-b5e3-d370e890e27e",
    "samples": "28"
  },
  "secretScan": {
    "indexedDb": {
      "databases": 2,
      "stores": 11,
      "hits": {}
    },
    "runnerFiles": {
      "files": 32,
      "hits": 0
    },
    "exportBytes": 6569
  },
  "uninstallOutput": "Runner and run directories removed.",
  "uninstallAttempts": 2
}
```
