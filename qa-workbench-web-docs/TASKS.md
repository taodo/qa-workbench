# Task board và gates

**Hiện tại:** M1 + M2 + M3 INTEGRATED trên main local (merge M3 e64694d, bản ghi 42151e4). M4 API Workspace IMPLEMENTED / TESTED / REVIEWED trên m4-api-workspace, build UAT hợp nhất e68f000 (dist sha256 73741202…2e2c). M4 UAT PENDING (Tao). Không merge M4, chưa push. Lead giữ quyền ghi TASKS.md/PROGRESS.md.

| ID | Milestone / owner đề xuất | Phạm vi được sửa khi claim | Điều kiện để đóng |
|---|---|---|---|
| T01 DONE | M1 / Codex | manifest, capture, fixture, contract event | Browser thật bắt đúng số request và body trên trang chính và iframe khác site theo log fixture, Stop ngừng thu, detach hiện rõ, evidence đã lọc. Ghi branch/SHA. |
| T02 DONE | M1 / Claude | side panel, session store và wiring theo contract T01 | Start/Stop từ panel, timeline network/console, mở lại panel giữ đúng session, xóa được dữ liệu. |
| T03 DONE | M2 / Codex | profiles, rules, UI mapping cần thiết | QA lưu mapping từ panel, dùng lại sau reload. Các ca PASS/FAIL/INCONCLUSIVE/skip trong PRD đúng, cả khi thiếu hoặc trùng event. |
| T04 DONE | M3 / Claude | findings UI, mark bug, screenshot preview, report | Copy đúng lượt FAIL, đúng phép tính. QA xem trước ảnh. Report và storage qua kiểm tra bằng token giả. |
| T05 DONE, UAT một phần (Tao 2026-12-09: capture web thật, lọc traffic, phát hiện HTTP 500, copy report kỹ thuật, tách tab về chức năng PASS; UX tách tab cần sửa → M4-T; Flow A/B chỉ agent kiểm, phần người kiểm DEFERRED) | M3 / Tao UAT, agent đang giữ task hỗ trợ | Evidence và fix thuộc luồng MVP | Chạy trọn flow PRD trên hai luồng web khác route/schema với cùng extension build; lưu hai profile và report lỗi đúng request. |
| T05-E DONE | M3 / Sol 6.2 (E1, E3 data, metadata E2: nhánh m3-e-data, worktree con) + Sonnet 5.5 (E2, E4, E5 UI, trình bày E1, UAT guide: m3-evidence) | Xem mục "T05-E: phạm vi đã duyệt" trong Architecture.md | Acceptance 1–8 trong quyết định của Tao ngày 2026-12-09 (ghi ở PROGRESS.md); test native cho hai profile; một build hợp nhất cho UAT vòng 2. |

Sau mỗi task, ghi kết quả thực tế vào PROGRESS.md và bàn giao trước khi agent sau nhận việc. Trong cùng milestone, người kế tiếp có thể dùng nhánh hiện có sau khi kiểm tra HEAD. Khi chuyển milestone, kiểm tra UAT theo acceptance, integration của milestone trước hoặc quyết định defer cụ thể của Tao. Merge chỉ khi được phép.

| M4-C DONE | M4 / Sol 6.2 (nhánh taodo/m4-core, worktree con) | Xem Architecture.md mục "M4 API Workspace: phạm vi đã duyệt và contract" | F1 dữ liệu inspect, F2 model và validation, F3 gửi request, F4 so sánh, F5 lưu và export; test tự động và live; AC02–AC10, AC14 phần core. |
| M4-U DONE (chờ UAT) | M4 / Sonnet 5.5 (m4-api-workspace) | Như trên, phần UI | UI API Workspace, sửa UX tách tab (M4-T), test trình duyệt; AC01–AC14 phần UI; một build UAT hợp nhất. |

**Queue chưa mở:** M5 Performance Lab → M6 Regression Compare.

**DEFERRED (Tao, 2026-12-09):** người kiểm Flow A/B custom assertion (agent đã PASS), visual polish thêm, thiết kế lại bug ticket, AI hỗ trợ điều tra, năng lực nền tảng API testing đầy đủ.

**Backlog (DEFERRED theo quyết định của Tao, 2026-12-09):** thu frame WebSocket. Chưa điều tra, chưa triển khai. Sau M3, chỉ mở queue khi Tao nghiệm thu giá trị qua case study.

**Mẫu claim:** task | người giữ | branch/worktree | base SHA | target | file được ghi | thời điểm. Nếu hai phiên đang chạy, điều phối viên giao quyền ghi board cho một phiên trước khi bắt đầu.

Claim: T01 | holder: Sol 6.2 (codex) | branch m1-capture / worktree D:\Project\qa-workbench | base fb5714f | target main | root scaffold, src/background, src/capture, src/normalize, src/shared, fixtures, tests, evidence/T01, TASKS.md, PROGRESS.md, Architecture.md | 2026-12-09T15:21:45.3669425+07:00
Claim: T02 | holder: Sonnet 5.5 (claude) | branch m1-capture / worktree D:Projectqa-workbench | base 5bfa9e3 | target main | src/sidepanel, src/store, manifest.json, build config and package.json, src/background/index.ts (routing and persistence wiring only), tests, evidence/T02, TASKS.md, PROGRESS.md, Design.md/Architecture.md (documenting what is built) | 2026-12-09T08:30:06.508Z

Claim: T03 | holder: Sol 6.2 (codex) | m2-assertions / D:\Project\qa-workbench | base 256b899 | target main | src/profiles, src/rules, src/sidepanel, src/store, src/shared/events.ts, src/normalize, fixtures, tests, evidence/T03, TASKS.md, PROGRESS.md, Architecture.md | 2026-12-09T15:57:42.5900985+07:00
Claim: T04 | holder: Sonnet 5.5 (claude) | branch m3-evidence / worktree D:\Project\qa-workbench | base 360504f | target main | src/sidepanel, src/store, src/report, manifest.json (screenshot permission only), src/background/index.ts (screenshot routing only), tests, evidence/T04, TASKS.md, PROGRESS.md, Design.md/Architecture.md | 2026-12-09T09:23:55.964490Z
Claim: T05 support | holder: Sonnet 5.5 (claude), prep only; UAT owner: Tao | branch m3-evidence | base 96d7cdf | target main | tests, fixtures (launcher only), evidence/T05, uat/, TASKS.md, PROGRESS.md; src only for a confirmed MVP defect | 2026-12-09T09:43:07Z
Release: T05 support | agent self-check TESTED (evidence/T05/agent-run.md), UAT kit in uat/; T05 waiting for Tao's UAT; TASKS.md/PROGRESS.md write right returned to lead | 2026-12-09T09:51:17Z
Claim: M4-C | holder: Sol 6.2 (codex, dispatch ctx_b4240a10b76a) | child worktree m4-core | base f7759f1 | target m4-api-workspace | src/workspace, src/shared (additive), src/capture, src/normalize, src/report (shared masker only), src/store, src/background (workspace routes), manifest.json (optional_host_permissions), fixtures, tests (new), evidence/M4/core | 2026-12-09
Claim: M4-U + M4-T | holder: Sonnet 5.5 (claude, dispatch ctx_c53fecaa3cc1) | m4-api-workspace / D:\Project\qa-workbench | base f7759f1 | target main (only with Tao's authorization) | src/sidepanel, tests (UI/native), evidence/M4/ui, uat/, Design.md (as built) | 2026-12-09
Release: M4-C (Sol, f6e709a, merged 9f93518) và M4-U + M4-T (Sonnet, e68f000) | quyền ghi TASKS.md/PROGRESS.md ở lead | 2026-12-09
