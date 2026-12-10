# M5-H native check (real Chrome, real side panel, real permission prompt)

Chrome product: Chrome/159.0.8154.6
Production manifest: no host_permissions. Fixtures: http://localhost:56519/ , http://127.0.0.1:56520/ (synthetic data).

- PASS 0 open the native panel; Start recording on Flow D; capture the list and a 404: native side panel 360x655 CSS px (dpr 1.25); recording; list, 404 and 500 captured
- PASS 1 Performance scenario configured (name, base URL, 7 users, ramp-up 3 s, duration 20 s, p95 900 ms, error rate 2 %): {"name":"Help guide scenario","base":"http://localhost:56519","vus":"7","ramp":"3","duration":"20","p95":"900","err":"2","steps":1}
- PASS 2 Timeline filter set (search "inventory" + Method GET): Active filters: Search "inventory" × Method GET × (3 of 5 shown)
- PASS 3 open the list request in API Workspace, authorize (real Chrome prompt), change limit 1 → 2, type the masked values: prompt "Allow"; draft: {"limit":"2","changes":["Query limit: 1 → 2"],"maskedFilled":"2 password fields filled","masked":2,"origin":"Origin: http://localhost:56519 · authorized","button":"Send edited request"}
- PASS 4 API Workspace "How to use API Workspace" → guide tab on #api-workspace; recording stays on the recorded tab; panel unchanged: new guide tab help/index.html#api-workspace; tab line: "Currently viewing: 5. API Workspace · QA Workbench guide. Recording remains attached to the original tab."; session tab #2076740846 · localhost:56519; rows 3 → 3, events 5 → 5 (browsing the guide adds none); draft intact (limit=2, 2/2 masked fields)
- PASS 5 close the guide (Close guide): back on the recorded tab; panel unchanged; Workspace draft intact; recording continues (new request): recorded tab active again (chrome.tabs); tab line "You are viewing the recorded tab."; draft limit=2, "Query limit: 1 → 2", 2/2 masked fields still filled, origin "Origin: http://localhost:56519 · authorized"; rows 3 → 5; still recording
- PASS 6 Timeline filter survives the guide round trip (set before the Workspace draft): Active filters: Search "inventory" × Method GET ×; 5 of 7 requests shown (before the guide: "Active filters: Search "inventory" × Method GET ×", 3 of 5)
- PASS 7 documented limitation: leaving the Workspace view inside the panel reloads the request and drops unsaved edits (unchanged behaviour); the guide round trips above did not: Timeline → API Workspace re-opens the same request with a fresh draft: limit=1, typed masked fields filled 0/2, no changes listed
- PASS 8 Performance Lab "How to use Performance Lab" → guide tab on #performance-lab; scenario intact: guide on #performance-lab; tab line "Currently viewing: 6. Performance Lab · QA Workbench guide. Recording remains attached to the original tab."; scenario intact before, during and after: {"name":"Help guide scenario","base":"http://localhost:56519","vus":"7","ramp":"3","duration":"20","p95":"900","err":"2","steps":1}
- PASS 9 recording kept the whole time; the header button opens the guide for the current view; reopening reuses one tab: Performance Lab → #performance-lab, Timeline → same tab moved to #live-capture (guides open: 1); after closing: filter "Active filters: Search "inventory" × Method GET ×", recording true
- PASS 10 Stop recording at the end: session ended

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "panel": {
    "w": 360,
    "h": 655,
    "dpr": 1.25
  },
  "scenario": {
    "name": "Help guide scenario",
    "base": "http://localhost:56519",
    "vus": "7",
    "ramp": "3",
    "duration": "20",
    "p95": "900",
    "err": "2",
    "steps": 1
  },
  "before": {
    "recording": true,
    "sessionTab": "#2076740846 · localhost:56519",
    "rows": 3,
    "events": "5",
    "chips": "Active filters: Search \"inventory\" × Method GET ×",
    "visible": "3 of 5",
    "tabNote": "You are viewing the recorded tab.",
    "mode": "Monitoring only: no assertions run"
  },
  "draftBefore": {
    "limit": "2",
    "changes": [
      "Query limit: 1 → 2"
    ],
    "maskedFilled": 2,
    "masked": 2,
    "origin": "Origin: http://localhost:56519 · authorized",
    "button": "Send edited request"
  },
  "during": {
    "recording": true,
    "sessionTab": "#2076740846 · localhost:56519",
    "rows": 3,
    "events": "5",
    "chips": "Active filters:Search \"inventory\" ×Method GET ×",
    "visible": "3 of 5",
    "tabNote": "Currently viewing: 5. API Workspace · QA Workbench guide. Recording remains attached to the original tab.",
    "mode": "Monitoring only: no assertions run"
  },
  "viewSwitch": {
    "limit": "1",
    "changes": [],
    "maskedFilled": 0,
    "masked": 2,
    "origin": null,
    "button": "Send request again"
  }
}
```
