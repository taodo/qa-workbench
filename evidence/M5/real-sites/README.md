# QA Workbench on real websites (recorded run, 2026-12-10)

Build: m5-performance-lab, tested code 507bd5e, dist sha256 7fd12d244f7eb171ee07c24531b263def38049b9c882aad1b96eaff33c64df3d.
Chrome for Testing 159.0.8154.6, fresh profile (no sign-in, no cookies). Script: `node scripts/real-sites-demo.mjs` (not part of npm test; needs network).

- Clip: `real-sites-flow.gif` (18 frames); frames and captions in `frames/`; step results in `report.md`.
- **Part A, dummyjson.com.** Picking "products" in the page's "Try it yourself" box makes the page call `GET /products?limit=3`. The Timeline captures the call. In API Workspace, limit 3 → 5 is shown before sending, the button reads "Send edited request", and the comparison after Send shows `products: 3 → 5 elements`. Test performance then opens Performance Lab with the sent request, and **Run locally is blocked**: `https://dummyjson.com is not an allowed load-test target`, with the runner:allow fix shown.
- **Part B, en.wikipedia.org.** Typing "software" in the search box makes the page call `/w/rest.php/v1/search/title?q=software&limit=10`. limit 10 → 3 is shown before sending, and after Send the comparison shows `pages: 10 → 3 elements`.
- **Part C, load test on this computer.** This uses the project's local fixture: capture, items 1 → 2, Test performance, What will run, Run locally (JMeter 5.6.3), then a report with threshold verdicts (PASS, 0 errors). A fake run secret is not in IndexedDB.

Public sites received only page loads, the page's own calls, and one re-sent request each. No load test was run against a public site. The runner was installed into a temporary LOCALAPPDATA, removed at the end, and the registry was checked clean.
The Windows taskbar is cropped from all frames.

| Frame | Caption |
|---|---|
| 01-dummyjson-recording.png | Real site dummyjson.com, recording this tab only |
| 02-dummyjson-picker.png | A person picks "products" in the "Try it yourself" box of the page |
| 03-dummyjson-captured.png | The page calls GET /products; the Timeline captures it |
| 04-dummyjson-row-open.png | Request details, then "Open in API Workspace" |
| 05-permission-dummyjson.png | Chrome asks to allow dummyjson.com for re-sending (once per site) |
| 06-dummyjson-edited.png | Edited limit 3 → 5: shown before sending; button says "Send edited request" |
| 07-dummyjson-result.png | Sent once. HTTP status: 200 → 200 (same) products: 3 → 5 elements limit: 3 → 5 |
| 08-dummyjson-blocked.png | Load on a public site is blocked: runner allows this computer only |
| 09-wikipedia-search.png | Real site en.wikipedia.org: the search box calls /rest.php/v1/search/title |
| 10-permission-en.png | Chrome asks to allow en.wikipedia.org for re-sending (once per site) |
| 11-wikipedia-edited.png | limit 10 → 3 shown before sending |
| 12-wikipedia-result.png | Sent once. HTTP status: 200 → 200 (same) pages: 10 → 3 elements |
| 13-local-captured.png | Part C, load test: the project's local test API (never a public site) |
| 14-permission-localhost.png | Chrome asks to allow localhost:61119 for re-sending (once per site) |
| 15-local-result.png | Sent once. HTTP status: 200 → 200 (same) items: 1 → 2 elements apiToken: masked or unavailable on one |
| 16-local-prerun.png | What will run: GET /inventory?limit=2 on localhost, 2 users, 10 s, thresholds |
| 17-local-running.png | Running locally with JMeter (Stop is available) |
| 18-local-report.png | Report: Completed, 66 samples, 0 errors, p95 3 ms → PASS |
