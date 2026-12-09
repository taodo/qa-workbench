# T02 native side panel smoke

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Entry point: toolbar action clicked via Windows UI Automation + mouse_event (Extensions menu > QA Workbench).

  - action click output: clicking: QA Workbench, No access needed
- PASS 1 toolbar click opens the native side panel on tab A: side panel target page chrome-extension://agcdipblmgkaomniiifemeaoeippnbmi/sidepanel/index.html; status "Not started"; selected tab shown: Tab #654175366 Host localhost:64632 (tab A id 654175366, tab B id 654175367); screenshot native-1-panel-open.png
- PASS 2 Start in the native panel, then a fixture request on tab A: Recording; session c9dd9b4f bound to tab 654175366; 12 requests on tab A captured; context line "Recording: QA Workbench fixture - main · Host: localhost:64632" + "You are viewing the recorded tab."; screenshot native-2-context-tab-a.png
- PASS 3 switch to tab B and make a distinguishable request: tab B active; fixture server saw 12 smoke-b requests; screenshot native-3-context-tab-b.png
- PASS 4 session stays on tab A, panel says so, tab B absent from capture and IndexedDB: IndexedDB session.tabId 654175366 == A; panel: "#654175366 · localhost:64632" / "Currently viewing: another tab with the same title (localhost:64632). Recording remains attached to the original tab."; smoke-b fixture 12, captured 0; smoke-a fixture 12, captured 12
- PASS 5 Stop in the panel (tab B selected), then more requests: 0 new events: session stopped on tab A (14 events); 24 post-Stop server requests, 0 new events; screenshot native-5-ended.png
