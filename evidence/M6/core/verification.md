# M6-C core verification

AR-C was committed first as `0bfa4fa`. M6-C was built and tested on the same `taodo/ar-core` worktree.

| Command | Result |
| --- | --- |
| `npm run build` | Passed as part of both test commands. |
| `npm test` | 77 passed, including all 62 existing tests. |
| `npm run test:suite` | 15 passed, including 5 M6 comparison tests. |

| Loopback fixture sequence | Observed |
| --- | --- |
| Good and explicitly set as baseline | Both steps passed. The baseline run could still be read after a new capture replaced the old session and the new session was cleared. |
| Changed | `1 new failure`. The courses root type was expected to be `array` and observed as `object` at HTTP 200. Its status check and both profile checks were unchanged. |
| Reset with the original Good baseline | `Matches baseline · No new failures` with zero fixed checks. |
| Set Changed as baseline, then run Good | `1 fixed`. |
| Edit the courses expected type, then separately edit a profile query | The edited check was changed. The query edit changed each check on the affected request. |
| Stop while a step is in flight | The current step finished and the later step stayed not run. The comparison reported four not compared and zero fixed checks. |

Baseline selection rejected running, stopped and foreign runs. A normal suite save preserved the explicit baseline. Replacing an old baseline pruned the former pin when it fell outside the newest 20 runs. Unit tests also covered ID-based matching after renaming and reordering, structural precedence, missing verdicts on either side, and headline ordering.

The only contract addition is optional `CheckComparison.stepOnly?: true`. It identifies a comparison row for a step that has no individual checks. The existing route and result fields retain their types. The tests use fake IndexedDB and a Chrome permission stub. Native Chrome UI and human UAT are outside this verification.
