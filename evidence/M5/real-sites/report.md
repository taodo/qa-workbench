# QA Workbench on real websites (recorded run)

Chrome: Chrome/159.0.8154.6. Fresh profile (no sign-in, no cookies). Run 2026-12-10T14:28:09.019Z.

- PASS A1 dummyjson.com: Start recording, the page's own "Try it yourself → products" call is captured in the Timeline: row "GET …/products" in the Timeline
- PASS A2 Open in API Workspace, allow the site, edit limit 3 → 5: the changes box shows it and the button reads "Send edited request": permission: Allow; changes: "Changes from the original request Query limit: 3 → 5"; button: "Send edited request"
- PASS A3 Send: result and plain comparison first (products 3 → 5): HTTP 200 · 505 ms; summary: "HTTP status: 200 → 200 (same) products: 3 → 5 elements limit: 3 → 5"
- PASS A4 Test performance → Performance Lab: the step uses the sent request; Run locally is BLOCKED because dummyjson.com is a public host: pre-run: "What will run GET /products?limit=5 Host dummyjson.com · target https://dummyjson.com · think time 0 ms Engine JMeter (default) k6 Virtual users 2 users Ramp-up 2 s Duration 10 s Think time 0 ms Thres"; blocker: "https://dummyjson.com is not an allowed load-test target. Sending a request from API Workspace does not allow it. Fix: Run on this computer: npm run runner:allow -- https://dummyjson.com"; Run locally disabled
- PASS B1 en.wikipedia.org: typing in the search box makes the page call its search API (captured): search/title request in the Timeline
- PASS B2 Open the last search call, limit 10 → 3, Send, comparison: permission: Allow; changes: "Changes from the original request Query limit: 10 → 3"; HTTP 200 · 674 ms; summary: "HTTP status: 200 → 200 (same) pages: 10 → 3 elements"
- PASS C1 Local fixture (this computer): capture GET /inventory?limit=1, edit to limit=2, Send: HTTP 200 · 4 ms; summary: "HTTP status: 200 → 200 (same) items: 1 → 2 elements apiToken: masked or unavailable on one side, not compared"
- PASS C2 Test performance → check What will run → Run locally (JMeter) → report with verdicts: pre-run: "What will run GET /inventory?limit=2&token=${token} Host localhost:61119 · target http://localhost:61119 · think time 250 ms Engine JMeter (default) k6 Virtual users 2 users Ramp-up 2 s Duration 10 s Think time 250 ms Th"; outcome Completed; {"samples":"66","errors":"0","errorRate":"0 %","p95":"3 ms","throughput":"6.69 samples/s"}; verdict PASS; ✓ PASS · p95 response time Expected ≤ 1000 ms · actual 3 ms · 66 samples ✓ PASS · Error rate Expected ≤ 5 % · actual 0 % · 66 samples
- PASS C3 No secret in stored data: fake run secret: 0 stores contain it
