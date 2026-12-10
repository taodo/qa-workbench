# QA Workbench end-to-end run on https://data-qa-lab.store (owner-authorized)

- PASS 1 Open the site, Start recording: the home page calls its own API and the Timeline captures each call: 21:50:34.579GETHTTP 20086 msJSON/api/courses | 21:50:34.580GETHTTP 20085 msJSON/api/auth/:redacted | 21:50:34.579GETHTTP 20089 msJSON/api/subjects | 21:50:34.580GETHTTP 20091 msJSON/api/auth/:redacted
- PASS 2 Open GET /api/courses?language=ENG in API Workspace, authorize the site, edit language ENG → VIE: permission Allow; "Changes from the original request Query language: ENG → VIE"; button "Send edited request"
- PASS 3 Send: HTTP result and plain comparison with the original response: HTTP 200 · 226 ms; HTTP status: 200 → 200 (same) Response body: 10 elements, same count; 10 of them differ
- PASS 4 Test performance → Performance Lab with the request as sent; blocked until the origin is allowed: https://data-qa-lab.store is not an allowed load-test target. Sending a request from API Workspace does not allow it. Fix: Run on this computer: npm run runner:allow -- https://data-qa-lab.store
- PASS 5 One-time: allow the owner's site, Check again, set think time, What will run: What will run GET /api/courses?language=VIE Host data-qa-lab.store · target https://data-qa-lab.store · think time 500 ms Engine JMeter (default) k6 Virtual users 2 users Ramp-up 2 s Duration 10 s Think time 500 ms Thresholds p95 ≤ 1000 ms · error rate ≤ 5 %
- PASS 6 Run locally (JMeter): running, then the report with threshold verdicts, reconciled with the result file: Completed; {"samples":"27","errors":"0","errorRate":"0 %","p95":"666 ms","throughput":"2.79 samples/s"}; PASS; ✓ PASS · p95 response time Expected ≤ 1000 ms · actual 666 ms · 27 samples ✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 27 samples; result file {"samples":27,"errors":0,"responseCodes":{"200":27}}

## Facts

```json
{
  "site": "https://data-qa-lab.store",
  "chrome": "Chrome/159.0.8154.6",
  "timelineApiRows": [
    "21:50:34.579GETHTTP 20086 msJSON/api/courses",
    "21:50:34.580GETHTTP 20085 msJSON/api/auth/:redacted",
    "21:50:34.579GETHTTP 20089 msJSON/api/subjects",
    "21:50:34.580GETHTTP 20091 msJSON/api/auth/:redacted"
  ],
  "permission": "Allow",
  "send": {
    "line": "HTTP 200 · 226 ms",
    "summary": "HTTP status: 200 → 200 (same) Response body: 10 elements, same count; 10 of them differ"
  },
  "blocker": "https://data-qa-lab.store is not an allowed load-test target. Sending a request from API Workspace does not allow it. Fix: Run on this computer: npm run runner:allow -- https://data-qa-lab.store",
  "allowOutput": "Allowed https://data-qa-lab.store",
  "prerun": "What will run GET /api/courses?language=VIE Host data-qa-lab.store · target https://data-qa-lab.store · think time 500 ms Engine JMeter (default) k6 Virtual users 2 users Ramp-up 2 s Duration 10 s Think time 500 ms Thresholds p95 ≤ 1000 ms · error rate ≤ 5 %",
  "elapsedMidRun": "Elapsed 8 s of about 12 s planned",
  "resultFile": {
    "samples": 27,
    "errors": 0,
    "responseCodes": {
      "200": 27
    }
  },
  "run": {
    "outcome": "Completed",
    "metrics": {
      "samples": "27",
      "errors": "0",
      "errorRate": "0 %",
      "p95": "666 ms",
      "throughput": "2.79 samples/s"
    },
    "verdict": "PASS",
    "verdicts": "✓ PASS · p95 response time Expected ≤ 1000 ms · actual 666 ms · 27 samples ✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 27 samples",
    "runId": "9d522bd8-4725-4172-a9f5-25c26dfd9fea"
  }
}
```
