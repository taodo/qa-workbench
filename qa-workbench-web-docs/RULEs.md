# Quy tắc làm việc của Claude và Codex

Đọc TASKS.md và PROGRESS.md trước khi sửa. PRD.md quyết định yêu cầu sản phẩm. Architecture.md quyết định ranh giới kỹ thuật. Design.md quyết định hành vi UI. Khi có mâu thuẫn ảnh hưởng acceptance, báo Tao với hai yêu cầu đang xung đột.

- Chỉ thực thi task READY khi Tao đã ra lệnh bắt đầu. Người nhận kiểm tra nhánh, HEAD, trạng thái Git, worktree hiện có và các thay đổi chưa merge. Claim task trước khi sửa, ghi owner, phạm vi file và integration target thực tế. Một task chỉ có một người viết.
- Mặc định làm tuần tự. Chỉ chạy song song khi task được mở có đường dẫn ghi tách biệt và contract đã thống nhất. Khi cần sửa file của agent khác, bàn giao ownership trước. Giữ nguyên thay đổi ngoài task.
- Người giữ task được cập nhật Markdown trạng thái/evidence liên quan trong phạm vi đã giao. Chỉ người giữ task hiện tại sửa TASKS.md và PROGRESS.md khi bàn giao. Thay đổi milestone, acceptance hoặc phạm vi cần Tao quyết định.
- Tái sử dụng source sau khi xác định license, phần cần dùng và attribution. Không mặc định fork cả recorder hoặc tạo worktree mới. Không tự merge, deploy, publish Chrome Store, reset hay xóa worktree.
- Core, UI và gates dùng khái niệm web chung. Route, tên field và quy tắc riêng của sản phẩm chỉ thuộc profile hoặc fixture. Kiểm tra thay profile trên cùng bản build khi nghiệm thu.
- MVP chỉ quan sát tab test do QA chọn. Không tự login, replay, sửa giao dịch hoặc chạy tải. Xử lý local. Chỉ giữ dữ liệu cần cho rule. Loại credential, cookie, token, định danh riêng tư trước khi lưu hoặc copy. Ảnh cần người dùng xem trước.
- Thiếu bằng chứng ghi INCONCLUSIVE hoặc BLOCKED. Phân biệt test fixture, browser thật và UAT. Chỉ ghi INTEGRATED khi có SHA ở nhánh đích, RELEASED khi có bằng chứng phát hành.
- Ngoại lệ đã duyệt cho M4 (Tao, 2026-12-09): API Workspace được gửi lại request khi QA bấm Send, mỗi lần một request, chỉ tới origin QA đã ủy quyền, không dùng cookie hay credential đã mask. Ngoài ra vẫn không tự login, không sửa giao dịch tự động và không chạy tải.
