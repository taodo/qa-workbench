# Thiết kế kỹ thuật

Chrome MV3, TypeScript và React side panel. Extension chạy local. Service worker giữ vòng đời capture. Panel hiển thị trạng thái và gửi lệnh Start/Stop. Việc đóng panel không được tạo thêm recorder khi mở lại.

| Thành phần | Trách nhiệm và giao diện |
|---|---|
| capture | Attach debugger vào đúng tab sau Start. Theo dõi CDP Network/Runtime, attach child target cho cross-origin iframe kể cả frame lồng. Khi request hoàn tất mới đọc body phù hợp. Stop hoặc detach phải dọn listener và cập nhật trạng thái. |
| normalize | Định danh sự kiện theo session, target và requestId. Gắn thời điểm, method, route chuẩn hóa, status và các field allowlist. Body không đọc được phải có lý do. |
| profiles | Matcher host + method + route và field mapping do QA xác nhận. Cho phép sửa trong panel. Tên field và route lấy từ profile. |
| rules | Hàm thuần nhận event, profile và các event liên quan. Trả ruleId, verdict, expected, actual, reason, evidenceRefs. Không chạy expression JavaScript tùy ý từ profile. |
| session store | IndexedDB lưu profile và evidence đã lọc theo session. Raw body chỉ ở bộ nhớ trong lúc trích field. Cho phép xóa session. Khi capture bị ngắt, đánh dấu thiếu dữ liệu và đánh dấu điểm gián đoạn trên timeline. |
| report | Tạo Markdown từ finding đã chọn và annotation của QA. Dùng whitelist các field xuất. Render response dưới dạng text. |

## Ghép request và đánh giá rule

Định danh request độc lập với route để phân biệt hai lần gọi cùng endpoint. Rule liên request chỉ ghép khi khóa do QA chọn khớp duy nhất trong cùng session. Khi capture gián đoạn hoặc có nhiều ứng viên, trả INCONCLUSIVE. Dedupe theo định danh event; giữ nguyên hai request thực sự khác nhau. Dữ liệu JSON quan sát được vi phạm contract trả FAIL.

## Kiểm chứng quyết định capture

Trước khi dựng UI đầy đủ, chạy flow fetch/XHR trên trang chính và một fixture iframe khác site. So sánh method, route, số request và field mẫu với log fixture. Kiểm tra body, detach và Stop. Ghi rõ Chrome version và loại frame đã kiểm tra. Tài liệu nền: https://developer.chrome.com/docs/extensions/reference/api/debugger/

## Event contract (T01, verified)

1. The TypeScript contract is in `src/shared/events.ts`. Every event has `version: 1`, `sessionId`, and a UTC Unix timestamp in milliseconds.
2. A trusted extension page sends `capture.start` with a selected `tabId` and optional response field paths and console messages to retain.
3. `capture.stop` ends recording. `capture.snapshot` returns the current or most recent session from the service worker's memory.
4. Subscribe to `capture.event` for incremental delivery. Successful command replies include an event snapshot.
5. `capture-status` emits `started`, `stopped`, or `interrupted`. Interruptions include a reason and timestamp. The capture is scoped to one tab at a time.
6. Network IDs encode `[sessionId, targetId, requestId]`. Deduplicate using the ID. CDP reuses one request ID across a redirect chain, so the network event represents its final hop.
7. Network events carry host and pathname, method, status, MIME type, duration in milliseconds, target ID, target depth, frame ID and frame type. Target depth counts debugger targets.
8. The body union is `read` with projected JSON fields (or null for plain text), or `unreadable` with a reason. Configure exact JSON paths for the fields rules need. Sensitive key values are masked, and headers and query values are discarded.
9. Console events identify `consoleAPICalled` or `exceptionThrown`, level and frame. Message text is retained only when explicitly allowlisted. Unmatched messages still produce metadata.
10. T02 can persist the filtered event stream using IndexedDB. A new successful Start replaces the current snapshot. The current snapshot can be lost on service worker termination.

### Reproduce the Chrome gate

With Node.js 24, run `npm ci` and `npx playwright install chromium --no-shell` once. Run `npm run test:e2e` to build the unpacked extension, launch Chrome for Testing, and regenerate the filtered artifacts in `evidence/T01/`. The test uses the extension debugger API to capture events. `npm test` runs the build and normalization unit tests.

## Side panel and session store (T02, built)

- **Ownership.** The service worker is the only writer and owns the single recorder. `src/background/index.ts` routes `capture.start`, `capture.stop`, `capture.snapshot` and the panel-only `session.clear`, and persists every emitted event in order. Replies to Start, Stop and Clear wait until the queue is written. The panel never owns a recorder, so closing or reopening it cannot create one.
- **Store (`src/store/index.ts`).** IndexedDB database `qa-workbench`: `sessions` (meta: tab, start and end time, state, interruption reason, network and console counts), `events` (ordered by an auto sequence; unique per session on network id, so a repeated network event is stored once) and `meta` (pointer to the current session). Only the filtered events from normalize are stored. One session is current: a new successful Start replaces the previous session's data, and events that arrive for a replaced or cleared session are dropped. After a commit the writer posts `store.changed` or `store.cleared` on `BroadcastChannel qa-workbench-store`; open panels re-read from the store.
- **Worker restart.** A restart loses the in-memory recorder. On module start the worker closes a session still marked recording by appending a `capture-status` event `interrupted` with reason `service_worker_restarted`, then detaches any leftover debugger attach on that tab. The stored events stay viewable. The recorded break time is when the restarted worker noticed, not the instant the old worker stopped. The panel wakes the worker on open with `capture.snapshot`. `capture.snapshot` falls back to the stored current session when the worker has no recorder in memory.
- **Panel (`src/sidepanel/`).** React, bundled by esbuild to `dist/sidepanel/panel.js`; `tsc` type-checks it (`tsconfig.sidepanel.json`). States: not started, recording, interrupted, ended, shown as icon plus text. The target is the active tab of the window (`tabs` permission, http/https only). `?tabId=N` pins the target and `?fields=a,b` sets top-level response fields to retain; both are harness hooks until T03 provides profiles. Without `fields`, no response field is retained.
- **Timeline.** Chronological, follows the newest event while the reader is at the bottom, keeps the reading position when scrolled up and offers "Jump to latest (N new)". Rows are native `details` elements (Tab, Enter and Space work). Response fields appear in a separate collapsed JSON area. Status events, including interruptions, are marker rows. The latest 1000 rows are rendered; all remain stored.
- **Manifest.** Permissions `debugger`, `sidePanel`, `tabs`; `side_panel.default_path` `sidepanel/index.html`; an `action` so the toolbar icon can open the panel.
- **Known behaviour.** Chrome replays the page's earlier console buffer when `Runtime.enable` runs, so a second Start on a tab that already logged messages includes those console events with their original, pre-Start timestamps (found by the T02 run; capture code was not changed).
- **Tests.** `npm test` adds `tests/store.test.mjs` (fake-indexeddb). `npm run test:e2e:panel` runs `tests/panel.mjs` in Chrome for Testing and writes `evidence/T02/`.


## M2 profiles and assertions (T03)

The panel maps a sample request using the JSON field paths and types exposed by capture. Event contract v2 adds optional `body.json.shape` and `body.json.selectedPaths` to a read body. Shape contains no values and describes ordinary object keys and container types without enumerating array elements. Credential-like keys are omitted. Plain text and v1 events lack this metadata. The rest of the event fields and the v1 reader remain compatible.

Profiles live in IndexedDB and supply a union of mapped and rule-referenced paths through `capture.start.options.responseFields`. Capture projects response values through that allowlist, including on counterpart requests. The panel stores a snapshot of the profile for the current session so profile edits and panel reloads preserve existing verdicts. Field metadata lets rules distinguish an observed null, an absent mapped field, and an unselected or unreadable field.

Match on host, method, and normalized route. Named parameters match one nonempty segment, including a masked segment. The reserved `:redacted` segment matches a masked segment literally. The existing redactor can collapse benign dotted segments such as `v1.2.3` and `app.min.js` to the same placeholder. Matchers can rely on the surrounding path but cannot distinguish routes that differ only by a masked segment.

T04 can consume `evaluateSession` in `src/rules/index.ts`. It returns one row per unique matched network event and a skipped count. Each verdict supplies the rule ID, expected, actual, reason, and request IDs for the supporting evidence. Cross-request rules compare scalar values after selecting a unique same-session counterpart via scalar link fields. A missing or ambiguous match or an observed interruption between requests is inconclusive.

Run `npm run build` followed by `node tests/assertions-live.mjs` to reproduce the two-flow Chrome gate in `evidence/T03/`.

## M3 findings, Mark Bug, screenshot and report (T04, built)

- **Findings.** `deriveFindings` (`src/report`) runs `evaluateSession` and returns one finding per FAIL or INCONCLUSIVE verdict, keyed by request id and rule id, with the counterpart events resolved from `evidenceRefs`. PASS is only counted. The Findings view lists cards with the verdict (icon and text), route, rule, expected and actual at the top, and the reason for INCONCLUSIVE. Opening a card shows the evaluated request (id, method, host, route, status, duration, time), each counterpart, and the filtered fields as text in separate expandable JSON areas. Filters: all issues, FAIL, INCONCLUSIVE.
- **Report.** `buildReport` is a pure function over a fixed whitelist: verdict, time, host, method, route, request id, status, duration, rule, expected, actual, reason, counterpart refs, session id, screenshot file name, the QA note, and the filtered fields of the request and its counterparts. It never serialises an event. Values go in code spans and fenced blocks, the note is a block quote with `<` escaped, so response data renders as text. Request ids are kept exact. A timeline request marked by the QA without a rule reports "MARKED BY QA (no rule)" and has no rule fields.
- **Masking on output.** Free text typed by the QA (the note) is masked before it is stored (JWT, bearer or basic credentials, emails, `token=value` or `password is value` pairs, long tokens that contain digits). JSON fields in the report pass a key and value mask that mirrors the capture one (a unit test checks parity with `normalize`). The whole report gets a final pass for JWT, bearer and basic credentials, and emails only, so labels and ids are not damaged. The heuristic can miss a secret that has no recognisable shape and can mask an ordinary long identifier with digits in a note.
- **Mark Bug.** A finding or a timeline request is marked as a bug with a short note (max 500 characters). Annotations and attachments are keyed by subject (request id and rule id, or request id alone) in the IndexedDB stores `annotations` and `attachments` (database version 3, upgrade adds the two stores and keeps older data). They are removed with Clear session and when a new Start replaces the session.
- **Screenshot.** The panel sends `screenshot.capture` with the session id. The worker looks up the session's tab and calls `Page.captureScreenshot` through the existing `debugger` permission: it reuses the recorder's attachment while recording and attaches briefly otherwise. No manifest change; `activeTab` or host permissions were not needed. The PNG is shown in a preview and nothing is stored until the QA presses Attach; Discard drops it. One attachment per subject; attaching again replaces it. The image can show page data, so the preview comes first.
- **How the screenshot travels.** The report names the file (`qa-bug-<session>-<route>-<time>.png`). The card offers Save file (a download of the stored PNG) and Copy image (`image/png` on the clipboard). Copy report copies Markdown text only, because one paste cannot carry both reliably.
- **Copy.** `navigator.clipboard.writeText` from a click or Enter. Success shows "Report copied to the clipboard". A rejection shows the reason and a read-only text box with the report for manual copy.
- **Tests.** `npm test` adds `tests/report.test.mjs` and store tests. `npm run test:e2e:evidence` runs `tests/evidence.mjs` (writes `evidence/T04/`). `npm run test:smoke:native-copy` drives the native panel.

## T05-E: phạm vi đã duyệt và contract chung (Tao duyệt 2026-12-09)

Mục tiêu: QA kiểm thử bất kỳ web app nào cũng có kết quả hữu ích ngay, kể cả khi chưa có profile. Không thêm logic riêng của một ứng dụng vào core. WebSocket: DEFERRED (backlog).

**Dữ liệu (Sol 6.2; module thuần, không UI):**
- `src/shared/events.ts` v3, chỉ thêm field tùy chọn:
  - `NetworkEvent.resourceType` (CDP Network.ResourceType nguyên văn, ví dụ Fetch, XHR, Document, Script, Stylesheet, Image, Font, Media, Ping, Other);
  - `NetworkEvent.failure` = `{ errorText, canceled, blockedReason }` khi `loadingFailed`.
  
  Event v1/v2 vẫn đọc được.
- `src/technical/index.ts`:
  - `bodyAvailability(event)` → `{ category: 'json' | 'text' | 'unsupported-type' | 'empty' | 'capture-limit' | 'retrieval-failed', reason }`. Body không phải JSON không phải lỗi ứng dụng.
  - `classifyRequest(event, { tabHost })` → `{ resourceType, isFetchXhr, isJson, isStatic, isLikelyTracking, trackingReason, isThirdParty }`. Heuristic generic: loại tài nguyên, MIME, beacon/ping, từ khóa path và host bên thứ ba. Danh sách host bỏ qua do QA cấu hình. Không có danh sách domain cố định.
  - `technicalFindings(events)` → `TechnicalFinding[]` = `{ id, source: 'technical', kind: 'http-4xx' | 'http-5xx' | 'network-failure' | 'console-error' | 'uncaught-exception', eventId, timestamp, title, detail, evidenceRefs: [eventId] }`. Dedupe theo event id. Dữ liệu nhạy cảm đã được che như mọi evidence khác.

**Giao diện (Sonnet 5.5; chỉ đọc contract trên):**
- E2: tìm kiếm, lọc theo host, method, status, loại tài nguyên, JSON; ẩn tracking/static (tùy chọn); hiển thị bộ lọc đang bật và số hiển thị/tổng. Lọc chỉ là view: không xóa evidence, không đổi kết quả rule.
- E4: HTTP status và verdict assertion tách bạch về hình thức. HTTP 200 không bao giờ hiển thị như PASS. Đếm checked, PASS, FAIL, INCONCLUSIVE, skipped.
- E5: thu gọn danh sách host; rút gọn request id nhưng vẫn giữ giá trị đầy đủ để xem, copy và đưa vào report; giữ Start/Stop, profile đang dùng và finding chính luôn thấy ở 360 px.
- Trình bày E1: finding kỹ thuật tách khỏi finding assertion; dùng được với Mark Bug và Copy report.

## M4 API Workspace: phạm vi đã duyệt và contract (Tao duyệt 2026-12-09)

Mục tiêu: QA chọn một request API đã thu trong lúc test web, xem chi tiết, mở trong API Workspace, sửa, gửi lại có chủ ý, so sánh với response gốc, lưu hoặc export. Không xây bản thay thế Postman. Generic cho mọi web app. M5 và M6 chưa mở; so sánh ở M4 chỉ là request gốc với lần gửi lại của nó.

**Ranh giới dữ liệu (quyết định của lead trong phạm vi F1, không làm yếu masking):**
- Event v3 không đổi. Chi tiết inspect là một bản ghi riêng `RequestDetail`, keyed theo network event id, chỉ cho request Fetch/XHR của tab đang thu. Bản ghi xóa cùng session (Clear, Start mới).
- Giữ: method, URL gồm scheme, host và path (path qua `redactPath`), query param (tên + giá trị đã mask), request header và response header (tên + giá trị đã mask), request body JSON/text/form, response body JSON/text. Body có giới hạn kích thước. Vượt giới hạn thì ghi `truncated`, không im lặng.
- Mask: header nhạy cảm (authorization, cookie, set-cookie, proxy-authorization và mọi tên chứa token, secret, session, auth, key, csrf/xsrf, password, signature) thay bằng placeholder `{{redacted:<tên>}}`. Giá trị và key JSON dùng cùng một bộ mask với normalize/report, gom về một module dùng chung. Cookie từ ExtraInfo không bao giờ được đọc.
- Mỗi phần có trạng thái: `captured` | `redacted` | `unavailable` (kèm lý do) | `unsupported` (kèm content type).

**Gửi request (F3):**
- Chỉ gửi khi QA bấm Send: một request mỗi lần bấm, không tự chạy nền, không retry tự động.
- Chạy từ service worker bằng `fetch` với `credentials: 'omit'` và `redirect: 'follow'`. Không dùng cookie của trang, không chạy trong tab.
- Header chỉ gồm những gì trong draft. Placeholder `{{redacted:…}}` chưa được QA điền thì Send bị chặn, kèm giải thích. Không bao giờ tự khôi phục giá trị đã mask.
- Phải ủy quyền origin: QA bấm cho phép origin (manifest `optional_host_permissions` http/https, `chrome.permissions.request` gọi trong cú click). Origin chưa được Chrome cấp thì không gửi.
- Method khác GET/HEAD/OPTIONS cần xác nhận rõ trước khi gửi.
- Kết quả: `success` (có HTTP response thật, mọi status) | `timeout` | `network-error` | `blocked` (lý do: thiếu quyền, placeholder chưa điền, header bị trình duyệt cấm, cần xác nhận).
- Lỗi network giải thích các khả năng (DNS, kết nối, TLS, CORS hoặc preflight, trình duyệt chặn) mà không đoán bừa. 401/403 gợi ý về xác thực và quyền.
- Response replay được mask như response gốc trước khi hiển thị hoặc lưu.

**So sánh (F4):** status, duration, các path JSON có hoặc vắng, kiểu, giá trị. Giá trị đã mask hoặc không có là "không so sánh được", không coi là thay đổi. Kết quả là quan sát, không phải verdict; assertion profile vẫn là nguồn verdict.

**Lưu và export (F5):**
- Store `savedRequests` (IndexedDB v4): tên, method, URL, query, header, body, nguồn (event id gốc nếu có), thời điểm tạo và sửa. Không xóa theo session.
- Header nhạy cảm và giá trị QA tự điền cho placeholder không bao giờ được lưu: lưu lại chính placeholder.
- Export cURL và Postman Collection v2.1 chỉ dùng dữ liệu đã sanitize. Placeholder trở thành biến (`{{redacted_authorization}}` trong Postman; `$QAW_REDACTED_AUTHORIZATION` hoặc giá trị placeholder trong cURL).

**Tách tab (M4-T, Sonnet):**
- Panel luôn cho thấy tab đang thu (tiêu đề an toàn, hostname) và tab đang xem, cùng câu "đang xem tab được thu" hoặc "đang xem tab khác; capture vẫn gắn với tab gốc".
- Nút quay về tab được thu.
- Tab đóng hoặc detach theo vòng đời capture hiện có.
- Không tự đổi tab đích, không đổi capture engine.

**Chia việc:**
- Sol 6.2: `src/workspace/` mới (types, model, validation, send, compare, export); capture chi tiết trong recorder/normalize; store v4; route `workspace.*` trong background; manifest `optional_host_permissions`; fixture API mới; test core và live.
- Sonnet 5.5: `src/sidepanel/` (Workspace UI, inspector, editor, Send, so sánh, saved requests, M4-T), test UI, UAT guide.
- Contract cụ thể nằm trong `src/workspace/types.ts`. Sol commit file này trước để Sonnet làm song song.

### M4 core implementation

- `src/workspace/types.ts` defines the shared contract. `src/workspace/index.ts` exposes `draftFromDetail`, `validateDraft`, `compareResponses`, `toCurl`, and `toPostmanCollection`.
- `requestDetails` is written atomically with the network event and keyed by event ID. IndexedDB v4 adds it and `savedRequests` without rewriting prior evidence. Stop keeps captured details available. Clear and a new Start remove the prior session's details. Saved templates survive both actions and extension reloads.
- Bodies have a 64 KiB UTF-8 inspection limit. An oversized body reports `truncated: true` with an availability reason. Request form support is URL-encoded. Multipart and binary bodies report their unsupported content type. Details use normal CDP request and response events without accessing ExtraInfo cookies.
- Drafts seeded from capture omit browser-managed headers. Validation rejects any forbidden header added to the draft. Placeholders in the template are resolved only from the Send command's `replacements` map, and recognizable values echoed by the server are masked before the reply. Chrome host permission patterns apply to a scheme and hostname across ports.
- The fixture launcher includes Flow D (inventory) on port 4713 and Flow E (work items, with no CORS headers) on port 4714. Set `QAW_FIXTURE_PORT_D` and `QAW_FIXTURE_PORT_E` to override them. Run `npm run test:e2e:workspace` for the headless gate. Its temporary extension manifest grants only the two loopback host patterns after the production manifest has demonstrated permission denial.

## M5 Performance Lab và M5-S summary/export: contract (Tao duyệt 2026-12-09)

Phụ thuộc: M5 dựng trên candidate M4 (m4-api-workspace @ 9f3437e, code e68f000), chưa UAT. Nhánh m5-performance-lab. M6 chưa mở. Không cloud runner, native companion, distributed load, AI hoặc dashboard ngoài roadmap.

**Luồng:** request M4 (saved hoặc captured detail) → scenario (chọn, bỏ, sắp xếp, đặt tên bước, base URL, biến, think time, mapping tường minh) → workload (VU, ramp-up s, duration s) và ngưỡng (p95 ms, error rate %) → export JMX (ưu tiên) hoặc k6 → QA chạy engine ngoài Chrome → import kết quả → metrics, verdict ngưỡng, summary, export.

**Contract:** `src/perf/types.ts` và `src/summary/types.ts` (lead chốt; chỉ sửa kiểu additive).

**Quy tắc dữ liệu:**
- Bước scenario là bản copy của draft M4. Sửa scenario không đổi saved request hay capture.
- Placeholder `{{redacted:x}}` thành biến bí mật. JMeter dùng `${__P(x)}` và truyền giá trị bằng `-Jx=…` khi chạy; k6 dùng `__ENV.x`. Giá trị bí mật không lưu, không nằm trong file export.
- Biến thiếu hoặc mapping trỏ tới biến chưa có thì chặn export, kèm danh sách cụ thể.

**Định dạng kết quả (mỗi engine đúng một định dạng):**
- JMeter: JTL CSV mặc định có dòng tiêu đề. Lệnh: `jmeter -n -t <plan>.jmx -l <result>.jtl`, kèm `-J` cho biến bí mật.
- k6: `k6 run --out csv=<result>.csv <plan>.k6.js`.
- Metric tính bằng một phương pháp cho cả hai engine:
  - samples = số sample (JMeter: số dòng; k6: số dòng `http_req_duration`);
  - lỗi = `success=false` (JMeter) hoặc `http_req_failed=1` (k6);
  - p95 theo nearest-rank trên elapsed ms;
  - throughput = samples / (thời điểm bắt đầu sample đầu → thời điểm kết thúc sample cuối), đơn vị sample/s.
- Khi không có sample, ngưỡng là NOT_EVALUATED kèm lý do; ngưỡng chưa cấu hình ghi "not configured".

**Summary (M5-S):**
- Tạo sau Stop (web) và sau import thành công (performance). Hàm thuần dẫn xuất từ finding và kết quả đã lưu, nên render lại, mở lại hay lọc không nhân đôi issue.
- Nhóm theo source + kind + method + host + route đã sanitize + mã (HTTP status, rule id, metric ngưỡng). Performance dùng sampler/step label.
- INCONCLUSIVE, skipped, body unsupported và ngưỡng NOT_EVALUATED nằm ở "chưa kết luận" hoặc "không phải defect", không bao giờ thành issue.
- "Flag issue" chỉ là ghi nhận local. Mark Bug và Copy Report giữ nguyên. Không tạo ticket ngoài.

**Export:**
- JSON `schemaVersion: 1` và Markdown ngắn, cho web session đã Stop (kể cả monitoring-only hoặc sạch) và cho performance run đã import.
- Mặc định toàn bộ; nếu UI đang lọc thì ghi phạm vi.
- Chỉ dùng dữ liệu đã sanitize đang lưu: event timeline v3, không có body request/response; với run là sample lỗi đã mask.
- Không có cookie, Authorization, giá trị QA gõ, query nhạy cảm hay body thô.

**Engine trên máy agent:** D:\DevTools\perf: Apache JMeter 5.6.3 (zip chính thức, SHA-512 khớp), Temurin JRE 21.0.13.1, k6 v2.4.0 (SHA-256 khớp checksums). Chỉ chạy smoke trên fixture local của project.

**Chia việc:**
- Sol 6.2: `src/perf/`, `src/summary/`, `src/export/`, store v5 (`scenarios`, `perfRuns`), route background nếu cần, fixture (bổ sung tối thiểu), script smoke engine, test logic, `evidence/M5/core`.
- Sonnet 5.5: `src/sidepanel/`, test UI và native, `evidence/M5/ui`, `uat/`.


## M5-R Local runner: API Workspace → Performance Lab → Run locally (Tao duyệt 2026-12-10)

Mục tiêu: sau một lần setup runner, manual QA chạy lại bài test và đọc kết quả trong extension, không tải plan, không mở terminal, không chọn result file. Đường thủ công (export → chạy ngoài → import) giữ nguyên khi chưa cài runner. Vẫn là M5; M6 chưa mở.

**Contract:** `src/runner/types.ts` (lead). Thay đổi chỉ theo kiểu bổ sung.

**Snapshot request đã gửi (Workspace → Perf).**
- Workspace giữ `lastSent`: bản sao draft đúng lúc Send thành công (placeholder `{{redacted:x}}` giữ nguyên, giá trị gõ tay không bao giờ nằm trong snapshot) cùng kết quả của lần gửi đó.
- "Test performance" cạnh kết quả dùng `lastSent`, không dùng draft hiện tại. Ví dụ: capture limit=1, Send limit=2, sửa thành 3 chưa gửi → step là limit=2, panel ghi rõ sửa đổi sau lần gửi không được đưa vào.
- Chưa có lần gửi nào: mời gửi kiểm tra một lần bằng luồng Send hiện có, hiện kết quả, rồi mới tạo step. Nếu draft hiện tại trùng `lastSent`, dùng lại kết quả, không gửi thừa.
- Route bổ sung (Sol): `perf.addSentRequest { draft, sourceEventId?, mode: 'new' | 'append' }` → `{ scenario }`. `ScenarioStep.source` thêm `{ kind: 'sent'; eventId?: string }`. Scenario rỗng: `mode 'new'` dùng preset demo 2 VU, ramp-up 2 s, duration 10 s (QA sửa được). Scenario đã có step: panel hỏi Thêm vào scenario hiện tại / Huỷ; không bao giờ ghi đè.
- Request gốc, draft, saved request và các step đã có không bị sửa.

**Runner (Windows, Native Messaging).**
- Companion trong `runner/` (Node), host name `com.qaworkbench.runner`; `allowed_origins` chỉ gồm extension ID truyền vào khi setup. `npm run runner:setup -- --extension-id <id> [--jmeter <dir>] [--java <dir>] [--k6 <exe>]`, `npm run runner:uninstall`, `npm run runner:allow -- <origin>` / `runner:disallow`. Đăng ký HKCU cho Chrome (và Chrome for Testing/Chromium nếu cần cho test). Panel hiển thị extension ID và lệnh setup đầy đủ khi chưa kết nối.
- Quyền `nativeMessaging` là permission bắt buộc trong manifest (lead đổi 2026-12-10 sau phát hiện của Sonnet trên Chrome thật: sau khi cấp optional permission, service worker đang chạy không có `chrome.runtime.sendNativeMessage` cho tới khi khởi động lại, nên lần kết nối đầu luôn lỗi). Quyền này tự nó không làm gì nếu máy chưa chạy `runner:setup`; extension dạng unpacked nhận quyền khi Reload.
- Mỗi lời gọi là một `chrome.runtime.sendNativeMessage` (hello/run/status/stop/result). Run chạy trong tiến trình supervisor tách rời, trạng thái nằm trong thư mục run, nên không phụ thuộc vòng đời service worker. Một run hoạt động tại một thời điểm; `requestId` chống tạo hai job khi bấm hai lần.
- Companion nhận Scenario có cấu trúc, tự sinh plan bằng exporter hiện có, kiểm tra: mọi đích đến (sau khi ghép base URL) nằm trong allow-list (mặc định chỉ loopback: localhost, 127.0.0.0/8, ::1); workload trong giới hạn; đủ secret; engine có sẵn. Không nhận shell command, đường dẫn executable hay script. Engine chạy bằng argument list (không qua shell), có timeout cứng, Stop/timeout dừng cả cây tiến trình.
- Mỗi run có thư mục riêng dưới `%LOCALAPPDATA%\QAWorkbench\runner\runs\<runId>`; không đọc nhầm result cũ. Secret chỉ đi qua tham số tiến trình engine (`-J` cho JMeter, biến môi trường cho k6), không ghi xuống đĩa; log giữ lại được redact.
- Output tối thiểu: JMeter không lưu cột URL (save service), k6 bỏ tag `url` (`--system-tags`). Importer bổ sung nhận định dạng tối thiểu này; định dạng mặc định cho import thủ công giữ nguyên. Kiểm tra bằng fake secret trên thư mục run, log, storage và export.
- Kết quả chuyển theo chunk (giới hạn 1 MB của native messaging), import bằng importer hiện có, lưu thành PerfRun với `local` (runId, engine version, outcome, exit code, partial, targets).

**UX (Sonnet).** Cùng một màn hình trước Run: method, host, route từng step, engine (JMeter mặc định; k6 nếu runner báo có), VU, ramp-up, duration, think time, thresholds, ô nhập secret theo đúng tên (chỉ trong bộ nhớ), danh sách lý do chặn kèm cách sửa, target thực tế (vd `http://[::1]:4713`). "Run locally" → Preparing → Running (Stop) → Analyzing → Completed / Failed / Canceled / Timed out. Kết quả đưa lên đầu: samples, errors, error rate, p95, throughput, threshold vượt kèm expected/actual; tách "engine đã chạy xong" với verdict PASS/FAIL; run dừng hoặc lỗi ghi rõ phạm vi dữ liệu. Giữ Export JSON/Markdown.

**Ngoài phạm vi:** scheduler, cloud/distributed runner, UI record/replay, regression suite, redesign panel. Mọi phép thử tải tự động của agent chỉ chạy trên fixture local.

## API Regression Automation + M6 Suite Run Compare (Tao duyệt 2026-12-10)

**Phạm vi.** Mục tiêu: QA lưu vài GET request độc lập thành một suite, chạy lại bằng một nút và đọc check nào đạt hoặc trượt. M6 so sánh run hiện tại với baseline do chính QA chọn cho suite đó. Manual capture chỉ là nguồn để chọn request.
- V1 chỉ hỗ trợ GET, chạy tuần tự.
- Không làm: scheduler, CI, DSL, data-driven, POST workflow, record/replay, load trong suite (JMeter/k6 vẫn thuộc Performance Lab), dashboard baseline riêng.
- Generic cho mọi web API; ví dụ /api/courses chỉ là demo.

**Contract dữ liệu (lead; code: `src/suite/types.ts`, worker chỉ được bổ sung).**

Suite: `{ id, name, steps: SuiteStep[], baseline: BaselineRef | null, createdAt, updatedAt }`
- `BaselineRef = { runId, setAt }`. Mỗi suite có một baseline đang dùng. Chỉ đổi khi QA bấm Set as baseline trên một run `completed`; không tự lấy run đầu hay run gần nhất.

SuiteStep: `{ id, name, draft: RequestDraft, checks: SuiteCheck[], source, warnings? }`
- `id` ổn định, không tái sử dụng. Đổi tên hoặc sắp lại thứ tự không đổi `id`.
- `draft` là snapshot của M4:
  - từ kết quả Send: đúng request đã gửi, kể cả khi draft bị sửa sau đó;
  - từ request đã capture hoặc saved request: lấy request tương ứng.
- Giá trị nhạy cảm giữ dạng `{{redacted:name}}`.
- `source = { kind: 'sent' | 'captured' | 'saved', eventId?, savedId? }`.
- `warnings`: `'session-cookie'` khi request gốc có Cookie mà Send (credentials omit) không gửi lại được. Panel giải thích ngay tại bước.

SuiteCheck: `{ id, label } & ({ kind: 'status', values: number[] } | { kind: 'type', path: string[], type: FieldType })`
- Tái dùng rule `status` và `type` của rule engine hiện có. Path `[]` là root.
- `label` là câu dễ đọc: "Expect HTTP 200", "Response is a list", "items is a list".
- Suggest:
  - Status: response 2xx → `Expect HTTP <status>`, đã chọn. Response không phải 2xx → đề xuất nhưng QA phải xác nhận expected status trước khi lưu.
  - JSON đọc được → kiểu của root, và các field mảng/object ở cấp một (chưa chọn, trừ root).
  - Không đề xuất count, ID, timestamp hay giá trị động.

Fingerprint:
- `requestFingerprint(step)` = JSON ổn định của method, url, query, headers, body (placeholder giữ nguyên).
- `checkFingerprint(check)` = JSON ổn định của check, bỏ `id` và `label`.
- Hai fingerprint này được lưu trong kết quả run, dùng để nhận ra Changed.

SuiteRun: `{ id, suiteId, suiteName, requestId, startedAt, endedAt?, state: 'running' | 'completed' | 'stopped', steps: StepResult[] }`
- Mỗi step của suite có sẵn một `StepResult` theo thứ tự ngay khi run bắt đầu, `state` ban đầu là `'not-run'`.

StepResult: `{ stepId, name, requestFingerprint, display: { method, url }, state, http?: { status, durationMs }, error?: { kind, message }, checks: CheckResult[], evidence }`
- `state`: `'passed' | 'failed' | 'inconclusive' | 'error' | 'blocked' | 'not-run'`.
- `evidence`: headers và body đã qua masker M4, cắt theo cap Send; hoặc `null`.
- Timeout/network-error: step `error`, check status FAIL (actual: "no response: timeout…"), các check JSON INCONCLUSIVE.
- Blocked (thiếu quyền host, thiếu secret): step `blocked`, không gửi, check không được đánh giá.

CheckResult: `{ checkId, label, checkFingerprint, verdict: 'PASS' | 'FAIL' | 'INCONCLUSIVE' | 'NOT_RUN', expected, actual, reason }`
- HTTP 200 chỉ chứng minh check status.

So sánh (`compareRuns(baseline, current)` thuần, ghép theo `stepId` + `checkId`):

| Trường hợp | Nhãn |
|---|---|
| step chỉ có ở current / chỉ có ở baseline | added / removed |
| `requestFingerprint` khác | changed (mọi check của step) |
| `checkFingerprint` khác | changed |
| check chỉ có ở một bên | added / removed |
| bên nào cũng chưa có verdict PASS/FAIL (NOT_RUN, INCONCLUSIVE, step blocked/not-run, run stopped) | not-compared, kèm lý do |
| PASS → FAIL | new-failure |
| FAIL → FAIL | still-failing |
| FAIL → PASS | fixed |
| PASS → PASS | unchanged |

- Headline chỉ đếm nhãn khác 0, theo thứ tự new failure, still failing, fixed, changed, added, removed, not compared. Ví dụ: "1 new failure · 1 still failing · 1 fixed".
- Không có new failure, still failing, changed, added, removed hay not compared: "Matches baseline · No new failures".
- Một bước chưa chạy không bao giờ được tính là fixed.

**Thực thi.**
- Run chạy trong service worker. Mỗi bước gửi đúng một lần qua `sendRequest` của M4: credentials omit, host permission, 30 s, cap 64 KiB.
- Mỗi suite chỉ có một run đang chạy. `requestId` chống double-click.
- Một bước FAIL không dừng các bước sau.
- Stop: bước đang chạy kết thúc hoặc bị huỷ; các bước còn lại giữ `not-run`, run `stopped`.
- Tiến độ ghi vào IndexedDB sau mỗi bước. Panel đọc qua route.
- Giá trị secret (`replacements`) đi theo lệnh run, chỉ nằm trong bộ nhớ. Không lưu vào suite, run, baseline hay report.

**Lưu trữ.**
- IndexedDB v6 thêm store `suites` và `suiteRuns` (index `bySuite`).
- Giữ 20 run gần nhất mỗi suite, cộng run baseline (không bao giờ bị prune).
- Không phụ thuộc session capture: Clear hoặc Start mới không xoá suite, run hay baseline.

**Routes:** `suite.list`, `suite.get`, `suite.save`, `suite.delete`, `suite.run`, `suite.stop`, `suite.getRun`, `suite.listRuns`, `suite.setBaseline`, `suite.compare`.

**Phân quyền ghi.**
- Sol: `src/suite/**` (types.ts chỉ bổ sung), `src/store` (v6), `src/background` (routes `suite.*`), `fixtures/suite.mjs`, tests logic, `evidence/AR/core`, `evidence/M6/core`.
- Sonnet: `src/sidepanel`, `src/help`, tests UI/native, `evidence/AR/ui`, `evidence/M6/ui`, `uat/`.
- Lead: TASKS.md, PROGRESS.md, Architecture.md.
- Fixture `fixtures/suite.mjs`: GET `/courses` (list), GET `/profile` (object). Trạng thái Good / Changed (`/courses` trả object, vẫn HTTP 200) / Reset. Chuyển trạng thái bằng `POST /__state`, chỉ local.

## Lite + Session report + Investigate failure (Tao duyệt 2026-12-11)
Nền: m6-suite-regression ac43b8f (đã có fix Clear session). Nhánh: report-investigate. Contract: `src/investigate/types.ts`.

**Full / Lite.** `chrome.storage.local.uiMode` ('full' mặc định, kể cả người dùng hiện tại). Full: `openPanelOnActionClick: true`, không popup. Lite: `setPanelBehavior(false)` + `chrome.action.setPopup('popup/index.html')`. Đổi mode ở panel và ở popup; nền tự áp dụng lúc khởi động service worker. Một recorder duy nhất trong background; popup và panel đều gọi cùng hàm start/stop/clear (Clear = đúng logic session.clear đã sửa).
- Popup chưa ghi: tên tab sắp ghi, Start recording, Clear session (nếu có session đã dừng), link "Use Full panel". Start OK → `window.close()`; lỗi → giữ popup, hiện lý do.
- Đang ghi: badge chấm đỏ luôn hiện (setBadgeText '●' + màu đỏ) + icon "breathing" (setIcon theo frame khi service worker còn sống; nếu Chrome dừng animation, badge vẫn còn). Tooltip: "Recording: <tab title> — click to stop".
- Popup đang ghi: tên tab đang ghi + Stop recording. `ui.stop` mang sessionId của phiên đang ghi, không dựa vào tab đang active.
- Stop trong Lite: trong chính handler click, gọi `chrome.sidePanel.open({ windowId })` trước mọi await (giữ user gesture), song song gửi `ui.stop`; background ghi `panelIntent {view:'report', sessionId}` vào storage.session; panel đọc intent, mở Session report, hiện "Finishing…" tới khi stop xong. Mode không đổi (lần click sau vẫn là popup).
- Stop trong Full: panel chuyển sang Session report của phiên vừa dừng.

**Session report** (tab mới "Report" trong panel, mở mặc định sau Stop). `report.get {sessionId}` trả `SessionReport`: tab/website, giờ bắt đầu–kết thúc, số nhóm lỗi và tổng số lần (tái dùng IssueSummary: 1 endpoint trả 500 tám lần = 1 nhóm × 8), danh sách "Workbench đã kiểm tra" (technical checks luôn chạy; profile assertions; nếu không có profile: "Custom assertions did not run"). Phiên sạch: "No issues found by the checks that ran". Mỗi nhóm: lỗi, endpoint, Investigate failure (chính), View timeline, evidence; giữ Copy report và export hiện có. Mọi nút mang sessionId + groupKey + eventId gốc; đổi tab/filter/session không làm nút cũ gửi request khác (background kiểm tra lại sessionId/groupKey, không dùng state hiện tại của panel).

**Investigate failure.** `investigate.plan` chọn một request đại diện của nhóm (GET, còn request detail; lấy lần xảy ra mới nhất), dựng draft bằng `draftFromDetail`, nêu quyền origin và giá trị secret cần nhập trước khi gửi. `investigate.run` gửi đúng một lần bằng `sendRequest` của API Workspace (credentials omit, masking, giới hạn như M4), de-dup theo requestId, rồi đánh giá check trên chính response đó (bộ đánh giá status/type của Suites; với nhóm assertion: chạy lại rule gốc trên body replay). Không chạy saved suite, không tạo suite, không gửi request thứ hai.
| Gốc | Replay | Kết luận |
|---|---|---|
| 5xx/4xx | cùng lớp lỗi | Reproduced |
| 5xx | 2xx, check liên quan PASS | Not reproduced on this attempt |
| assertion FAIL | 200 nhưng check vẫn FAIL | Reproduced (expected, actual, check đã chạy) |
| khác 401/403 | 401/403 | Inconclusive: replay bị chặn ở xác thực |
| timeout/network/không đọc được body | — | Inconclusive |
| console, uncaught, POST/không phải GET, thiếu dữ liệu | không gửi | Not replayed (0 request), mở evidence, nêu lý do |
Kết quả lưu ở store `investigations` (IndexedDB v7, key id, index bySession), tách khỏi evidence gốc; Clear session xoá cùng session. Từ kết quả: Open in API Workspace, Add to suite (chủ động).

**Nút trong thẻ finding.** Investigate failure = primary. Take screenshot, Copy report, Open in API Workspace = nút thường có viền/nền rõ. Add to suite, Map this request = secondary nhưng đủ tương phản. Có hover và focus-visible; kiểm ở 360 px.

**Quyền ghi file.**
- Sol (logic): `src/investigate/**` (trừ types.ts: chỉ thêm), `src/store/**` (v7), `src/background/**`, `src/summary/**`, `src/workspace/**`, `src/suite/**` (chỉ export lại bộ đánh giá), `src/rules/**`, `manifest.json`, `build.mjs` (entry popup + icon), `icons/**`, `fixtures/report.mjs`, `tests/*.test.mjs`.
- Sonnet (UI): `src/popup/**` (mới), `src/sidepanel/**`, `src/help/**`, `tests/*-ui.mjs`, `tests/native-*.mjs`, `tests/native/**`, `uat/**`, `evidence/report/**`, `qa-workbench-web-docs/Design.md`.
- Lead: `src/investigate/types.ts`, TASKS.md, PROGRESS.md, Architecture.md, tích hợp.

**Fixture** `fixtures/report.mjs`: trang có nút gọi GET /api/orders (state 500 / 200 / 401 qua POST /__state), GET /api/items trả object thay vì list (cho assertion/type), POST /api/checkout trả 500, console.error; `GET /__count` trả số request thực nhận theo method+path; reset counter qua POST /__count/reset.
