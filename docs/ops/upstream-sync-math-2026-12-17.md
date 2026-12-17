# Đồng bộ Tin vào Toán ngày 17/12/2026

## Phạm vi và trạng thái

- Nguồn Tin: `upstream/main` tại `3a7f296aa62fa8c6cf2d3b8ab0f8be2267453f98`.
- 37 commit mới sau mốc đồng bộ `e3adf5ad`; upstream thay đổi 423 file.
- Tip Toán trước gộp: `8170fb42569a3f5ec380613b4bb1c9e16df1d41d`, trùng `origin/main` khi fetch.
- Nhánh sao lưu: `codex/backup-math-before-sync-20261217-8170fb42`. Working tree sạch trước merge; không cần stash mới, các stash cũ được giữ nguyên.
- Giai đoạn đầu chỉ đồng bộ local. Sau yêu cầu triển khai riêng của người dùng, bản phát hành `65e7f85c` đã triển khai thành công lên `math.uniedu.vn` lúc 10:27 ngày 17/12/2026 (giờ Việt Nam); xem kết quả ở cuối tài liệu.

## Thay đổi nhận từ Tin

- Ngân hàng câu hỏi chia tab, cuộn tải thêm; editor hỗ trợ gạch chân/màu chữ và phương án rich text.
- Giữ học sinh đã rời lớp trong điểm danh khi sửa buổi cũ; bổ sung luồng buổi bù khi lệch lịch và sửa lịch bù đã qua chưa dạy.
- Quản lý lớp quản lý Chuyên đề của lớp mình; hai role trưởng quản lý kết thúc/mở lại lớp và lịch lớp; sửa lương bản thân theo quyền của lớp.
- Trưởng phòng Sale & CSKH / Trưởng ban Đào tạo quản lý thưởng/phạt cấp dưới; khoản đã thanh toán tiếp tục bị chặn theo quyền backend.
- Tạo học sinh kèm tên đăng nhập mặc định, email phụ huynh, CSKH và phần trăm trợ cấp; mở quyền chỉnh lịch thi/thành tích/feedback cho CSKH theo scope.
- Xin dời hạn khảo sát; mã báo cáo tiến độ giáo án được giữ theo upstream nhưng entry point đang ẩn theo thiết kế nguồn.
- Ghi hình buổi học theo cờ khoá và link video trong tin copy Zalo.
- Tính năng riêng Tin/JP (UNIOJ/Moodle, Câu lớn, tổng điểm riêng) nhận mã nguồn/schema nhưng giữ gate theo profile.

## Phần riêng Toán được giữ

- `LMS_PROFILE=math`: một đáp án/tự luận, thang 100 chia đều, có Kiểm tra trong buổi; `essayMaxChars=false`, `compoundQuestions=false`.
- Workspace Giáo án học sinh giỏi, chi phí giáo án dashboard, xử lý cột tháng sai định dạng và validation ghi chú điểm danh 500 ký tự văn bản thuần.
- Ngoại lệ kiểm tra lịch cho admin tạo buổi, thống kê buổi học admin/staff, hộp xác nhận nghỉ học dùng `ConfirmDialog`.
- Chữ ký Zalo `— Gia sư Học Toán Cùng Chuyên Toán`, logo/biên lai/watermark và kết nối Supabase managed.
- Registry chỉ `math`, project `unicornseduweb5`, domain `math.uniedu.vn`, GHCR `lightbulb031006`, image amd64 và preflight Math.
- Hồ sơ `physics` của upstream được thêm bên cạnh `math`; không thêm instance production mới vào registry Toán.
- UNIOJ/Moodle chỉ hoạt động khi `LmsProfileService.isIt`; profile Toán không tạo tài khoản hoặc gửi lệnh đồng bộ sang các hệ thống Tin.

## 12 migration mới

Giữ nguyên SQL/checksum nguồn; không chỉnh migration đã phát hành bên Tin.

| Migration | Tác động cần kiểm tra |
| --- | --- |
| `20261123100000_essay_max_chars` | Thêm cột nullable ở câu hỏi và snapshot bài làm. |
| `20261126100000_unioj_student_sync` | Thêm username học sinh, enum và outbox UNIOJ. |
| `20261130100000_course_record_sessions` | Thêm cờ ghi hình mặc định false; **bật true cho mọi khoá có tên `ILIKE '%THPT%'`**, kể cả tên khoá Toán trùng điều kiện. |
| `20261201100000_survey_deadline_extension_and_lesson_task_report` | Thêm bảng xin dời hạn/báo cáo; **backfill mốc báo cáo** từ hạn task pending/in_progress có ngày không trước ngày migrate theo giờ VN; cần `pgcrypto` cho ID. |
| `20261201120000_fill_blank_choices` | Thêm JSONB phương án ô trống, nullable. |
| `20261202090000_fill_blank_explanations` | Thêm JSONB giải thích ô trống, nullable. |
| `20261207090000_unioj_learning_stage_and_class_link` | Hồ sơ cũ mặc định giai đoạn `official`; khoá cũ `unioj_linked=true`; gate IT vẫn chặn đồng bộ trên Toán. |
| `20261209090000_class_unioj_organization_urls` | Thêm mảng URL và chép từ URL cũ nếu có; giữ cột cũ để tương thích lúc rollout. |
| `20261210090000_compound_questions` | Thêm bảng Câu lớn và các cột/FK nullable; chỉ JP dùng. |
| `20261210150000_student_unioj_external_id` | Thêm external ID nullable và unique index. |
| `20261211090000_jp_custom_lesson_points` | Thêm điểm nullable và enum `custom_points`; Toán giữ `equal_100`. |
| `20261213090000_moodle_student_sync` | Thêm username, mảng URL khoá và outbox Moodle; gate IT. |

Trước phát hành, đọc số lượng/tên khoá chứa THPT, task thoả backfill và URL UNIOJ có sẵn bằng truy vấn read-only. So sánh trên bản sao rồi mới áp dụng thật. Preflight Math vẫn backup public schema, rehearsal PostgreSQL cô lập và kiểm tra counts/digests tài chính; chỉ skip metadata đúng migration reset mật khẩu Tin đã allowlist. Không chạy seed hoặc bật đồng bộ IT trên Toán.

## Deploy được cập nhật

Nhận khoá chống deploy chạy chồng và Docker credential riêng từ upstream. Pull đủ API/Web/nginx trước preflight, migration và recreate; giữ preflight Math giữa pull và production migration. Nginx chỉ bị thay sau khi API/Web đạt healthcheck. Không prune giữa pull/retry, prune một lần cuối lượt. Workflow, Compose, registry và script preflight Toán được giữ.

## Kiểm tra local

- Prisma Client 7.2.0 tạo bằng `pnpm --filter api db:generate`; 19 file Prisma thay đổi (gồm 12 SQL migration) khớp upstream sau chuẩn hoá CRLF.
- API và web `tsc --noEmit` đạt. API `nest build` và script tạo entrypoint production đạt.
- Backend lượt toàn bộ: 161/163 suite, 3.418/3.420 test đạt. Hai test cũ lỗi do allowlist chưa có sáu route mới và test thành tích còn đòi multipart tạo bản ghi trong khi API dùng JSON rồi upload riêng. Đã cập nhật test theo API hiện tại, thêm kiểm tra ngoài scope CSKH; chạy lại hai suite lỗi cùng profile: **3 suite / 497 test đạt**. Không nới quyền backend để làm test qua.
- Frontend: **88 suite / 702 test đạt**; production build đạt sau khi cho phép mạng tải Geist/Geist Mono từ Google Fonts. Build cuối được chạy lại sau chỉnh dialog khảo sát.
- Node deployment/preflight: **8/8 test đạt**. Git Bash `bash -n` đạt; thứ tự pull đủ image → Math preflight → migration → API/Web → nginx được đối chiếu.
- Lint tập trung các file xử lý xung đột/tùy chỉnh đạt: 4 file API và 7 file web.
- **Lint diện rộng chưa sạch:** 151 file API ban đầu có 209 lỗi, trong đó 5 lỗi format ở test profile gộp đã sửa; 204 lỗi còn lại nằm trên dòng có sẵn ở upstream. 197 file web có 4 lỗi `react-hooks/set-state-in-effect` ở `session-form-ui`, `TheoryLessonEditor` và `TrainingManagerClassesTabPanel`, cùng dòng với upstream. Không coi lint diện rộng là đạt. Báo cáo JSON/log local nằm trong `.scratch/math-sync-20261217/` (không commit).
- Workflow, Compose, registry và hai script preflight Math khớp tip trước sync. Không còn conflict marker; các route admin/staff/student nhận tài liệu và code tương ứng từ nguồn.
- Rà mã UI theo Web Interface Guidelines: giữ `ConfirmDialog` nghỉ học, chuyển popup nhắc/chặn khảo sát sang `ResponsiveDialog`, chỉ hiển thị một dialog giữ focus khi xin dời hạn, bổ sung focus ring/ẩn icon trang trí ở tab Chuyên đề. Giai đoạn local chưa có UI đăng nhập hoặc rehearsal database thật; lượt phát hành bên dưới đã kiểm tra các bước này.

Pnpm global trong môi trường Windows cố tự cài phiên bản từ `packageManager`; hook API gọi pnpm lồng gặp EPERM. Sau khi generate bằng script workspace, typecheck/build API dùng trực tiếp `pnpm --filter api exec tsc --noEmit` / `pnpm --filter api exec nest build`, rồi `node apps/api/scripts/create-prod-entrypoint.mjs`. Không đổi package/lockfile hoặc dùng Prisma global.

## Phát hành theo yêu cầu người dùng

Người dùng đã yêu cầu triển khai lên `math.uniedu.vn` sau khi xem kết quả đồng bộ local. Mốc phát hành gồm merge commit `ce7fca6f` và bổ sung báo cáo `releaseImpact` trong inspector: tên khoá THPT bị bật ghi hình, số task được backfill mốc báo cáo, số URL lớp OJ được chép sang mảng. Mọi truy vấn nằm trong transaction read-only trước backup/rehearsal; không truy vấn cột URL nếu migration tạo cột còn pending. Không nới các chốt mật khẩu, số lượng hay digest tài chính hiện có. Kết quả thực tế được lưu cùng backup và log GitHub Actions.

### Kết quả triển khai

- [Workflow #27, run 49965180853](https://github.com/lightbulb031006/UnicornsEduWeb5./actions/runs/49965180853): cả build API, build Web, mirror nginx và deploy VPS đều thành công. Job deploy kết thúc 10:27:13 ngày 17/12/2026 (giờ Việt Nam).
- Source/image ứng dụng: `65e7f85cf58af1b0301fe62f9db796e08d0d8fc5`. Chỉ instance `math`, compose project `unicornseduweb5`.
- Backup public schema được lưu tại `/root/unicorns-math-predeploy-EVlQHw3r/public.dump`, kèm checksum và báo cáo kiểm tra riêng trên VPS.
- Báo cáo read-only xác nhận ba khoá bị bật ghi hình: `THPT Advanced`, `THPT Basic`, `THPT Luyện Đề`; không có task thoả backfill mốc báo cáo hoặc URL lớp OJ cũ cần chép.
- Chạy thử đủ 12 migration trên PostgreSQL cô lập đạt. Sau đó áp dụng đủ 12 migration production; inspector xác nhận **0 migration chờ**. Số bản ghi cốt lõi, tổng số dư ví và hai digest tài chính/ledger khớp trước/sau production. Không có target sửa dữ liệu Tin bị trùng; lượt này không cần skip migration nào.
- Healthcheck API, Web và nginx đều đạt. Public `/auth/login`, `/api/public/app-config`, `/api/` và `/nginx-health` trả HTTP 200. URL `/api/healthcheck` là healthcheck nội bộ của Web trên cổng 3000, không phải endpoint backend qua nginx.
- App-config public có các cờ mới và vẫn `profile=math`, `scoring=equal_100`, `inClassTest=true`, `essayMaxChars=false`, `compoundQuestions=false`.
- Trang đăng nhập phục vụ 10 tên chunk JavaScript mới so với mốc trước phát hành; 5 asset mới được kiểm tra đều trả HTTP 200. Dashboard admin được tải lại bằng phiên đăng nhập hiện có, hiển thị số liệu bình thường và có mục mới **Yêu cầu dời báo cáo**; không thao tác sửa dữ liệu để kiểm thử.
- Log và đối chiếu chi tiết được lưu local trong `.scratch/math-sync-20261217/deploy*`; không đưa báo cáo tài chính thô vào Git.

### Bổ sung giao diện sau phản hồi người dùng

Ảnh đăng nhập người dùng gửi dùng logo UNI mới của Tin, trong khi Toán vẫn dùng logo theo theme kèm chữ «Unicorns Edu». Hai override có từ fork nằm trong `BrandLogo.tsx` và `BrandLogoLockup.tsx`; vì upstream không sửa chúng trong 37 commit vừa gộp, merge không tự thay thế. Lượt đầu đã giữ nhầm các override này dưới phạm vi bảo toàn thương hiệu Toán, dù `UI-Schema.md` đã mô tả logo UNI mới.

Bản sửa đưa đúng hai component về blob `upstream/main` hiện tại. Trang auth, home, sidebar admin/staff/student nhận giao diện UNI chung; biên lai/email/watermark riêng và cấu hình dữ liệu của Toán được giữ. Kiểm tra so sánh Tin đang chạy: logo đăng nhập từ `sm` cao 112px, tỉ lệ khoảng 1,34:1, không có wordmark riêng; Toán trước sửa cao 84px, logo vuông kèm chữ. Không có migration mới.

Kiểm tra bản sửa local: build production, TypeScript và lint hai component đều đạt. Đã mở trang đăng nhập Tin và bản Toán local ở cùng viewport: cùng ảnh `logo.02siww2-~mq.z.png`, logo 150,11 × 112px, form rộng 382,4px, không có wordmark cũ; ảnh chụp giao diện khớp nhau. Trang đăng nhập và mã ba sidebar khớp upstream; các route dùng chung hai component nên nhận cùng thay đổi.

Bản sửa `553484ce6746c8d570e839449997612e03c96672` đã triển khai thành công lúc 11:36:55 ngày 17/12/2026 (giờ Việt Nam), [workflow #28 / run 49975628656](https://github.com/lightbulb031006/UnicornsEduWeb5./actions/runs/49975628656), cả 4 job đều đạt. Backup mới: `/root/unicorns-math-predeploy-D5xKbiKH/public.dump`; không có migration chờ, counts và digest tài chính trước/sau khớp. Sau deploy đã tải lại **trang đăng nhập Toán production**: logo UNI cao 112px, rộng 150,11px, form 382,4px và không có wordmark cũ, khớp Tin/local ở cùng viewport. Đã kiểm tra ảnh chụp trực tiếp trên domain; log lưu trong `.scratch/math-sync-20261217/logo-deploy.log`.
