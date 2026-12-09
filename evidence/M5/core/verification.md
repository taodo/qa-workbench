# M5 core verification

Tested implementation `40789f5c7e6d809dafb973e605e6c067631629e3` on `taodo/m5-core-1456b8b`, based on `1456b8b`. Node.js 24.20.0, Chrome for Testing 159.0.8154.6, Apache JMeter 5.6.3 with Temurin JRE 21.0.13.1+2, and k6 v2.4.0 (dd9395906d, Windows amd64).

## Checks

| Check | Result |
| --- | --- |
| `npm ci` | PASS |
| `npm test` | PASS, 45 tests including 8 for M5 |
| `npm run test:e2e` | PASS |
| `npm run test:e2e:panel` | PASS |
| `npm run test:e2e:evidence` | PASS |
| `node tests/assertions-live.mjs` | PASS |
| `node tests/technical-live.mjs` | PASS |
| `npm run test:e2e:workspace` | PASS |
| Chrome scenario, source isolation, summaries and exports | PASS, both flows. Details in [chrome.json](chrome.json). |
| JMeter non-GUI run and dashboard, k6 inspect and run, exact CSV imports | PASS. Commands, exporter options, engine comparisons and verdicts are in [engines.json](engines.json). |

The browser regressions used a byte-matched mirror of the child worktree's source, tests and fixtures so their fixed output paths did not overwrite earlier milestone evidence. The 45-test gate and M5 Chrome and engine smoke were rerun in the child checkout on the implementation commit. Unit coverage includes scenario copies and edit helpers, missing variables and extraction order, malformed CSV and JSON, threshold PASS/FAIL/NOT_EVALUATED, nearest-rank p95, deterministic grouping, clean exports, error evidence caps with true counts, and preservation of every v4 store and record during the v5 migration.

Chrome exercised the real extension worker, capture store and M4 saved requests. For each flow, it recorded three Fetch requests, observed one other-tab request on the fixture server and zero such requests in the capture, then saved and reloaded an edited scenario. Saved requests, the capture timeline and stored request details were byte-identical before and after. The web and performance export summaries matched their worker summary replies. Unit tests verify the filtered scope description while exporting the complete dataset and a zero-issue session. No fixture token appeared in the scanned stores, plans, import results or exports.

## Engine reconciliation

```powershell
npm run test:perf:engines
D:\DevTools\perf\apache-jmeter-5.6.3\bin\jmeter.bat -n -t flow-d-and-e-smoke.jmx -l result.jtl -e -o dashboard -Jx-api-key=fixture-runtime -Japitoken=fixture-runtime
D:\DevTools\perf\k6-v2.4.0-windows-amd64\k6.exe run --out csv=result.csv --summary-export k6-summary.json -e QAW_x_api_key=fixture-runtime -e apitoken=fixture-runtime flow-d-and-e-smoke.k6.js
```

The smoke used 2 VUs, 2 seconds of ramp-up, a 10-second schedule and 250 ms of think time after each step, on loopback ports 4713 and 4714. It built its scenario from saved GETs in Flows D and E, the captured Flow D JSON POST and captured Flow E HTTP 500. The fixture verified synthetic runtime header and JSON values, the non-secret body default, and the ID extracted from Flow D and passed to Flow E. The smoke removed the captured query credential from its scenario copy so the exact CSV artifacts could be retained without recording a runtime secret. The IPv4-only fixture option applies to this smoke so the browsers and engines resolve the same loopback addresses.

| Engine | Samples | Errors | Imported error rate | Engine error rate | Imported p95 (ms) | Engine p95 (ms) | Imported throughput (samples/s) | Engine throughput (samples/s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| JMeter | 70 | 17 | 24.285714% | 24.285715% | 3 | 3 | 7.118885 | 7.118885 |
| k6 | 68 | 17 | 25% | 25% | 1.351 | 1.348585 | 7.55445 | 6.798911 |

- An independent calculation from each CSV matched the importer on all five metrics. JMeter's dashboard p95 matched the interpolated rank `0.95 × (n + 1)` in one-based order. The k6 summary p95 matched linear interpolation at `0.95 × (n - 1)` in zero-based order. QA Workbench uses the nearest observed rank in both cases.
- JMeter's throughput matched the window from earliest sample start to latest sample end. The k6 CSV carries Unix-second timestamps at sample completion. QA Workbench reconstructs starts by subtracting request duration, so its window has the CSV's timestamp precision. The k6 summary rate uses the engine's wall-clock test duration.
- The same imported runs passed p95 ≤ 1000 ms and errors ≤ 50%, then failed both limits at 0. Separate sample-error and threshold-fail groups retained the correct counts when inspecting the strict verdicts.

Files from the runs

- [JMeter plan](flow-d-and-e-smoke.jmx), [exact JTL](result.jtl), [dashboard statistics](jmeter-dashboard-statistics.json). JTL SHA-256 `85159caf73bb2e9efead40adc485d77a049091f17151361791456c7e9982e04e`.
- [k6 plan](flow-d-and-e-smoke.k6.js), [exact CSV](result.csv), [end-of-test summary](k6-summary.json). CSV SHA-256 `edf0f067fbc4f3d96771e160bc534d72c0ece1356768c0b40c7621a9e3465442`.

## Panel integration

- `src/perf/index.ts` exports `scenarioFromRequests(requests, name?)`, `moveStep(scenario, stepId, index)`, `removeStep`, `renameStep`, and `validateScenario(scenario)` which returns `ScenarioIssue[]`. An empty array permits export.
- `perf.getScenario({ id? })` returns `{ scenario }` with default ID `default`. `perf.saveScenario({ scenario })` returns the sanitized saved scenario.
- `perf.buildScenario({ requests, name? })` accepts saved or captured `{ kind, id }` descriptors and returns `{ scenario }`. Save it with the panel's selected scenario ID when replacing that scenario.
- `perf.exportPlan({ scenario, engine })` returns `{ plan }` for download and command copy. k6 uses environment-safe aliases for variables with hyphenated names. `plan.secretVariables` lists the names used by its command.
- `perf.importResult({ engine, fileName, text, scenarioId? })` returns `{ result }` and persists successful runs. `perf.latestRun()` returns `{ run }`.
- `summary.web({ sessionId })` and `summary.run({ runId })` return `{ summary }`. Web summary is computed from the completed stored session and its bound profile.
- `export.document({ kind, id, format, scope })` returns `{ file: { text, fileName, mime } }`. The whole session or run is included. A filtered scope describes the panel view at export time.
- Additive lead contract change: optional `PerfRun.errorGroups` holds complete counts by label and response code after the 25-sample cap.

## Verification limits

JMeter GUI compatibility was checked structurally by parsing the XML in Chrome and confirming that every named GUI class exists in the installed JMeter jars. JMeter also loaded and ran the exact file in non-GUI mode. The Swing window, native OS-input tests and human UAT were outside this verification. M5 browser proof drove the real worker and storage through extension messages. The integrated M5 side panel is covered by the UI workstream.
