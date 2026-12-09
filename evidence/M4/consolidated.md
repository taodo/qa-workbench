# M4 consolidated verification (UI phase 2)

- Tested SHA: `724efe6` (code identical to `0568e34` for src/ and non-native tests; `724efe6` only adds a focus-steal retry to the two native tests). Branch `m4-api-workspace`.
- Chrome for Testing 159.0.8154.6, Windows 11, Node.js 24.
- `dist/` sha256 over all files (sorted, `sha256sum` of per-file sums): `c8a46a32b97669e3aa8379c1c0673d5e30077d01064d34f671ef67e4a6e983dd`.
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

## AC table (numbering assumed: the repo does not list AC01–AC14; mapped to the coverage list in the phase-2 instructions, see `uat/UAT-result.md`)

| AC | Coverage | Result | Evidence |
|---|---|---|---|
| AC01 capture → Open in API Workspace; non-Fetch row gives a reason | workspace-e2e (D, E), workspace-ui | PASS | workspace-e2e.md, m4e-*-1-inspector.png |
| AC02 inspector parts captured / redacted / unavailable / unsupported / truncated, no secrets | workspace-e2e, workspace-ui | PASS | m4-2-inspector.png |
| AC03 original evidence byte-identical after edit and Send | workspace-e2e (IndexedDB dump equal) | PASS | workspace-e2e.md |
| AC04 authorized GET; Authorize with production manifest; real Chrome prompt | workspace-e2e (production manifest shows Authorize; temp manifest grant), native-workspace (real prompt, Allow) | PASS | native-w2-prompt.png, native-w4-sent.png |
| AC05 edited query changes the response | workspace-e2e | PASS | m4e-*-2-replay-compare.png |
| AC06 comparison | workspace-e2e, workspace-ui | PASS | same |
| AC07 401/404/500 and network failure | workspace-e2e | PASS | m4e-*-3-http-500.png, m4e-*-4-network-error.png |
| AC08 POST confirmation | workspace-e2e, workspace-ui | PASS | m4e-*-5-confirm-post.png |
| AC09 saved requests survive an extension reload | workspace-e2e | PASS (reload by browser close and relaunch with same profile and id; `chrome.runtime.reload()` did not bring the worker back in headless) | m4e-7-saved-after-reload.png |
| AC10 exports valid and token-free | workspace-e2e, workspace-ui | PASS | m4e-D/E-collection.json |
| AC11 M4-T context | tab-context-ui, workspace-e2e, native-smoke | PASS | m4t-*.png, native-2/3-context-tab-*.png |
| AC12 tab isolation | workspace-e2e, native-smoke | PASS | workspace-e2e.md |
| AC13 same build, both APIs (D with CORS, E without) | workspace-e2e | PASS | workspace-e2e.md |
| AC14 360 px, no horizontal overflow | every UI test checks scrollWidth | PASS | all m4*.png |

## Limitations

- Headless host grant uses a temporary manifest copy (loopback hosts only), as in Sol's core test; the real prompt is covered natively on Chrome for Testing, not branded Chrome.
- Human UAT remains for: real web apps, the Authorize prompt on branded Chrome, and AC numbering confirmation.
- The old UAT launcher on 4710–4712 was not stopped (not mine); `uat-ports` was run on 4810–4814.
