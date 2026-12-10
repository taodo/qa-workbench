# M5-UX1 Timeline Expand / Collapse (Playwright, 400 px wide side panel, real extension)

- PASS toggle: Expand button beside the Timeline heading, keyboard reachable, aria-expanded + label switch: Enter expands, Space collapses; label Expand/Collapse; focus stays on the button; outline visible
- PASS row counts at 400x700: Expanded shows clearly more request rows than Collapsed: collapsed 2 rows (list 190 px) → expanded 10 rows (list 428 px); row ≈ 42 px; collapsed again 2; Stop visible and clickable in both without scrolling the panel (expanded)
- PASS row counts at 400x620: Expanded shows clearly more request rows than Collapsed: collapsed 2 rows (list 190 px) → expanded 8 rows (list 348 px); row ≈ 42 px; collapsed again 2; Stop visible and clickable in both without scrolling the panel (expanded)
- PASS state kept: active filter, opened row and reading position survive Expand → Collapse → Expand: filter "Active filters: HTTP 4xx ×" (15 of 42), row 12f67139 open, top row 12f67139 kept across 4 toggles
- PASS recording continues while toggling: follow-latest and "Jump to latest" stay correct: 7 new rows arrived across 5 toggles; follower stayed at the newest row, reader kept row 12f67139, Jump to latest (n new) worked
- PASS Stop stays reachable while expanded and works; panel has no horizontal overflow: Stop clicked in the expanded layout; session ended

## Row counts (rows fully visible in the request list, best case: panel scrolled so the list is as high as possible)

| Panel size | Collapsed | Expanded | Collapsed list px | Expanded list px | Row px |
|---|---|---|---|---|---|
| 400x620 | 2 | 8 | 190 | 348 | 42 |
| 400x700 | 2 | 10 | 190 | 428 | 42 |
