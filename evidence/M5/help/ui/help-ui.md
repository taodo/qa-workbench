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
