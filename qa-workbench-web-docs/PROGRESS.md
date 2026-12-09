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
