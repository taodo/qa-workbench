# T02 native side panel smoke: PASS

Base 272d056 plus the fix in this commit. Chrome for Testing 159.0.8154.6, Windows 11, Node 24.20.0, unpacked `dist/`.
Command: `npm run test:smoke:native` (builds, then `node tests/native-smoke.mjs`).

**Defect fixed.** The toolbar icon opened nothing: no `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` existed. It is now called at service worker start (`src/background/index.ts`). The panel also now says which tab a recording is bound to when another tab is selected (`src/sidepanel/App.tsx`): "Recording stays on tab #A. Selected tab #B (host) is not recorded." The label reads "Recording tab" while recording.

**How the real entry point was driven.** Chrome was launched headed with a remote debugging port. The Extensions menu button and the "QA Workbench" item were located with Windows UI Automation and clicked with real `mouse_event` input (`tests/native/ui.ps1`); `chrome.sidePanel.open` is never called. Panel buttons (Start, Stop) were clicked with real mouse events dispatched through CDP on the side panel target. Tab switching used Playwright `bringToFront`, not a tab-strip click. The native window screenshots are OS screen captures.

## Actual results

Chrome product: Chrome/159.0.8154.6
Chrome executable: D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe
Entry point: toolbar action clicked via Windows UI Automation + mouse_event (Extensions menu > QA Workbench).

- PASS 1 toolbar click opens the native side panel on tab A: side panel target page chrome-extension://agcdipblmgkaomniiifemeaoeippnbmi/sidepanel/index.html; status "Not started"; selected tab shown: Tab #1941310504 Host localhost:64534 (tab A id 1941310504, tab B id 1941310505); screenshot native-1-panel-open.png
- PASS 2 Start in the native panel, then a fixture request on tab A: Recording; session 51b44829 bound to tab 1941310504; 12 requests on tab A captured
- PASS 3 switch to tab B and make a distinguishable request: tab B active; fixture server saw 12 smoke-b requests; screenshot native-3-recording-tab-b-active.png
- PASS 4 session stays on tab A, panel says so, tab B absent from capture and IndexedDB: IndexedDB session.tabId 1941310504 == A; panel: "#1941310504 · localhost:64534" / "Recording stays on tab #1941310504. Selected tab #1941310505 (localhost:64534) is not recorded."; smoke-b fixture 12, captured 0; smoke-a fixture 12, captured 12
- PASS 5 Stop in the panel (tab B selected), then more requests: 0 new events: session stopped on tab A (14 events); 24 post-Stop server requests, 0 new events; screenshot native-5-ended.png

Screenshots: `native-1-panel-open.png` (panel opened by the toolbar click), `native-3-recording-tab-b-active.png` (recording tab A while tab B is active), `native-5-ended.png`. Server log: `native-fixture-log.json`. Raw run: `smoke-native-run.md`.

## Other runs on this tree
- `npm test`: 9 pass, 0 fail.
- `npm run test:e2e` (T01 gate): 0 FAIL (`t01-e2e-native-fix-run.txt`).
- `npm run test:e2e:panel`: 13 PASS, 0 FAIL (`panel-run.txt`).

## Not covered
Switching tabs by clicking the tab strip (Playwright `bringToFront` activates the tab; the panel reacted through `tabs.onActivated`). Pinned-icon click path (the Extensions menu item was used). Other windows, and panel behaviour when the QA closes tab A during recording.
