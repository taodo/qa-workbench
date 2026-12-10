# End-to-end run on data-qa-lab.store (owner-authorized, 2026-12-10)

Tao authorized a real test on https://data-qa-lab.store/ in chat on 2026-12-10. The load was kept light and read-only: `GET /api/courses?language=VIE`, 2 virtual users, 2 s ramp-up, 10 s, 500 ms think time, about 27 requests.

- Build: tested code 64527e3, dist sha256 6772b88409100931510a122d3decebf39979f6c0432007857b80c4e836264a8f. Chrome for Testing 159, fresh profile. JMeter 5.6.3.
- Capture: `node scripts/site-demo.mjs https://data-qa-lab.store`. It writes `scenes/` (website screenshot, 2x panel screenshot and highlight boxes for each step) and `report.md`.
- Video: `node scripts/render-video.mjs` writes `qa-workbench-site-run.mp4` (1080p H.264, about 2 min, 17 steps plus intro and summary). It uses Chrome's WebCodecs encoder and a small MP4 writer in the script, so no external tools are needed. The MP4, about 44 MB, is kept out of git.
- Result: HTTP 200 for the edited request (language ENG → VIE; 10 courses, translated fields differ). Run locally: Completed, 27 requests, 0 errors, p95 666 ms, thresholds p95 ≤ 1000 ms and errors ≤ 5 % PASS. The result file had 27 rows, all HTTP 200.
- Safety: before `runner:allow`, Run locally was blocked for this public host. The runner was installed into a temporary LOCALAPPDATA and removed afterwards, and the registry was checked clean. The Windows taskbar is cropped from the window screenshot.
- Bug found and fixed (64527e3): while recording, the Run locally "Elapsed" clock stayed at 0 s and its status poll kept restarting. After the fix the run shows "Elapsed 8 s of about 12 s planned" mid-run.
