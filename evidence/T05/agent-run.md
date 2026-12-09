# T05 AGENT SELF-CHECK (not UAT)

This is an automated pre-UAT run by an agent. It is not Tao's acceptance; UAT is PENDING (Tao).

Build SHA: 5b0aabc9cc3c25ad150c8ca425fd235fb73aa881 (uncommitted product changes: M src/sidepanel/panel.css)
dist/ hash before run: 0438a889a646cfafb96a6fc34b959703e033c7475054262241534838d9b485bc (13 files)
Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Entry: native side panel opened with a toolbar click (Windows UI Automation + mouse_event); buttons and checkboxes clicked with real mouse events on the panel target; text and select values set with the native value setter + input/change events (no typing simulation).
Page steps use the on-page fixture buttons ("1. Sample", "2. Run fixture", "3. After Stop"), clicked with Playwright, no DevTools Console.
One Chrome launch, one build for both flows; the profile is switched in the panel, the extension is never rebuilt or reloaded.

- PASS 0 toolbar click opens the native side panel: side panel target page chrome-extension://agcdipblmgkaomniiifemeaoeippnbmi/sidepanel/index.html

## Flow A: Fixture inventory (http://localhost:54575/)

- PASS A.1 create the profile from a sample in the panel: profile "Fixture inventory" saved from the sample: 3 mapped fields, 3 assertions (type, required, compare vs GET /ledger/check)
- PASS A.2 select the profile (no reload), Start, run the flow, see verdicts: 7 same-route requests with 7 distinct ids; every verdict triple equals the fixture table; panel shows 7 checked / 3 FAIL / 7 skipped
- PASS A.3 Findings: Mark Bug with a note on "wrong type", screenshot preview + Attach: note stored masked; preview shown (0 stored), Attach stored exactly 1 (qa-bug-a088f35e-catalog-redacted-list-115001.png, 17699 bytes)
- PASS A.4 Copy report points at the exact request among 7 siblings: wrong-type report names request ["a088f35e-63fd-42e5-9bc... (FAIL, expected "array", actual "string", masked note, screenshot line, 0 of 6 sibling ids); comparison report names ["a088f35e-63fd-42e5-9bc... with counterpart ["a088f35e-63fd-42e5-9bc... (expected value 8, actual 12)
- PASS A.5 Stop adds nothing; a request after Stop is not recorded: 16 events before and after the post-Stop request; fixture server saw that request (1), the store added 0

## Flow B: Fixture reservations (http://127.0.0.1:54576/)

- PASS B.1 create the profile from a sample in the panel: profile "Fixture reservations" saved from the sample: 3 mapped fields, 3 assertions (type, required, compare vs GET /allocations/summary)
- PASS B.2 select the profile (no reload), Start, run the flow, see verdicts: 7 same-route requests with 7 distinct ids; every verdict triple equals the fixture table; panel shows 7 checked / 3 FAIL / 7 skipped
- PASS B.3 Findings: Mark Bug with a note on "wrong type", screenshot preview + Attach: note stored masked; preview shown (0 stored), Attach stored exactly 1 (qa-bug-ac5852a8-reservations-32-manifest-115020.png, 18717 bytes)
- PASS B.4 Copy report points at the exact request among 7 siblings: wrong-type report names request ["ac5852a8-c240-4455-a49... (FAIL, expected "array", actual "string", masked note, screenshot line, 0 of 6 sibling ids); comparison report names ["ac5852a8-c240-4455-a49... with counterpart ["ac5852a8-c240-4455-a49... (expected value 8, actual 12)
- PASS B.5 Stop adds nothing; a request after Stop is not recorded: 16 events before and after the post-Stop request; fixture server saw that request (1), the store added 0
- PASS X no fake token in IndexedDB or copied reports: 3 markers (2 fixture response tokens, 1 typed into notes) x IndexedDB + 4 copied reports: 0 hits
- PASS Y profile switch needed no rebuild/reload: dist/ hash unchanged after the run (0438a889a646cfafb96a6fc34b959703e033c7475054262241534838d9b485bc (13 files)); both profiles present: Fixture inventory, Fixture reservations

### Flow A verdicts, expected vs actual [type, required, compare]

| # | Scenario | Expected | Actual | Match |
|---|---|---|---|---|
| 1 | correct | PASS, PASS, PASS | PASS, PASS, PASS | yes |
| 2 | wrong type | FAIL, PASS, PASS | FAIL, PASS, PASS | yes |
| 3 | missing field | FAIL, FAIL, PASS | FAIL, FAIL, PASS | yes |
| 4 | missing counterpart | PASS, PASS, INCONCLUSIVE | PASS, PASS, INCONCLUSIVE | yes |
| 5 | unreadable | INCONCLUSIVE, INCONCLUSIVE, INCONCLUSIVE | INCONCLUSIVE, INCONCLUSIVE, INCONCLUSIVE | yes |
| 6 | ambiguous counterpart | PASS, PASS, INCONCLUSIVE | PASS, PASS, INCONCLUSIVE | yes |
| 7 | comparison mismatch | PASS, PASS, FAIL | PASS, PASS, FAIL | yes |

### Flow B verdicts, expected vs actual [type, required, compare]

| # | Scenario | Expected | Actual | Match |
|---|---|---|---|---|
| 1 | correct | PASS, PASS, PASS | PASS, PASS, PASS | yes |
| 2 | wrong type | FAIL, PASS, PASS | FAIL, PASS, PASS | yes |
| 3 | missing field | FAIL, FAIL, PASS | FAIL, FAIL, PASS | yes |
| 4 | missing counterpart | PASS, PASS, INCONCLUSIVE | PASS, PASS, INCONCLUSIVE | yes |
| 5 | unreadable | INCONCLUSIVE, INCONCLUSIVE, INCONCLUSIVE | INCONCLUSIVE, INCONCLUSIVE, INCONCLUSIVE | yes |
| 6 | ambiguous counterpart | PASS, PASS, INCONCLUSIVE | PASS, PASS, INCONCLUSIVE | yes |
| 7 | comparison mismatch | PASS, PASS, FAIL | PASS, PASS, FAIL | yes |

RESULT: all steps passed (agent self-check only; UAT PENDING (Tao))
