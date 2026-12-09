# M5 consolidated verification (UI, integration, native)

- Branch `m5-performance-lab`, tested code SHA `396ee0f` (after this file: docs/evidence only). Core integrated from `924ce5c` (Sol 9e27ec7) plus lead's export-scope fix `b4d6f4a`.
- `dist` sha256 (all files, sorted): `15b4bb7d06c0d4e4aca545f5e96e01ddd96f899dc9ad186e09fbad1554ff7a89`.
- Chrome for Testing 159.0.8154.6, Node 24.20.0, Apache JMeter 5.6.3 (Temurin JRE 21.0.13.1+2), k6 v2.4.0 (go1.26.11, windows/amd64). Windows 11.
- Native tests ran solo (one at a time, after all headless tests), with real Windows input for the toolbar and Chrome's permission prompt.

## Command → result (one run on the final build)

| Command | Result | Time (s) |
| --- | --- | ---: |
| `npm test` | PASS (45/45) | 5 |
| `npm run test:e2e` | PASS | 7 |
| `npm run test:e2e:panel` | PASS | 13 |
| `npm run test:e2e:evidence` | PASS | 10 |
| `node tests/assertions-live.mjs` | PASS | 5 |
| `node tests/technical-live.mjs` | PASS | 2 |
| `npm run test:e2e:workspace` | PASS | 30 |
| `npm run test:d1` | PASS | 10 |
| `node tests/e-ui.mjs` | PASS | 6 |
| `node tests/technical-ui.mjs` | PASS | 5 |
| `node tests/tab-context-ui.mjs` | PASS | 3 |
| `node tests/workspace-ui.mjs` | PASS | 44 |
| `node tests/workspace-e2e.mjs` | PASS | 181 |
| `node tests/uat-ports.mjs` with ports 48710-48714 | PASS (4710-4712 are held by Tao's own running launcher, pid 27764, left alone; new ports unchanged: A-E) | 2 |
| `node tests/perf-ui.mjs` (stubbed worker, 360 px) | PASS (23/23) | 8 |
| `node tests/perf-e2e.mjs` (real worker, real result.jtl / result.csv, fixtures C/D/E) | PASS (14/14) | 102 |
| `npm run test:smoke:native` | PASS | 17 |
| `npm run test:smoke:native-copy` | PASS | 15 |
| `npm run test:agent-uat` | PASS (agent self-check only; UAT PENDING) | 47 |
| `node tests/native-workspace.mjs` | PASS 5 of 5 reruns after a test fix (see below) | 5 each |
| `node tests/native-m4m5.mjs` | PASS (11/11) | 47 |

Notes
- `native-workspace` failed once in the batch and once in three solo runs: the test waited for "two timeline rows" and then looked for the `/inventory` row, which could still be missing. The test now waits for that row (`tests/native-workspace.mjs`); five consecutive runs passed. It is a test race, not a product change.
- `panel.mjs` keyboard test: tab-stop budget before the first timeline row raised from 8 to 16 because the Performance Lab button and the summary/export controls now sit before it. A CSS class clash between the new summary card and the M3 `.summary` was fixed in the product (`issue-summary`).
- Older evidence overwritten by these runs (M4, T01-T05, T05E) was restored from git; nothing outside `evidence/M5` was deleted or kept modified. One new untracked file `evidence/T04/saved-qa-bug-*.png` created by `agent-uat` was left uncommitted.

## Native M4 → M5 rehearsal (tests/native-m4m5.mjs, report evidence/M5/ui/native-m4m5.md)

- Chrome real window + real side panel, production `dist/` (no host grant). M4: capture Flow D GET → tab context line (recorded and other tab, Return to recorded tab) → Authorize via Chrome's real prompt → limit 1 → 2 → Send once → diff (Added `items.1`, Not comparable `apiToken`) → Save.
- M5: saved request → scenario (2 VUs, 2 s ramp-up, 10 s, think 250 ms, p95 ≤ 1000 ms, error rate ≤ 5 %) → Export JMX from the panel (downloaded file) → JMeter 5.6.3 non-GUI on THAT file → import the JTL → panel numbers equal an independent computation from the JTL (samples, errors, error rate, p95, throughput, per-step samples) → both thresholds PASS.
- Command run (secrets are synthetic fixture values): `jmeter.bat -n -t performance-scenario.jmx -l result.jtl -Jtoken=<value> -Jx-api-key=<value>` with `JAVA_HOME=D:\DevTools\perf\jdk-21.0.13.1+2-jre`. The fixture saw every request with `limit=2` and the runtime `x-api-key`.
- k6 was run the same way on the panel-exported `performance-scenario.k6.js`: `k6.exe run --out csv=result.csv -e token=<value> -e QAW_x_api_key=<value> performance-scenario.k6.js`; imported CSV reconciled with an independent computation (p95 by nearest rank; throughput from timestamps minus durations).
- Hashes and metrics are in `evidence/M5/ui/native-m4m5.md` ("Facts"). Typical run: JMeter ~72 samples, 0 errors, p95 3 ms, ~7.4 samples/s; k6 68 samples, 0 errors, p95 ~1.2 ms, ~7.55 samples/s. The numbers differ per run (timing); reconciliation is per run.
- Then Stop → issue summary (clean session: "No issues found by: Technical detectors ...") → Export JSON downloaded; file equals the shown text and the UI counts.

## Real engine files (perf-e2e, from Sol's smoke)

- `evidence/M5/core/result.jtl` (JMeter) strict thresholds: 70 samples, 17 errors, 24.2857 %, p95 3 ms, 7.12 samples/s; p95 and error rate FAIL with `≤ 0 ms · actual 3 ms · 70 samples` and `≤ 0 % · actual 24.285714 % · 70 samples`; wide thresholds PASS; no limit configured: NOT EVALUATED (not configured). Values equal `evidence/M5/core/verification.md` and an independent calculation in the test.
- `evidence/M5/core/result.csv` (k6): 68 samples, 17 errors, 25 %, p95 1.351 ms; strict FAIL, wide PASS.
- Header-only JTL: reported as NOT EVALUATED (no samples) or rejected with a reason; wrong engine for the file is reported with the parser's line message.

## Limitations (also in the UAT guide)

- On this machine k6 resolves `localhost` to IPv4 while the fixture bound to `localhost` listens on `::1`: a k6 run against Flow D needs Base URL `http://[::1]:4713` (JMeter reaches it either way). The native test and the guide use that.
- A secret passed as a query parameter (`token`) appears in the engine's own result file (JTL URL column, synthetic value). The panel, stored run, summaries and exports do not contain it (asserted). The JTL itself is therefore not kept in `evidence/M5/ui/native/` (`result.jtl.omitted.txt`; its SHA-256 is in native-m4m5.md).
- Windows may show a Firewall prompt for the portable Java the first time JMeter runs; Cancel is fine for local fixtures (documented in the UAT guide).
- The `--assertion rule` variant of "different rule stays a separate group" was not exercised end to end (no profile in the M5 e2e); separate endpoints and status codes were. Rule grouping is covered by Sol's unit tests.
- Not verified: JMeter GUI opening of the plan (Sol verified structure only), human UAT.
