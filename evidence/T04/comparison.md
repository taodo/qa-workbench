# T04 findings, Mark Bug, screenshot and Copy report

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Panel opened as an extension page at 360 px, pinned to the fixture tab with ?tabId.

- PASS findings list: filters and PASS counts: fixture table: PASS 12, FAIL 4, INCONCLUSIVE 5; panel shows the same, 9 cards, filters work
- PASS 1a Copy "wrong type" FAIL: exact request, not a sibling: 7 requests on /catalog/:redacted/list; report names ["4daa2554-b790-4917-8c7..., verdict FAIL, expected "array", actual "string"; 6 sibling ids absent
- PASS 1b Copy INCONCLUSIVE findings: reason present: missing counterpart (reason "No matching counterpart", no counterpart ref) and unreadable body (reason unsupported-mime) copied with the right request ids
- PASS 1c Copy cross-request FAIL: counterpart ref is the exact event: counterpart ["4daa2554-b790-4917-8c7... (origin 7); expected {"relation":"eq","value":8}, actual 12; other 5 counterparts absent
- PASS 2a Mark Bug: annotation in report, masked in storage and report: stored note: "Opened the list, clicked save. token=[REDACTED] also [REDACTED] and [REDACTED]"
- PASS 2b annotation persists after a panel reload: card shows "Bug marked" and the masked note after reload
- PASS 3a screenshot: preview shown, Discard stores nothing: preview rendered (preview.png); IndexedDB attachments 0 while previewing and after Discard
- PASS 3b screenshot: Attach stores exactly one, named in the report, travels as a file: 1 attachment qa-bug-4daa2554-catalog-redacted-list-094127.png (7365 bytes, 360x900 px); report line: `qa-bug-4daa2554-catalog-redacted-list-094127.png` (saved from QA Workbench; attach the file next to this report); Save file is byte-identical; Copy image handed the same 7365 bytes to the Clipboard API (headless Chrome does not expose the OS clipboard here; the OS clipboard is verified in the native run)
- PASS 4 fake tokens: 0 hits in IndexedDB and copied reports: 5 markers (2 fixture response tokens, 3 typed into the note) x IndexedDB (sessions, events, profiles, annotations, attachment metadata) and 6 copied reports: 0 hits. Image bytes are not text-scanned.
- PASS 5 clipboard denied: clear error and manual-copy text: error shown: "✗ Could not copy: Write permission denied. Select the text below and copy it manually."; report text offered in a read-only box; no success message (simulated denial: navigator.clipboard.writeText rejects NotAllowedError)
- PASS 2c Clear session removes annotations and attachments: before: 16 events, 1 annotation, 1 attachment; after: 0, 0, 0
- PASS 6 360 px: expected/actual and Copy readable, no horizontal scroll: document 360px, list 340/340px; expected/actual, route and Copy inside 0-360; screenshots 360-findings.png, 360-finding-open.png
- PASS 6 keyboard: Tab/Enter reaches a finding and Copy; focus stays when events arrive: Tab reached a finding summary, Enter opened it, a new request/finding arrived without moving focus or closing it; Tab reached Copy report with a visible outline and Enter copied
- PASS Mark Bug on a timeline request (no rule): timeline row marked, report copied with the note and no rule fields

Copy checks record the exact text or image handed to the Clipboard API (the success message is shown only after the write resolves). Playwright runs Chrome headless, where writes do not reach the OS clipboard, so OS clipboard read-back is proven only in the native run (native-copy.md).
