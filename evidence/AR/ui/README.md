# AR-U evidence: Add to suite, Suites view, run and result (360 px)

Build: `dist` sha256 `6cdd22c813a0…` (`node scripts/dist-sha256.mjs`, 73 files), branch `m6-suite-regression`.

| File | What it shows | How it was made |
|---|---|---|
| `suite-ui.md` | 19 checks, all PASS (AR-U and M6-U) | `node tests/suite-ui.mjs` (Playwright, 360 px, stubbed `workspace.*` and `suite.*` replies only inside `tests/suite-stub.mjs`) |
| `ar-1-add-to-suite-sheet.png` | Add to suite sheet: name, "Will send: GET …", checks in words, suite picker | same |
| `ar-2-non2xx-confirm.png` | HTTP 404 sample: Save disabled until the QA confirms the expected status | same |
| `ar-3-workspace-add-to-suite.png` | API Workspace after a Send: uses the request as sent | same |
| `ar-4-suite-list.png`, `ar-5-suite-steps.png`, `ar-5b-authorize-origin.png` | Suite list, what Run will send, Authorize the origin | same |
| `ar-6-stopped.png` | Stop: "Stopped: N of 3 done, K not run", NOT RUN state | same |
| `ar-7-run-result.png` | First failure + reason first, expected/actual per check, evidence | same |
| `native-suite.md` | **Native acceptance, 12/12 PASS** in real Chrome 159 (Chrome for Testing), real side panel (360 px wide), real suite core, `fixtures/suite.mjs` | `node tests/native-suite.mjs` (solo) |

Native screenshots of the real panel are in `evidence/M6/ui/m6-n*.png`; the video and frames are described in `evidence/M6/ui/README.md`.

## Acceptance 1 and 6 (AR), native
- 1: from two independent GETs (`/courses` with "Response is a list", `/profile`) the suite "Course API" is created in the panel (steps 1 to 1c).
- 6: reload keeps suite, baseline and last result (6b); double click sends each request once (6); Stop shows done vs remaining (7: "Stopped: 2 of 3 done, 1 not run", slow server saw 2 requests); fake secret `QAW_FAKE_SECRET_9902` typed for one run only: 0 hits in IndexedDB (1 DB, 12 stores), saved suite, panel HTML and inputs after the run, session export; the fixture still accepted the key (8).

## Known limits
- The Timeline sheet sits inside the scrolling Timeline list; at 360 px it is readable but long. Native help screenshots uncrop it.
- Native test needs Windows input for Chrome's own host-permission prompt (`tests/native/ui.ps1`); if Windows asks a firewall question for a process, Cancel.
