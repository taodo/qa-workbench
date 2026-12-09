# T05-E data contract and verification

Branch `taodo/m3-e-data`, tested implementation `ef9abec967a365ea35d3d69b180e8c425f1974ec`. Integration target `m3-evidence`.

## Phase 2 summary for Sonnet

1. Import `bodyAvailability`, `classifyRequest`, and `technicalFindings` from `src/technical/index.ts`.
2. Pass a network event to `bodyAvailability` for the category and a human-readable reason.
3. Pass `{ tabHost, ignoredHosts }` to `classifyRequest`. Use the selected tab's host and the QA-supplied list.
4. Filter with `isFetchXhr`, `isJson`, `isStatic`, `isThirdParty`, and `isLikelyTracking`. Show `trackingReason` for flagged rows.
5. `isJson` accepts JSON MIME or a parsed JSON body. Use the `json` body category to show that parsing succeeded.
6. `isLikelyTracking` uses an ignored host, a ping, a 1×1 GIF, or a third-party path with a tracking term.
7. `technicalFindings` accepts the complete capture session and returns findings in capture order. It works in monitoring-only sessions.
8. Use `id` for findings and `evidenceRefs[0]` for the captured event. Use the stored console event's optional `id` when resolving v3 console evidence.
9. The recorder keeps failed and canceled requests. A canceled request contributes a timeline row without a finding.
10. Flow C runs at `http://localhost:4712/` by default. Select its tab and click **4. Technical cases (fixture)** after Start.

## Exported types

```ts
type BodyCategory = 'json' | 'text' | 'unsupported-type' | 'empty'
  | 'capture-limit' | 'retrieval-failed';

interface BodyAvailability {
  category: BodyCategory;
  reason: string;
}

interface RequestClassification {
  resourceType: string | null;
  isFetchXhr: boolean;
  isJson: boolean;
  isStatic: boolean;
  isLikelyTracking: boolean;
  trackingReason: string | null;
  isThirdParty: boolean;
}

type TechnicalFindingKind = 'http-4xx' | 'http-5xx' | 'network-failure'
  | 'console-error' | 'uncaught-exception';

interface TechnicalFinding {
  id: string;
  source: 'technical';
  kind: TechnicalFindingKind;
  eventId: string;
  timestamp: number;
  title: string;
  detail: string;
  evidenceRefs: [string];
}

function bodyAvailability(event: NetworkEvent): BodyAvailability;
function classifyRequest(event: NetworkEvent, options: {
  tabHost: string;
  ignoredHosts?: readonly string[];
}): RequestClassification;
function technicalFindings(events: readonly CaptureEvent[]): TechnicalFinding[];
```

Event v3 adds optional `NetworkEvent.resourceType?: string`, `failure?: { errorText: string; canceled: boolean; blockedReason?: string }`, `isOnePixelGif?: boolean`, and `ConsoleEvent.id?: string`. An unreadable response can include `detail?: string`. New reason codes are `empty`, `body-evicted`, `no-resource`, `cache-without-body`, `session-interrupted`, and `retrieval-failed`. Existing reason codes are retained. The v1/v2 readers continue to accept the original event shapes.

Third-party detection compares normalized hostnames. QA ignore entries can name a hostname or host and port. Example reasons describe the matched signal. Parsed text is discarded and asset payloads are omitted. GIFs expose a Boolean from the dimensions in the header. On redirect, the hop and final event have distinct IDs and share Chrome's request ID. Finding IDs are `kind + ':' + eventId`. A recorded network failure takes precedence if the same request also has a 4xx/5xx status.

## Verification

| Check | Result | Evidence |
| --- | --- | --- |
| `npm ci` | PASS | 19 packages installed from the lockfile |
| `npm test` | PASS, 27/27 | [Unit log](regression-npm-test.txt) |
| `node tests/technical-live.mjs` | PASS on Chrome for Testing 159.0.8154.6 | [Captured and stored events, flags, findings and IDs](live.json), [server log](fixture-log.json) |
| `npm run test:e2e` | PASS | [M1 live log](regression-test-e2e.txt) |
| `npm run test:e2e:panel` | PASS | [Panel log](regression-test-e2e-panel.txt) |
| `node tests/assertions-live.mjs` | PASS | [Assertions log](regression-assertions-live.txt) |
| `npm run test:e2e:evidence` | PASS | [Evidence regression log](regression-test-e2e-evidence.txt) |
| Flow C launch | PASS with default and overridden port | [Launcher check](launcher.txt) |

The Flow C server and capture matched 16 network cases, including both redirect events, two tracking cases, four static asset types and one canceled request. The expected five finding kinds and IDs matched exactly. The console error included the masked assignment and the fake token had zero hits in the stored events or findings. The second tab's request reached the server and produced zero captured network or console events. Closing the selected tab during a separate request preserved its row as `capture-limit`.

The CDP mock covers eviction, no-resource, cache without a body, 304, blockedReason, and generic retrieval errors. The live run exercises interruption, redirect, canceled and failed loads, empty responses, HTML, JSON, and static assets. The font fixture uses an intentionally invalid payload to exercise request classification. Historical console events without a stored ID use a deterministic composite reference. A browser service worker restart can end the persisted session, while requests that were still only in the recorder's memory depend on receiving the normal debugger detach or Stop signal. Native input checks and integrated product UAT belong to the integration run.

The existing standalone `tests/uat-ports.mjs` script hardcodes two launcher URLs. Flow C adds a third, so the standalone script needs its URL expectation updated under the existing-test owner's scope. The launcher check above directly verified the new three-flow output and Flow C's override.
