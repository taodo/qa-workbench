# Hướng dẫn UAT – QA Workbench (khoảng 1 trang)

Dữ liệu 3 flow mẫu là **dữ liệu giả (fixture)**. Mọi thao tác dùng nút trên trang và trong panel, **không cần DevTools**.

## 0. Chuẩn bị
1. Chạy **một lệnh**: `npm run uat:fixtures` (tự build `dist/`, bật 3 flow ở cổng cố định 4710 (A) / 4711 (B) / 4712 (C), in 3 URL; Ctrl+C để tắt). Profile đã lưu vẫn khớp sau khi restart fixture.
2. Chrome → `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn `dist/`. Ghim biểu tượng QA Workbench; bấm biểu tượng để mở side panel.
3. Điền Chrome version + build SHA vào `uat/UAT-result.md`.

## 1. Flow C – Fixture technical cases (chưa cần profile)
1. Mở URL Flow C, mở panel. Ô Capture profile = *No profile (monitoring only)*. Bấm **Start recording**, trên trang bấm **4. Technical cases (fixture)** (đợi "Done"), rồi **Stop recording**.
2. Tab **Findings**: mục **Technical findings** có đúng **5** finding: *HTTP 4xx*, *HTTP 5xx*, *Network failure*, *Console error*, *Uncaught exception* (nhãn "Technical"). Mục **Assertion findings** bên dưới nói *"No assertions ran … not a pass"* (không có profile). Đầu panel ghi "Technical findings: 5".
3. Tab **Timeline**, phần **Captured**: *Response bodies* ≈ 4 JSON read · 5 not inspected: not JSON · 1 text · 3 empty · 1 capture limitation · 2 retrieval failed (mở "Why (reasons)"). Body không phải JSON **không** phải lỗi. Mỗi dòng request có nhãn loại body.
4. Bấm **API traffic**: chỉ còn request Fetch/XHR (10 / 16): ẩn tracking (`/collect/beacon`, `/collect/pixel.gif`) và static (ảnh, script, css, font). Mở **"Why were 6 requests hidden?"** để xem lý do. Mở **More filters** thử *JSON only*, *Third-party only*, và **Ignored hosts** (mặc định trống, lưu trong trình duyệt). **Clear filters** → quay về đủ 16/16. Lọc không đổi dữ liệu đã lưu.
5. Findings → mở thẻ *HTTP 5xx* → gõ ghi chú → **Mark as bug** → **Take screenshot** → **Attach screenshot** → **Copy report**; dán ra: nguồn "Technical finding", Kind `http-5xx`, Status 500, request id đầy đủ, ghi chú, tên file ảnh, **không** có token. Thử thêm *Console error* (text `token=[REDACTED]`).

## 2. Flow A – Fixture inventory
1. Mở URL Flow A. Mở panel. **Kiểm tra:** dòng chế độ ghi *"Monitoring only: no assertions run"*, ô **Capture profile** = *No profile (monitoring only)*, có nút **Create profile** cạnh nút Start.
2. Bấm **Create profile** (chưa có request nên panel nhắc *"Record once, then pick a JSON request to map"*) → **Close**.
3. Bấm **Start recording**. Trên trang bấm **1. Sample (fixture)** (đợi "Done"). Bấm **Stop recording**. Tab **Findings** phải ghi *"No assertions ran … This is not a pass"* (chưa có profile thì không có kiểm tra nào).
4. Bấm **Create profile** → trong danh sách chọn `GET …/catalog/:redacted/list` → **Map this request**. (Cách khác: nút **Map this request** ngay dưới dòng đó ở Timeline.)
   *Lưu ý: route hiện `:redacted` dù URL thật là `/catalog/v1.2.3/list` – đúng thiết kế (M1 che đoạn path dạng token/có dấu chấm), không phải lỗi.*
5. Đặt **Profile name** = `Fixture inventory`; tick `products (array)`, `batch (number)`, `reported (number)`. Thêm 3 assertion bằng **Add assertion**: *Field type* (products, array), *Required field* (products), *Compare requests* (Counterpart sample `GET /ledger/check`; Link `batch` ↔ `origin`; Value `reported` ↔ `quantity`; Relation Equal). Bấm **Save profile**.
6. **Kiểm tra:** ô Capture profile có `Fixture inventory`, dòng chế độ ghi *"Validating: profile Fixture inventory · 3 assertions · matches GET …"*.
7. Bấm **Start new session**, trên trang bấm **2. Run fixture**. Kết quả mong đợi (type / required / compare):

| # | Tình huống | type | required | compare |
|---|---|---|---|---|
| 1 | đúng | PASS | PASS | PASS |
| 2 | sai kiểu | FAIL | PASS | PASS |
| 3 | thiếu field | FAIL | FAIL | PASS |
| 4 | thiếu counterpart | PASS | PASS | INCONCLUSIVE |
| 5 | không đọc được | INCONCLUSIVE | INCONCLUSIVE | INCONCLUSIVE |
| 6 | counterpart mơ hồ | PASS | PASS | INCONCLUSIVE |
| 7 | so sánh lệch | PASS | PASS | FAIL |

   Panel: "7 checked · 3 FAIL · 7 skipped".
8. Tab **Findings** → mở thẻ **#2 (sai kiểu)** → gõ ghi chú → **Mark as bug** → **Take screenshot** → **Attach screenshot** → **Copy report**; dán ra nơi khác: phải nêu đúng request #2 (FAIL, Expected `"array"`, Actual `"string"`), có ghi chú, tên file ảnh, **không** có token. Lặp lại với **#7**: Expected `{"relation":"eq","value":8}`, Actual `12`, có Counterpart.
9. **Stop recording**, rồi bấm **3. After Stop (fixture)** → số event **không đổi**.

## 3. Flow B – Fixture reservations
Mở URL Flow B (host `127.0.0.1`) và làm lại 1–9: Create profile chọn `GET …/reservations/32/manifest`; đổi **Route** thành `/reservations/:group/manifest`; tên `Fixture reservations`; tick `seats (array)`, `group (number)`, `available (number)`; Counterpart `GET /allocations/summary`, Link `group` ↔ `booking`, Value `available` ↔ `allocation`. Bảng mong đợi giống Flow A. **Đổi profile** bằng ô Capture profile, không reload extension.
**Kiểm tra "No match":** ở Flow B chọn profile `Fixture inventory`, Start, bấm **2. Run fixture** → panel hiện *"No match yet: no assertions ran"*, nêu số request đã thấy, profile đòi route nào so với route đã thấy, và nút **Pick a sample to map** / **Edit profile**. Đây không phải "pass".

## 4. Tab A/B
Mở 2 tab (A = Flow A, B = Flow B). Start ở tab A, chuyển sang tab B: panel vẫn là phiên tab A (có ghi chú), request tab B **không** vào phiên A. Stop.

## 5. (Tùy chọn) Web app thật
Mở web app, **Start recording** (No profile), thao tác 1 lần, **Stop**, **Create profile** → chọn request JSON cần kiểm → tick field + thêm assertion → **Save profile**; rồi chọn profile, **Start new session**, thao tác lại. Không gõ token/mật khẩu thật vào ghi chú.

## 6. Agent KHÔNG kiểm được / giới hạn
- **Cancel** trên thanh debugger infobar của Chrome khi đang ghi.
- Ghi khi **DevTools đang mở** (tùy chọn): luồng chính không cần DevTools.
- Timeline **> 1000 dòng**; nâng cấp DB **v1 → v3** (event v1/v2 đọc được nhưng chưa thử DB cũ thật).
- Bộ lọc loại tài nguyên/tracking/static là **heuristic** chung (loại tài nguyên, MIME, beacon, từ khóa path của host bên thứ ba), không có danh sách domain cố định: có thể sót hoặc ẩn nhầm; dùng *Ignored hosts* để chỉnh. **WebSocket chưa thu** (DEFERRED).
- Web app thật: chưa chứng minh bắt được API nghiệp vụ của app đó; kiểm tra bằng bước 5.
- **Độ chính xác matcher:** M1 che đoạn path trông như token/có dấu chấm (vd `v1.2.3` → `:redacted`), nên 2 route chỉ khác ở đoạn đó có thể khớp cùng matcher. Với fixture là bình thường. Nếu verdict gắn vào request của **route thật khác**, ghi *matcher-precision defect* vào result.
