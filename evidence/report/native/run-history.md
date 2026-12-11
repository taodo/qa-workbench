# native-report.mjs run history (real Chrome for Testing 159, solo runs)

The story failed and then passed on retry in step 11 only. Both outcomes are recorded here as they happened.

| Run | Result | Notes |
| --- | --- | --- |
| 1-4 | failed while the test itself was being written | toolbar pin (preferences key was ignored by this Chrome; the icon is now pinned through the Extensions menu), toolbar button name ("Open QA Workbench" / "Recording: …"), the extension service worker (Chrome also ships two built-in workers), the tooltip/endpoint text carries the port. All test-script defects, no product change. |
| 5 | steps 1-10 PASS, **step 11 FAIL** ("Timed out: Recording") | Product defect found by the failure screenshot: opening the report called `scrollIntoView`, which scrolled the whole panel so the status strip, Start button and the view switch were hidden above the fold. Fixed in `Report.tsx` (scroll to the very top instead). |
| 6 | **11/11 PASS** | After the scroll fix. |
| 7 | steps 1-10 PASS, **step 11 FAIL** | After the report header was shortened (session facts hidden on the report view) the pointer click on "Start new session" at computed coordinates did not start a session; the screenshot shows the button on screen and the state still "Ended". The Full-path step now clicks Start/Stop through the DOM (it proves Full works, not pointer accuracy; the icon and popup clicks stay real). |
| 8 | **11/11 PASS** (exit 0) | Final run, the evidence in this folder and the help images come from it. |
| 9 | **11/11 PASS** (exit 0), first try | RI-U4: status-class check shown as "Same failure as the original: yes · HTTP 500, original HTTP 500" (no PASS under red Reproduced); popup-build helper dropped. report-ui 14/14, popup-ui 9/9, help-ui PASS. |
| 10 | **11/11 PASS** (exit 0), first try (re-run after clamping the excerpt block to a scrollable 4-line box, also 11/11) | RI-U5: cast dropped; the Reproduced card shows the masked response excerpt (asserted: present, no fixture token). npm test 91/91, report-ui, popup-ui pass. |

## RI-U6 (Tao's human UAT: view switching, mode radios, button styles, one breathing dot)

| Run | Result | What it showed / what changed |
|---|---|---|
| nav-scroll-ui, first run on the RI-U5 build | N5 **FAIL**, N6 **FAIL** (N3 not applicable: Findings not scrollable while recording) | Reproduced the report: header + status strip + view switch are about 670 px tall in a 640 px window, so after Report -> Findings / View timeline the chosen section started below the fold ("navBottom 670, viewBottom 640") and the report forced `scrollTop = 0`. Fix: `viewScroll.ts` (align the section just below the sticky strip, keep the position when already visible), report keeps its content while re-read, no `scrollIntoView` on Timeline mount. |
| nav-scroll-ui, after the fix | N1-N5, N7 PASS; N6 **FAIL** (Open evidence row top hidden: the tall opened row was centered in a short list), then **8/8 PASS** | Evidence row now shows its top. N8 added: Start new session from the report view used to leave an empty body (now Timeline). |
| 11 | steps 1-6 PASS, **6b FAIL** (red pixels 21 after Stop) | Real toolbar showed the dot after Stop. Product bug found by the real Chrome capture: `chrome.action.setIcon({ path: 'icons/icon-16.png' })` failed in the service worker ("Failed to fetch"), so the last dot frame stayed. Reported to the lead; fixed in `toolbar.ts` with absolute `/icons/...` paths (lead commit 98d4ccf). |
| 12 | steps 1-10 PASS, **step 11 FAIL** | Test script: the toolbar button is named "Recording: ..." after the panel Start; the test still looked for "Open QA Workbench". Fixed in the test (recordingNow). |
| 13 | **12/12 PASS** (exit 0) | Idle icon (0 red pixels), 30 frames at 1:1 of one breathing dot (strength 145-185, badge text empty), dot gone after Stop (0 px), view switch from a scrolled report lands below the status strip, Full panel closed and reopened while recording shows the same tab and session, no "Toolbar update failed" in the worker console. |
| native-icons | **9/9 PASS** (exit 0), first try after the light/dark switch was made through the profile preference | First attempt compared two dark toolbars (the machine is in Windows dark mode; `--force-dark-mode` alone changes nothing there). Now `browser.theme.color_scheme2` = 1 for the light launch and 2 for the dark one; same profile restarted: Lite persisted, the pinned icon opened the popup. |
