# Session report + Lite native story (real Chrome, real side panel and popup, local fixture)

Chrome product: Chrome/159.0.8154.6
Fixture: http://127.0.0.1:63766 (fixtures/report.mjs).

- PASS 1 Default is Full: clicking the toolbar icon opens the panel; in Settings choose "Quick popup (Lite)": Full by default (panel opened), Lite chosen and stored (uiMode = lite), panel closed
- PASS 2 Lite: click the toolbar icon: the popup names the tab; Start recording: the popup closes and recording begins: popup named "Session report fixture", closed after Start; badge ●
- PASS 3 The red dot is on the real toolbar while the popup is closed (two screenshots 2 s apart) and the tooltip names the recorded tab: badge "●" (rgba 220,38,38,255) in both captures; tooltip "Recording: Session report fixture (127.0.0.1:63766) — click to stop"
- PASS 4 Test the site (HTTP 500 three times, an object list, a failing checkout, a console error), then work in ANOTHER tab: fixture saw {"GET /":2,"GET /favicon.ico":3,"GET /api/orders":3,"GET /api/items":1,"POST /api/checkout":1}; the active tab is now "Another tab"
- PASS 5 With another tab active, the icon opens the popup naming the ORIGINAL tab and Stop recording: popup named "Recorded tab Session report fixture · 127.0.0.1:63766"; Stop clicked
- PASS 6 The panel opens on the report of the original tab: site, time, issue groups, Finishing… gone: Session report fixture · 127.0.0.1:63766 · 3 issue groups · 5 occurrences · 3 groups
- PASS 7 Investigate failure on the repeated HTTP 500: the plan names the one GET, the verdict is Reproduced, and the fixture counted exactly ONE more GET /api/orders (POST and console: 0): Reproduced; fixture counter {"GET /api/orders":1} (one more GET /api/orders)
- PASS 8 Investigate the failed POST and the console error: Not replayed, 0 requests sent, the fixture counter does not move: POST and console groups: Not replayed, 0 requests sent; counter unchanged {"GET /api/orders":1}
- PASS 9 The server recovers (HTTP 200): Investigate again says "Not reproduced on this attempt" after one more request: Not reproduced on this attempt; one more GET /api/orders
- PASS 10 After viewing the report the mode is still Lite: the next click on the icon opens the popup (not the panel): ui.getMode = lite; the icon opened the popup, no panel
- PASS 11 Full still works: "Use Full panel" opens the panel and switches the mode; the icon then opens the panel; Start/Stop in the panel lands on the report: Use Full panel → mode full; icon opens the panel; Stop in the panel shows the report

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "extensionId": "agcdipblmgkaomniiifemeaoeippnbmi",
  "toolbar": {
    "hovered": "button: Recording: Session report fixture (127.0.0.1:63766) - click to stop",
    "title": "Recording: Session report fixture (127.0.0.1:63766) — click to stop",
    "badge": {
      "text": "●",
      "color": [
        220,
        38,
        38,
        255
      ]
    }
  },
  "report": {
    "site": "Session report fixture · 127.0.0.1:63766",
    "counts": "3 issue groups · 5 occurrences",
    "groups": [
      "HTTP 500 | GET 127.0.0.1:63766/api/orders | × 3",
      "HTTP 500 | POST 127.0.0.1:63766/api/checkout | × 1",
      "Console error |  | × 1"
    ]
  },
  "investigate": {
    "before": {},
    "after": {
      "GET /api/orders": 1
    },
    "headline": "Reproduced"
  }
}
```
