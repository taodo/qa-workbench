# UX và tiêu chí chất lượng

Side panel là màn hình chính. QA phải vừa nhìn thấy web app vừa đọc được lượt đang lỗi. Dùng nền trung tính, một màu nhấn cho thao tác chính, font hệ thống và số monospace cho giá trị field, duration và request ID.

| Trạng thái | QA nhìn thấy | Hành động |
|---|---|---|
| Chưa bắt đầu | Host/tab đã chọn, profile hiện tại | Start |
| Đang thu | Recording, thời lượng, số lượt đã kiểm tra và số FAIL | Stop, đánh dấu lượt, lọc Findings |
| Chưa có match | Số request đã thấy, lý do chưa có request khớp profile | Chọn request mẫu, map field và xem trước |
| FAIL | Route, rule, expected/actual  ngay đầu thẻ | Mở evidence, copy report |
| INCONCLUSIVE | Tên field thiếu hoặc lý do không ghép được hai request | Xem mapping và event |
| Capture gián đoạn | Thời điểm ngắt, dữ liệu nào còn xem được | Bắt đầu lại có chủ ý |
| Kết thúc | Tổng số PASS/FAIL/INCONCLUSIVE và số lượt bỏ qua | Xem finding, copy hoặc xóa session |

## Tiêu chí UAT

- Kiểm tra tại panel rộng 360 px. Nút Start/Stop, verdict và giá trị expected/actual phải đọc được mà không cuộn ngang. JSON dài nằm trong vùng mở rộng riêng.
- Mỗi verdict có chữ và biểu tượng, màu chỉ bổ trợ. Tab/Enter dùng được cho Start, chọn finding và Copy. Focus rõ và giữ nguyên khi event mới đến.
- Một click Copy từ finding tạo report có expected/actual và nguồn evidence. Báo thành công hoặc lỗi clipboard rõ ràng. QA xem trước screenshot trước khi đính kèm.
- Timeline giữ vị trí đọc khi QA đang xem lỗi cũ. Cho phép quay về event mới nhất. Mọi dữ liệu demo gắn nhãn fixture. Không đưa metrics giả vào panel thật.

## M3 as built (T04)

- Timeline and Findings are two views of the same session. Findings shows PASS, FAIL, INCONCLUSIVE and skipped counts, filters, and cards with expected and actual at the top. Copy report sits on the card outside the details, so it is one Tab stop and one Enter away.
- Mark Bug note, screenshot preview and Attach or Discard live inside the opened card or timeline row. New events do not move focus or close an open card.
- The panel was checked at 360 px: card expected, actual, route and Copy fit without horizontal scrolling.

## T05-E phase 1 as built (UI)

- **Status is not a verdict (E4).** Timeline rows show a neutral "HTTP 200" label. 4xx, 5xx and no response show "⚠ HTTP nnn HTTP error" in the warning colour, never as FAIL. Assertion results are badges with icon and text: "✓ PASS", "✗ FAIL", "? INCONCLUSIVE". A monitoring-only session states "custom assertions were not executed". With a profile the summary and the sticky header show checked, PASS, FAIL, INCONCLUSIVE and skipped.
- **Compact sticky header (E5).** Title and state share a row; session facts are inline; the profile selector, Create profile, the mode line, the key counts and Start/Stop stay pinned at the top of the panel at 360 px (about 300 px tall).
- **Hosts and ids (E5).** The host list shows 3 hosts and "Show all N". Request ids are shown short (`<first 8 chars>…<sequence>`); "Show full id" and "Copy id" give the complete value, and reports and evidence always carry the complete id.
- **Filters are a view (E2).** Search (endpoint or host), host, method and HTTP status class. An active-filters bar shows "visible / total", one chip per filter (× removes it) and "Clear filters". While a filter is on only network requests are listed. Filters never touch storage and are never passed to the rule engine; the Findings view and verdicts are unfiltered. `src/sidepanel/filters.ts` models each filter as a named predicate so resource-type, JSON-only, hide-tracking and hide-static can be added by pushing one more predicate.

## M4 as built (UI phase 1)

- **Recording context (M4-T).** The sticky strip has one extra block (`src/sidepanel/TabContext.tsx`, `tabs` permission only; the capture engine and background are untouched). While recording it reads "Recording: <tab title, max 40 characters, control and bidi characters removed> · Host: <host>", then either "You are viewing the recorded tab." or "Currently viewing: <other tab title>. Recording remains attached to the original tab." with a "Return to recorded tab" button (`chrome.tabs.update` active, then `chrome.windows.update` focused). After Stop or an interrupt it is one line (recorded tab, host, ended or interrupted); if the tab is closed it says "Recorded tab is closed". The panel never retargets capture. The strip budget in the E5 test moved from 80 to 92 px for this line.
- **API Workspace (UI).** A third view, "API Workspace" (also available with no session, for saved requests). An opened Timeline network row shows "Open in API Workspace" when `workspace.getDetail` returns a detail, otherwise the reason (not Fetch/XHR, or no stored detail). The workspace shows, top to bottom: captured request/response inspector (each part labelled Captured, Redacted, Unavailable: reason, Unsupported: type, plus "truncated"), the draft marked "Draft (original unchanged)", Send (origin authorization, confirmation for non-GET/HEAD/OPTIONS, Sending, response received, timeout, network error, blocked), comparison ("Observations, not a verdict"), and Save/Export. Masked `{{redacted:<name>}}` values get a password input "used for this Send only, never saved"; typed values go only to `workspace.send` as `replacements`.
- **Seam to the worker contract.** All worker traffic goes through `ws()` in `Workspace.tsx` (`chrome.runtime.sendMessage` with a `WorkspaceCommand`). Pure helpers come from `src/sidepanel/workspaceLib.ts`, a one-file seam that re-exports `src/workspace/index.ts` at integration.
