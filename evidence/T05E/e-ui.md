# T05-E phase 1 UI (Playwright, 360 px)

- PASS E4 status is neutral "HTTP nnn"; 4xx/5xx flagged as HTTP error, never as FAIL; verdicts are badges: rows "HTTP 200" neutral, errors "⚠ HTTP 404 HTTP error | ⚠ HTTP 500 HTTP error | HTTP 200"; badges ✓ PASS / ✗ FAIL / ? INCONCLUSIVE; header counts "7 requests checked · 21 assertion results: ✓ 12 PASS ✗ 4 FAIL ? 5 INCONCLUSIVE · 10 skipped"
- PASS E5 hosts collapsed to 3 with Show all; request id short with full value available: hosts: "127.0.0.1:59750, 127.0.0.1:59751, 127.0.0.1:59752 Show all 4" then all 4; id shown "ffc6b8eb…10344.5" (full 85 chars via Show full id / Copy id); Copy report contains the complete id
- PASS E5 compact sticky header at 360 px: Start/Stop, profile and key counts stay visible: header 320 px of 900; sticky top 10; mode line, profile, counts and Start visible
- PASS E2 filters are view-only: counts and stored events identical with filters on and off: search "ledger" 6 of 17; method POST 1 of 17; status 4xx 1 of 17; host 127.0.0.1:59750 1 of 17; host + search with no match 0 of 17; stored events (19), store dump, verdict counts (7 requests checked · 21 assertion results: ✓ 12 PASS ✗ 4 FAIL ? 5 INCONCLUSIVE · 10 skipped) and Findings counts identical with filters on, off and cleared
- PASS E2 chip removes one filter; fixture verdict table unchanged: removing the search chip left the status chip; Clear filters removed the rest

RESULT: all checks passed
