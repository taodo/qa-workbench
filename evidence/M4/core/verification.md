# M4 API Workspace core verification

- Worker branch `taodo/m4-core-f7759f1`, base `f7759f1`, tested source `de8d68043792c151ae207f4c88cdc9e4dd72ba19`.
- Contract `63709efe6e9fbd7d306277ad75eaed9842c759b9`, handed to the panel team as `673eb2e` on `m4-api-workspace`.
- Environment Windows, Node.js 24.20.0, Chrome for Testing 159.0.8154.6, local synthetic fixtures. Chrome ran headless.

## Contract for panel integration

- `src/workspace/types.ts` is unchanged since the contract handoff.
- `workspace.getDetail(eventId)` returns sanitized `detail` or `null`. Only selected-tab Fetch/XHR rows get details.
- `workspace.originInfo(url)` returns `info.origin`, `info.permissionPattern`, and `info.granted`. The panel passes the pattern to `chrome.permissions.request` during the user's click.
- `workspace.send` accepts `draft`, transient `replacements` keyed by placeholder name, and `confirmed` for methods outside GET, HEAD and OPTIONS.
- `result.kind` is `success`, `timeout`, `network-error`, or `blocked`. A success contains the actual HTTP status, including 4xx/5xx.
- Saved commands are `listSaved`, `getSaved`, `createSaved`, `updateSaved`, and `deleteSaved` under `workspace.*`. Persist the draft template with its markers intact.
- `src/workspace/index.ts` exports `draftFromDetail`, `validateDraft`, `compareResponses`, `toCurl`, and `toPostmanCollection`.
- Seeded drafts omit browser-managed headers. The inspector retains their captured or masked values.

## Results

| Check | Result |
| --- | --- |
| `npm test` | PASS, 37 tests. Covers the v3-to-v4 upgrade, evidence cleanup, shared masking parity, validation, stubbed Send states, JSON comparison, and sanitized exports. |
| `npm run test:e2e:workspace` | PASS on both APIs. Nine Fetch requests per flow matched fixture logs. One extra request per edited GET, with the edited limit reflected by the server. HTTP 401/404/500 and network failures returned their expected results. Unconfirmed POST generated zero traffic and a confirmed POST incremented server state. |
| `npm run test:e2e` | PASS. Main, cross-origin iframe, nested iframe, and tab isolation checks passed. |
| `npm run test:e2e:panel` | PASS. Capture lifecycle, 360 px layout, keyboard navigation, worker restart, and session Clear passed. |
| `npm run test:e2e:evidence` | PASS. Findings, Mark Bug, screenshot attachment, report copy, and redaction checks passed. |
| `node tests/assertions-live.mjs` | PASS. Both profile flows and their saved assertions passed. |
| `node tests/technical-live.mjs` | PASS. 16 network cases, five exact findings, tab exclusion, and zero fixture-token hits. |
| UAT launcher smoke | PASS. Flows A–E started using port overrides and both API fixture pages responded. |
| Git Bash export check | PASS. A mock cURL command received the apostrophe-bearing query and an environment value containing spaces as single arguments. |

The live gate compared IndexedDB before and after edit and replay byte for byte. A new Start discarded the previous captured detail. Two saved templates survived closing and relaunching Chrome with the same extension ID and profile, then survived session Clear. All fixture tokens appeared in the raw fixture request and response log as positive controls, with zero matches in IndexedDB or exports. The checked-in live evidence contains sanitized copies only. [Live evidence](workspace-live.json)

## Limits and integration notes

- Headless Playwright first verified that the unchanged production manifest denied Send. The test then added the two loopback hosts to a temporary copy of the manifest and exercised the real Chrome permission check. The native permission prompt is left to the panel UAT.
- Chrome grants host patterns across ports. Each Send makes one Fetch call, with the approved redirect-follow behavior. Chrome retried the abrupt disconnect on a reused socket during fixture development, so the fixture closes each connection to make the server-side count deterministic.
- Inspection caps bodies at 64 KiB. Oversized bodies are marked truncated and unavailable to avoid exposing a partial credential. URL-encoded forms are supported, and multipart and binary bodies are marked unsupported. Pattern-based masking can only identify recognizable private values.
- The legacy `tests/uat-ports.mjs` expects exactly three printed URLs. Its A–C expectation needs updating for the approved D/E launcher output. The independent launcher smoke above covers registration for all five flows.
