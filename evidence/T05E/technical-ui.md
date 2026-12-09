# T05-E phase 2 UI: Flow C technical findings (Playwright, 360 px, no profile)

Chrome: 159.0.8154.6

- PASS 0 first run: monitoring-only, no profile: recorded Flow C without a profile
- PASS E1 technical findings without a profile: 5 kinds, exact event ids, labelled Technical: 5 cards (http-4xx, http-5xx, network-failure, console-error, uncaught-exception); each data-event equals the stored event id; separate "Technical" and "Assertion findings" headings; "No assertions ran" under the assertion heading
- PASS E3 body categories: summary counts, reasons and timeline row labels: fixture categories match bodyAvailability for every row; summary 2 retrieval failed · 5 not inspected: not JSON · 1 capture limitation · 3 empty · 4 JSON read · 1 text, not inspected (not JSON); rows show not JSON / empty / text / JSON / capture limit
- PASS E2 API traffic preset hides tracking and static; reasons on request: visible 10 of 16 = Fetch/XHR minus tracking and static (/cases/cancel, /cases/disconnect, /cases/html, /cases/no-content, /cases/not-found, /cases/ok, /cases/redirect, /cases/redirected, /cases/server-error, /cases/zero-length); hidden reasons list "ping or beacon", "1×1 GIF", "Static resource (Script)"
- PASS E2 other filters: resource type, JSON only, third-party, ignored hosts (persisted, no defaults): type Image, JSON only, third-party (2 rows) match classifyRequest; ignored host localhost hid 14 more rows, survived a panel reload, then removed; list empty by default
- PASS E1 technical Copy report + Mark Bug + screenshot (5xx) and console report: 5xx report names full request id, status 500, masked note and screenshot file; network-failure report has the failure text; console report has masked text and the event id; none has a fake token
- PASS 0 fake-token hits in IndexedDB, annotations and copied reports: 2 markers x stored events, store dump, annotations and 3 copied reports: 0 hits
- PASS E2 filters never change stored events, findings or verdict counts: stored events (20), store dump, 5 technical findings and "Technical findings: 5 (network-failure, console-error, uncaught-exception, http-4xx, http-5xx)" identical with API traffic + search + third-party on, off and cleared (assertion verdict counts: see e-ui.md; this session has no profile)

RESULT: all checks passed
