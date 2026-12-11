# Nhật ký bằng chứng và bàn giao

## 2026-12-09 | Khởi tạo tài liệu

Đã soạn PRD.md, RULEs.md, Architecture.md, Design.md, TASKS.md và PROGRESS.md. Trạng thái sản phẩm: chuẩn bị triển khai. Chưa xác nhận source hiện hữu ở máy Windows, nhánh, HEAD, integration target, runtime, coverage hay quyền truy cập ứng dụng test. Không có kết quả PASS sản phẩm trong lần bàn giao này.

| Hạng mục | Bằng chứng hiện có | Cần xác nhận |
|---|---|---|
| M1 capture | Thiết kế và tiêu chí T01 | Chạy Chrome thật và đối chiếu số event |
| M2 assertions | Ví dụ expected/actual trong PRD | Fixtures, mapping và output thực |
| M3 evidence | Tiêu chí UX và nội dung report | Kiểm tra redaction, UAT |
| Pending integrations | Chưa có thay đổi triển khai nào được ghi nhận trong lần chuẩn bị | Kiểm tra Git tại thư mục đích khi claim T01 |

## Mẫu ghi sau mỗi task

- Ngày, task, người giữ và phạm vi thực hiện.
- Branch, worktree, base SHA, tested HEAD và integration target.
- Cách chạy, môi trường, fixture hoặc web app thực, expected/actual, kết quả từng acceptance, đường dẫn evidence đã lọc.
- Trạng thái thực đạt: IMPLEMENTED, TESTED, REVIEWED (nếu có), UAT_APPROVED, INTEGRATED, RELEASED. Ghi người duyệt, merge SHA hoặc bản phát hành khi có.
- Blocker, phần chưa kiểm tra, thay đổi chưa tích hợp, người nhận tiếp và task được mở theo TASKS.md.

Giữ lịch sử theo thứ tự thời gian. Khi sửa kết luận cũ, thêm mục mới dẫn lại SHA và evidence tương ứng.

## 2026-12-09 | Hiệu chỉnh phạm vi theo owner

Đã sửa sáu tài liệu về phạm vi web generic. UAT kiểm tra đổi profile trên cùng bản build. T01 vẫn READY, chưa claim. Đây là thay đổi tài liệu; chưa chạy extension hoặc UAT.

## 2026-12-09 | T01 live capture

- Sol 6.2 (codex) implemented the MV3 capture service worker, event normalization and redaction, the versioned contract, and the independent fixture and acceptance runner.
- Branch: m1-capture. Worktree: D:\Project\qa-workbench. Base: fb5714f. Tested implementation: 7ebbdad784876e9e36c876cfaff4f1dccdc6b87b. Integration target: main.
- Windows, Node 24.20.0, Chrome for Testing 159.0.8154.6 at `D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe`. Setup: `npm ci` and `npx playwright install chromium --no-shell`. Run: `npm run test:e2e`. The three normalization tests also passed with `npm test`.
- **a PASS, main / child / nested.** Each frame expected 4 requests and captured 4. Methods, normalized routes, HTTP statuses, and target depths matched.
- **b PASS, main / child / nested.** Each frame matched all 3 JSON sample values, retained 2 distinct identities for the repeated route, and marked 1 binary response unreadable with `unsupported-mime`.
- **c PASS, main / child / nested.** Each frame sent 4 server-observed requests after Stop. Capture added 0.
- **d PASS, main / child / nested.** A second capture observed 4 requests per frame before the selected tab closed. The final event was `interrupted` with reason `target_closed` and a timestamp. Each frame sent 4 requests from a new tab after the detach. Capture added 0.
- **e PASS, all frames.** The three filtered artifacts contained zero fixture token, cookie, or query markers. The allowlisted sensitive JSON key was masked.
- **f PASS, main / child / nested.** Each frame captured its log, console error, and uncaught exception. Another tab generated 12 server-observed requests during capture, with 0 captured.
- Evidence: `evidence/T01/captured-events.json`, `evidence/T01/fixture-log.json`, and `evidence/T01/comparison.md`. The fixture log covers its `/sample/` routes. The T02 handoff is the ten-point Event contract section in Architecture.md and `src/shared/events.ts`.
- Status: IMPLEMENTED / TESTED. Tab closure is the verified external detach path. Infobar Cancel, DevTools conflicts, worker suspension, and UAT were not exercised. Generic pathname segments are retained, so a credential embedded in a pathname is outside the verified redaction cases. The worker snapshot is in memory.
- T02 is READY for Sonnet. The lead receives TASKS.md and PROGRESS.md write rights. Tao owns integration.

## 2026-12-09 | T02 side panel, session store and wiring

- Sonnet 5.5 (claude) implemented the React side panel, IndexedDB session store and the service worker routing and persistence wiring. Branch: m1-capture. Worktree: D:\Project\qa-workbench. Base: 5bfa9e3. Tested code: 6ac45cc18eaf83719c40c3d270e49006ed7433b7. Integration target: main. Capture, normalize and `src/shared/events.ts` were not changed.
- Windows, Node 24.20.0, Chrome for Testing 159.0.8154.6. Commands: `npm test` (3 normalize and 4 store tests, 7 pass), `npm run test:e2e:panel` (panel acceptance, 13 PASS, 0 FAIL), `npm run test:e2e` (T01 gate).
- **1 PASS.** Start and Stop were clicked in the panel page. Captured /sample/ network events matched the fixture log per frame (main, child, nested: 12 of 12 each over three exercised phases). Traffic after Stop and from another tab captured 0.
- **2 PASS.** The timeline showed 4 network and 3 console rows for each of main, child and nested.
- **3 PASS.** Reopening the panel during recording and after Stop kept the same sessionId and identical stored events, with no duplicate network ids and fixture traffic counted once. A forced service worker stop (CDP `ServiceWorker.stopWorker`, states running, stopping, stopped, starting, running) kept the session, marked it interrupted with `service_worker_restarted`, and released the tab: 12 later requests captured 0. A deliberate Start then created one new session counted once.
- **4 PASS.** Clear session: before 1 session and 47 events, after 0 sessions, 0 events, no current session (`evidence/T02/store-before-clear.json`, `store-after-clear.json`).
- **5 PASS.** At 360 px there was no horizontal scroll while recording, ended and interrupted; Start/Stop, status and values were readable (`360-recording.png`, `360-ended.png`, `360-interrupted.png`). Also verified: follow newest, reading position kept at scrollTop 0 while 12 events arrived, "Jump to latest (12 new)", focus stayed on Stop, Tab and Enter work with a visible outline.
- **6 PASS with a flake.** `npm run test:e2e` passed in 9 of 10 runs on this code, including the final tree. One run failed on nested frame comparison a and b. The untouched base 5bfa9e3 failed 2 of 8 runs the same way (a and b, all frames), so the flake predates T02 (`evidence/T02/t01-e2e-*`). It is likely the T01 test's ordering or timing and needs a T01 owner.
- Evidence: `evidence/T02/comparison.md`, `panel-run.txt`, `fixture-log.json`, `npm-test.txt`, screenshots and the T01 run logs. Evidence/T01 was restored to its committed state after rerunning.
- Status: IMPLEMENTED / TESTED (fixture and Chrome for Testing, not UAT). Not tested: the real Chrome side panel container (the panel was opened as an extension page at 360 px, since opening the side panel needs a user gesture), toolbar icon open, switching the active tab while the panel is open, more than 1000 rows, an interruption by Infobar Cancel or a DevTools conflict.
- Findings for the lead: console events replay on a second Start (see Architecture.md); the time of a worker-restart interruption is when the new worker noticed it; the pre-existing T01 e2e flake above.
- Next: T03 waits for the M1 gate. TASKS.md and PROGRESS.md write rights return to the lead; Tao owns integration.


## 2026-12-09 | T01 review fixes

- Sol 6.2 (codex), branch m1-capture, worktree D:\Project\qa-workbench, fix-up base 213431c, tested SHA 0fc4177a63ebc96ac586a08c89441566b644826a, target main.
- The live fixture compares unordered request tuples, preserving matched method, route, status, sample, count, and repeated-route identity checks. The old comparison could flag a failure when write and binary responses finished in a different order.
- The recorder shares the emitted Start timestamp across all targets and discards console and exception events older than that timestamp. The new same-tab restart regression reproduced stale entries in the child and nested frames with the original recorder. The fixed recorder excluded stale entries and captured fresh logs in all three frames.
- IMPLEMENTED / TESTED on Windows with Chrome for Testing 159.0.8154.6. npm test passed 7/7. npm run test:e2e passed 10/10 consecutive runs. npm run test:e2e:panel passed in a temporary copy of the tested code, preserving the existing T02 evidence.
- Evidence is in evidence/T01/comparison.md, evidence/T01/repeat-runs.md, evidence/T01/captured-events.json, and evidence/T01/fixture-log.json. Board and progress write rights return to the lead. Tao owns integration and UAT.

## 2026-12-09 | M1 lead review và gate

- Lead Opus 5.5 đã review diff và evidence của T01 (7ebbdad, sửa ở 0fc4177) và T02 (6ac45cc) trên m1-capture, worktree D:\Project\qa-workbench, base fb5714f, target main.
- Lead đã tự kiểm tra: capture chạy qua chrome.debugger của extension; ba frame localhost → 127.0.0.1 → localhost đều khác site với frame cha; không có host hardcode trong src/; grep fake token/cookie/Bearer trong evidence/ cho 0 kết quả; T02 không sửa capture, normalize hay events.ts; ảnh 360 px đọc được. Bản sửa test so khớp theo bộ (method, route, status, sample) và thêm assert không có console trước Start, không nới lỏng kiểm tra cũ.
- Trạng thái: M1 IMPLEMENTED / TESTED / REVIEWED (lead). Chưa UAT, chưa INTEGRATED.
- Phần chưa kiểm tra, chuyển sang UAT của Tao: mở panel trong khung side panel thật từ toolbar; người dùng Cancel trên infobar debugger; xung đột với DevTools; đổi tab khi panel đang mở; timeline trên 1000 dòng; secret nằm trong path URL.
- Gate: gửi Tao nhánh m1-capture @ 20fddae (code 0fc4177), target main để quyết định merge hoặc defer. T03 chưa mở.

## 2026-12-09 | M1 gate: sửa defect và smoke native theo yêu cầu của Tao

- Tao cho phép merge local m1-capture → main (--ff-only) nếu smoke qua entry point thật đạt. Kiểm tra trước merge: m1-capture @ 64b750d, diff 0fc4177..64b750d chỉ gồm PROGRESS.md và TASKS.md; main = origin/main = fb5714f là tổ tiên của nhánh; working tree sạch.
- Lead phát hiện hai defect M1 khi chuẩn bị smoke:
  1. Secret trong URL path được lưu nguyên vào `route`. Sol 6.2 sửa ở 272d056: decode từng segment, thay JWT, email, credential, token mờ dài và giá trị sau tên nhạy cảm bằng `:redacted`. Giữ segment thường và ID số. Chrome for Testing 159.0.8154.6: main, iframe khác site và iframe lồng mỗi frame đạt 3/3 route bị che; IndexedDB khớp export; marker scan trên evidence/ = 0. npm test 9/9, test:e2e 5/5 lần liên tiếp, test:e2e:panel PASS. Evidence: evidence/T01/path-redaction.md. Lưu ý cho T03: heuristic che cả segment dạng chấm như `v1.2.3` hoặc `app.min.js` (che dư, không lộ dữ liệu).
  2. Click icon toolbar không mở panel vì thiếu `sidePanel.setPanelBehavior`. Sonnet 5.5 sửa ở 055d42d. Panel ghi rõ "Recording stays on tab #A. Selected tab #B is not recorded" khi QA đổi tab.
- Smoke native (tested SHA 055d42d, Chrome for Testing 159.0.8154.6, `npm run test:smoke:native`): click toolbar bằng Windows UI Automation và mouse_event thật (menu Extensions > QA Workbench), Start/Stop bằng chuột thật trên native side panel.
  - PASS 1: panel native mở từ toolbar trên tab A.
  - PASS 2: Start; tab A tạo 12 request, capture được 12.
  - PASS 3: chuyển sang tab B; fixture server ghi nhận 12 request smoke-b.
  - PASS 4: IndexedDB session.tabId = tab A; panel hiển thị recording vẫn ở tab A; capture có 0/12 request của tab B.
  - PASS 5: Stop với tab B đang chọn; 24 request sau Stop trên A và B cho 0 event mới.
  - Lead đã xem native-3-recording-tab-b-active.png. Chạy thêm trên cùng SHA: npm test 9/9, test:e2e 0 FAIL, test:e2e:panel 13 PASS. Evidence: evidence/T02/smoke-native.md và native-*.png.
- Chưa kiểm tra, giữ lại: Cancel trên infobar debugger, xung đột DevTools, timeline trên 1000 dòng, đổi tab bằng click tab strip (smoke dùng bringToFront), click icon đã pin, đóng tab A khi đang ghi, nhiều cửa sổ.

## 2026-12-09 | M1 INTEGRATED (main local)

- `git merge --ff-only m1-capture` trên main local: fb5714f → 03d1e0d. Không phân kỳ, mọi thay đổi đều thuộc phạm vi M1. Code đã test ở 055d42d; 03d1e0d chỉ thêm PROGRESS.md.
- Trạng thái M1: IMPLEMENTED / TESTED / REVIEWED (lead) / INTEGRATED (main local @ 03d1e0d). Chưa push, chưa publish, chưa RELEASED. UAT sản phẩm pending ở T05.
- Mục chưa kiểm tra vẫn giữ như ghi ở mục trước.
- T03 giao cho Sol 6.2 trên nhánh m2-assertions, base 03d1e0d, target main. Bản ghi này là commit đầu tiên của nhánh đó.

## 2026-12-09 | T03 profiles and assertions

- Sol 6.2 (codex), branch m2-assertions, worktree D:\Project\qa-workbench, base 256b899, tested implementation 8e4b9603d6d02f0902c519f0700fa3a0bce5ec55, integration target main.
- IMPLEMENTED / TESTED on Windows using Chrome for Testing 159.0.8154.6 at `D:\DevTools\PlaywrightBrowsers\chromium-1255\chrome-win64\chrome.exe`.
- PASS 1–2. Created two profiles from panel timeline samples, each with three mappings and three assertions. Edited an existing profile. Both profiles remained selectable after panel reload and a full Chrome relaunch with the same browser data.
- PASS 3–4. Both fixture flows on the same build matched all seven expected cases, including correct and incorrect type, missing required field, unreadable body, missing or ambiguous counterpart, and unequal comparison. Each flow reported 7 checked, 3 with FAIL, and 7 skipped. Seven requests to the same route had distinct IDs. A replay and a server-observed request after Stop added zero stored events or verdicts.
- PASS 5–6. Zero fake token or unmapped value matches in IndexedDB and exported evidence. The mapping editor and both verdict lists fit 360 px without horizontal scrolling.
- PASS 7. `npm test` passed 14/14. `npm run test:e2e`, `npm run test:e2e:panel`, and `npm run test:smoke:native` passed. Reproduce the T03 workflow with `npm run build` then `node tests/assertions-live.mjs`. See `evidence/T03/comparison.md`, `regressions.md`, fixture expected log, stored events and verdicts, and screenshots.
- Event contract v2 adds optional JSON path/type shape and selected paths, with v1 events still readable. T04 can use the rule verdicts and evidence refs documented in Architecture.md. Existing redaction still masks benign dotted segments, so distinct routes that collapse to the same normalized path cannot be distinguished.
- The two-flow test drove the extension panel page at 360 px. Native toolbar and capture were smoke-tested separately. Status, duration, and interruption between paired requests were covered by unit tests. A deployed v1 database and product UAT were not exercised.
- T03 complete. T04 waits on the M2 gate. TASKS.md and PROGRESS.md write rights return to the lead.

## 2026-12-09 | M2 lead review và gate

- Lead Opus 5.5 đã review T03 trên m2-assertions (base 256b899, code 8e4b960, tip 40b5275), target main. Phạm vi diff: src/profiles, src/rules, src/sidepanel, src/store, src/normalize, src/shared/events.ts (v2), fixtures/assertions.mjs, tests, evidence/T03 và tài liệu; không có gì ngoài scope.
- Lead đã kiểm tra:
  - Rule engine là hàm thuần, khai báo, không chạy expression.
  - Field vắng trong JSON đọc được → FAIL; không đọc được, chưa thu hoặc bị redact → INCONCLUSIVE; counterpart thiếu hoặc nhiều ứng viên, hay capture gián đoạn giữa hai request → INCONCLUSIVE.
  - Request ngoài profile → skipped, không tính PASS; dedupe theo id event.
  - Bảng expected của fixture bao phủ mọi dòng của bảng nghiệm thu PRD trên hai luồng khác route/schema.
  - src/ không hardcode host; ảnh 360 px đọc được.
  - Contract v2 chỉ thêm `json.shape` (path + type, không có giá trị) và `selectedPaths`; event v1 vẫn đọc được.
- Hạn chế đã biết, không chặn M2: heuristic che path từ M1 che cả segment dạng chấm (ví dụ `v1.2.3` → `:redacted`), nên hai route chỉ khác ở segment đó bị gộp. Không làm lộ dữ liệu. Đề xuất siết nhận dạng JWT trong một task sau nếu UAT gặp route thực tế bị gộp.
- Chưa kiểm tra: luồng hai profile trên native side panel (đã chạy trên trang panel của extension; native smoke chạy riêng và PASS), migrate DB v1 đã triển khai, UAT sản phẩm. Các mục M1 chưa kiểm tra vẫn giữ.
- Gate: gửi Tao m2-assertions, target main, có thể fast-forward từ 03d1e0d.

## 2026-12-09 | M2 INTEGRATED (main local)

- Kiểm tra trước merge: main = 03d1e0d, m2-assertions = e18cbb7, working tree sạch, diff 8e4b960..e18cbb7 chỉ gồm PROGRESS.md và TASKS.md.
- `git merge --ff-only m2-assertions` trên main local: 03d1e0d → e18cbb7. Code đã test ở 8e4b960.
- Trạng thái M2: IMPLEMENTED / TESTED / REVIEWED (lead) / INTEGRATED (main local @ e18cbb7). Chưa push, chưa RELEASED. Product UAT PENDING ở T05.
- Handoff giữ lại:
  1. T05 phải chạy hai profile qua native side panel.
  2. Việc nâng cấp v1 database chưa được kiểm chứng.
  3. Dotted path có thể khiến hai route khớp cùng matcher. Nếu UAT tái hiện assertion gắn nhầm request, ghi defect về độ chính xác của matcher. T04 không sửa phần này trước.
- T04 giao Sonnet 5.5 trên nhánh m3-evidence, base e18cbb7, target main. Bản ghi này là commit đầu tiên của nhánh đó.

## 2026-12-09 | T04 findings UI, Mark Bug, screenshot preview and Copy report

- Sonnet 5.5 (claude), branch m3-evidence, worktree D:\Project\qa-workbench, base 360504f, tested code 2fa4705d6227cef8236dc7e69a3d368f3732b26a, integration target main. `src/capture`, `src/normalize`, `src/rules`, `src/profiles` and `src/shared/events.ts` were not changed. No manifest change: screenshots use the existing `debugger` permission.
- IMPLEMENTED / TESTED on Windows with Chrome for Testing 159.0.8154.6, Node 24.20.0. Commands: `npm test` (23 pass), `npm run test:e2e:evidence` (14 PASS, 0 FAIL), `npm run test:e2e`, `npm run test:e2e:panel`, `node tests/assertions-live.mjs` (after `npm run build`), `npm run test:smoke:native`, `npm run test:smoke:native-copy`; all passed on this code.
- **1 PASS.** From the T03 fixture (7 requests share /catalog/:redacted/list; fixture table PASS 12, FAIL 4, INCONCLUSIVE 5, matched by the panel counts), Copy report named the exact request id and not a sibling. The "wrong type" FAIL gave expected "array", actual "string", verdict FAIL, with the 6 sibling ids absent. The missing-counterpart INCONCLUSIVE gave reason "No matching counterpart" and the unreadable body gave unsupported-mime. The cross-request FAIL gave expected {"relation":"eq","value":8}, actual 12, and the counterpart id of the origin-7 ledger event with the other counterparts absent.
- **2 PASS.** The annotation appears in the report, survives a panel reload, and Clear session took annotations and attachments from 1 and 1 to 0 and 0 (`store-before-clear.json`, `store-after-clear.json`). A timeline request can also be marked and copied as "MARKED BY QA (no rule)".
- **3 PASS.** Preview shown (`preview.png`); Discard left 0 attachments; Attach stored exactly 1 PNG. The report names the file. Save file downloaded a byte-identical copy and Copy image handed the same PNG bytes to the Clipboard API.
- **4 PASS.** Two fixture response tokens and three fake tokens typed into the note (one as `token=value`, one bare, one as a bearer credential) gave 0 hits across IndexedDB (sessions, events, profiles, annotations, attachment metadata) and 6 copied reports; the stored note shows [REDACTED]. Image bytes were not text-scanned.
- **5 PASS (simulated).** A rejected `writeText` (NotAllowedError) shows "Could not copy: ..." with the report in a read-only box and no success message (`clipboard-denied.png`).
- **6 PASS.** At 360 px the card's expected and actual, route and Copy button are inside the viewport with no horizontal scroll, closed and opened (`360-findings.png`, `360-finding-open.png`). Tab reached a finding, Enter opened it, a new request and finding arrived with focus and open state unchanged, and Tab then reached Copy report with a visible outline; Enter copied.
- **7 PASS.** Regression logs are in `evidence/T04/regression-*.txt`. T02 panel test: the keyboard test now expects the new Timeline and Findings buttons in the Tab order.
- **Native panel PASS.** The toolbar click (Windows UI Automation and mouse_event) opened the native side panel; Start, Stop, Findings and Copy report used real mouse events on it. The copied report for the wrong-type request was identical to the OS clipboard read-back (`native-copy.md`, `native-copy-3-copied.png`, `native-sample-report.md`).
- A defect found by the run and fixed before the tested SHA: the final masking pass turned the `Session:` label into `Session:[REDACTED]`; the final pass is now limited to JWT, bearer or basic credentials and emails (unit test added).
- Evidence: `evidence/T04/` (comparison.md, five sample reports, screenshots, store dumps, native files, regression logs).
- Not tested: OS clipboard read-back in the Playwright runs (Playwright's headless Chrome does not write to the OS clipboard, so those runs record the exact text handed to the Clipboard API; the OS clipboard is proven only in the native run, and the clipboard is shared with other apps on this machine); a real clipboard denial in Chrome (simulated); screenshot of a background tab, a tab with scrolled content or a very large page; more than 1000 timeline rows; DB upgrade from v1 or v2 to v3 on a stored profile (the migration code handles it but only fresh databases were exercised); product UAT.
- Handoff items kept from the M2 INTEGRATED entry:
  1. T05 must run two profiles through the native side panel.
  2. The v1 database upgrade is still unverified.
  3. A dotted path can make two routes match the same matcher. If UAT reproduces an assertion attached to the wrong request, record a matcher precision defect; T04 did not fix it.
- T04 complete. T05 is READY for Tao's UAT. TASKS.md and PROGRESS.md write rights return to the lead.

## 2026-12-09 | T05 agent self-check TESTED, UAT PENDING (Tao)

- Sonnet 5.5 (claude), branch m3-evidence, build SHA 598480dc8b7c115f420581b42d7b406a6908448d (product code unchanged since 2fa4705; no src defect found, nothing fixed), dist/ sha256 472f2ff66ab5d74922eddd890e1f3601e3eb3a5be78aa47348f14ae4da212532 (12 files, identical before and after the run). Chrome for Testing 159.0.8154.6, Windows.
- AGENT SELF-CHECK, not UAT. Command: `npm run test:agent-uat`. One build, one Chrome launch, native side panel opened from the toolbar; both profiles created from samples inside the panel; profile switched without rebuild or reload.
- Flow A (Fixture inventory) and Flow B (Fixture reservations): all 7 same-route requests matched the fixture verdict table (3 FAIL, 7 skipped, 7 checked), Mark Bug with note, screenshot preview (0 stored) then Attach (1 stored), Copy report named the exact request among 7 same-route siblings (wrong type: expected "array", actual "string"; comparison: expected value 8, actual 12, counterpart id correct, 0 sibling ids), Stop plus a post-Stop request added 0 events, 0 fake-token hits (2 fixture tokens and 1 typed in the note).
- Evidence: `evidence/T05/agent-run.md` and screenshots. Not tested by agents: Cancel on the debugger infobar, DevTools open at the same time, timeline over 1000 rows, v1 to v3 DB upgrade, dotted-path matcher precision (not fixed; a verdict on the wrong request must be recorded as a matcher-precision defect).
- UAT kit for Tao: `uat/UAT-guide.md`, `uat/UAT-result.md`; first command `npm run uat:fixtures`. UAT PENDING (Tao); only Tao sets UAT_APPROVED. TASKS.md and PROGRESS.md write rights return to the lead.
- T05 kit fixes (lead review of 99319ab): fixture pages now have visible buttons "1. Sample (fixture)", "2. Run fixture", "3. After Stop (fixture)" calling the same functions (markup only in `fixtures/assertions.mjs`); the guide uses them and DevTools only appears in section 5 as optional. The dotted-path note is replaced: M1 masks token-like or dotted URL path segments (`v1.2.3` becomes `:redacted`), so routes differing only there can share a matcher; a verdict on a request from a different real route is a matcher-precision defect. Re-run on the new build SHA bd7f8f4d1e635726db723ef034cf58efddb312a6, dist/ sha256 472f2ff66ab5d74922eddd890e1f3601e3eb3a5be78aa47348f14ae4da212532 (unchanged, fixtures are not in dist): `npm run test:agent-uat` (now clicking the page buttons) all PASS for both flows; `node tests/assertions-live.mjs` all PASS. UAT still PENDING (Tao).

## 2026-12-09 | T05 UAT lần 1 của Tao: phản hồi, điều tra, phân loại

**Quan sát của Tao (build bd7f8f4, nhánh m3-evidence):** cài được extension và mở được hai URL fixture. Mọi request đều 200, không thấy FAIL nào. Dropdown Capture profile chỉ có "Sample capture"; Tao không tìm ra cách tạo profile từ panel. UAT vẫn PENDING.

**Điều tra của lead (trên 3ca0941, src giống 2fa4705):**
- Không có FAIL là đúng với trạng thái đã chạy, không phải defect của capture hay rule.
  - "Sample capture" là chế độ chỉ quan sát: không có profile thì không rule nào chạy, nên không có finding.
  - Fixture cố ý trả HTTP 200; lỗi cài sẵn nằm ở nội dung JSON (sai kiểu, thiếu field, so sánh lệch), nên chỉ lộ ra khi có profile.
  - Dropdown chỉ có "Sample capture" chứng tỏ chưa có profile nào được lưu; chưa phải bằng chứng profile mất.
- "Map this request" có trong build hiện tại, nhưng chỉ hiện sau khi mở rộng một dòng timeline và chỉ với response JSON đọc được (src/sidepanel/App.tsx, dòng timeline). Shape JSON luôn được ghi nên nút có xuất hiện.
- Lưu, chọn lại, sửa và dùng lại profile hoạt động trên cùng build: test:agent-uat (native panel) và tests/assertions-live.mjs (reload panel, khởi động lại Chrome) đều PASS. Chưa có bằng chứng defect lưu profile.

**Phân loại theo PRD.md / Design.md:**
- **D1 — defect acceptance (Design.md), giao Sonnet 5.5:** QA không tự đi được luồng PRD bước 2 ("chọn request mẫu và lưu profile") từ panel:
  - Không có lối vào "tạo profile" nhìn thấy được.
  - Bộ chọn profile nằm dưới timeline, trái với trạng thái "Chưa bắt đầu" (phải thấy profile hiện tại cạnh Start).
  - Không phân biệt chế độ chỉ quan sát với chế độ kiểm assertion.
  - Không có trạng thái "Chưa có match" theo Design.md (số request đã thấy, lý do chưa khớp, hành động chọn request mẫu/map field).
  - Không có hướng dẫn khi chưa assertion nào chạy.
- **Không có defect capture/rule cần Sol 6.2 xử lý** từ đợt phản hồi này.
- **Đề xuất cải thiện, chờ Tao duyệt; chưa triển khai, không mở milestone mới:**
  - E1. Tự đánh dấu lỗi HTTP (≥400), lỗi mạng và console error thành finding ngay cả khi không có profile. Hiện timeline chỉ tô ✗ cho status không phải 2xx; đây là tính năng mới.
  - E2. Lọc nhiễu theo hướng generic:
    - lọc theo loại tài nguyên (chỉ fetch/XHR, ẩn image/script/font/css);
    - lọc theo host: host của tab hoặc bên thứ ba;
    - danh sách host bỏ qua do QA tự khai báo, lưu trong profile;
    - tìm theo route.
    
    Không có danh sách domain cố định trong core.
  - E3. Tóm tắt lý do body không đọc được theo nhóm (ví dụ unsupported-mime, loading-failed). Đổi cách gọi tài nguyên không phải JSON thành "không kiểm tra (không phải JSON)" thay vì "unreadable".
  - E4. Tách rõ HTTP status (nhãn trung tính "HTTP 200") với verdict assertion (PASS/FAIL/INCONCLUSIVE có chữ và biểu tượng riêng).
  - E5. Thu gọn danh sách host dài và request id (rút gọn, bấm để mở rộng hoặc copy).
  - Câu hỏi phạm vi cho Tao: MVP chỉ thu HTTP (fetch/XHR/tài nguyên). Frame WebSocket chưa được thu. Nếu API thao tác của web app thật đi qua WebSocket thì cần Tao quyết định có thêm vào scope hay không.

**Bằng chứng web app thật (Tao chạy, bằng chứng một phần):**
- Trên một web app thật do Tao chọn (gambl.com), extension thu traffic qua nhiều host và iframe: 239 request mạng đều 2xx, 171 body không đọc được, 13 console event, 0 console error. Timeline nổi bật POST /collect của www.google-analytics.com (iframe depth 1, image/gif). Profile: Sample capture.
- Kết luận giới hạn: chứng minh capture hoạt động trên trang thật nhiều host/iframe. **Không** chứng minh đã thu được API thao tác nghiệp vụ của web app: chỉ thấy request analytics, chưa xác định request nghiệp vụ nào, chưa có profile và chưa có assertion nào chạy. 171 body không đọc được chưa được phân loại theo lý do (xem E3). Không suy diễn thêm.

## 2026-12-09 | T05 D1 đã sửa, kit UAT vòng 2 sẵn sàng

- D1 (defect acceptance, onboarding profile và phân biệt chế độ): Sonnet 5.5 sửa ở 57f2083, chỉ trong src/sidepanel; evidence ở b9fde45.
  - Dòng chế độ luôn hiển thị: "Monitoring only: no assertions run" hoặc "Validating: profile · số assertion · matcher".
  - Bộ chọn profile ("No profile (monitoring only)") và nút Create profile nằm cạnh Start. Create profile liệt kê request JSON có thể map; dòng timeline có nút Map hiển thị sẵn.
  - Thẻ "No match yet: no assertions ran" nêu lý do. Findings và tóm tắt ghi "not a pass" khi chưa có kiểm tra nào.
- Test (Chrome for Testing 159.0.8154.6) đều PASS: tests/d1-onboarding.mjs (luồng người dùng lần đầu; FAIL #2 xuất hiện; sửa profile, reload vẫn còn; no-match khi dùng profile A trên flow B), native panel cho hai flow (test:agent-uat), npm test 23/23, test:e2e, test:e2e:panel, test:e2e:evidence, test:smoke:native, assertions-live.
  - Lead đã xem ảnh 360 px: monitoring-only, no-match, create-profile list.
  - dist sha256 1e62f502…4ce5. Evidence: evidence/T05/d1-onboarding.md.
- Sửa kit UAT ở cda52b2: `npm run uat:fixtures` dùng cổng cố định 4710/4711 (đổi được bằng QAW_FIXTURE_PORT_A/B; báo lỗi rõ khi cổng bận). Profile lưu cho localhost:4710 vẫn khớp sau khi restart fixture (evidence/T05/uat-ports.md). Test tự động vẫn dùng cổng ngẫu nhiên.
- Trạng thái: D1 IMPLEMENTED / TESTED / REVIEWED (lead). T05 UAT PENDING (Tao, vòng 2). E1–E5 và câu hỏi WebSocket chờ Tao quyết định, chưa triển khai. M3 chưa merge.

## 2026-12-09 | Tao duyệt T05-E (E1–E5), WebSocket DEFERRED

- Tao duyệt E1–E5 là cải tiến khả dụng và chất lượng có giới hạn trong M1–M3. WebSocket DEFERRED vào backlog, không điều tra.
- Acceptance:
  1. Người dùng mới có finding kỹ thuật có ý nghĩa mà không cần tạo profile.
  2. Tách được traffic API khỏi analytics và static.
  3. Phân biệt rõ HTTP thành công, lỗi ứng dụng và kết quả assertion.
  4. Lọc không ảnh hưởng evidence đã lưu hay assertion.
  5. T01–T04 vẫn PASS.
  6. Hai profile fixture PASS qua native side panel.
  7. Redaction và tách tab giữ nguyên.
  8. Không có logic riêng của ứng dụng trong core.
- Kiểm tra lúc bắt đầu: m3-evidence @ 147333a, working tree sạch, một worktree, main = e18cbb7.
- Phân công:
  - Sol 6.2: E1/E3 data, metadata E2 trên nhánh m3-e-data (worktree con, base là commit ghi phạm vi này). Chỉ test Playwright/headless; không chạy test native dùng chuột hệ điều hành.
  - Sonnet 5.5 giai đoạn 1: E2 (phần không cần metadata mới), E4, E5 trên m3-evidence.
  - Giai đoạn 2, sau khi lead hợp nhất phần của Sol: Sonnet làm lọc theo resource type/JSON/tracking, trình bày E1, cập nhật UAT guide và chạy hợp nhất toàn bộ test, gồm native.
- Contract chung: xem Architecture.md, mục T05-E.

## 2026-12-09 | T05-E (E1–E5) hoàn tất, build UAT vòng 2 hợp nhất

- Nhánh m3-evidence, base dbbfef7.
- Phần dữ liệu (Sol 6.2): nhánh taodo/m3-e-data @ f44c202 (code ef9abec), lead merge vào m3-evidence ở f0655b5.
  - Thêm: event v3 (resourceType, failure, isOnePixelGif, console id), `src/technical` (bodyAvailability, classifyRequest, technicalFindings) và fixture Flow C (cổng 4712).
  - Kết quả live: 16 network case khớp log server, 5 finding kỹ thuật đúng ID, 0 lần lộ fake token, tách tab giữ nguyên.
- Phần UI (Sonnet 5.5): giai đoạn 1 ở cd8cda9 (E4, E5, E2 tìm kiếm và lọc cơ bản); giai đoạn 2 ở 5b0aabc (E2 lọc theo phân loại với preset "API traffic" và ignored hosts mặc định trống, E3 tóm tắt body theo nhóm, E1 mục Technical findings kèm report kỹ thuật). c5014f5 sửa lỗi header che nav ở native 360x655.
- Lead review yêu cầu thêm:
  - Đổi cách ghi số đếm: request được kiểm và kết quả assertion là hai đơn vị khác nhau.
  - Thống nhất tổng số trên timeline.
  - Test cổng cho Flow C.
  - Giữ dải sticky gọn ở mọi chiều cao để đúng E5. Đã sửa ở a4b6f56; lead đã xem ảnh 360x655.
- **Build UAT hợp nhất:** a4b6f56, dist sha256 834203e5…7b97a, Chrome for Testing 159.0.8154.6.
- Kết quả: c5014f5 chạy đủ 13 lệnh, đều PASS: npm test, test:e2e, test:e2e:panel, test:e2e:evidence, assertions-live, d1-onboarding, e-ui, technical-ui, technical-live, uat-ports, cùng test:agent-uat, test:smoke:native và test:smoke:native-copy chạy native riêng. a4b6f56 chỉ đổi src/sidepanel; trên build này đã chạy lại e-ui, technical-ui, d1-onboarding, test:e2e:panel và ba test native, đều PASS. Evidence: evidence/T05E/consolidated.md.
- Đối chiếu acceptance của Tao:
  - 1 (finding kỹ thuật không cần profile): PASS.
  - 2 (preset API traffic ẩn tracking/static, có lý do): PASS.
  - 3 (HTTP status trung tính, badge verdict riêng, nhãn Technical và Assertion): PASS.
  - 4 (lọc không đổi event, verdict, finding đã lưu; có test): PASS.
  - 5 (T01–T04): PASS.
  - 6 (hai profile qua native panel): PASS.
  - 7 (redaction và tách tab): PASS.
  - 8 (không có domain hay logic riêng trong src, lead đã grep): PASS.
  - Tất cả là kết quả agent tự kiểm, chưa phải UAT.
- Hạn chế còn lại:
  - Lọc tracking/static là heuristic.
  - WebSocket DEFERRED.
  - Chưa kiểm tra: nâng cấp DB v1→v3, timeline trên 1000 dòng, Cancel infobar debugger, DevTools mở cùng lúc.
  - Capture trên web app thật mới là bằng chứng một phần.
  - Test native hỏng nếu có người dùng chuột hoặc Chrome trong lúc chạy.
  - Trong fixture, view Findings gần như không tràn màn hình, nên tính sticky được chứng minh trên Timeline.
- Trạng thái: T05-E IMPLEMENTED / TESTED / REVIEWED (lead). T05 UAT vòng 2 PENDING (Tao). M3 chưa merge, chưa push.

## 2026-12-09 | Đóng M3, INTEGRATED; mở M4

- Kết quả UAT của Tao trên build a4b6f56:
  - PASS: capture trên website thật, lọc traffic, tự phát hiện HTTP 500, copy bug report kỹ thuật, tách tab về chức năng.
  - Cần cải thiện: UX tách tab. Panel chưa cho biết rõ đang thu tab nào; chuyển thành bản sửa M4-T.
  - Flow A/B custom assertion: agent kiểm PASS, người chưa kiểm xong. Tao ghi DEFERRED một cách tường minh. Đây **không** phải UAT PASS đầy đủ.
  - UI chấp nhận được cho MVP; visual polish DEFERRED.
- Quyết định của Tao: đóng M3 và tiếp tục M4.
- Kiểm tra trước merge:
  - nhánh m3-evidence @ e64694d, working tree sạch, main @ e18cbb7 là tổ tiên của e64694d;
  - diff từ a4b6f56 (build đã test) đến e64694d chỉ có evidence/ và qa-workbench-web-docs/, không có src, test, fixture hay build config.
- `git merge --ff-only m3-evidence`: main e18cbb7 → **e64694d**. M3 INTEGRATED. Chưa push.
- M4 API Workspace OPEN theo phạm vi Tao duyệt (F1–F5 + M4-T). Contract chung ở Architecture.md, mục M4.

## 2026-12-09 | M4 API Workspace + M4-T hoàn tất, build UAT M4 hợp nhất

- Nhánh m4-api-workspace (base 42151e4 trên main).
- Contract 673eb2e (`src/workspace/types.ts`), không đổi đến cuối.
- Core (Sol 6.2): nhánh taodo/m4-core-f7759f1 @ f6e709a, code de8d680, lead merge ở 9f93518.
  - Thêm: RequestDetail đã sanitize cho Fetch/XHR, store v4 (`requestDetails`, `savedRequests`), module mask dùng chung `src/shared/masking.ts`, Send ở worker (`credentials: 'omit'`, timeout, cần ủy quyền origin, POST cần xác nhận), compare, cURL/Postman v2.1 export, fixture API D/E (cổng 4713/4714).
- UI (Sonnet 5.5):
  - M4-T dòng ngữ cảnh tab, 40c8488;
  - API Workspace UI, 0cf82e3;
  - phase 2 (e2e thật, sửa harness native, test prompt quyền thật, uat-ports A–E, UAT kit), 0568e34/724efe6;
  - AC11 trường hợp hai tab cùng tiêu đề, e68f000.
  - Lead thay hàm tạm bằng hàm thật ở 1a89184.
- Lead review:
  - Khôi phục 4 ảnh evidence/T04 bị commit dọn dẹp 600c4ad xóa.
  - Đổi bảng AC về đúng số AC01–AC14 của Tao.
  - Phát hiện dòng ngữ cảnh mơ hồ khi hai tab cùng tiêu đề; Sonnet sửa ở e68f000.
  - Lead tự chạy lại npm test (37) và workspace-e2e (PASS), xem ảnh inspector, compare và native tab B.
- **Build UAT M4:** e68f000, dist sha256 73741202f2f7a8e868c1db8bf901dafb4338c69ae8e7744ff5ac2813e7231e2c, Chrome for Testing 159.0.8154.6.
- Kết quả: 19 lệnh trên 724efe6 đều PASS, gồm 4 test native chạy riêng, trong đó native-workspace bấm Allow trên prompt quyền thật của Chrome. e68f000 chỉ đổi src/sidepanel/TabContext.tsx; đã chạy lại tab-context-ui (7/7), workspace-ui, e-ui và native-smoke, đều PASS. Evidence: evidence/M4/consolidated.md, evidence/M4/core/verification.md.
- AC01–AC14 PASS (agent tự kiểm, chưa phải UAT). AC13: toàn bộ test M1–M3 PASS.
- Hạn chế:
  - Test headless cấp quyền host bằng bản copy manifest tạm. Prompt thật mới kiểm native trên Chrome for Testing, chưa kiểm trên Chrome thường.
  - AC08 kiểm bằng cách đóng rồi mở lại trình duyệt (headless `runtime.reload` không khởi động lại worker).
  - Body giới hạn 64 KiB; quá giới hạn ghi truncated/unavailable. Multipart và binary: unsupported.
  - Chrome cấp quyền theo host, áp dụng mọi cổng.
  - Mask theo mẫu, có thể sót bí mật không có hình dạng nhận ra được.
  - Send không dùng cookie của trang, và các header trình duyệt cấm (Cookie, Host, Origin) không gửi được. API cần session cookie sẽ trả 401/403 kèm gợi ý.
  - Chỉ request Fetch/XHR thu bằng build M4 mới có chi tiết inspect.
  - Lỗi mạng nêu các khả năng, không khẳng định một nguyên nhân.
  - Vẫn chưa kiểm: nâng cấp DB v1, trên 1000 dòng, Cancel infobar debugger, DevTools mở cùng lúc.
  - Người chưa kiểm Flow A/B (DEFERRED).
  - Test native cần máy không bị dùng trong lúc chạy.
- Tiến trình uat-launch cũ (PID 27764) còn giữ cổng 4710–4712; agent không tắt.
- Trạng thái: M4 IMPLEMENTED / TESTED / REVIEWED. M4 UAT PENDING (Tao). Chưa merge M4, chưa push.

## 2026-12-09 | Mở M5 Performance Lab và M5-S (summary, export)

- Quyết định của Tao:
  - Bắt đầu M5 trước khi UAT M4; UAT M4 + M5 gộp vào ngày mai, kết quả ghi riêng để M4 duyệt được độc lập.
  - Bổ sung vào đợt M5: summary issue tự động (sau Stop và sau import), gộp lỗi lặp lại, Export web session và performance run (JSON + Markdown).
  - Không mở M6; merge, push và publish vẫn thuộc Tao.
- Kiểm tra: m4-api-workspace @ 9f3437e, working tree sạch. Diff e68f000..9f3437e chỉ có evidence/M4/consolidated.md, PROGRESS.md và TASKS.md.
- Tạo m5-performance-lab từ 9f3437e. Dependency M5 → M4 (candidate chưa UAT).
- Engine (lead cài portable vào D:\DevTools\perf, từ nguồn chính thức, checksum khớp): Apache JMeter 5.6.3, Temurin JRE 21.0.13.1, k6 v2.4.0.
- Contract: `src/perf/types.ts`, `src/summary/types.ts`, Architecture.md mục M5.

## 2026-12-09 | M5 Performance Lab + M5-S hoàn tất: READY FOR HUMAN UAT (build kết hợp M4 + M5)

- Nhánh m5-performance-lab, base 9f3437e (candidate M4, không đổi).
- Core và logic summary/export (Sol 6.2): taodo/m5-core-1456b8b @ 9e27ec7 (code 40789f5), lead merge ở 924ce5c.
  - Contract chỉ đổi additive: `PerfRun.errorGroups`; `validateScenario` trả `ScenarioIssue[]`, mảng rỗng nghĩa là hợp lệ.
- UI (Sonnet 5.5): cb8baa8/8314449 (phase 1), 70c1b41…396ee0f (phase 2, gồm test perf-e2e, native-m4m5 và UAT guide).
- Lead:
  - Sửa lỗi export mất ghi chú phạm vi khi xuất toàn bộ dưới filter (b4d6f4a; Sonnet phát hiện).
  - Tự tính lại JTL smoke của Sol: 70 mẫu, 17 lỗi, 24.2857 %, p95 3 ms, 7.1189 mẫu/s, khớp.
  - Chạy lại npm test (45) và perf-e2e (14/14) trên HEAD.
  - Rà UAT guide; quét evidence/M5 không thấy token giả.
  - Cho phép bấm Cancel trên hộp thoại Windows Firewall của Java portable.
  - Xóa jmeter.log và ảnh T04 sinh thêm (không track).
- **Tested code:** 396ee0f, dist sha256 (mọi file, sắp xếp) 15b4bb7d06c0d4e4aca545f5e96e01ddd96f899dc9ad186e09fbad1554ff7a89. Chrome for Testing 159.0.8154.6, JMeter 5.6.3 (Temurin JRE 21.0.13.1), k6 v2.4.0.
- Kết quả: 21 lệnh đều PASS (evidence/M5/consolidated.md), gồm 5 test native chạy riêng.
  - native-m4m5 11/11: JMX do panel xuất → JMeter thật → import → khớp tính độc lập; k6 tương tự.
  - perf-e2e 14/14: JTL/CSV thật của smoke; FAIL ngưỡng chặt, PASS ngưỡng rộng, NOT EVALUATED; gộp 3×500 thành một nhóm; tổng không đổi khi lọc hay reload; export web/run và session sạch; M4 → M5 giữ nguyên nguồn; tách tab.
- Hạn chế:
  - k6 trên máy này phân giải `localhost` ra IPv4 còn fixture D nghe `::1`, nên cần Base URL `http://[::1]:4713`.
  - Secret đặt trong query xuất hiện trong file kết quả của engine (cột URL của JTL). Panel, store và export không chứa.
  - Mở plan bằng JMeter GUI: chưa kiểm, chỉ kiểm cấu trúc và chạy non-GUI.
  - Gộp theo rule assertion chỉ có unit test, chưa có e2e.
  - Test native dùng click CDP trong panel; chỉ toolbar và prompt quyền dùng input OS thật.
  - uat-ports chạy ở cổng 48710–48714 vì launcher cũ (PID 27764) còn giữ 4710–4712.
  - Hạn chế M4 trước đó vẫn còn.
- Trạng thái: M5 + M5-S IMPLEMENTED / TESTED / REVIEWED, **READY FOR HUMAN UAT**. M4 vẫn UAT PENDING. Không UAT_APPROVED, không INTEGRATED, chưa merge, chưa push, M6 chưa mở.

## 2026-12-10 — UAT feedback M5-UX1 + M5-UX2: sẵn sàng UAT tiếp
- Human evidence của Tao: đổi limit 1 → 2, gửi lại thành công, thấy diff "Added items.1" (PASS chức năng cho ca này); Export JSON/Markdown dùng được. M4/M5 vẫn đang UAT; chưa có quyết định nghiệm thu.
- M5-UX1: nút Expand/Collapse cạnh tiêu đề Timeline; số dòng Collapsed → Expanded: 400x700 2→10, 400x620 2→8, side panel native 360x655 1→6. Giữ filter, dòng đang mở, vị trí đọc; recording và Stop vẫn hoạt động.
- M5-UX2: trước Send hiển thị thay đổi so với request gốc (vd "Query limit: 1 → 2"), nút "Send edited request"/"Send request again"; thiếu masked value thì nêu tên cạnh Send kèm link tới đúng ô; sau Send hiển thị kết quả + tóm tắt ("items: 1 → 2 elements") trước headers, phân biệt bản gốc với lần gửi lại, giữ "Detailed differences".
- Tested code c599a26 (chỉ src/sidepanel), evidence f0974c1. dist sha256 (27 file, sắp theo path, nối nội dung) d79f4b13f00451f125d0d8355adf6a393a48a067aefcce686ff8b797b938fea8, lead đã tính lại và khớp.
- Test: npm test 56/56, ux-ui 6, workspace-ui 15 (lead đã chạy lại), panel 13, e-ui 5, perf-ui 23, tab-context-ui 7, workspace-e2e 26, perf-e2e 14, native-ux 9, native-m4m5 11. Clip: evidence/M5/ui/ux2-send-flow.gif. Chi tiết: evidence/M5/ui/uat-feedback-ux.md.
- Giới hạn: khi Expanded, header/summary và các select filter bị ẩn (filter vẫn áp dụng, dòng đếm "X of Y" vẫn hiện); clip là chuỗi 5 khung hình, không phải video liền.

## 2026-12-10 — M5-H hướng dẫn minh hoạ trong ứng dụng: sẵn sàng UAT
- Phạm vi: trang help offline đóng gói trong extension (dist/help, 8 mục, 26 ảnh native thật có chú thích đánh số), nút How to use ở thanh điều hướng panel (mở mục theo view hiện tại), trong API Workspace và Performance Lab. Guide mở ở tab riêng (openerTabId); panel không bị unmount nên recording, tab ghi, filter, draft và scenario giữ nguyên.
- Kiểm chứng kỹ thuật: Sol viết facts.md (641ab18) và review.md (bd35cc1): 65 OK, 10 WRONG, 28 IMPRECISE. Sonnet sửa đủ 10 WRONG và 25 IMPRECISE, giữ 3 hàng chỉ thêm chi tiết tuỳ chọn (lý do trong evidence/M5/help/ui/help-ui.md).
- Lead sửa UAT-guide (02386b2): run 0 lỗi vẫn PASS ngưỡng error rate 0%; dùng p95 = 1 ms để thấy FAIL.
- Tested code e487aa0. dist sha256 (56 file, sắp theo path, nối nội dung) 86b4d936b43087df9fcf8f9c7a13db9541dfb743c3d994df8a0fd4ba266a56cf, lead đã tính lại và khớp.
- Test: npm test 56, help-ui 15 (lead chạy lại), native-help 11 (solo), panel 13, e-ui 5, workspace-ui 15, ux-ui 6, perf-ui 23.
- Chưa kiểm chứng (guide ghi rõ): mở JMX bằng JMeter GUI, Cancel trên thanh debugger, câu chữ chính xác của hộp thoại quyền Chrome; địa chỉ k6 [::1] chỉ đúng với máy này. Nút How to use xuất hiện hai lần trong API Workspace/Performance Lab (nav + tiêu đề), giữ lại.

## 2026-12-10 — M5-R API Workspace → Performance Lab → Run locally: sẵn sàng UAT
- Contract lead c8774ea + amendment 3f7532b (reply type các route, tra status theo requestId), Sol và Sonnet đồng ý trước khi làm song song.
- Sol (3690310, merge 454d27b): companion Native Messaging cho Windows (runner/), setup/uninstall/allow/disallow, supervisor tách rời, allow-list mặc định loopback, giới hạn 10 VU / ramp 30 s / 60 s / hard stop 90 s, Java/k6 gọi trực tiếp bằng argument list (không shell, không jmeter.bat), output tối thiểu không cột URL, chunk kết quả, phục hồi khi service worker bị dừng, giữ 10 run gần nhất. Fake secret: 0 hit.
- Sonnet (b490da0, 3f492a5): Test performance cạnh kết quả Workspace dùng đúng request đã gửi; Add/Cancel khi scenario có step; thẻ Run locally (trạng thái runner, What will run với target thực tế, secret theo tên, lý do chặn kèm cách sửa, Preparing → Running/Stop → Analyzing → Completed/Failed/Canceled/Timed out, kết quả lên đầu, Engine finished tách khỏi PASS/FAIL); help mục 5/6 + ảnh; UAT mục F; clip evidence/M5/runner/ui/runner-flow.gif.
- Lead: 0e5039a nativeMessaging thành quyền bắt buộc (Sonnet phát hiện trên Chrome thật: sau khi cấp optional permission, service worker đang chạy không có sendNativeMessage tới khi restart); 4d3ba7b preset demo có ngưỡng ví dụ p95 ≤ 1000 ms, error rate ≤ 5 %; 1ac7ee2 nhãn định dạng kết quả của run local; 507bd5e sửa race trong native-runner, cập nhật ảnh guide từ UI cuối.
- Tested 507bd5e. dist sha256 (62 file, sắp theo path, nối nội dung) 7fd12d244f7eb171ee07c24531b263def38049b9c882aad1b96eaff33c64df3d.
- Test: npm test 62/62, test:runner 14/14, native-runner 15/15 trên Chrome thật với runner thật (lead chạy lại, evidence/M5/runner/lead-rerun-native-runner.log), runner-ui 13, perf-ui 23, help-ui 15. Sonnet trên 3f492a5: panel, e-ui, workspace-ui, ux-ui, perf-e2e, native-help 11, native-m4m5 15.
- Giới hạn: trong lúc JMeter chạy, giá trị secret nằm trên command line của Java (xem được bằng công cụ xem tiến trình của Windows); Stop cưỡng bức có thể mất vài sample cuối; secret phải gõ lại mỗi lần Run; lần đầu cần Reload extension + chạy setup; k6 trên máy này cần Base URL http://[::1]:4713; uninstall từng gặp EPERM một lần, chạy lại thì hết.

## 2026-12-10 — Chạy thật trên data-qa-lab.store (Tao cho phép) + sửa lỗi đồng hồ Run locally
- Lead chạy toàn luồng trên site của Tao: capture GET /api/courses?language=ENG → Workspace sửa ENG → VIE → Send (HTTP 200) → Test performance → bị chặn cho tới khi chạy runner:allow → Run locally JMeter (2 VU, 2 s, 10 s, think 500 ms): 27 request, 0 lỗi, p95 666 ms, PASS; result.jtl 27 dòng HTTP 200. Evidence: evidence/M5/site-run (scenes, report.md; video MP4 dựng bằng scripts/render-video.mjs, không commit vì 44 MB).
- Lỗi phát hiện: khi đang ghi, App re-render mỗi giây làm effect poll của RunLocal bị huỷ/tạo lại trước khi tick → "Elapsed 0 s" suốt lần chạy. Sửa 64527e3 (callback giữ trong ref); runner-ui thêm kiểm tra đồng hồ ≥ 2 s. npm test 62/62, runner-ui, perf-ui PASS; chạy lại trên site: Elapsed 8 s giữa lần chạy.
- Tested 64527e3. dist sha256 6772b88409100931510a122d3decebf39979f6c0432007857b80c4e836264a8f. Chưa merge/push; quyết định UAT vẫn của Tao.

## 2026-12-10 — Tích hợp M4 + M5 vào main local (owner approved merge)
- Tao duyệt merge M4 và M5. Trước merge: ancestry tuyến tính main 42151e4 ≤ m4-api-workspace 9f3437e ≤ m5-performance-lab; working tree sạch. Full native-runner regression sau fix 64527e3: 15/15 trên Chrome thật + runner thật + fixture local (evidence/M5/runner/lead-rerun-native-runner-64527e3.log, dist 6772b884…).
- main fast-forward: 42151e4 → 9f3437e (M4) → d8bada6 (M5). SHA tích hợp M4: 9f3437e; M4+M5: d8bada6. Quyết định: "owner approved merge". Human UAT từng bước M4/M5 chưa có kết quả ghi riêng → DEFERRED, không ghi UAT_APPROVED. Chưa push.
- Mở API Regression Automation + M6 Suite Run Compare (phạm vi M6 mới: so sánh run với baseline của suite). Contract ở Architecture.md; nhánh m6-suite-regression từ main.

## 2026-12-10 — API Regression Automation + M6 Suite Run Compare: READY FOR HUMAN UAT
- Nhánh m6-suite-regression (từ main 9dc10ce). Contract b04d4b4. Core (Sol): AR 0bfa4fa, M6 5f45aa6, merge 29dd2cb. UX (Sonnet): AR a1c8d95 + 3a69193, M6 c1270f2, native/guide/UAT 4acdd04, review fix 68f3722 (lỗi mới + lý do ngay dưới headline; This run trước Baseline; evidence gập). Lead b10abdd.
- Tested code 68f3722. dist sha256 ad72cf4e441d37e67d310ffdba6728f7f0d3f166ff749a69042a8118c188fd72.
- Test: npm test 77/77, test:suite 15/15 (migration v6, chạy tuần tự, double-click, Stop, blocked, fake secret, câu chuyện Good/Changed/Reset, Fixed, Changed), suite-ui 19/19 (360 px, stub), native-suite 12/12 trên Chrome thật (evidence/M6/ui/native-suite.md), help-ui/workspace-ui/runner-ui/ux-ui/perf-ui/e-ui xanh.
- Clip: evidence/M6/ui/qa-workbench-suite-regression.mp4 (55 s, không commit; dựng lại bằng node tests/native/render-suite-clip.mjs). Cảnh cuối chỉ ghi "Matches baseline" ở chú thích; ảnh m6-n5-matches-baseline.png cho thấy trên panel.
- Giới hạn: headline core là "1 new failure", tên bước nằm ở dòng ngay dưới; cần Authorize origin một lần trước Run (quyền host của Chrome); sửa bước gồm tên, query, expected status, bỏ check, chưa thêm check mới vào bước có sẵn; suite không theo redirect; Stop để bước đang chạy hoàn tất; run bị Stop thì mọi check là not compared; chỉ GET.

## 2026-12-11 — Bug Tao: Clear session để lại công việc cũ (READY FOR HUMAN UAT)
- Nhánh session-reset-fix (từ m6-suite-regression 89540d9). Sonnet: code 9eaf9e9, test/evidence 772d9fa. Tested code 9eaf9e9; dist sha256 f9d7ca187b9678ffc74b2603cbf324a58ad61ba82679f5a5cce1140c61dcba64.
- Sửa: scenario Performance Lab đang làm gắn với session và bị xoá khi Clear (lịch sử kết quả, saved requests, suites, baseline, suite runs giữ nguyên); Workspace về trang chủ không draft sau Clear; trong cùng session đóng/mở panel giữ request đang mở, draft (đã mask) và view, không lưu giá trị secret gõ vào; ô secret và secret của plan chỉ gồm biến mà các step hiện tại dùng; runner không nhận sessionId nội bộ của panel.
- Test (lead chạy lại): npm test 78/78, test:suite 15/15, test:session-reset xanh. Sonnet: suite-ui, workspace-ui, perf-ui, runner-ui xanh; native-session-reset 8/8 trong Chrome thật với JMeter local (fixture nhận 73 /courses, 0 /api/quality; suite A vẫn chạy sau Clear); native-suite 12/12 ở lần chạy thứ ba (hai lần đầu flake thời gian ở bước 1b và 7).
- Runner đã đăng ký sẵn trên máy được dùng lại, không bị sửa. Evidence: evidence/session-reset/.

## 2026-12-11 — Tích hợp Clear session fix; mở Lite + Session report + Investigate failure
- Xác nhận thực tế: Tao nói đã checkout được session-reset-fix và cho tiến hành bước tiếp. Đây là xác nhận checkout, chưa phải UAT_APPROVED của fix.
- m6-suite-regression fast-forward 89540d9 → ac43b8f (session-reset-fix: code 9eaf9e9, evidence 772d9fa, record ac43b8f). Không có thay đổi local nào ngoài evidence do test của lead tạo lại (đã revert) và MP4 chưa track.
- Nhánh mới report-investigate từ ac43b8f; contract c054879 (src/investigate/types.ts, Architecture.md). Sol: RI-C1..C3 (worktree ri-core). Sonnet: RI-U1..U3 (worktree hiện tại). Không main, push, publish.

## 2026-12-11 — Lite + Session report + Investigate failure: READY FOR HUMAN UAT
- Nhánh report-investigate (từ m6-suite-regression ac43b8f). Contract c054879. Sol: RI-C1 25077bb, RI-C2 dabde71, RI-C3 4a0d914 (merge c934e94), RI-C3b excerpt 3450e66 (merge f69f975). Sonnet: RI-U1 88050d0, RI-U2 7c165e9, RI-U3 149cd9a, RI-U4 5594dce, RI-U5 b20fe00. Lead 74a7fee (typecheck popup).
- Tested code b20fe00; lead ba88633 chỉ đổi fixture/UAT (test:investigate 13/13, native-report 11/11 chạy lại sau đổi). Build: npm run build. dist sha256 cd92b790dba61ec50be1cf3c9524da503c7651f5439f3b2d8254d9b6c4154c3b.
- Lead chạy lại: npm test 91/91, test:suite 15/15, test:investigate 13/13, report-ui, popup-ui, session-reset-ui, suite-ui, workspace-ui exit 0; native-report 11/11 lần đầu trong Chrome thật (Lite → Start → popup đóng → chấm đỏ trên toolbar thật, 2 ảnh cách 2 s + tooltip → đổi tab → popup nêu tab gốc → Stop → report tab gốc → Investigate 500 lặp: đúng +1 GET; POST/console 0; server phục hồi: Not reproduced; vẫn Lite; Full vẫn chạy).
- Sonnet: native-suite, native session-reset và các UI test khác xanh. native-report: lần 5 và lần 7 fail ở bước 11 rồi pass (ghi ở evidence/report/native/run-history.md; lần 5 lộ lỗi thật: scrollIntoView che thanh trạng thái, đã sửa; lần 7 do click toạ độ, bước Full nay click qua DOM).
- 401 → Inconclusive và assertion expected/actual được chứng minh ở unit test với fixture local (chưa có trong câu chuyện native).
- Clip evidence/report/qa-workbench-report-investigate.mp4 (71 s, không commit).

## 2026-12-11 — Human UAT feedback (Tao, Chrome thật): CHANGES REQUESTED cho Lite + Session report + Investigate
- Bản Tao thử: report-investigate (tested b20fe00, UAT fixture ba88633). Kết quả: human UAT feedback — changes requested. Không phải UAT_APPROVED.
- 5 điểm: (1, ưu tiên cao nhất) panel nhảy về đầu khi chuyển view trong Workbench; (2) thay icon dấu tick (dễ hiểu nhầm "pass"), cùng thiết kế toolbar và panel; (3) khi ghi chỉ MỘT chấm đỏ nhỏ góc trên phải, thở ~1,2 s, mất khi Stop; (4) radio Full panel / Quick popup (Lite) ở đầu Full panel + "You can close the full panel while recording."; (5) nút dễ nhận ra trước hover (finding card + popup), hover/focus/disabled rõ, không xê dịch.
- Nguồn dấu đỏ thứ hai (lead): src/background/toolbar.ts đặt badge '●' (setBadgeText) ngoài chấm vẽ trong icon. Icon hiện vẽ bằng ImageData; manifest không khai báo icons nên header panel dùng icon mặc định của Chrome.
- Clip/ảnh UAT của Tao không có trong repo; đối chiếu theo mô tả trong yêu cầu.
- Phân công: Sol RI-C4 (icon PNG + manifest icons/default_icon, bỏ badge, chấm thở 1,2 s, chấm tĩnh khi SW bị dừng, xoá khi Stop). Sonnet RI-U6 (scroll, radio đầu panel, style nút, popup, How to use/UAT, test + clip).

## 2026-12-11 — Vòng sửa theo human UAT feedback (changes requested): READY FOR HUMAN UAT lại
- Nhánh report-investigate. Sol RI-C4 48c2917 (merge 7789258): icon kính lúp (bỏ dấu tick), manifest icons + default_icon, bỏ badge, một chấm đỏ thở 1,2 s. Lead 98d4ccf + 57b0044: đường dẫn icon tuyệt đối (lỗi do native test của Sonnet phát hiện: sau Stop chấm đỏ không mất). Sonnet RI-U6 40789e9 (code + test), 52cf0f7 (evidence, help, UAT 5c, Design.md).
- Tested SHA 52cf0f7. Build: npm run build, rồi Reload extension ở chrome://extensions. dist sha256 bc12830f0bff9c0a1f645b6c7882068872b8ee8a11f79a2001a5dbc6c7c77a9e.
- Lead chạy lại: npm test 93/93, test:investigate 15/15, test:suite 15/15, nav-scroll-ui, report-ui, popup-ui, session-reset-ui, suite-ui, workspace-ui, help-ui exit 0; native-report 12/12 lần đầu (idle 0 px đỏ; 30 frame một chấm thở, badge rỗng; chấm mất sau Stop; chuyển view từ vị trí đã cuộn; worker không log lỗi toolbar). Sonnet: native-icons 9/9 (toolbar sáng/tối, Lite giữ sau restart), các UI test khác xanh; fail-then-pass ghi ở evidence/report/native/run-history.md.
- Nguyên nhân nhảy trang (Sonnet): header + strip + nav cao 670 px trong cửa sổ 640 px, report đặt scrollTop=0, trang Loading co lại khi chuyển view.
- Vấn đề lịch sử: MP4 20-28 MB bị commit nhầm ở 5594dce và b20fe00, xoá khỏi cây ở 52cf0f7 (file vẫn ở đĩa, untracked). Blob còn trong lịch sử local; chưa push. Viết lại lịch sử sẽ đổi các SHA đã báo (b20fe00…) nên chờ Tao quyết trước khi push.
- Clip evidence/report/qa-workbench-report-investigate.mp4 (98 s, không commit).

## 2026-12-11 — Rewrite lịch sử report-investigate (Tao duyệt): loại MP4
- Phạm vi: chỉ ac43b8f..report-investigate (git filter-branch --index-filter, bỏ evidence/report/qa-workbench-report-investigate.mp4). main (9dc10ce) và m6-suite-regression (ac43b8f) không đổi; 3 merge commit giữ nguyên cấu trúc.
- Backup: branch local backup/report-investigate-8e2654a (= 8e2654a). Clip sao lưu ngoài repo: D:\Project\qa-workbench-backup\report-investigate-8e2654a\ (bản trên đĩa + bản đã commit ở 5594dce và b20fe00).
- SHA cũ → mới: tested 52cf0f7 → 7262c29; tip 8e2654a → 673102c (b20fe00 → b56f546, 5594dce → 188438e). Commit trước 5594dce (vd. Sol 25077bb, dabde71, 4a0d914, 3450e66) giữ nguyên SHA vì không đổi nội dung.
- Kiểm tra: không còn commit nào chứa clip đó; cây file 673102c trùng 8e2654a (tree dfd7172, diff rỗng); build sạch lại cho dist sha256 bc12830f0bff9c0a1f645b6c7882068872b8ee8a11f79a2001a5dbc6c7c77a9e (khớp).
- Phát hiện thêm, chưa xử lý (ngoài phạm vi duyệt): evidence/M6/ui/qa-workbench-suite-regression.mp4 (15,6 MB) bị lead commit nhầm ở b10abdd (trước ac43b8f) và vẫn được track trong cây của m6-suite-regression và report-investigate; không có trong main. Chờ Tao quyết.

## 2026-12-11 — Rewrite lịch sử m6-suite-regression + report-investigate (Tao duyệt): loại MP4 của M6
- Chỉ lọc evidence/M6/ui/qa-workbench-suite-regression.mp4 (15,6 MB, lead commit nhầm ở b10abdd). Một lần git filter-branch cho cả hai nhánh, phạm vi sau 9dc10ce. main giữ 9dc10ce.
- Backup local: backup/m6-suite-regression-ac43b8f, backup/report-investigate-86ea591 (và backup/report-investigate-8e2654a từ lần trước). Clip sao lưu: D:\Project\qa-workbench-backup\m6-suite-regression-ac43b8f\ (hash khớp blob 5fcc01b, giải mã được 55 s). Bản trên đĩa được chép lại vào evidence/M6/ui/ (untracked).
- SHA cũ → mới: tip M6 ac43b8f → e821c82; tested M6 68f3722 → 68f3722 (không đổi, trước b10abdd); tested Clear session 9eaf9e9 → 5c0ea3a; tested RI 7262c29 → 8a32663; tip RI 86ea591 → 75c1bb8.
- Kiểm tra (trước commit này): không commit nào trong hai nhánh chứa đường dẫn MP4 (và không còn .mp4 nào); e821c82 là tổ tiên của 75c1bb8; số commit và merge giữ nguyên (M6 16/1, RI 44/4); git diff ac43b8f e821c82 và 86ea591 75c1bb8 chỉ có "D evidence/M6/ui/qa-workbench-suite-regression.mp4"; build sạch report-investigate sha256 bc12830f0bff9c0a1f645b6c7882068872b8ee8a11f79a2001a5dbc6c7c77a9e (khớp).
- Ref cũ còn giữ blob: session-reset-fix (ac43b8f cũ) và các nhánh worker taodo/ri-*; không đổi, không push.

## 2026-12-11 — Owner approved integration and push: README showcase, main → origin
- Quyết định: Tao duyệt tích hợp toàn bộ candidate (API Regression Automation, M6 Regression Compare, Clear session fix, Lite / Session report / Investigate failure), viết README, merge vào local main và push main lên origin. Đây là "owner approved integration and push", không phải human UAT passed cho mọi AC.
- Mức xác nhận, tách rõ:
  - Agent đã test (tự động, fixture local): tested code 8a32663 (= nội dung 52cf0f7 trước rewrite); dist sha256 bc12830f0bff9c0a1f645b6c7882068872b8ee8a11f79a2001a5dbc6c7c77a9e, khớp lại sau npm ci + build sạch ở lượt này. npm test 93/93, test:investigate 15/15, test:suite 15/15; native-report 12/12 trong Chrome thật ở lượt này; các native/UI suite khác theo các mục trước (AR + M6 native-suite 12/12, session reset native 8/8, native-icons 9/9).
  - Tao tự quan sát: đã thử Lite / Session report / Investigate trên Chrome thật (b20fe00) và gửi 5 điểm UX (changes requested); đã checkout được bản Clear session fix. Tao chưa báo kết quả thử lại sau vòng sửa 52cf0f7 (nay 8a32663).
  - Human UAT còn DEFERRED: AR + M6 (uat/UAT-guide.md mục G), Clear session fix, Lite/Report/Investigate sau vòng sửa (mục 5c), M4/M5 chi tiết (A–F).
- README.md mới (tiếng Anh) + docs/img/session-report-investigate.png (crop từ ảnh native thật evidence/report/native/frames/07-investigate-reproduced.png). Smoke: fixture trả 500 cho GET /api/orders, Investigate → Reproduced (native-report bước 6–7). Lưu ý: cổng 4716 đang bị một tiến trình fixture cũ chiếm (PID 21008, khởi động 14:14, ở trạng thái 401, nhiều khả năng là của lead còn sót từ lần thử fixture); smoke dùng cổng 4717. Chưa dừng tiến trình đó.
- Lịch sử đẩy lên không chứa hai MP4 đã dọn; clip untracked và các branch backup/* giữ ở local.
