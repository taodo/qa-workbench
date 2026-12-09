# T02 side panel acceptance

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Panel opened as an extension page tab at 360 px width, pinned to the fixture tab with ?tabId (the real
side panel container needs a user gesture to open and was not driven).

- PASS 1 Start from the panel button: status "Recording", session 5a8c622f-0821-46ad-af02-a21facd71e64, tab 353855324
- PASS 5a 360 px layout while recording: no horizontal scroll (document 360px), Start/Stop inside 0-360, screenshot 360-recording.png
- PASS 2 timeline shows network and console events for main, cross-site and nested frames: main (depth 0): 4 network + 3 console rows; child (depth 1): 4 network + 3 console rows; nested (depth 2): 4 network + 3 console rows
- PASS values in monospace and JSON in a separate expandable area: route/status/duration/id in monospace; fields JSON collapsed until opened, token shown as [REDACTED]
- PASS follow newest, keep reading position, jump to latest, focus not stolen: scrollTop stayed 0 while events arrived; control "Jump to latest (12 new)" returned to newest; focus stayed on Stop
- PASS 3a reopen panel during recording: same session, no second recorder: session 5a8c622f unchanged; captured/fixture per frame: main 12/12, child 12/12, nested 12/12
- PASS 1b Stop from the panel button; counts match fixture log: captured/fixture per frame main 12/12, child 12/12, nested 12/12 (12 requests per frame group x 3 phases); 12 post-Stop and 12 other-tab requests captured 0; 36 network rows rendered
- PASS 5b 360 px layout when ended, with summary: no horizontal scroll; summary lists counts only (no verdicts); screenshot 360-ended.png
- PASS 3b reopen panel after Stop: same session and events: session 5a8c622f, 47 stored events identical, 36 network rows rendered
- PASS keyboard: Tab reaches Start/Clear, Enter activates, focus visible: Tab order Start new session -> Clear session -> timeline rows; Enter toggles a row; outline visible
- PASS 4 Clear session removes the session from IndexedDB: before: 1 session, 47 events; after: 0 sessions, 0 events, no current
  - note: 6 console events in this session carry timestamps before its Start (replay of earlier page console on Runtime.enable, T01 capture behaviour, reported to lead)
- PASS 3c forced service worker restart: session and events survive: worker states 0:running 0:stopping 0:stopped 0:stopped 0:starting 0:starting 0:starting 0:running; same session 5a866c0f, events kept (captured/fixture main 4/4, child 4/4, nested 4/4), interruption marked on timeline
- PASS after restart: stale debugger released, deliberate restart makes exactly one recorder: 12 requests after the worker restart captured 0; new session 5db5431d counts captured/fixture main 4/4, child 4/4, nested 4/4
