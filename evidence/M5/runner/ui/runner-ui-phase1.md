# M5-R UI phase 1 (Playwright, 360 px, stubbed worker)

- PASS runner not installed: exact fix with extension ID and the full setup command; Run blocked; no permission button: ext id + setup command shown; Run disabled with fix
- PASS permission-missing fallback (extension not reloaded): shows the reload hint, Run blocked: reload hint shown
- PASS connected: engines/versions, allowed targets and limits; pre-run lists method, host, route, actual target [::1], VU/ramp/duration/think/thresholds: actual target http://[::1]:4713 shown; JMeter default; Run enabled
- PASS k6 selectable only when available: k6 disabled with its fix
- PASS blockers with fixes: target not allowed (+ runner:allow command), over limit, missing secret, engine missing, no steps: every blocker listed with its fix; Run disabled
- PASS Run locally: double click makes ONE job; Preparing → Running (Stop, elapsed) → Analyzing → Completed; result first; secret cleared: one start; stages shown; result first with PASS ≤ 0 %; export bar present; secret not in DOM
- PASS threshold FAIL with expected/actual and the engine outcome kept separate (engine failed with exit code 1): engine Completed (exit 0) next to Thresholds FAIL with expected ≤ 0 % / actual 12.5 %
- PASS Stop: Canceled + partial data range stated; stop is one call: Canceled + "Partial data … 12 samples" + exit code n/a
- PASS engine fails with no samples: Failed, exit code and redacted tail, no run shown: Failed, exit code 1, tail shown, no fabricated result
- PASS start refused by the runner (target-not-allowed, busy, missing-secret) is explained with the fix; Run is enabled again: refusals shown with details and fix; nothing left running
- PASS panel reopened mid-run resumes via runner.current; a finished run that was already collected shows its result: running run resumed with Stop; collected run shown without a second collect
- PASS Flow D: edit limit=2, Send, edit to 3 unsent, Test performance → step is limit=2 (as sent), note says later edits are not included; empty scenario → new: step uses limit=2; secret value absent from the snapshot; one send only; demo preset 2 VU / 2 s / 10 s
- PASS scenario already has steps: ask Add / Cancel; Cancel changes nothing; Add appends: Cancel = no call; Add = append, existing step kept
- PASS never sent: one check send through the existing Send flow (missing values block it), then Test performance: sent once, result visible, then added; no second send

RESULT: all checks passed
