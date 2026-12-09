# M4-T tab-context UI (Playwright, 360 px)

- PASS on the recorded tab: title (safe), host and "You are viewing the recorded tab.": Recording: Checkout evil app A · Host: 127.0.0.1:64077
- PASS switch to tab B: names the other tab, says recording stays, offers Return: Currently viewing: Admin console B. Recording remains attached to the original tab.
- PASS capture stays on tab A while viewing B (session tab unchanged): session.tabId 606677170 == A
- PASS Return to recorded tab activates tab A and flips the line back: tab A active again, session unchanged
- PASS navigating the recorded tab updates the title; long title is truncated: Recording: Very long recorded page title that must… · Host: 127.0.0.1:64077
- PASS closing the recorded tab: panel says closed, capture target is not switched: Recorded tab is closed; capture interrupted. A new Start records the selected tab; capture never switches tabs by itself. (session state interrupted)
