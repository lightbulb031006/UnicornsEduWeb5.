# Phát hành Tổng nạp thật trừ rút — 19/12/2026

Người dùng cho phép deploy sau khi xem kết quả xử lý review và xác nhận định nghĩa tiền nạp thật. Source phát hành: `3d56c6b674208f29882fdc51657b3de9859e3372`.

## Phạm vi

- Tổng nạp chỉ cộng tiền nhận thật theo nguồn đã đối soát rồi trừ mọi khoản rút, gồm hoàn phụ huynh và giao dịch cũ.
- Không cộng hoàn học phí khi sửa/xoá buổi, hoàn thu bù, miễn học thử nội bộ hoặc topup âm tạo nợ kiểu cũ. Các nguồn nạp tay cũ được chủ hệ thống xác nhận được giữ.
- Đồng nhất dashboard/chi tiết/thống kê và CSKH; giữ cách đếm lần nạp hợp lệ của báo cáo tháng. Thống kê học sinh giữ phạm vi cohort và ngày lọc cũ, có giải thích khác biệt với dashboard toàn trung tâm.
- Bổ sung invalidation sau chỉnh ví, danh sách rút gọn có cảnh báo, luỹ kế có nhãn rõ, biểu đồ PDF hỗ trợ số âm và bảng CSKH giữ dòng chỉ có rút.
- Không thay Prisma schema/migration, registry, profile Math, cấu hình deploy hoặc dữ liệu ví.

## Kiểm tra trước phát hành

- 7 suite API: 164/164 test đạt; frontend render: 2/2 test đạt.
- API/Web TypeScript đạt. Build API bằng `tsc -p tsconfig.build.json` và script tạo entrypoint đạt. Lệnh Nest local chạy chậm nên đã dừng và kiểm tra biên dịch trực tiếp; image API/Web sau đó được build thành công trong CI.
- Lint so với HEAD nền: không thêm finding mới; không coi toàn repo là lint sạch.
- SQL và Prisma thật trên PostgreSQL read-only khớp nhau; fixture CTE xác nhận hoàn/miễn học phí và thu phí mới không làm tăng tiền nạp thật.
- Main trước release: `f2407b07`; giữ nhánh backup `codex/backup-math-before-wallet-deploy-20261219` và nhánh tính năng `codex/net-wallet-topups`.

## Kết quả rollout

[Workflow #29 / run 50462134834](https://github.com/lightbulb031006/UnicornsEduWeb5./actions/runs/50462134834): cả 4 job thành công. Job deploy hoàn tất lúc **15:05:04 ngày 19/12/2026** (giờ Việt Nam).

- Chỉ instance `math`, compose project `unicornseduweb5`.
- Backup tại `/root/unicorns-math-predeploy-uITEqs0H/public.dump`.
- Backup và rehearsal PostgreSQL cô lập đạt. Cả trước/sau production đều 0 migration chờ, không có target Tin trùng và không skip migration mới.
- Toàn bộ core counts, tổng số dư ví, digest tài chính điểm danh và digest ledger khớp trước/sau.
- API, Web và nginx đạt healthcheck; nginx config test/reload và public gateway đạt.

## Xác minh sau rollout

- `/auth/login`, `/api/`, `/nginx-health`, `/api/public/app-config`: HTTP 200; profile vẫn `math`.
- API dashboard không có cookie trả 401 đúng thiết kế. Sau kiểm tra public, đã mở `/admin/dashboard` production bằng phiên đăng nhập Edge hiện có: Tổng nạp tháng 12 khớp đối soát DB; popup hiển thị đủ 5 khoản rút với amount âm, nhãn luỹ kế và công thức mới. Đã đóng popup, giữ tab dashboard để người dùng xem; không nhập hoặc thay đổi dữ liệu.
- Query SQL/Prisma read-only sau phát hành vẫn khớp tổng lịch sử có dấu và tổng theo học sinh. Không thao tác nạp/rút hoặc sửa dữ liệu để kiểm thử production.
- Asset của trang đăng nhập không đổi ở lần này; không dùng tên chunk trang public làm bằng chứng cho thay đổi route protected.
- Chi tiết log, bản đối chiếu invariants và snapshot tài chính giữ trong `.scratch/wallet-review-20261218/`, không đưa dữ liệu tài chính thô vào Git.
