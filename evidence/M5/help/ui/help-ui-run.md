# M5-H help UI (Playwright, built extension)

- PASS package: every file is local; no remote URL, inline script or remote font in help/index.html or help.css: 26 <img> tags, 26 files, 2.16 MB; no remote href/src, no inline script
- PASS default: opens Getting Started: only #getting-started is shown
- PASS every navigation item opens its own section (one visible, aria-current, title, five headings): 8 sections: getting-started, live-capture, assertions, findings, api-workspace, performance-lab, export, limitations
- PASS API Workspace has the 11-step walkthrough and the five concepts; Performance Lab has 8 steps and the k6 guide: aw: 11 steps + 5 terms + 5 auth kinds; pl: 8 steps + k6 section
- PASS a sub-anchor (#pl-k6) opens its section and scrolls to it; unknown hash falls back to Getting Started: ok
- PASS hashchange in an open guide switches section without reload: same document, section export
- PASS every image in the packaged guide loads (naturalWidth > 0), with no network request outside the extension: 26 images, all decoded (562-720 px wide), alt text present
- PASS narrow window (360 px): no horizontal overflow in any section; navigation reachable: 8 sections fit 360 px
- PASS screenshots of the guide pages for the evidence folder: 7 guide screenshots
- PASS header "How to use" (no session) opens Getting Started in a new tab, next to the opener tab: new tab, openerTabId 1143609394 (= the tab the panel is pinned to / the current tab), active true
- PASS opening again reuses the same guide tab (no second tab) and moves it to the new section: Workspace entry (In-view button) → #api-workspace in the same tab
- PASS Performance Lab entry opens #performance-lab: Perf entry → #performance-lab
- PASS view-aware header button: Workspace view → api-workspace, Performance Lab → performance-lab: nav button data-testid follows the view
- PASS recording on tab A, then the guide opens: capture stays on A, the panel says another tab is viewed, no event comes from the guide: Currently viewing: 5. API Workspace · QA Workbench guide. Recording remains attached to the original tab.; session tab 1143609394 == A, state recording; hosts in the session: 127.0.0.1:56514 (events before 1)
- PASS closing the guide: previous tab is active again, recording continues, a new request is captured: guide closed; session still recording on tab 1143609394; 2 network events (active-before false)
