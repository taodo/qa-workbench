# M5-UX1 + M5-UX2 native check (real Chrome, real side panel, real permission prompt)

Chrome product: Chrome/159.0.8154.6
Production manifest: no host_permissions. Fixtures: http://localhost:53081/ , http://127.0.0.1:53082/ (synthetic data).

- PASS 0 open the native panel, Start, capture the Flow D GET list (limit=1): native side panel viewport 360x655 CSS px (dpr 1.25); recording; the list request is in the timeline
- PASS UX2-1 open the captured list request in API Workspace and authorize (real Chrome prompt): prompt answered "Allow"
- PASS UX2-(a0)(b) before any edit: "Same as the original request"; the missing masked values are named next to Send; each link focuses its exact input: "Fill in before sending: token query, x-api-key header"; links: "token query" → placeholder-token, "x-api-key header" → placeholder-x-api-key
- PASS UX2-(a) change limit 1 → 2: the Send card shows "Query limit: 1 → 2" and the button says "Send edited request"; no typed value is shown: changes: Query limit: 1 → 2; button "Send edited request"; both masked values filled (password inputs), list shows no value
- PASS UX2-(c) Send once: the result and a plain-language comparison come BEFORE response headers/body: Original (captured in the browser) HTTP 200 · 3 ms Re-sent from Workbench (this send) HTTP 200 · 7 ms; summary: HTTP status: 200 → 200 (same) | items: 1 → 2 elements | apiToken: masked or unavailable on one side, not compared; detailed list still available (Added items.1 {"id":2,"label":"Beta"} Not comparable apiToken masked o)
- PASS UX1-0 back to the Timeline; generate many rows (30 × 200, 12 × 404): 45 network rows in the timeline
- PASS UX1-1 row counts in the native panel: Collapsed vs Expanded; Stop reachable in both: viewport 360x655: Collapsed 1 rows (list 177 px) → Expanded 6 rows (list 384 px); Stop visible + hit-testable in both
- PASS UX1-2 filter, opened row and reading position survive Collapse ⇄ Expand (real clicks); recording continues: filter "Active filters: HTTP 4xx ×" (12 of 45), 4th row stayed open, top row unchanged across 5 toggles; 2 new rows arrived during the toggles; Stop reachable
- PASS Stop recording: session ended

## Row counts (native side panel)

| State | Rows fully visible | List px | Row px |
|---|---|---|---|
| Collapsed | 1 | 177 | 102 |
| Expanded | 6 | 384 | 61 |

## Facts

```json
{
  "frames": [
    "01-timeline-recording.png",
    "02-fill-link-focus.png",
    "03-send-card-unchanged.png",
    "04-send-card-edited.png",
    "05-after-send-summary.png",
    "06-detailed-differences.png"
  ],
  "chrome": "Chrome/159.0.8154.6",
  "panelSize": {
    "w": 360,
    "h": 655,
    "dpr": 1.25
  },
  "summary": [
    "HTTP status: 200 → 200 (same)",
    "items: 1 → 2 elements",
    "apiToken: masked or unavailable on one side, not compared"
  ],
  "rows": {
    "collapsed": {
      "fully": 1,
      "listPx": 177,
      "rowPx": 102,
      "viewport": "360x655"
    },
    "expanded": {
      "fully": 6,
      "listPx": 384,
      "rowPx": 61,
      "viewport": "360x655"
    }
  },
  "framesDir": "C:/Users/admin/AppData/Local/Temp/claude/55155867f5bae909/56384b49-e988-4b75-a0a8-47f00359206b/scratchpad/frames"
}
```
