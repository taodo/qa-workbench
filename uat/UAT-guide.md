# Hướng dẫn UAT – QA Workbench (khoảng 1 trang)

Dữ liệu 3 flow mẫu là **dữ liệu giả (fixture)**. Mọi thao tác dùng nút trên trang và trong panel, **không cần DevTools**.

## M4 + M5 UAT (2026-12-10)

Làm đúng thứ tự dưới đây, một lượt liền. Chuẩn bị chung ở mục **0** (một lệnh `npm run uat:fixtures`; nếu báo cổng 4710–4714 đang bận thì tắt launcher cũ bằng Ctrl+C rồi chạy lại). Dữ liệu và "bí mật" đều là **giá trị giả của fixture**. Các mục khác của M4 (AC01–AC14) vẫn theo **mục 5b** bên dưới; phần này chỉ là đường chạy liền mạch M4 → M5.

**Windows có thể hiện hộp thoại "Windows Security: allow public and private networks to access this app? (OpenJDK Platform binary)" lần đầu chạy JMeter.** Bấm **Cancel** là đủ: fixture chạy trên loopback, không cần quyền mạng.

### A. M4: capture GET → đổi limit → Send → diff → ngữ cảnh tab (Flow D, `http://localhost:4713/`)
1. Mở Flow D, mở panel, **Start recording**, bấm **GET list (limit 1)** (đợi "Done").
2. Dòng ngữ cảnh trong dải sticky: *"You are viewing the recorded tab."* Mở tab khác (vd. Flow E): *"Currently viewing: … Recording remains attached to the original tab."* → bấm **Return to recorded tab**.
3. Timeline → mở dòng `GET /inventory` → **Open in API Workspace** → **Authorize http://localhost:4713 for sending** → **Allow** trong hộp thoại thật của Chrome.
4. Ở khung **Send** (cuộn xuống dưới phần Draft): chưa sửa gì thì ghi *"Same as the original request."* và nút là **Send request again**. Dòng **Fill in before sending:** nêu từng ô còn thiếu (vd. *token query*, *x-api-key header*); bấm tên nào thì con trỏ nhảy tới đúng ô đó. Đổi query `limit` từ `1` sang `2`: khung ghi **Changes from the original request → Query limit: 1 → 2** và nút đổi thành **Send edited request**. Gõ giá trị bất kỳ (vd. `FixtureReplay991_Secret`) cho `token` và `x-api-key` (dòng *Fill in before sending* biến mất; giá trị gõ **không** hiện trong danh sách thay đổi) → **Send edited request** một lần → *Response received · HTTP 200*.
5. **Kết quả nằm ngay dưới nút Send, trước headers/body:** khung **What the server returned differently** ghi hai phía **Original (captured in the browser)** và **Re-sent from Workbench (this send)**, rồi tóm tắt bằng chữ: `HTTP status: 200 → 200 (same)`, `items: 1 → 2 elements`. Muốn xem chi tiết: mở **Detailed differences** (status 200 → 200, *Added* `items.1`, *Not comparable* `apiToken`); ghi "not a verdict". Đặt tên **UAT list** → **Save request**.
   *(Tuỳ chọn, M5-UX1)* Quay lại Timeline: nút **Expand** cạnh tiêu đề *Timeline* cho danh sách request chiếm hết chiều cao còn lại (thanh trạng thái và **Stop recording** vẫn ở trên cùng); **Collapse** trả về bố cục cũ. Bộ lọc, dòng đang mở và vị trí đang đọc được giữ nguyên; ghi tiếp vẫn chạy bình thường. Khi Expand, ô lọc chi tiết (Host/Method/Status…) được ẩn (ô Search và các bộ lọc đang bật vẫn hiện) và nút **Map this request** chỉ hiện ở dòng đang mở.

### B. M5: cùng request → scenario → export JMX → chạy JMeter → import JTL
6. Tab **Performance Lab** → **Saved requests** → **Add as step** cho *UAT list*. Đặt: think time `250` ms; Virtual users `2`, Ramp-up `2` s, Duration `10` s; p95 `1000` ms; Error rate `5` %. Biến `token` và `x-api-key` hiện là bí mật: *"provided at run time, never saved"*. **Before export** phải ghi "No issues".
7. **Export plan → JMX (primary)** → **Preview .jmx** (đọc plan text) → **Download performance-scenario.jmx**; bấm **Copy command**. Panel ghi định dạng kết quả **JTL CSV** và biến bí mật cần truyền: `token`, `x-api-key`.
8. Chạy JMeter 5.6.3 (non-GUI) trên **đúng file vừa tải**, PowerShell:
```powershell
$perf = 'D:\DevTools\perf'
$env:JAVA_HOME = "$perf\jdk-21.0.13.1+2-jre"
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$env:NO_PROXY = 'localhost,127.0.0.1'
Set-Location "$env:USERPROFILE\Downloads"      # nơi Chrome lưu file .jmx
& "$perf\apache-jmeter-5.6.3\bin\jmeter.bat" -v
& "$perf\apache-jmeter-5.6.3\bin\jmeter.bat" -n -t .\performance-scenario.jmx -l .\result.jtl -Jtoken=FixtureReplay991_Secret -Jx-api-key=FixtureReplay991_Secret
Get-FileHash .\performance-scenario.jmx, .\result.jtl -Algorithm SHA256
```
   Mất khoảng 12 giây; cuối log có `... end of run`; `result.jtl` có khoảng 70–75 dòng. Ghi version JMeter và hai SHA-256 vào `uat/UAT-result.md`. (Các dòng này đã chạy thật từ PowerShell trên launcher cổng cố định. File `.jtl` có cột URL chứa `token=` giả vì token đi trong query; đó là hành vi của engine và file nằm trên máy bạn, panel và export không chứa nó.)
9. Panel → **Import result** → chọn engine **Apache JMeter: JTL CSV** → chọn `result.jtl`. Đọc **Overall** (samples, errors, error rate %, p95 ms, throughput samples/s) và **Per step**. Mong đợi: 0 errors; p95 vài ms; hai ngưỡng **✓ PASS**, mỗi ngưỡng ghi *Expected ≤ … · actual … · N samples*. Thử đổi p95 thành `1` (ms) rồi import lại: p95 **✗ FAIL** (actual lớn hơn 1 ms). Lưu ý: error rate `0` với 0 errors vẫn **✓ PASS** (PASS khi actual ≤ ngưỡng, kể cả bằng nhau); error rate chỉ FAIL khi có lỗi vượt ngưỡng. Để trống cả hai: **? NOT EVALUATED**, lý do *not configured*.

### C. k6 (đã kiểm chứng: chạy thật, import, đối chiếu số)
10. Trên máy này k6 phân giải `localhost` ra IPv4 còn fixture nghe trên `::1`, nên **trước khi export k6** đặt **Base URL** của scenario thành `http://[::1]:4713`. Chọn **k6** → **Preview** → **Download performance-scenario.k6.js**, rồi:
```powershell
$perf = 'D:\DevTools\perf'
Set-Location "$env:USERPROFILE\Downloads"
$env:K6_NO_USAGE_REPORT = 'true'
& "$perf\k6-v2.4.0-windows-amd64\k6.exe" version
& "$perf\k6-v2.4.0-windows-amd64\k6.exe" run --out csv=result.csv -e token=FixtureReplay991_Secret -e QAW_x_api_key=FixtureReplay991_Secret .\performance-scenario.k6.js
```
    Import: engine **k6 --out csv**, file `result.csv`. Mong đợi khoảng 68 samples, 0 errors, hai ngưỡng PASS. (JMeter và k6 là hai engine khác nhau nên số mẫu và p95 khác nhau; panel tính cùng một phương pháp cho cả hai.)

### D. Summary sau Stop (Flow C) và Export
11. Mở Flow C (`http://localhost:4712/`), No profile (monitoring only) → **Start recording** → **4. Technical cases (fixture)** (đợi "Done") → **Stop recording**. Ngay trên màn hình kết thúc: **Issue summary** có **5 nhóm / 5 occurrences** (4xx, 5xx, network failure, console error, uncaught exception); *Not defects* (canceled, unsupported bodies); *Checks*: Ran = Technical detectors, *Did not run* = **Custom assertions: not run (no profile selected)**. Bấm một nhóm → mở evidence (dòng timeline hoặc dòng console); **Mark as bug** và **Copy report** vẫn có trong dòng đó.
12. Flow E (`http://127.0.0.1:4714/`): Start, bấm **GET error (500)** ba lần + **GET missing (404)** + **GET protected (401)** → Stop: lỗi 500 là **một** nhóm × 3; 404 và 401 là hai nhóm riêng; gõ vào ô *Search* của Timeline thì tổng nhóm **không đổi**; reload panel vẫn y nguyên.
13. Flow D chỉ **GET list** → Stop: *"No issues found by: Technical detectors …"* (không viết "pass").
14. **Export session**: **Export JSON**, **Export Markdown** → xem text, **Copy**, **Download**. Khi đang lọc Timeline có ghi chú *"A timeline filter is active … The export still contains all events."* và scope ghi *"UI filter … was active; export contains all events"*. Làm tương tự với **Export run** ở Performance Lab sau khi import. File không có token, Authorization hay body.

### E. How to use (hướng dẫn minh hoạ trong ứng dụng, M5-H)
15. Đang **Recording** trên Flow D, mở bản nháp trong **API Workspace** (limit 2) rồi bấm **How to use API Workspace**: một tab mới (`help/index.html`) mở đúng mục *5. API Workspace*; dòng ngữ cảnh trong panel ghi *Currently viewing: … Recording remains attached to the original tab.*; không có request nào từ trang hướng dẫn. Bấm **Close guide**: quay lại tab Flow D; bộ lọc Timeline, bản nháp (limit 2) và scenario Performance Lab vẫn nguyên, bấm thêm một nút trên trang thì request mới vẫn hiện. Tương tự **How to use Performance Lab** → mục *6. Performance Lab*. Đọc mục 5 (11 bước, bảng xác thực) và mục 6 (8 bước + k6): ảnh hiện đủ, nhãn nút khớp giao diện. Lưu ý: chuyển giữa các view *trong* panel (vd. Timeline → API Workspace) vẫn nạp lại bản nháp; mở/đóng guide thì không.

### F. M5-R: từ kết quả API → Test performance → Run locally (không tải plan, không import)

**Chỉ làm lần đầu (một lần cho mỗi máy / mỗi extension ID):**
16a. Chrome → `chrome://extensions` → bấm **Reload** (mũi tên tròn) trên thẻ *QA Workbench* với bản build này (bản này khai báo quyền native messaging; không có hộp thoại xin quyền). Chép **Extension ID** của thẻ đó (cũng hiện trong panel).
16b. Mở **Performance Lab**: thẻ **Run locally** báo *Runner not connected* và hiện đúng Extension ID cùng lệnh setup. Trong terminal ở thư mục Workbench chạy lệnh đó (JMeter/Java/k6 trong `D:\DevTools\perf` được tự tìm; chỗ khác thì thêm `--jmeter <thư mục> --java <thư mục> --k6 <đường dẫn k6.exe>`):
`npm run runner:setup -- --extension-id <ID>`
16c. Quay lại panel, bấm **Check again**: *Runner connected*, JMeter **5.6.3**, k6 **v2.4.0**, *Allowed targets: this computer only*. (Gỡ runner: `npm run runner:uninstall`. Cho phép thêm môi trường khác: `npm run runner:allow -- <origin>`; panel hiện đúng lệnh khi đích bị chặn.)

**Mỗi lần chạy (QA làm):**
17. Flow D (`http://localhost:4713/`), Start recording, **GET list (limit 1)** → mở request trong **API Workspace** → đổi **limit** 1 → **2**, điền các giá trị bị che (giá trị giả), **Authorize** nếu được hỏi, **Send**. Sau khi có kết quả, đổi limit thành **3** *nhưng không Send*: ngay dưới kết quả có **Test performance** và ghi chú *later edits are not included*.
18. Bấm **Test performance**: mở Performance Lab với ghi chú *the request as it was sent*; scenario có **đúng một step `limit=2`** (không phải 3), preset 2 users / ramp-up 2 s / duration 10 s, thresholds ví dụ p95 ≤ 1000 ms và error rate ≤ 5 % (đều sửa được), **không cần Save request**. Để thử ca ≤ 0 %, đổi error rate thành 0 %. (Preset demo có think time 0 ms; có thể nhập 250 ms nếu muốn tải nhẹ hơn.) Nếu scenario đã có step, panel hỏi **Add to current scenario (N steps)** hoặc **Cancel**, không bao giờ ghi đè.
19. Thẻ **Run locally** hiện *What will run*: method, host, route, **target thực tế** (vd. `http://localhost:4713`), engine (JMeter mặc định), users / ramp-up / duration / think time / thresholds có đơn vị, và ô password theo đúng tên biến bí mật. Gõ giá trị giả vào đó (chỉ nằm trong bộ nhớ). Nếu còn lý do chặn (thiếu runner/engine, đích không được phép, vượt giới hạn, thiếu giá trị) panel liệt kê kèm cách sửa và **Run locally** bị khoá.
20. Bấm **Run locally một lần** (bấm đúp vẫn chỉ tạo một run). Trạng thái *Preparing → Running (có Stop, thời gian đã chạy) → Analyzing → Completed*. Windows có thể hỏi về OpenJDK/Java: bấm **Cancel**.
21. Kết quả hiện ngay dưới thẻ, không tải/import gì: samples, errors, error rate, p95, throughput; **Thresholds PASS/FAIL** với expected/actual tách khỏi **Engine finished** (outcome, exit code). Run sạch: error rate **0 %** → PASS với ngưỡng ≤ 0 %. **Export JSON/Markdown** vẫn có.
22. k6: đổi **Base URL** của scenario thành `http://[::1]:4713`, chọn **k6** → màn hình xác nhận ghi đúng target `http://[::1]:4713` trước khi Run.
23. Run có lỗi biết trước: thêm step từ request **GET error (500)** (Test performance → *Add to current scenario*) → Run: error rate ~50 %, **Thresholds FAIL** (expected ≤ 0 % / actual …) và *Issue summary* có nhóm lỗi 500. **Stop** giữa chừng: *Canceled* + ghi chú *Partial data* với số samples đã thu.
24. Đường thủ công (Export plan → chạy ngoài → Import result) vẫn dùng được khi chưa cài runner.

Ghi kết quả vào `uat/UAT-result.md`: phần M4 và phần M5 có quyết định riêng.

### G. AR + M6: suite hồi quy API, tự tạo đúng một "New failure" (Course API, cổng 4715)

Không cần DevTools. Một terminal giữ chạy: `npm run build` rồi `node tests/suite-uat-launch.mjs` (in `Suite UAT page: http://localhost:4715/`). Trang có nút **GET /courses**, **GET /profile** và trạng thái **Good / Changed / Reset** (Changed: `/courses` trả object nhưng **vẫn HTTP 200**). Dữ liệu giả, chỉ chạy local. Nếu Windows hỏi firewall cho Node thì bấm **Cancel**.

**Lần đầu (làm một lần, tạo suite và baseline)**
1. Mở `http://localhost:4715/` trong tab, mở panel, **Start recording**, bấm **GET /courses** rồi **GET /profile** (đợi nội dung hiện ở khung dưới).
2. Panel → **Timeline** → mở dòng `GET /courses` → **Add to suite**. Kiểm: *Will send: GET http://localhost:4715/courses*; hai check **Expect HTTP 200** và **Response is a list** đã tick; tên suite gợi ý, sửa thành `Course API` → **Save to suite**. Mở dòng `GET /profile` → **Add to suite** → chọn đúng suite `Course API` → **Save to suite**.
3. Tab **Suites** → **Course API**. Danh sách *What Run suite will send* có đúng 2 request. Bấm **Authorize http://localhost:4715** → **Allow** trong hộp thoại thật của Chrome.
4. Trên trang fixture bấm **Good** (hoặc **Reset**), rồi **Run suite** (bấm một lần). Kết quả: hai bước **PASS**, mỗi bước có check *Expect HTTP 200* và *Response is a list/object* đều PASS. Bấm **Set as baseline**: header suite ghi **Baseline: <giờ>**.

**Mỗi lần chạy lại (tạo đúng một New failure, rồi quay về)**
5. Trên trang fixture bấm **Changed**. (Không cần Start/Add lại gì; suite và baseline nằm sẵn trong panel, kể cả sau khi đóng và mở lại panel.)
6. Panel → **Suites** → **Course API** → **Run suite**. Đầu kết quả phải ghi đúng **1 new failure** và ngay dưới đó dòng **GET /courses · Expected a list, received an object. HTTP 200.** (tên bước là tên bạn đặt khi Add to suite). Mở mục đó: *This run* hiện trước: FAIL, expected `array`, actual `object`, *Expected a list, received an object. HTTP 200.*; sau đó *Baseline*: PASS, expected `array`, actual `array`. Evidence của mỗi bên gập sẵn: bấm để mở **evidence** của cả hai bên (body `[{"id":1}]` so với `{"items":[]}`). Bước **GET /profile** vẫn PASS (nằm trong *1 unchanged*). Bước đầu của danh sách kết quả hiện **First failure: GET /courses**: HTTP 200 không bao giờ được hiện là PASS.
7. Bấm **Reset** trên trang fixture → **Run suite** → **Matches baseline · No new failures** (không có nhóm *Fixed*).

**Tuỳ chọn (kiểm nhãn khác)**
8. *Changed*: ở **Suites** bấm **Edit** trên bước `GET /profile`, thêm Query `v` = `1`, **Save step**, **Run suite** → nhóm **Changed** cho bước đó (lý do: Request changed since the baseline), không phải lỗi. Bỏ query `v` để quay lại.
9. *Fixed*: bấm **Changed** → Run suite → **Set as baseline** (panel hỏi một lần *Replace the baseline…* → **Replace baseline**) → **Reset** → Run suite → **1 fixed**. Sau đó bấm **Set as baseline** lại trên run Good để trở về trạng thái bước 5-7.
10. *Stop / double click*: bấm đúp **Run suite**: chỉ một run (fixture nhận mỗi request đúng một lần). **Stop** có ở lúc run đang chạy: các bước chưa tới ghi **NOT RUN** và dòng đầu ghi *Stopped: N of M done, K not run*.

Ghi kết quả (PASS/FAIL và ghi chú) vào `uat/UAT-result.md`.

---

## 0. Chuẩn bị
1. Chạy **một lệnh**: `npm run uat:fixtures` (tự build `dist/`, bật 5 flow ở cổng cố định 4710 (A) / 4711 (B) / 4712 (C) / 4713 (D) / 4714 (E), in 5 URL; Ctrl+C để tắt). Profile đã lưu vẫn khớp sau khi restart fixture.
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

## 5b. M4 – API Workspace (Flow D `localhost:4713`, Flow E `127.0.0.1:4714`)
Hai flow là API giả (fixture): D có CORS, E không CORS. Làm lần lượt cho từng flow, cùng một build.
1. Mở URL Flow D, mở panel, **Start recording**. **Kiểm tra dòng ngữ cảnh (M4-T)** trong dải sticky: *"Recording: Fixture API inventory · Host: localhost:…"* và *"You are viewing the recorded tab."*. Mở tab khác (ví dụ Flow E): dòng đổi thành *"Currently viewing: … Recording remains attached to the original tab."* kèm nút **Return to recorded tab**; bấm nút → về đúng tab. Đóng tab đang ghi (thử ở lượt khác): panel nói *"Recorded tab is closed"*, không tự chuyển sang tab khác.
2. Trên trang bấm lần lượt: **GET list (limit 1)**, **GET protected (401)**, **GET missing (404)**, **GET error (500)**, **POST disconnect**, **POST JSON**, **POST form**, **GET text**, **GET large response** (đợi "Done" sau mỗi nút). **Stop recording**.
3. Timeline → mở dòng `GET …/inventory` (Flow E: `…/work-items/find`) → **Open in API Workspace**. Dòng Document (`/`) chỉ nói *"No inspectable detail: … not Fetch/XHR"*.
4. **Inspector:** mỗi phần ghi bằng chữ *Captured / Redacted / Unavailable: lý do / Unsupported: kiểu* (+ *truncated*). Query `token`, header `x-api-key`, response `apiToken` hiện `{{redacted:…}}`, **không** có giá trị thật. Dòng `GET large response` ghi *Unavailable … truncated*; `POST disconnect` ghi *Unavailable*.
5. **Draft (original unchanged):** đổi tham số `limit` từ 1 sang 2. Ô *"Value for token (used for this Send only, never saved)"* và *x-api-key*: gõ giá trị bất kỳ (vd `my-test-value`). Khung **Send** bên dưới ghi *Query limit: 1 → 2* và liệt kê các ô còn thiếu (*Fill in before sending*).
6. **Authorize (prompt thật của Chrome):** lần đầu cho origin này, nút **Authorize http://localhost:4713 for sending** hiện thay cho Send. Bấm → Chrome hỏi *"QA Workbench has requested additional permissions … Read and change your data on localhost"* → **Allow**. Panel ghi *authorized* và hiện nút **Send edited request** (**Send request again** nếu chưa sửa gì). Thử **Deny** ở một lượt khác: không gửi được, không có request nào ra server.
7. **Send edited request** một lần: *Response received · HTTP 200*; body có 2 item. Server chỉ nhận **một** request, không có cookie của trang.
8. **Kết quả + so sánh** (ngay dưới nút Send, trước headers/body; tóm tắt như *items: 1 → 2 elements* ở trên cùng, chi tiết trong **Detailed differences**): status 200 → 200, duration, dòng *Added* `items.1` (Flow E: `workItems.1`), *Not comparable* cho `apiToken` (giá trị đã che). Nhãn: *"Observations — not a verdict"*. Mở lại dòng gốc: dữ liệu capture **không đổi**.
9. Thử 3 request lỗi: `…/protected` → *HTTP 401* kèm gợi ý xác thực; `…/missing` → *HTTP 404*; `…/error` → *HTTP 500* (đều ghi "Response received", không ghi thành công). `POST disconnect` → xác nhận (xem 10) rồi *Network error — no HTTP response* nêu các khả năng (DNS, connection, TLS, CORS/preflight).
10. **POST cần xác nhận:** mở `POST …/inventory` (Flow E: `/work-items/add`), điền hai ô giá trị, bấm nút Send (**Send edited request**, hoặc **Send request again** nếu không sửa gì) → *"This may change data on localhost:4713."* Bấm **Cancel** → không có request. Bấm nút Send lần nữa → **Confirm and send** → *HTTP 201*, `total` tăng 1.
11. **Save → reload → reopen:** gõ **Name** `List orders`, **Save request**. Chrome → `chrome://extensions` → **Reload** QA Workbench. Mở lại panel → **API Workspace** → request đã lưu còn đó → **Open / edit**: các ô giá trị rỗng (giá trị gõ không được lưu), placeholder vẫn là `{{redacted:…}}`. Đổi tên + **Update saved request**; **Delete** có bước xác nhận.
12. **Export:** **Export cURL** / **Export Postman** → **Copy** hoặc **Download**. cURL dùng biến `$QAW_REDACTED_…`; Postman là Collection v2.1 dùng biến `{{redacted_…}}`; cả hai **không** chứa giá trị bạn đã gõ hay token fixture (`Fixture…_Secret`).
13. **Tab isolation:** trong lúc ghi Flow D, bấm một nút ở tab Flow E: request đó **không** vào phiên (Timeline D không có).

## 5c. RI: Lite popup + Session report + Investigate failure

Không cần DevTools. Một terminal giữ chạy: `npm run uat:report` (build rồi in `Session report fixture: http://127.0.0.1:4716/`; dữ liệu giả, chỉ chạy local; Ctrl+C để tắt). Trang có nút **GET /api/orders** (mặc định HTTP 500), **GET /api/items**, **POST /api/checkout** (HTTP 500), **Log console error**, và khung *Server state*: **Fail (HTTP 500)**, **Recover (HTTP 200)**, **Require login (HTTP 401)**. Bật Chrome với thư mục `dist` rồi **ghim** icon QA Workbench lên thanh công cụ (menu Extensions → ⋮ → Pin).
1. Mở trang fixture. Mở panel: ngay dưới tiêu đề **QA Workbench** có hai radio **Full panel** / **Quick popup (Lite)** và dòng "You can close the full panel while recording." (không còn mục Settings). Bấm **Quick popup (Lite)** (một lần bấm). Đóng panel. Tắt hẳn Chrome rồi mở lại: lựa chọn vẫn là Lite (bấm icon vẫn mở popup).
2. Bấm icon: popup nhỏ ghi **tên tab sẽ ghi** → **Start recording**. Popup đóng, icon có **đúng một chấm đỏ nhấp nháy chậm** (không có badge chữ nào khác); rê chuột vào icon: "Recording: <tên tab> … click to stop".
3. Bấm **GET /api/orders** 3 lần, **POST /api/checkout**, **Log console error**. Mở tab khác (đang active). Bấm icon: popup vẫn ghi **tab fixture** (không phải tab đang xem) → **Stop recording**.
4. Panel mở ngay ở **Report** của phiên vừa dừng: tên website, giờ ghi, "N issue groups · M occurrences"; nhóm **HTTP 500 × 3** (GET /api/orders), POST checkout, console error; dòng "Custom assertions did not run".
5. Nhóm orders → **Investigate failure** → **Authorize origin** (hộp thoại thật của Chrome → Allow) → **Send**: **Reproduced**, "1 request sent". Mở `http://127.0.0.1:4716/__count` ở tab khác: **GET /api/orders** chỉ tăng đúng **1** so với trước khi bấm (không có request nào khác từ Investigate).
6. Nhóm checkout và console → **Investigate failure**: **Not replayed**, "0 requests sent" (POST và console không bao giờ được gửi lại).
7. Trên trang fixture bấm **Recover (HTTP 200)** rồi Investigate lại nhóm orders: **Not reproduced on this attempt** (1 request). Bấm **Require login (HTTP 401)** rồi Investigate lại: **Inconclusive**, câu giải thích nói replay bị chặn ở xác thực (HTTP 401) còn lỗi gốc là HTTP 500. Bấm **Fail (HTTP 500)** để quay lại **Reproduced**.
8. Sau khi xem report, icon vẫn mở popup (Lite). Trong popup bấm **Use Full panel**: icon mở panel; Start/Stop trong panel cũng dừng ở Report. Sau **Stop** icon trở lại icon thường (chấm đỏ biến mất).
9. **Đóng panel khi đang ghi:** ở Full, Start ghi, đóng panel, thao tác trên trang vài lần, bấm icon mở lại panel: thấy **cùng tab và cùng Session id**, vẫn **Recording**; Stop → Report.
10. **Chuyển view không nhảy về đầu:** ở Report (hoặc Findings/Workspace) cuộn xuống giữa trang, bấm **View timeline**, **Open in API Workspace** hoặc một tab view: phần được chọn hiện ngay **ngay dưới thanh trạng thái** (Start/Stop), không bị đẩy lên đầu panel. Khi đang ghi, cuộn xuống đọc một danh sách: giây đồng hồ và sự kiện mới **không** làm vị trí đọc thay đổi.
11. **Nút nhìn ra là nút trước khi rê chuột:** các nút Investigate failure, View timeline, Open evidence, Copy report, Open in API Workspace, Add to suite, Map this request, Take screenshot (panel) và Start/Stop/Clear (popup) có nền, viền và chữ rõ khác nền panel; rê chuột chỉ đổi màu (không đổi kích thước); phím Tab hiện vòng focus; nút bị khóa (vd. Send khi còn thiếu giá trị) trông mờ và con trỏ "không được phép".

## 6. Agent KHÔNG kiểm được / giới hạn
- **M4:** prompt cấp quyền origin của Chrome do agent bấm bằng UI Automation trên Chrome for Testing (`tests/native-workspace.mjs`); người vẫn cần xem trên Chrome thật. Thử với web app thật (bước 5) cho API Workspace chưa làm. Multipart/binary body đánh dấu *Unsupported*; body > 64 KiB đánh dấu *truncated/unavailable*. Chrome cấp quyền host theo mọi cổng của host đó.
- **Cancel** trên thanh debugger infobar của Chrome khi đang ghi.
- Ghi khi **DevTools đang mở** (tùy chọn): luồng chính không cần DevTools.
- Timeline **> 1000 dòng**; nâng cấp DB **v1 → v3** (event v1/v2 đọc được nhưng chưa thử DB cũ thật).
- Bộ lọc loại tài nguyên/tracking/static là **heuristic** chung (loại tài nguyên, MIME, beacon, từ khóa path của host bên thứ ba), không có danh sách domain cố định: có thể sót hoặc ẩn nhầm; dùng *Ignored hosts* để chỉnh. **WebSocket chưa thu** (DEFERRED).
- Web app thật: chưa chứng minh bắt được API nghiệp vụ của app đó; kiểm tra bằng bước 5.
- **Độ chính xác matcher:** M1 che đoạn path trông như token/có dấu chấm (vd `v1.2.3` → `:redacted`), nên 2 route chỉ khác ở đoạn đó có thể khớp cùng matcher. Với fixture là bình thường. Nếu verdict gắn vào request của **route thật khác**, ghi *matcher-precision defect* vào result.
