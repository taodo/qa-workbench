# M5-UX1 + M5-UX2: UAT feedback fixes (Timeline Expand / Collapse, Workspace send clarity)

Source: Tao's human UAT of M4 + M5 on branch `m5-performance-lab` (changed limit 1 → 2, re-sent, saw "Added items.1"; Export JSON/Markdown fine).
Both fixes are UI only (`src/sidepanel/*`, `panel.css`). No change in `src/workspace`, `src/perf`, `src/summary`, `src/export` or other core modules.

- **Tested code SHA:** `c599a26f2f21cce2fceb35f1e32d8c63985df2a2` (code, tests and UAT guide). HEAD after this evidence is committed on top of it.
- **dist sha256** (all 27 files under `dist/`, sorted by relative path with `/`, contents concatenated, SHA-256): `d79f4b13f00451f125d0d8355adf6a393a48a067aefcce686ff8b797b938fea8`.
  The earlier consolidated value (`15b4bb7d…`) was computed by a method I could not reproduce (I rebuilt 396ee0f and tried path/content/hash-list variants, none matched), so this document states its method explicitly. The same method on a clean build of the previous tested code 396ee0f gives `3a37dea813ae7e6790c322fbe11c4b9afc97fd0dab47725b8c486768e87c2efe`, for comparison.

## What changed

### M5-UX1 Timeline Expand / Collapse
- A toggle button sits right next to the *Timeline* heading (`data-testid=timeline-expand`, label **Expand** / **Collapse**, `aria-expanded`, `title`). It is a normal button: Tab reaches it, Enter and Space toggle, the focus outline shows, focus stays on it after a toggle.
- **Collapsed = exactly today's layout** (no CSS applies; a test checks that collapsing again restores the same row count).
- **Expanded** (`.tl-expanded` on the panel, CSS only): the header block, session summary, issue summary and export bar, verdict list, no-match card, tips, and the filter controls (action buttons, Host/Method/Status selects, "More filters") fold away; the request list takes the remaining height. What stays: the sticky status strip with **Stop recording** (never needs scrolling), the view switch (Timeline / Findings / API Workspace / Performance Lab, slightly more compact), the Search box and the *Active filters* chips (removable). Row spacing is tighter, and **Map this request** is shown only on an opened row (otherwise every row cost a third line).
- State is kept because nothing is remounted: the same `Timeline` stays mounted, so active filters (App state), opened `<details>`, and follow-latest state survive. The reader's position is anchored on the top visible row (row heights differ between the layouts, so keeping `scrollTop` alone would show a different row); a follower is kept on the newest row by a `ResizeObserver`. Recording is untouched: rows keep arriving, "Jump to latest (n new)" stays correct.

### M5-UX2 API Workspace send flow
The Send card (`src/sidepanel/Workspace.tsx`, helpers `draftChanges.ts`, `responseSummary.ts`) now answers three questions at the step where they matter:
1. **What am I about to send that differs from the first time?** "Changes from the original request": one plain line per change, e.g. `Query limit: 1 → 2`, `Method: GET → POST`, `Header X-Foo: added`, `Body: changed`; "Same as the original request." when nothing changed. Baseline = `draftFromDetail(detail)` (the captured original); when there is no captured original (a saved request whose capture is gone) the baseline is the saved draft and the card says so ("Changes from the saved request"). Header values are never printed; credential-like query values (token, key, secret, auth, session …) are never printed; placeholders stay `{{redacted:…}}`; replacement values typed into the password fields are not an input to the helper, so they cannot appear.
   The button label rule (one rule, always): **Send edited request** when there are changes, **Send request again** when there are none ("Sending…" while in flight). The confirmation step for non-safe methods is unchanged.
2. **What is still missing?** "Fill in before sending: token query, x-api-key header": each name is a link that scrolls to and focuses the exact password input. The protection is unchanged: values are transient, `type=password`, never saved or exported; core validation still blocks the send.
3. **What did the server return differently?** After a send the outcome region takes focus and shows, in this order: result line (HTTP status, duration), **What the server returned differently** (labelled "Original (captured in the browser)" and "Re-sent from Workbench (this send)", then plain lines like `HTTP status: 200 → 200 (same)`, `items: 1 → 2 elements`; arrays → element counts, scalars → actual values, objects → added/removed keys, at most 6 lines then "+N more"), a **Detailed differences (n)** disclosure holding the previous list (status, duration, Added / Removed / Changed / Type changed / Not comparable), and only then Response headers and Response body, unchanged. Wording stays "Observations — not a verdict".

### UAT guide
`uat/UAT-guide.md` top section: steps 4–5 (Send card, "Send edited request", Fill in before sending, result placement, Detailed differences, optional Expand step) and the matching M4 steps 5–8 and 10. `UAT-result.md` is untouched.

## Screenshots (this folder)
| What | File |
|---|---|
| Collapsed, 400×700 | `ux1-400x700-collapsed.png` |
| Expanded, 400×700 | `ux1-400x700-expanded.png` |
| Collapsed / Expanded, 400×620 (1366×768 window) | `ux1-400x620-collapsed.png`, `ux1-400x620-expanded.png` |
| Native side panel, Collapsed / Expanded | `native-ux1-1-collapsed.png`, `native-ux1-2-expanded.png` |
| UX2 native, before send (unchanged, missing values named) | `native-ux2-1-before-send.png` |
| UX2 native, edited: "Query limit: 1 → 2", "Send edited request" | `native-ux2-2-edited-before-send.png` |
| UX2 native, after send (result, summary, then headers) | `native-ux2-3-after-send.png` |
| UX2 Playwright 360 px: changes list incl. method/query/header/body; fill-link focus; after send | `ux2-1-before-send-changes.png`, `ux2-2-fill-link-focus.png`, `ux2-3-after-send-summary.png` |
| **Clip** (5 frames of the native panel, 164 KB) | `ux2-send-flow.gif` |

The clip is a slideshow of PNG frames captured from the real native side panel with CDP `Page.captureScreenshot` at five points of the Flow D flow (unchanged + missing values named → fill-link focus → edited, "Send edited request" → after send, summary → Detailed differences open), encoded by `make-gif.mjs` (gifenc + pngjs installed in a scratch dir, not in the project). Masked values are not in it: the masked-value fields are `type=password` (they render as dots, and the frame that shows them is captured before anything is typed), and the test asserts the visible text of the panel contains none of the five fixture secrets before and after the send.

## Row counts (rows fully visible in the request list; best case for the reader: panel scrolled so the list is as high as possible)
| Where | Panel size (CSS px) | Collapsed | Expanded | List height collapsed → expanded |
|---|---|---|---|---|
| Playwright, real extension, real capture (42 rows) | 400 × 700 | **2** | **10** | 190 → 428 px |
| same | 400 × 620 (≈ 1366×768 window) | **2** | **8** | 190 → 348 px |
| **Native side panel**, Chrome 159, real window | 360 × 655 (native default width) | **1** | **6** | 177 → 384 px |

Rows are 42 px when closed in the expanded layout (two lines). In the collapsed layout a JSON row also carries a "Map this request" line (≈ 83–102 px), so Collapsed shows 1–2 rows: that is today's layout, not a degraded one. Stop recording was visible and hit-testable in both states in all three measurements (expanded needs no panel scrolling).

## Budgets
- `panel.mjs` tab-stop budget (16): unchanged and green. The toggle adds one stop after the filter controls; the existing loop still reaches the first timeline row within 16 stops.
- `e-ui` strip budget (92 px): unchanged and green. The strip is not touched in the collapsed layout (expanded only reduces its top padding).

## Commands and results (all on tested code `c599a26`; each Chrome test run alone)
| Command | Result |
|---|---|
| `npm test` (build + `node --test tests/*.test.mjs`) | **56 pass, 0 fail** (11 new in `tests/ux-helpers.test.mjs`) |
| `node tests/ux-helpers.test.mjs` unit tests: draft changes (unchanged draft, method/query/header/body, masked placeholders never revealed, typed credential values never printed, url, clipping), placeholder labels, response summary (arrays, scalars, objects, same-count arrays, type change, not comparable, no differences, caps and "+N more") | included in the 56 |
| `node tests/ux-ui.mjs` (new; Playwright, real extension, 400 px) | **6 PASS** (toggle + keyboard, row counts at 700 and 620, filter/open row/reading position kept over 4 toggles, follow-latest and Jump to latest while recording, Stop reachable and works) |
| `node tests/workspace-ui.mjs` (stubbed worker, 360 px; 2 new UX2 checks) | **15 PASS** |
| `node tests/panel.mjs` | 13 PASS |
| `node tests/e-ui.mjs` | 5 PASS |
| `node tests/perf-ui.mjs` | 23 PASS |
| `node tests/tab-context-ui.mjs` | 7 PASS |
| `node tests/workspace-e2e.mjs` (real worker, fixtures D and E; now also asserts the plain summary `items: 1 → 2 elements`) | **26 PASS** |
| `node tests/perf-e2e.mjs` | **14 PASS** |
| `node tests/native-ux.mjs` (new; real Chrome, real side panel, real permission prompt answered Allow) | **9 PASS** (UX2 a/b/c on Flow D, UX1 row counts, filter/open row/position kept with real mouse clicks while 2 new rows arrive, Stop) → `native-ux.md` |
| `node tests/native-m4m5.mjs` (M4 → M5 path, labels changed) | **11 PASS** (JMeter 5.6.3 and k6 2.4.0 on the downloaded plans) → rerun record in `native-m4m5-ux-rerun.md` |

Runs of the non-native tests that preceded the last commit used identical `src/`; after the commit `npm test`, `workspace-ui` and `ux-ui` were run again on the final tree.
Evidence files that those runs regenerate in tracked folders (`evidence/M4`, `evidence/T02`, `evidence/T05E`, `evidence/M5/*` older screenshots, `native-m4m5.md`, `native/*`) were reverted (`git checkout`); only new `ux*`/`native-ux*` files, the clip, `make-gif.mjs`, `native-m4m5-ux-rerun.md` and this document are added.

## What the user can now read, at the step where it matters (Flow D, native panel)
(a) before Send: "Changes from the original request: Query limit: 1 → 2"; button "Send edited request".
(b) before Send: "Fill in before sending: token query, x-api-key header", each name focuses its own password input.
(c) after Send: "Original (captured in the browser) HTTP 200 · 3 ms / Re-sent from Workbench (this send) HTTP 200 · 7 ms", `HTTP status: 200 → 200 (same)`, `items: 1 → 2 elements`, `apiToken: masked or unavailable on one side, not compared`; Detailed differences (2) still lists "Added items.1" and "Not comparable apiToken". No header or JSON path needs reading.

## Limitations
- Expanded hides, by CSS only, the header, summaries, export bar, filter selects and "More filters" (the Search box and the *Active filters* chips stay); **Map this request** appears only on an opened row while expanded. Collapse brings everything back. Keyboard users therefore reach "Map this request" by opening the row first when expanded.
- The native side panel was 360 CSS px wide (Chrome's default width) in this run, not 400; the 400 px figures come from the Playwright panel page. Either way Expanded shows 4–6× the rows of Collapsed in the same panel size, but exact counts depend on row height (42 px closed rows in expanded; 83–102 px rows with the map button in collapsed).
- The row-count measurement uses the best case for Collapsed (panel scrolled so the list is as high as possible). A reader who has not scrolled sees the list partly or fully below the fold.
- The response summary reads the same data the comparison uses. Observations inside arrays collapse to one line for the outermost array ("n elements, same count; k of them differ" when only element contents changed); at most 6 body lines are shown, then "+N more (see Detailed differences)". Values are clipped to 40 characters. Masked fields appear as "masked or unavailable on one side, not compared".
- "Fill in before sending" labels come from where each placeholder sits (header or query name, URL path, request body); a placeholder reused in several places shows the first place plus "(+N more places)".
- Changes list: only values of non-credential query parameters are printed; header changes show the name and "changed/added/removed" only. A user-typed secret in a normal field is displayed by that field as before (this task did not change the editor).
- The clip is a 5-frame slideshow of real native-panel frames, not a continuous recording. `workspace-ui` uses a stubbed worker (as before); the real worker is covered by `workspace-e2e` and the native tests.
- The `dist` hash method is stated above because the earlier method could not be reproduced.
