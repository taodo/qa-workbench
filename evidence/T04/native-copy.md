# T04 native side panel: Copy report

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Entry point: toolbar action clicked with Windows UI Automation + mouse_event; panel buttons clicked with real mouse events on the native panel target.

- PASS 1 toolbar click opens the native side panel: side panel target page chrome-extension://agcdipblmgkaomniiifemeaoeippnbmi/sidepanel/index.html; active tab 1253174059; profile seeded
- PASS 2 Start with the profile, run the fixture, Stop: native panel recorded the fixture flow and stopped
- PASS 3 Findings tab, Copy report on the "wrong type" FAIL: report for request ["3cba188b-78b8-4bf2-a1d...: verdict FAIL, expected "array", actual "string"; "Report copied" shown; OS clipboard read-back identical
