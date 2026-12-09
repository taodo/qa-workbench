# M4 consolidated verification (UI phase 2)

- Tested SHA: `724efe6` (code identical to `0568e34` for src/ and non-native tests; `724efe6` only adds a focus-steal retry to the two native tests). Branch `m4-api-workspace`.
- Chrome for Testing 159.0.8154.6, Windows 11, Node.js 24.
- `dist/` sha256 over all files (sorted, `sha256sum` of per-file sums): `73741202f2f7a8e868c1db8bf901dafb4338c69ae8e7744ff5ac2813e7231e2c`.
- Evidence of older milestones that these commands overwrite was restored with `git checkout`; only `evidence/M4/` is kept.

| Command | Result |
|---|---|
| `npm run build` | PASS |
| `npm test` | PASS (37 tests) |
| `node tests/live.mjs` (test:e2e) | PASS |
| `node tests/panel.mjs` (test:e2e:panel) | PASS |
| `node tests/evidence.mjs` (test:e2e:evidence) | PASS |
| `node tests/assertions-live.mjs` | PASS |
| `node tests/technical-live.mjs` | PASS |
| `node tests/workspace-live.mjs` (test:e2e:workspace, Sol) | PASS |
| `node tests/d1-onboarding.mjs` | PASS |
| `node tests/e-ui.mjs` | PASS (strip budget 92 px) |
| `node tests/technical-ui.mjs` | PASS |
| `node tests/tab-context-ui.mjs` | PASS (6 checks) |
| `node tests/workspace-ui.mjs` (stubbed worker, 360 px) | PASS (13 checks) |
| `node tests/workspace-e2e.mjs` (real worker, fixtures D and E) | PASS (26 checks) |
| `node tests/uat-ports.mjs` (Flows A–E) | PASS, run with `QAW_FIXTURE_PORT_A..E=4810..4814` because a stale `fixtures/uat-launch.mjs` (PID 27764, not started by this work, 3-flow build) holds 4710–4712; it was left running |
| native, solo: `tests/native-smoke.mjs` (context line on tab A and B) | PASS |
| native, solo: `tests/native-copy.mjs` | PASS |
| native, solo: `tests/agent-uat.mjs` | PASS |
| native, solo: `tests/native-workspace.mjs` (real Chrome permission prompt) | PASS |

Native history: in the first full run, native-smoke and native-workspace failed at the toolbar action while the machine's own Chrome windows were open; solo reruns passed, and the final solo run of all four passed at `724efe6`. Root cause of the earlier "QA Workbench item not found": Windows would not give foreground to the test Chrome, so the click landed elsewhere. `tests/native/ui.ps1` now raises the window (Alt tap + ShowWindow + BringWindowToTop), refuses to click unless the test Chrome is in front, and the tests retry the action up to 3 times.

## AC table (Tao's AC01–AC14 numbering; lead remapped Sonnet's table)

| AC | Coverage | Result | Evidence |
|---|---|---|---|
| AC01 select a captured request, open API Workspace | workspace-e2e (D, E), workspace-ui | PASS | workspace-e2e.md, m4e-*-1-inspector.png |
| AC02 request/response data displayed, part status captured/redacted/unavailable/unsupported/truncated | workspace-e2e, workspace-ui, workspace-live (detail vs server log) | PASS | m4-2-inspector.png, core/workspace-live.json |
| AC03 editing does not modify original evidence | workspace-e2e and workspace-live (IndexedDB byte-identical) | PASS | workspace-e2e.md |
| AC04 authorized GET returns the actual response | workspace-e2e (production manifest shows Authorize; temp manifest grant), native-workspace (real Chrome prompt, Allow, one Send) | PASS | native-w2-prompt.png, native-w4-sent.png |
| AC05 edited query parameter changes the response | workspace-e2e, workspace-live (server log: one extra request, new limit) | PASS | m4e-*-2-replay-compare.png |
| AC06 original vs replay comparison | workspace-e2e, workspace-ui, npm test | PASS | same |
| AC07 4xx/5xx and network failure presented correctly | workspace-e2e, workspace-live | PASS | m4e-*-3-http-500.png, m4e-*-4-network-error.png |
| AC08 saved requests survive extension reload | workspace-e2e, workspace-live | PASS (browser close and relaunch with same profile/id; `chrome.runtime.reload()` did not revive the worker headless) | m4e-7-saved-after-reload.png |
| AC09 sanitized cURL and Postman exports valid | workspace-e2e (Postman JSON parsed, v2.1 schema), npm test, Git Bash quoting check (core) | PASS | m4e-D/E-collection.json |
| AC10 sensitive data not persisted or exported | workspace-live and workspace-e2e: 0 fake-token hits in IndexedDB and exports; typed placeholder values absent from storage | PASS | core/verification.md, workspace-e2e.md |
| AC11 recorded vs current tab distinguishable | tab-context-ui, workspace-e2e, native-smoke | PASS | m4t-*.png, native-2/3-context-tab-*.png |
| AC12 functional tab isolation intact | workspace-e2e, test:e2e, technical-live, native-smoke | PASS | workspace-e2e.md |
| AC13 M1–M3 acceptance tests pass | regression table above (all 19 commands) | PASS | this file |
| AC14 same build across different web APIs | workspace-e2e and workspace-live on D (CORS) and E (no CORS, different routes and shapes) | PASS | workspace-e2e.md |

Also checked (F3 / Design): POST needs confirmation, Cancel sends nothing (PASS, m4e-*-5-confirm-post.png); 360 px without horizontal overflow (PASS, every UI test).

All results are agent tests (Chrome for Testing), not human UAT.

## Limitations

- Headless host grant uses a temporary manifest copy (loopback hosts only), as in Sol's core test; the real prompt is covered natively on Chrome for Testing, not branded Chrome.
- Human UAT remains for: real web apps and the Authorize prompt on branded Chrome.
- The old UAT launcher on 4710–4712 was not stopped (not mine); `uat-ports` was run on 4810–4814.

## AC11 follow-up (same-title tabs)

When the viewed tab is not the recorded tab but has the same title and host, the line reads "Currently viewing: another tab with the same title (<host>)." instead of repeating the title. New case in `tests/tab-context-ui.mjs` (7 checks, screenshot `m4t-4-same-title-other-tab.png`). Re-run after the change: tab-context-ui PASS, workspace-ui PASS, e-ui PASS, native-smoke (solo) PASS; `native-3-context-tab-b.png` regenerated. dist sha256 above is for this build.
