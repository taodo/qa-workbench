# UAT result – QA Workbench (Tao điền)

- Chrome version: 
- Build SHA (từ `git rev-parse HEAD`): 
- Ngày UAT: 
- Người UAT: Tao

| Bước | Nội dung | PASS/FAIL | Ghi chú |
|---|---|---|---|
| 0 | `npm run uat:fixtures` chạy, in 3 URL (A 4710, B 4711, C 4712) | | |
| 0 | Load unpacked `dist/`, mở được side panel từ biểu tượng | | |
| C1 | Flow C, không profile: Start → "4. Technical cases (fixture)" → Stop | | |
| C2 | Technical findings đúng 5 loại (4xx, 5xx, network failure, console error, exception), tách khỏi Assertion findings | | |
| C3 | Response bodies nhóm theo lý do (not JSON ≠ lỗi); dòng request có nhãn body | | |
| C4 | API traffic ẩn tracking/static, có lý do; Clear filters khôi phục đủ | | |
| C5 | Mark bug + screenshot + Copy report của technical finding (không token) | | |
| A0 | Chế độ "Monitoring only" + nút Create profile hiện cạnh Start; Findings nói "No assertions ran" khi chưa có profile | | |
| A1 | Create profile → Map this request → tạo profile "Fixture inventory" (3 assertion); chế độ chuyển sang "Validating" | | |
| A2 | Chạy flow, 7 request có đúng verdict như bảng (3 FAIL, 7 skipped) | | |
| A3 | Mark as bug + ghi chú trên #2 | | |
| A4 | Screenshot: preview → Attach | | |
| A5 | Copy report #2 đúng request, đúng Expected/Actual, không token | | |
| A6 | Copy report #7 (so sánh lệch) có Counterpart đúng | | |
| A7 | Stop; `afterStop()` không thêm event | | |
| B1 | Tạo profile "Fixture reservations" (Route `/reservations/:group/manifest`) | | |
| B2 | Đổi profile trong panel không reload extension; 7 verdict đúng bảng | | |
| B3 | Mark bug + screenshot + Copy report #2 và #7 đúng request | | |
| B4 | Stop; `afterStop()` không thêm event | | |
| N | "No match": profile Flow A trên Flow B báo lý do + hành động | | |
| T | Kiểm tra tab A/B (request tab B không vào phiên A) | | |
| R | (Tùy chọn) Chạy trên web app thật | | |
| U | Mục "agent không kiểm được" đã thử / bỏ qua có chủ đích (ghi rõ từng mục) | | |

Lỗi / nhận xét thêm: 

**Quyết định của Tao** (xóa dòng không dùng): 
`UAT_APPROVED` / `Changes requested`

Chữ ký / ngày: 
