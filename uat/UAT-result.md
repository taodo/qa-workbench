# UAT result – QA Workbench (Tao điền)

- Chrome version: 
- Build SHA (từ `git rev-parse HEAD`): 
- Ngày UAT: 
- Người UAT: Tao

| Bước | Nội dung | PASS/FAIL | Ghi chú |
|---|---|---|---|
| 0 | `npm run uat:fixtures` chạy, in 5 URL (A 4710, B 4711, C 4712, D 4713, E 4714) | | |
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
| M4-AC01 | Flow D và E: capture → **Open in API Workspace** trên dòng Fetch/XHR; dòng không phải Fetch/XHR nói rõ lý do | | |
| M4-AC02 | Inspector: từng phần ghi Captured / Redacted / Unavailable (lý do) / Unsupported (kiểu), truncated | | |
| M4-AC03 | Dữ liệu capture gốc không đổi sau khi sửa draft và Send | | |
| M4-AC04 | GET đã authorize trả response thật: prompt thật của Chrome (Allow thì Send được; Deny thì không gửi) | | |
| M4-AC05 | Sửa query `limit` 1→2: response đổi (2 item); đúng một request tới server | | |
| M4-AC06 | Compare: status, duration, Added / Not comparable; ghi "not a verdict" | | |
| M4-AC07 | 401 / 404 / 500 hiện "Response received" (không ghi thành công); lỗi mạng hiện Network error với các khả năng | | |
| M4-AC08 | Save với tên → reload extension → mở lại; update/delete (có xác nhận) | | |
| M4-AC09 | Export cURL và Postman v2.1: copy/download; file Postman import được | | |
| M4-AC10 | Không lưu, không export dữ liệu nhạy cảm: giá trị gõ cho placeholder không được lưu; export dùng biến, không có token | | |
| M4-AC11 | Dòng ngữ cảnh tab (M4-T): Recording/Host, tab đang xem, Return to recorded tab, tab đóng | | |
| M4-AC12 | Tab isolation: request của tab khác không vào phiên | | |
| M4-AC13 | Các test M1–M3 vẫn PASS (agent; xem evidence/M4/consolidated.md) | | |
| M4-AC14 | Cùng build dùng được với hai API khác nhau: Flow D (có CORS) và E (không CORS) | | |
| M4-F3 | POST cần xác nhận ("may change data on …"); Cancel không gửi; Confirm gửi đúng một lần | | |
| M4-UX | Bố cục panel 360 px: không cuộn ngang, nút Send/Confirm đọc được | | |
| R | (Tùy chọn) Chạy trên web app thật | | |
| U | Mục "agent không kiểm được" đã thử / bỏ qua có chủ đích (ghi rõ từng mục) | | |

Lỗi / nhận xét thêm: 

**Quyết định của Tao** (xóa dòng không dùng): 
`UAT_APPROVED` / `Changes requested`

Chữ ký / ngày: 
