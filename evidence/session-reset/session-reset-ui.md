# Session reset UI (Playwright, 360 px, real extension, local fixture)

- PASS A1 Session A records GET /api/quality/<token> with x-dqa-account; Test performance gives a one-step scenario with both secret variables: 1 step; secret variables path-3, x-dqa-account; scenario owned by session 9c64989a
- PASS A2 Add to suite "A" (saved with the suite); a saved request exists: suite A with 1 step
- PASS A3 Same session: close and reopen the panel keeps the open request, the edited draft and the Lab step: draft /api/quality/{{redacted:path-3}}/probe restored; 1 Lab step kept 
- PASS B1 Clear session: API Workspace is at home with no draft, Performance Lab has 0 steps, saved suite A and its request remain: workspace home, 0 Lab steps, working scenario deleted, suite A kept
- PASS B2 Session B records GET /courses; Test performance: exactly one step /courses, no inputs for path-3 or x-dqa-account, no append offer: steps: GET /courses; secret inputs: none; plan secrets: none
- PASS B3 Results history and stored requests are not part of Clear; no typed secret value is stored: saved requests: 0; cleared session has no panel state; no secret values stored
