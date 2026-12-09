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
