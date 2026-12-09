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
