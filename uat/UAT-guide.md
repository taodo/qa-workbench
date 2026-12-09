# Hướng dẫn UAT – QA Workbench (khoảng 1 trang)

Dữ liệu trong 2 flow mẫu là **dữ liệu giả (fixture)**, không phải dữ liệu thật.

## 0. Chuẩn bị
1. Mở terminal ở thư mục dự án, chạy **một lệnh**: `npm run uat:fixtures`
   (tự build `dist/` và bật 2 flow, in ra 2 URL; để cửa sổ này chạy, Ctrl+C để tắt).
2. Cài extension: Chrome (hoặc Chrome for Testing) → `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục `dist/`.
3. Ghim biểu tượng QA Workbench lên thanh công cụ. Bấm biểu tượng để mở side panel.
4. Điền Chrome version + build SHA vào `uat/UAT-result.md`.

## 1. Flow A – Fixture inventory (URL "Flow A" in ra ở bước 0)
1. Mở URL Flow A ở tab 1. Mở side panel. Ở ô **Capture profile** chọn *(none / Sample capture)*, bấm **Start recording**.
2. Trong tab, mở DevTools Console và gõ `sampleFixture()`; bấm **Stop recording**. (Cách khác: reload trang rồi chạy hàm.)
3. Ở Timeline, mở dòng `GET …/catalog/:redacted/list` → **Map this request**. Tên profile "Fixture inventory"; tick `products (array)`, `batch (number)`, `reported (number)`; thêm 3 assertion: *type* (products = array), *required* (products), *compare* (counterpart `GET /ledger/check`, link `batch` ↔ `origin`, value `reported` ↔ `quantity`) → **Save profile**.
4. Chọn profile vừa tạo, bấm **Start recording**, trong Console chạy `runFixture()`.
5. Kết quả mong đợi (mỗi request: type, required, compare):

| # | Tình huống | type | required | compare |
|---|---|---|---|---|
| 1 | đúng | PASS | PASS | PASS |
| 2 | sai kiểu | FAIL | PASS | PASS |
| 3 | thiếu field | FAIL | FAIL | PASS |
| 4 | thiếu counterpart | PASS | PASS | INCONCLUSIVE |
| 5 | không đọc được | INCONCLUSIVE | INCONCLUSIVE | INCONCLUSIVE |
| 6 | counterpart mơ hồ | PASS | PASS | INCONCLUSIVE |
| 7 | so sánh lệch | PASS | PASS | FAIL |

   Panel hiện "7 checked · 3 FAIL · 7 skipped".
6. Tab **Findings** → mở thẻ **#2 (sai kiểu, rule type)** → gõ ghi chú ngắn → **Mark as bug** → **Take screenshot** (xem preview) → **Attach screenshot** → **Copy report**. Dán vào nơi bất kỳ: báo cáo phải nêu đúng request #2 (Verdict FAIL, Expected `"array"`, Actual `"string"`), có ghi chú và tên file ảnh, **không** có token.
7. Làm tương tự với **#7 (so sánh lệch)**: Expected `{"relation":"eq","value":8}`, Actual `12`, có Counterpart.
8. Bấm **Stop recording**, trong Console chạy `afterStop()` → số event **không đổi**.

## 2. Flow B – Fixture reservations (URL "Flow B")
Làm lại bước 1–8 trên URL Flow B (host `127.0.0.1`). Khác: dòng cần map là `GET …/reservations/32/manifest`; đổi **Route** thành `/reservations/:group/manifest`; tick `seats (array)`, `group (number)`, `available (number)`; counterpart `GET /allocations/summary`, link `group` ↔ `booking`, value `available` ↔ `allocation`. Bảng kết quả mong đợi giống Flow A.
**Đổi profile không reload extension:** ở ô Capture profile chọn "Fixture reservations" (rồi chọn lại "Fixture inventory" được).

## 3. Kiểm tra tab A/B
Mở 2 tab (A = Flow A, B = Flow B). Bắt đầu ghi ở tab A. Chuyển sang tab B: panel vẫn hiển thị phiên của tab A (có ghi chú về tab khác), request ở tab B **không** vào phiên A. Bấm Stop.

## 4. (Tùy chọn) Chạy trên web app thật của bạn
Mở web app, **Start recording** không chọn profile, thao tác 1 lần, **Stop**, ở Timeline chọn request cần kiểm → **Map this request** → tick field cần kiểm + thêm assertion → **Save profile**. Rồi chọn profile, **Start**, thao tác lại, xem verdict và Findings. Không đưa token/mật khẩu thật vào ghi chú (tool che JWT/bearer/email nhưng đừng dựa vào đó).

## 5. Agent KHÔNG kiểm được (cần bạn thử hoặc bỏ qua có chủ đích)
- Bấm **Cancel** trên thanh thông báo debugger của Chrome ("… started debugging this browser") khi đang ghi.
- Mở **DevTools** cùng lúc với extension đang ghi.
- Timeline **> 1000 dòng**.
- Nâng cấp DB **v1 → v3** (profile đã có từ bản cũ).
- **Dotted-path** (field có dấu chấm trong tên, vd `a.b`) – chưa hỗ trợ độ chính xác; nếu verdict gắn nhầm request, ghi vào result là *matcher-precision defect* (không phải lỗi UAT).
