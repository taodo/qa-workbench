# M5-R UX: API Workspace → Test performance → Run locally (phase 2)

## What was built
- **API Workspace · Test performance**: uses the request exactly as it was sent (a snapshot taken on a successful Send; later unsent edits are not included, typed secret values never are). No send yet → "Send first". Empty scenario → new; non-empty → Add to current scenario / Cancel (never overwrites). No "Save request" needed.
- **Performance Lab · Run locally** card: runner status (setup steps with the exact extension ID and command), "What will run" confirmation (method, host, route, real target, engine, users/ramp-up/duration/think time/thresholds), blockers with fixes, password fields for secret names (memory only, cleared after start), one Run (double click = one run), Preparing → Running (Stop, elapsed) → Analyzing → Completed/Failed/Canceled/Timed out, resume after panel reload, result shown first, engine outcome kept separate from thresholds, partial-data note.
- nativeMessaging is a **required** permission (lead's change 0e5039a after my real-Chrome finding that a dynamically granted permission does not reach the running worker/panel). The Connect button, permission prompt and retry were removed; "permission missing → reload" stays as a fallback.
- Help (aw-perf, pl-local) with 3 screenshots; UAT-guide section F.

## Versions
- Tested code: HEAD 0e5039ab692e0dfcc363218da2a038c17a4a24ee + the uncommitted phase-2 tree (committed right after this file; the commit SHA is in the worker_done message).
- dist/manifest.json sha256: 026208cdaa20d9996cce49c89111d49c1f39d541cf2c568ecd237729ec4b52e0 (same method as native-runner.md `distManifestSha256`).
- dist tree sha256 (sorted `sha256sum` of every file, then sha256): f76dca962c85d634f9d86b64deb1c311ce199bdcd9c20531c5d311ba2c120ae9
- Chrome for Testing 159.0.8154.6, JMeter 5.6.3, Temurin 21, k6 v2.4.0.

## Tests (all passed)
| Command | Result |
|---|---|
| `node --test tests/*.test.mjs` | 62 pass / 0 fail |
| `node tests/runner-ui.mjs` (stubbed worker) | RESULT: all checks passed (13) |
| `node tests/panel.mjs`, `e-ui.mjs`, `workspace-ui.mjs`, `ux-ui.mjs`, `perf-ui.mjs`, `perf-e2e.mjs`, `help-ui.mjs` | exit 0, no FAIL |
| `node tests/native-help.mjs` | exit 0, 11 PASS |
| `node tests/native-m4m5.mjs` | exit 0, 15 PASS |
| `node tests/native-runner.mjs` (real Chrome, real runner, solo) | 15/15 PASS: N1, N2, N3, 1, 1b, 2, 3, 4, 5a–5e, 6, 7 → [native-runner.md](native-runner.md) |

Native highlights: JMeter 58 samples/0 errors = result.jtl; k6 on `http://[::1]` 68/0 = result.csv, target shown before Run; error route 73 samples / 36 errors (49.3 %) → thresholds FAIL while the engine "Completed"; Stop → Canceled with 28 partial samples, engine process gone; engine fail/missing and target-not-allowed (`runner:allow` command shown, nothing sent); fake secret QAW_FAKE_SECRET_7781: 0 hits in IndexedDB, export, panel, 32 runner files; uninstall removes the registry keys (verified clean afterwards).

## Screenshots / clip
- Clip: `runner-flow.gif` (API result → Test performance → Lab → pre-run → running → result); source frames in `frames/`.
- Native screenshots `nr-1 … nr-13`; stubbed-worker screenshots `rl-1 … rl-11`.
- Help images: `src/help/img/aw-13-test-performance.png`, `pl-8-run-prerun.png`, `pl-9-run-result.png`.

## First time vs every run
- **First time (per machine/extension ID)**: reload the extension on chrome://extensions with this build; run `npm run runner:setup -- --extension-id <ID shown>`; click Check again. Non-local hosts: `npm run runner:allow -- <origin>`. Remove: `npm run runner:uninstall`.
- **Every run**: Send → Test performance → read "What will run" → type secrets → Run locally once → read the result (thresholds vs engine outcome). Java firewall prompt → Cancel.

## Limitations
- Demo preset has no thresholds and think time 0; against the single-threaded fixture, think 0 gave intermittent connection errors in earlier runs. The native test sets p95 ≤ 1000 ms / error rate ≤ 0 % and think 250 ms. Recommend demo think time ≈ 100–250 ms.
- Secret fields are cleared after a start; a re-run needs them typed again.
- Resume after a panel reload restores the engine choice only for active runs.
- One extension reload is needed once after installing this build.
- Uninstall returned EPERM once while a host process was still alive; a retry (within seconds) succeeds (test retries up to 6×).
- Native screenshots include a sliver of the desktop edge.
- Windows may show a firewall prompt for Java; the tests chose Cancel.
