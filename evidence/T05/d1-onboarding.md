# T05 D1 – first-time onboarding, mode, Create profile, No match

Tested SHA: 57f2083c9fa5cb9f0574914b5a9d6e4fe7532424 (src/sidepanel changes + tests + guide; no change to capture, normalize, rules, profiles or events.ts).
dist/ sha256: 1e62f5024202ea10cca8382763d4ee653ed4c213cb454e13976ade10f2424ce5 (12 files, unchanged across the native run).
Chrome for Testing 159.0.8154.6, Windows. E1–E5 not implemented.

## What changed (src/sidepanel only)
1. Mode line next to Start (`data-testid=mode`): "Monitoring only: no assertions run" or "Validating: profile <name> · <n> assertions · matches <METHOD host route>". Option renamed "No profile (monitoring only)".
2. Profile selector, Edit selected profile and a **Create profile** button moved into the top section, before Start.
3. Create profile: hint "Record once, then pick a JSON request to map." with no events; with events, a list of mappable (readable JSON) requests, each with "Map this request". The same button is now visible on every mappable timeline row without expanding; non-JSON rows have none.
4. "No match" card when a profile is active and 0 requests match: requests seen, profile matcher vs the routes seen, buttons "Pick a sample to map" / "Edit profile".
5. No assertions: Findings says "No assertions ran: …This is not a pass" (no profile, or no matching request); the session summary has an "Assertions:" line.

## Proof
- Native side panel (toolbar click), first-time path with no stored profiles, both flows: `evidence/T05/agent-run.md` (tests/agent-uat.mjs): mode reads monitoring-only → Findings "No assertions ran" → Create profile list (`A-1-create-list.png`, `B-1-create-list.png`) → map + 3 assertions → save → dropdown shows the profile, mode "Validating…" → run → verdicts equal the fixture table (3 FAIL, 7 skipped) → Mark Bug, screenshot, Copy report on the exact request → Stop adds 0.
- 360 px Playwright run (`tests/d1-onboarding.mjs`, `d1-onboarding-playwright.md`): first run with 0 profiles → monitoring-only mode, dropdown ["No profile (monitoring only)"], Create profile hint; record Flow A sample; Create profile lists /catalog/:redacted/list; map + save; mode switches to Validating; run shows the FAIL card for #2 (expected "array", actual "string"); edit profile, reload panel: profile still present and selectable; Flow A profile on Flow B → No match with reason; Findings shows "No assertions ran: no captured request matched".
- 360 px screenshots: `d1-360-monitoring-not-started.png`, `d1-360-validating-not-started.png`, `d1-360-no-match.png`, `d1-360-create-list.png` (also `d1-360-create-hint.png`, `d1-360-findings-fail.png`). Each checked for no horizontal overflow.
- Regressions on this SHA, all pass: npm test (23/23), test:e2e, test:e2e:panel, test:e2e:evidence, test:smoke:native, test:agent-uat, test:d1, tests/assertions-live.mjs. Test edits: tests/panel.mjs keyboard order now profile select → Create profile → Start (new controls before Start); tests/agent-uat.mjs follows the Create profile path.
- uat/UAT-guide.md and uat/UAT-result.md rewritten for the new UI.

## Notes
- The matcher host includes the port (e.g. `localhost:55716`), as captured; the mode and No match text show it.
- Regression runs rewrite evidence/T01–T04 files locally; those were restored with git checkout and are not part of this commit.
