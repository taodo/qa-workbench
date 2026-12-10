# AR-C core verification

Validated on the `taodo/ar-core` child worktree against the contract at `b04d4b4`.

| Command | Result |
| --- | --- |
| `npm run build` | Passed. TypeScript, extension background bundle and side panel build completed. |
| `npm test` | 72 passed, including 62 existing tests and 10 suite tests. |

- The v5 migration test seeded and reread records in every existing store, then verified the new stores and the `bySuite` index. With coordinator approval, the existing Performance Lab test now expects v6 when opening its v4 database. Its record preservation and Performance Lab CRUD assertions are intact.
- The loopback fixture recorded exactly one GET each to `/courses` and `/profile`. Duplicate starts returned the same run, the failed course check allowed the profile step to run, and Stop let the in-flight step finish before persisting the remaining step as not run.
- Missing host permission and missing `X-Api-Key` were blocked before sending. The authorized private route echoed the supplied test secret in its JSON body and in a response header. It was masked in both, with zero occurrences in suite data, run data, evidence or the full fake IndexedDB dump.
- Retention kept 20 recent runs and a pinned baseline. An orphaned running record was stopped without replaying its outstanding work.
- The lead contract is unchanged. The suite module exposes the typed suggestions and fingerprints, `stepFromDraft(name, draft, source, checks?, sourceHadCookie?)`, `stepFromDetail(name, detail, checks?)`, and `evaluateStep(step, result)`.

The tests use Node, fake IndexedDB, a Chrome permission stub, and a real HTTP server on loopback. The suite opts out of redirects so one step makes one request. A worker restart stops an interrupted run on the next suite command. Duplicate request IDs resolve against retained run history. Chrome UI and human UAT are outside this verification.
