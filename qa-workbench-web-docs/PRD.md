# QA Workbench | Product requirements

**Người dùng chính:** manual QA đang test một web app trên Chrome. **Kết quả mong muốn:** trong lúc QA test trên UI, công cụ kiểm tra dữ liệu nghiệp vụ của từng response và cho QA sao chép bằng chứng của đúng lượt lỗi. Không cần chuyển file HAR qua lại.

## Luồng nghiệm thu từ đầu đến cuối

1. QA mở web app cần test, chọn tab và Start. Side panel hiển thị host và trạng thái capture.
2. QA thao tác trên UI, chọn request mẫu và lưu profile gồm host, method, route và assertions. Mỗi ứng dụng có thể dùng endpoint và tên field riêng.
3. Với mỗi request phù hợp, Workbench kiểm tra status, thời gian hoặc field JSON theo rule đã chọn. Với rule đối chiếu hai request, QA chỉ định field liên kết và hai giá trị cần so sánh.
4. QA chọn finding và copy report gồm thao tác do QA ghi nhận, route, rule, expected, actual và evidence đã lọc.

| Ca nghiệm thu trên fixture web | Kết quả |
|---|---|
| QA quy định field do mình chọn phải là mảng. Response 200 có field đúng kiểu | PASS |
| Response 200 nhưng cùng field chứa chuỗi | FAIL, ghi kiểu mong đợi và thực tế |
| JSON đọc được nhưng thiếu field bắt buộc | FAIL đối với rule required |
| Body không đọc được hoặc thiếu request đối ứng | INCONCLUSIVE kèm lý do |
| Route nằm ngoài profile | Bỏ qua, không tính vào PASS |
| QA dừng session | Ngừng thu, vẫn xem được finding đã ghi |

## Phạm vi

M1 thu network/console và timeline. M2 cung cấp profile cấu hình và assertions. M3 đánh dấu lỗi, xem trước ảnh và copy evidence. UAT dùng hai luồng web có route và schema khác nhau. QA đổi profile trực tiếp từ panel, giữ nguyên bản build extension. Các ví dụ dữ liệu chỉ phục vụ kiểm thử; core không phụ thuộc mô hình nghiệp vụ của website.

Các hướng sau MVP theo thứ tự đã đề xuất là M4 API Workspace, M5 Performance Lab và M6 Regression Compare. M5 hướng tới chọn flow, tham số hóa, export JMX/k6 và đọc kết quả chạy bằng engine bên ngoài. Các ý tưởng này chưa mở quyền implementation. Thành công của MVP đo bằng việc QA bắt đúng lỗi cài sẵn và lập report dùng được ngay trong session.
