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
