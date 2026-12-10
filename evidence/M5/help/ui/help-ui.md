# M5-H in-app illustrated user guide: UI evidence

Tested code SHA: b6974470afabac0f8d7c3a8d1190b5ad995ca495 (HEAD at test time; build from this tree).
dist sha256 (all dist files sorted by path, contents concatenated, `node scripts/dist-sha256.mjs`): a6ec09886b07efd6bf9de0a75f946985242a3ee6945bd44a2af8db278b348276  (56 files)

## Commands and results (all exit 0)
- npm run build: OK
- node tests/help-ui.mjs (Playwright): 15 PASS (26 images decode, no external requests, 5 headings x 8 sections, 11/8 steps, deep links, one reused tab, closing keeps recording)
- node tests/native-help.mjs (native Chrome side panel): 11 PASS (steps 0-10)
- Regression on the previous code (before the nav CSS-only fix and caption edits): npm test 56; panel 13 (16 tab-stop budget); e-ui 5 (92 px strip); workspace-ui 15; ux-ui 6; perf-ui 23; tab-context-ui 7; workspace-e2e 26; perf-e2e 14; native-m4m5 11. After the fix panel.mjs and e-ui.mjs were re-run and pass.
- Regenerated evidence from re-runs outside evidence/M5/help was reverted.

## Screenshot method
Real native Chrome side-panel target via CDP Page.captureScreenshot (360x655 CSS, dpr 1.25; viewport temporarily 360x1500 @2x for tall crops). Callouts drawn afterwards. Permission dialog is Chrome's own, cropped. Fixture secrets are synthetic. FAIL threshold uses the real smoke JTL (70 samples, 17 errors = 24.2857 %, error-rate limit 5 %); the failing requests are intentional.
Guide images: src/help/img/*.png (26, ~2.2 MB).

## Limitations / unverified
- Leaving the Workspace view inside the panel re-opens the request with a fresh draft (existing behaviour, documented in the guide); opening/closing the guide does not.
- JMeter GUI File>Open of the export is unverified; only non-GUI run verified.
- Chrome debugger-banner Cancel behaviour: source-based, manual check pending.
- "Export unavailable while recording" comes from code, not facts.md. "Not defects" examples come from the UAT guide.
- Chrome permission-dialog wording is version dependent; k6 [::1] Base URL is specific to this machine.
- Narrow (<760 px) help nav: fixed in the last commit (panel .help-nav margin collision); verified by help-ui only, not re-screenshotted.

---

## Review corrections (Sol's review.md, HEAD 02386b2)

Tested code SHA: e487aa0d500b3ea15b8dc8b2a13c97ec87df00f3
dist sha256: 86b4d936b43087df9fcf8f9c7a13db9541dfb743c3d994df8a0fd4ba266a56cf  (56 files)
Re-runs on this build (all exit 0): help-ui 15 PASS; native-help 11 PASS (solo); panel 13; e-ui 5; workspace-ui 15; ux-ui 6; perf-ui 23; npm test 56 pass / 0 fail. Regenerated evidence outside evidence/M5/help was reverted. evidence/M5/help/ui files above are from this re-run.

### WRONG rows (10) - all fixed
| Row (review) | Result |
| --- | --- |
| Live Capture 94 / Capabilities 435 non-JSON | fixed: profile body checks need readable JSON; Workspace shows/inspects supported text and form bodies; body format alone is not a defect |
| Findings 159 summary click | fixed: expand group, then Open timeline row / Open console row / Open in Findings |
| API Workspace 216/230/400 typed value | fixed: reused for later sends from the open draft, cleared on view reload, never saved/exported (step 7, auth section, Capabilities) |
| API Workspace 223 Detailed differences | fixed: status, duration and observable JSON differences; masked/unavailable = Not comparable |
| aw-12-save.png callout 2 | fixed by relabel: caption says Save as new (draft already saved; first save reads Save request); step 11 mentions Update saved request / Save as new |
| Performance Lab 330 NOT EVALUATED | fixed: PASS/FAIL show expected/actual/samples; NOT EVALUATED shows a reason (step 7, How to read) |
| Export 350 never secrets | fixed: omits Send values, masks recognized sensitive data, review before sharing; API Workspace exports may contain supported draft body content |
| Export 376 unavailable while recording | fixed: session export appears after stop/interrupt; Workspace and run exports are independent of recording |
| Capabilities 410/436 omitted = manual | fixed: table is an overview; use the limitations list; fallback bullet reworded |
| (also Capabilities 435) | covered above |

### IMPRECISE rows (28)
Fixed: Getting Started 35 (local evidence, no AI, Send goes to target), 44 (side depends on Chrome), 63 (Start can be briefly disabled), 64 (empty list: repeat while recording, check filters); Live Capture 75 console masking/JSON fields, 86 Expand = remaining height; Assertions 141 :redacted wording; Findings 160 caption (Ran outlined, Did not run below), 170 Not defects, 177 pattern-based masking; API Workspace 185/188 "exactly", 200 assertion verdict (PASS/FAIL/INCONCLUSIVE, Send does not run them), 213 button label depends on authorization, 218 Deny/prompt wording, 230/234 mask lists (added xsrf, pass, passwd, case-insensitive, credential-shaped values), 237/254/434 cookie and 401/403 wording, 239 fixture values, 242/258/399 page reflects changes later, 259 reload from capture or saved copy; Performance Lab 282-286 ramp-up whole seconds, Base URL scheme/host/port, 300/339 import line errors and k6 default timestamp, 309 p95 definition, 314/332 evidence links and masked exports, 325/333 engine differences, 340/342-343 error causes and PASS scope; Capabilities 399-402 scheme+host permission and draft value reuse.
Kept (accurate; the review only asks for optional detail):
- Live Capture 72/75 Timeline contents and row-appearance timing: wording is correct, the 1,000-row cap and filters are already in Common issues.
- Assertions 111/114/117 profile check detail: linked-request uniqueness is already explained under INCONCLUSIVE.
- Performance Lab 282-286 `${name}` and `__P`/`__ENV` mechanics: implementation detail the UI hides; left out for concision.

### Lead nits
- pl-6-result-fail.png regenerated from the native panel (same real JTL): callouts now 1 Overall, 2 p95 PASS, 3 error-rate FAIL, 4 Per step; caption updated. Other screenshots unchanged.
- Duplicate "How to use" in the nav and the view heading: left as is. The nav button is view-aware and help-ui / native-help use it (steps 9, view-aware check), so hiding it needs test changes; no budget impact either way.
