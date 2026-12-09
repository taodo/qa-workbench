# T01 live acceptance

Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Chrome product: Chrome/159.0.8154.6

Fixture records only /sample requests. Credential path cases are logged using expected masked paths.

- PASS a main (page, depth 0): expected 4, captured 4; methods, routes, statuses and frame matched
- PASS b main (page, depth 0): 3 sample values matched, 2 repeat identities, 1 unsupported-mime, token masked
- PASS c main (page, depth 0): 4 post-Stop server requests, 0 captured
- PASS d main (page, depth 0): target_closed at 2026-12-09T08:49:35.596Z; 4 subsequent server requests, 0 captured
- PASS f main (page, depth 0): log, console error and uncaught exception captured
- PASS path redaction main (page, depth 0): 3/3 masked paths matched fixture expectations, with identical stored and exported events
- PASS console restart main (page, depth 0): fresh log present, zero console messages or exceptions from before Start
- PASS a child (iframe, depth 1): expected 4, captured 4; methods, routes, statuses and frame matched
- PASS b child (iframe, depth 1): 3 sample values matched, 2 repeat identities, 1 unsupported-mime, token masked
- PASS c child (iframe, depth 1): 4 post-Stop server requests, 0 captured
- PASS d child (iframe, depth 1): target_closed at 2026-12-09T08:49:35.596Z; 4 subsequent server requests, 0 captured
- PASS f child (iframe, depth 1): log, console error and uncaught exception captured
- PASS path redaction child (iframe, depth 1): 3/3 masked paths matched fixture expectations, with identical stored and exported events
- PASS console restart child (iframe, depth 1): fresh log present, zero console messages or exceptions from before Start
- PASS a nested (iframe, depth 2): expected 4, captured 4; methods, routes, statuses and frame matched
- PASS b nested (iframe, depth 2): 3 sample values matched, 2 repeat identities, 1 unsupported-mime, token masked
- PASS c nested (iframe, depth 2): 4 post-Stop server requests, 0 captured
- PASS d nested (iframe, depth 2): target_closed at 2026-12-09T08:49:35.596Z; 4 subsequent server requests, 0 captured
- PASS f nested (iframe, depth 2): log, console error and uncaught exception captured
- PASS path redaction nested (iframe, depth 2): 3/3 masked paths matched fixture expectations, with identical stored and exported events
- PASS console restart nested (iframe, depth 2): fresh log present, zero console messages or exceptions from before Start
- PASS selected-tab isolation: 12 requests on another tab, 0 captured
- PASS e all frames: zero fixture token, cookie or query marker matches in saved evidence
