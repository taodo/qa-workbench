# M6-U evidence: baseline and comparison (360 px)

Build: `dist` sha256 `6cdd22c813a0…`, branch `m6-suite-regression`. Same extension build and same suite "Course API" throughout the native story.

## Section-8 story (native Chrome, real side panel, `fixtures/suite.mjs`)
Log: `native-suite.md` (also copied to `evidence/AR/ui/`). **12/12 PASS.**

| Step | Result | Screenshot (real panel) |
|---|---|---|
| 2 Good run, Set as baseline | 2 PASS; baseline only after the click | `m6-n3-good-run.png` |
| 3 Changed run | exactly **1 new failure** ("New failure in: GET /courses"); baseline `array`/`array` vs current `array`/`object`; evidence of both runs; /profile PASS | `m6-n4-new-failure.png` |
| 4 Reset run | **Matches baseline · No new failures**, no Fixed | `m6-n5-matches-baseline.png` |
| 5 Edit /profile query | **Changed** for that step ("Request changed since the baseline"), not a failure | `m6-n6-changed.png` |
| 6 Fixed (separately) | baseline on a Changed run asks once to replace; then Good: **1 fixed** | `m6-n7-replace-baseline.png`, `m6-n8-fixed.png` |
| 6b Reload | suite, baseline, last result and comparison persist | – |
| 7 Stop / 8 secret | see `evidence/AR/ui/README.md` | `m6-n9-stopped.png`, `m6-n10-secret-run.png` |

Stubbed 360 px UI checks (`node tests/suite-ui.mjs`, report in `evidence/AR/ui/suite-ui.md`): `m6-1` … `m6-7` PNGs.

## Clip
- `qa-workbench-suite-regression.mp4` (1080p H.264, about 55 s, 9 scenes: record, add to suite, suite, good run, baseline, **one new failure**, reset = matches baseline). Real Windows screenshots of the real Chrome window. **Not committed** (15.7 MB, same as the M5 site-run video); re-create with `node tests/native-suite.mjs` then `node tests/native/render-suite-clip.mjs`.
- `scenes/` (frames and captions the video is made from) and `frames/` (all native window screenshots) are committed.

## Guide screenshots
`src/help/img/su-1…su-6` are cropped, call-out annotated captures of the same native run, used in the new guide section "Suites & Baseline".
