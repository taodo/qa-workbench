# Session report + Lite native story (real Chrome, real side panel and popup, local fixture)

Chrome product: Chrome/159.0.8154.6
Fixture: http://127.0.0.1:58329 (fixtures/report.mjs).

- PASS 1 Default is Full: clicking the toolbar icon opens the panel; the Full / Lite radios sit under the title (no Settings); choose "Quick popup (Lite)": Full by default (panel opened), Lite chosen with one click on the radio and stored (uiMode = lite), panel closed
- PASS 1b Idle: the toolbar icon has no dot and no badge (real toolbar, popup and panel closed): 6 frames at 1:1, red pixels 0,0,0,0,0,0; badge text empty
- PASS 2 Lite: click the toolbar icon: the popup names the tab; Start recording: the popup closes and recording begins: popup named "Session report fixture", closed after Start; toolbar title says Recording
- PASS 3 One breathing red dot is on the real toolbar icon while the popup is closed (30 frames at 1:1 over about 4 s), the badge text is empty, and the tooltip names the recorded tab: 30 frames: dot 21-21 px, strength 145-185 (breathing); badge text empty; tooltip "Recording: Session report fixture (127.0.0.1:58329) — click to stop"
- PASS 4 Test the site (HTTP 500 three times, an object list, a failing checkout, a console error), then work in ANOTHER tab: fixture saw {"GET /":2,"GET /favicon.ico":3,"GET /api/orders":3,"GET /api/items":1,"POST /api/checkout":1}; the active tab is now "Another tab"
- PASS 5 With another tab active, the icon opens the popup naming the ORIGINAL tab and Stop recording: popup named "Recorded tab Session report fixture · 127.0.0.1:58329"; Stop clicked
- PASS 6 The panel opens on the report of the original tab: site, time, issue groups, Finishing… gone: Session report fixture · 127.0.0.1:58329 · 3 issue groups · 5 occurrences · 3 groups
- PASS 6b After Stop the dot is gone: the toolbar icon is the plain icon again (real toolbar, 6 frames at 1:1), badge text empty, tooltip back to "Open QA Workbench": red pixels per frame 0,0,0,0,0,0; title "Open QA Workbench"
- PASS 6c Switching views from a scrolled position: the chosen section starts just below the status strip (real side panel, real clicks): scrolled 690/691 in the report -> Timeline section 142px below the strip (scrollTop 498)
- PASS 7 Investigate failure on the repeated HTTP 500: the plan names the one GET, the verdict is Reproduced, and the fixture counted exactly ONE more GET /api/orders (POST and console: 0): Reproduced; fixture counter {"GET /api/orders":1} (one more GET /api/orders)
- PASS 8 Investigate the failed POST and the console error: Not replayed, 0 requests sent, the fixture counter does not move: POST and console groups: Not replayed, 0 requests sent; counter unchanged {"GET /api/orders":1}
- PASS 9 The server recovers (HTTP 200): Investigate again says "Not reproduced on this attempt" after one more request: Not reproduced on this attempt; one more GET /api/orders
- PASS 10 After viewing the report the mode is still Lite: the next click on the icon opens the popup (not the panel): ui.getMode = lite; the icon opened the popup, no panel
- PASS 11 Full still works: "Use Full panel" opens the panel and switches the mode; the icon then opens the panel; Start/Stop in the panel lands on the report: Use Full panel → mode full; icon opens the panel; closed and reopened while recording (same #1289094906 · 127.0.0.1:58329, session 4d260a89); Stop in the panel shows the report
- PASS 12 The extension worker logged no toolbar update failure during the whole story: worker console errors/warnings: 0

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "extensionId": "agcdipblmgkaomniiifemeaoeippnbmi",
  "toolbar": {
    "hovered": "button: Recording: Session report fixture (127.0.0.1:58329) - click to stop",
    "title": "Recording: Session report fixture (127.0.0.1:58329) — click to stop",
    "badge": "",
    "dot": {
      "frames": 30,
      "minPixels": 21,
      "strength": [
        145,
        185
      ]
    }
  },
  "report": {
    "site": "Session report fixture · 127.0.0.1:58329",
    "counts": "3 issue groups · 5 occurrences",
    "groups": [
      "HTTP 500 | GET 127.0.0.1:58329/api/orders | × 3",
      "HTTP 500 | POST 127.0.0.1:58329/api/checkout | × 1",
      "Console error |  | × 1"
    ]
  },
  "viewSwitch": {
    "before": {
      "top": 690,
      "max": 691,
      "strip": 87,
      "nav": -376,
      "view": 655
    },
    "after": {
      "top": 498,
      "max": 1109,
      "strip": 87,
      "nav": 229,
      "view": 655
    }
  },
  "investigate": {
    "before": {},
    "after": {
      "GET /api/orders": 1
    },
    "headline": "Reproduced"
  },
  "reopen": {
    "tab": "#1289094906 · 127.0.0.1:58329",
    "session": "4d260a89"
  }
}
```
