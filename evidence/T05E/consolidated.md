# T05-E consolidated run

Build: commit c5014f55c76d4fe65f3c4a9ea29f6877394a02af (source identical for all runs below; the final commit adds only this evidence and refreshed outputs)
dist sha256 (sorted relative paths + contents): 0438a889a646cfafb96a6fc34b959703e033c7475054262241534838d9b485bc (13 files)
Browser: Chrome for Testing 159.0.8154.6. Native tests were run solo, no other mouse/Chrome activity.

| Command | Result |
|---|---|
| npm test | pass (unit tests) |
| npm run test:e2e | pass |
| npm run test:e2e:panel | pass |
| npm run test:e2e:evidence | pass |
| node tests/assertions-live.mjs | pass |
| node tests/d1-onboarding.mjs | pass |
| node tests/e-ui.mjs | pass |
| node tests/technical-ui.mjs | pass (Flow C, 360 px) |
| node tests/technical-live.mjs | pass (16 network cases, 5 exact findings, 0 token hits) |
| node tests/uat-ports.mjs | pass |
| npm run test:agent-uat (native panel, Tao acceptance 6) | pass, all Flow A/B verdicts match |
| npm run test:smoke:native | pass (steps 1-5) |
| npm run test:smoke:native-copy | pass (OS clipboard read-back identical) |

Fix made during the run: the header was sticky at every height; in the native 360x655 panel it was 339 px tall and covered the nav, so real mouse clicks missed Findings. It is now sticky only when the panel is at least 900 px tall.

Intentionally refreshed older evidence: evidence/T02/native-* and smoke-native-run.md, evidence/T04/native-copy* and native-sample-report.md (native runs on this build), evidence/T05 agent-run/A-/B-/d1-* files. Other T01-T04 evidence was restored to the committed versions. Copies of the native files are also in this folder.
Screenshots: t-360-technical-findings.png, t-360-technical-open.png, t-360-api-traffic.png, t-360-body-summary.png, e-360-*.png.
