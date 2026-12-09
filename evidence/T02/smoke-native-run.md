# T02 native side panel smoke

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Entry point: toolbar action clicked via Windows UI Automation + mouse_event (Extensions menu > QA Workbench).

  - action click output: clicking: QA Workbench, No access needed
- PASS 1 toolbar click opens the native side panel on tab A: side panel target page chrome-extension://agcdipblmgkaomniiifemeaoeippnbmi/sidepanel/index.html; status "Not started"; selected tab shown: Tab #234166751 Host localhost:64046 (tab A id 234166751, tab B id 234166752); screenshot native-1-panel-open.png
- PASS 2 Start in the native panel, then a fixture request on tab A: Recording; session 168daa71 bound to tab 234166751; 12 requests on tab A captured
- PASS 3 switch to tab B and make a distinguishable request: tab B active; fixture server saw 12 smoke-b requests; screenshot native-3-recording-tab-b-active.png
- PASS 4 session stays on tab A, panel says so, tab B absent from capture and IndexedDB: IndexedDB session.tabId 234166751 == A; panel: "#234166751 · localhost:64046" / "Recording stays on tab #234166751. Selected tab #234166752 (localhost:64046) is not recorded."; smoke-b fixture 12, captured 0; smoke-a fixture 12, captured 12
- PASS 5 Stop in the panel (tab B selected), then more requests: 0 new events: session stopped on tab A (14 events); 24 post-Stop server requests, 0 new events; screenshot native-5-ended.png
