# Bổ sung yêu cầu API UNIOJ — Đợt 2: quyền OJ theo giai đoạn học và lớp

- **Gửi**: Đội kỹ thuật UNIOJ
- **Từ**: Đội LMS UniEdu (instance IT)
- **Ngày**: 07/12/2026
- **Nối tiếp**: «Yêu cầu API UNIOJ: Đồng bộ học sinh từ LMS» (21/11/2026). Tài liệu này là **mục 8** của tài liệu đó; các mục 1–7 vẫn giữ nguyên, trừ phần sửa đổi ở 8.5.
- **Trạng thái**: Đề xuất, chờ đội UNIOJ phản hồi. LMS đã code xong phía mình, đang tắt; chỉ bật khi UNIOJ xong 8.2 + 8.3 + 8.4.
- **Kèm sơ đồ**: `unioj-sync-workflow.html` (mở bằng trình duyệt): giai đoạn học → quyền OJ, trình tự gửi lệnh, luật học sinh chính thức.
- **Cơ sở API**: `https://oj.uniedu.vn`

## 8.0 Tóm tắt việc UNIOJ cần làm

| # | Việc | Mức | Mục |
|---|---|---|---|
| 1 | Endpoint mới `PUT /api/partner-students/<external_id>/access/` — đặt role + danh sách lớp OJ theo ảnh chụp | **Chặn bật** | 8.3 |
| 2 | Thêm trường `role_active` vào `POST /api/partner-students/` | **Chặn bật** | 8.2 |
| 3 | Partner thêm / rời học sinh khỏi organization (kể cả private, không cần duyệt) | **Chặn bật** | 8.4 |
| 4 | Thứ tự lệnh + chống trùng cho lệnh mới (như 4.5, 3.4) | Bắt buộc | 8.3 |
| 5 | Lưu danh sách lớp do partner thêm cho từng học sinh | Khuyến nghị | 8.3, 8.4 |
| 6 | Chốt cách xử lý học sinh **chưa có** tài khoản UNIOJ gắn `external_id` | Cần thống nhất | 8.7 |
| 7 | Staging để LMS chạy thử toàn luồng | Tuỳ chọn — **đã có** `https://dev.uniedu.vn` (08/12) | 8.10 |

> **Phản hồi UNIOJ 08/12/2026**: docs API v1.3 (`https://oj.uniedu.vn/api/docs/`) đã có 8.2, 8.3, 8.4 và hướng (A) của 8.7 (`POST …/link/`); không làm hướng (B). Endpoint đã chạy trên production và staging `https://dev.uniedu.vn` (DB riêng: cần key staging, lớp Test có id khác 25). Khác đề xuất: lớp học sinh đã là thành viên **trước** khi LMS đưa vào `organization_ids` được giữ khi LMS bỏ ra; `role_active: false` làm học sinh rời tổ chức chung UniEdu.
>
> **UNIOJ làm rõ lớp Test (08/12/2026)**: lớp Test = lớp OJ id `25` «Test Đầu Vào Miễn Phí» (`/organization/25-testdauvao`), dành cho học sinh làm bài kiểm tra đầu vào miễn phí, chưa đăng ký khoá nên không có role. Lớp này **không** áp cho toàn bộ học sinh: UNIOJ chỉ thêm học sinh nào được LMS gửi `25` trong `organization_ids`. Học sinh đang học: gửi id các lớp OJ thật của em đó (số đứng đầu slug) và `role_active: true`. LMS hiện khớp: chỉ giai đoạn **Học sinh test** mới có `25` (mặc định trong code trên production, `UNIOJ_TEST_ORGANIZATION_URL` ghi đè); lớp PRE gửi id theo link lớp; lớp Basic/Adv/1-1 (chế độ `role`) chỉ gửi `role_active: true`, không gửi id lớp.
>
> **Nghiệm thu API trên staging 08/12/2026** (gọi thẳng API, chưa qua LMS): 10/10 kịch bản 8.8 đạt. Staging không có lớp 25; dùng 22 thay lớp Test, 18 (`prehsg`) và 17 (`prevoi`) cho lớp PRE. Thêm: `role_active: true` tự vào tổ chức chung `5-uniedu`, `false` tự rời; `leave_all_organizations: true` kèm `role_active: true` → `400 INVALID_FIELD`; `POST` gửi lại đặt role theo `role_active` (không theo mốc `occurred_at`); `link` trả đúng `200`/`404 USER_NOT_FOUND`/`409 EXTERNAL_ID_LINKED`/`409 USERNAME_LINKED`. Chưa thử: lớp private. Tài khoản thử còn trên staging: `lmsprobe.e28cfd0b07`, `lmsprobe.489606f6fd` (không role, không lớp).
>
> **Giữ lớp có sẵn — nghiệm thu staging 10/12/2026** (gọi thẳng API): tài khoản tự vào lớp 22 lúc đăng ký → `link` → `access true,[17]` → `[5,17,22]` → `access true,[]` → `[5,22]` (rời 17, **giữ 22**) → `access false,[]` → `[22]` → `access true,[22]` rồi `true,[]` → vẫn `[5,22]` (lớp đã ở sẵn trước khi LMS gửi thì UNIOJ không coi là lớp LMS thêm, không rút) → `leave_all` → `[]`. Kết luận: `sync_access` thường **không bao giờ rút lớp không do LMS thêm** (vd lớp BASIC / ADVANCED vận hành tự xếp trên OJ); chỉ `leave_all_organizations: true` (Nghỉ học / Xoá hồ sơ) mới rời mọi lớp. Ghép hàng loạt tài khoản có sẵn vì vậy chỉ đè **role**, không đè lớp.

> **Chạy thử toàn luồng LMS → staging 08/12/2026** (LMS local, `UNIOJ_BASE_URL=https://dev.uniedu.vn`, bật đồng bộ, lớp Test = `22-ttud`; thao tác bằng giao diện admin, cron `EVERY_MINUTE` gửi outbox): 7/7 bước đạt, 10 lệnh outbox đều `done` ở lần gửi đầu, 0 lỗi, log không chứa mật khẩu. Trạng thái trên staging đọc bằng `GET …/partner-students/<id>/` và trang hồ sơ `/user/<username>`.
>
> | # | Thao tác trên LMS | Ảnh chụp gửi đi | Trên staging |
> |---|---|---|---|
> | 0 | Tạo user Học sinh (username-check «dùng được») | `POST` tạo tài khoản `role_active:false`; access `false, []` | có tài khoản, không role, không lớp |
> | 1 | Giai đoạn → Học sinh test | `false, [22]` | vào `22-ttud` |
> | 2 | Giai đoạn → Học thử | `true, []` | có role, rời 22, tự vào `5-uniedu` |
> | 3 | Lớp TEST đặt «Lớp trên OJ» `18-prehsg`, xếp học sinh vào; rồi → Học chính thức | `true, [18]` → `false, [18]` | 18 + 5 → chỉ còn 18 |
> | 4 | Thêm lớp role (ADVANCED 13) | `true, [18]` | 18 + 5 |
> | 5 | Đổi link lớp TEST → `17-prevoi` | `true, [17]` | rời 18, vào 17 |
> | 6 | Tắt Liên kết OJ của khoá Basic (rồi bật lại) | `true, []` → `true, [17]` | rời 17, còn role nhờ lớp role → vào lại 17 |
> | 7 | Trạng thái → Nghỉ học (gỡ khỏi mọi lớp) | `false, [], leave_all` | không role, không lớp |
>
> Key hiện tại của LMS dùng được trên staging (không cần key staging riêng). Tài khoản thử còn trên staging: `qa.stg.e2e0812` (`UNIST-801ea171b6`, đã nghỉ học: không role, không lớp). DB local: học sinh này ở trạng thái nghỉ học; lớp TEST đã trả về mode `role`, khoá Basic đã bật lại.

> **Chạy lại toàn luồng 09/12/2026** (cùng cấu hình; gọi API LMS bằng script thay vì click, có thêm luồng CSKH và các fix 08/12): **14/14 bước đạt**, mọi lệnh outbox `done` ở lần gửi đầu (1 lệnh bị lệnh mới hơn thay thế, đúng thiết kế), log API không chứa mật khẩu rõ. Tổ chức trên staging đọc từ trang hồ sơ `/user/<username>` (`GET …/partner-students/<id>/` không trả org).
>
> | # | Thao tác trên LMS | Ảnh chụp gửi đi | Org trên staging |
> |---|---|---|---|
> | 0 | username-check: tên mới → dùng được; `qa.stg.e2e0812` → đã có | — | — |
> | 1 | Tạo học sinh giai đoạn Học sinh test | `false, [22]` | [22] |
> | 2 | → Học thử | `true, []` | [5] |
> | 3 | **CSKH** chốt lớp học thử = lớp PRE (`18-prehsg`) | `false, [18]` | [18] — học thử lớp PRE không role |
> | 4 | **CSKH** đổi sang lớp role | `true, []` | [5] |
> | 5 | → Học chính thức, lớp PRE + lớp role | `true, [18]` | [18, 5] |
> | 6 | Chỉ còn lớp PRE | `false, [18]` | [18] |
> | 7 | Đổi link lớp PRE → `17-prevoi` | `false, [17]` | [17] |
> | 8 | Tắt / bật lại Liên kết OJ của khoá | `false, []` → `false, [17]` | [] → [17] |
> | 9 | `class_ids: []` (fix 08/12: vẫn xếp hàng đồng bộ) | `false, []` | [] |
> | 10 | → Nghỉ học | `false, [], leave_all` | [] |
> | 11 | → Đang học lại (lớp đã bị gỡ) | `false, []` | [] |
> | 12 | Xoá học sinh | `false, [], leave_all` | — |
>
> Tài khoản thử: `qa.stg.e2e702040` (`UNIST-64b51825bd`, đã xoá phía LMS, trên staging không role, không lớp). Không kiểm được trên staging: org Test mặc định `25-testdauvao` (áp cho mọi base URL trừ staging, kể cả IP nội bộ prod `http://192.168.160.51`; có unit test).

> **Chạy lại toàn luồng 13/12/2026** (nhánh Moodle THPTQG: tạo OJ thành tuỳ chọn, endpoint tạo tài khoản sau; LMS local → `https://dev.uniedu.vn`, công tắc bật, Moodle tắt; gọi API bằng script): **đạt toàn bộ**, mọi lệnh outbox `done` ở lần gửi đầu (lệnh trung gian bị thay thế đúng thiết kế), log API không chứa mật khẩu.
>
> | # | Thao tác trên LMS | Kết quả / ảnh chụp gửi đi | Org trên staging |
> |---|---|---|---|
> | 0 | `GET /unioj-student-sync/status`; username-check tên mới / `qa.stg.e2e0812` | `{enabled:true, linkAvailable:true}`; dùng được / đã có | — |
> | 1 | Tạo học sinh **không** chọn OJ | không `unioj_username`, không lệnh, staging `404` | — |
> | 2 | Tạo học sinh chọn OJ, giai đoạn test | tạo `role_active:false` → `false, [22]` | [22] |
> | 3 | → Học thử | `true, []` | [5] |
> | 4 | → Chính thức + lớp PRE-HSG | `false, [18]` | [18] |
> | 5 | Thêm lớp role | `true, [18]` | [18, 5] |
> | 6 | Chỉ còn Combo PRE | `false, [17, 18]` | [17, 18] |
> | 7 | → Nghỉ học / → Đang học lại | `false, [], leave_all` / `true, []` | [] / [5] |
> | 8 | `POST /student/:id/unioj-account` cho học sinh bước 1; gọi lại | `201` + `true, []`; lần 2 `409` | [5] |
> | 9 | Tạo học sinh với username đã có trên OJ | `400`, không tạo tài khoản LMS | — |
> | 10 | `PUT /student/:id/unioj-link` sang tài khoản đã gắn học sinh khác | `409` (nhánh đổi thành công không đổi code, đã nghiệm thu 10/12) | — |
> | 11 | **CSKH** tạo học sinh chọn OJ (học thử) | CSKH tự thành người chăm sóc; `true, []` | [5] |
> | 12 | Admin tạo lại cùng email đang chờ xác thực, chọn OJ, handle khác | `409` (fix 13/12), tài khoản OJ giữ nguyên username | — |
> | 13 | Tạo học sinh chính thức có lớp PRE-VOI ngay lúc tạo | `false, [17]` | [17] |
> | 14 | Xoá học sinh (4 em) | `false, [], leave_all` | [] |
> | 15 | Công tắc tắt (env gốc) | status `{enabled:false, linkAvailable:true}`; tạo kèm OJ → `400` | — |
>
> Tài khoản thử còn trên staging (đã xoá phía LMS, không role, không lớp): `lmse2e1312a`, `lmse2e1312b`, `lmse2e1312d`, `lmse2e1312f`.

## 8.1 Quy trình nghiệp vụ (đã chốt với vận hành)

LMS thêm **giai đoạn học** cho học sinh (`test` / `trial` / `official`) và **cách liên kết OJ** cho từng lớp. Kết quả mong muốn trên UNIOJ:

| Bước trên LMS | Kết quả trên UNIOJ |
|---|---|
| Tạo tài khoản, giai đoạn **Học sinh test** | Tạo tài khoản, **không** role unistudent, vào lớp Test (`https://oj.uniedu.vn/organization/25-testdauvao`) |
| Chuyển sang **Học thử** | Có role unistudent, rời lớp Test. **Riêng học thử chỉ ở lớp PRE** (chốt 08/12/2026): không role, chỉ vào lớp OJ của lớp PRE — giống hệt lúc lên chính thức, để đóng tiền xong không bị mất role. Học thử chưa xếp lớp hoặc có lớp basic/adv/1-1 vẫn có role |
| **Học chính thức** + lớp basic / adv / 1-1 | Có role unistudent, không vào lớp OJ nào, rời lớp Test |
| **Học chính thức**, chưa xếp lớp nào (10/12/2026) | Có role unistudent, rời lớp Test — «lên chính thức là có role», không phụ thuộc thứ tự đổi giai đoạn / xếp lớp |
| **Học chính thức** + lớp PRE-HSG / PRE-VOI / Combo PRE | **Không** role, vào đúng lớp OJ của lớp đó (link dán trên LMS, đổi được), rời lớp Test |
| **Học chính thức** + lớp thuộc khoá **tắt Liên kết OJ** (THPTQG) | Lớp đó không cho quyền gì. Học sinh học thêm lớp khác thì vẫn có quyền theo lớp kia |
| **Nghỉ học** hoặc xoá hồ sơ (mọi giai đoạn) | Gỡ role, rời lớp Test và **mọi** lớp trên OJ. Tài khoản giữ nguyên |

**Vận hành học thử (chốt 10/12/2026 với vận hành):** chỉ lớp Basic / Advanced / 1-1 có học thử (1-1 học thử miễn phí). Học thử **không xếp lớp trên LMS** (xếp lớp là tính học phí, học sinh có thể không học tiếp): CSKH chỉ đổi **Giai đoạn học** sang *Học thử* trong «Chỉnh sửa hồ sơ» → có role (gia sư cho làm bài ngoài link test). Lên chính thức: Trưởng phòng / Admin xếp lớp, sửa điểm danh để tính học phí, đổi giai đoạn *Chính thức*. Nút «Chốt lớp học thử» (08/12) đã bỏ cùng endpoint `GET /student/trial-class-options`, `PATCH /student/:id/trial-class`. Luật «học thử chỉ lớp PRE → không role» vẫn giữ trong code làm lưới an toàn (thực tế không xảy ra).

Học sinh chính thức học nhiều lớp: có role nếu **ít nhất một** lớp kiểu role; danh sách lớp OJ là **hợp** các link của các lớp kiểu organization. Ví dụ PRE-HSG + THPTQG → không role, chỉ lớp OJ của PRE-HSG; thêm lớp basic → có thêm role.

**Combo PRE (09/12/2026):** một lớp LMS kiểu organization lưu được **nhiều** link lớp OJ (tối đa 10), vd lớp Combo PRE = PRE-HSG (`/organization/18-prehsg`) + PRE-VOI (`/organization/17-prevoi`). Học sinh của lớp được gửi `organization_ids: [17, 18]`. Không cần đổi gì phía UNIOJ: payload vẫn là danh sách id.

LMS là nguồn gốc. Lớp Test lấy từ cấu hình phía LMS; lớp PRE lấy từ link lưu trên từng lớp LMS. Không cố định id lớp nào trong code. UNIOJ không cần biết giai đoạn hay lớp LMS — chỉ cần làm theo ảnh chụp ở 8.3.

## 8.2 Thay đổi endpoint tạo tài khoản (4.2)

Thêm trường vào request:

| Trường | Bắt buộc | Mô tả |
|---|---|---|
| `role_active` | Không | Boolean. `true` = gán role unistudent như hiện tại, `false` = tạo tài khoản **chưa có** role. Không gửi → `true` (tương thích ngược) |

Từ đợt 2 LMS **luôn gửi `"role_active": false`**. Quyền thật (role + lớp) đến ngay sau đó bằng lệnh `access` (8.3), trong vòng khoảng một phút.

Hành vi cần đổi ở 4.2:

- Nhánh 1 (tạo mới): gán role **theo `role_active`**, thay vì luôn gán.
- Nhánh 2 (đã có `external_id`, LMS gửi lại): cũng đặt role theo `role_active`, thay vì «bảo đảm có role học sinh».
- Response `data.role_active` phản ánh đúng giá trị đã áp.

## 8.3 Endpoint mới: đặt quyền học sinh

```
PUT /api/partner-students/<external_id>/access/
```

Xác thực, định dạng, mã lỗi chung như mục 3. Kiểu gọi: nền, có retry (như lệnh 3, 4), timeout 15 giây.

**Request body** — ảnh chụp **toàn bộ** quyền mong muốn, không phải thay đổi tương đối:

```json
{
  "reason": "access_changed",
  "event_id": "01JEXAMPLE0000000000000000",
  "occurred_at": "2026-12-07T08:15:30Z",
  "role_active": false,
  "organization_ids": [25],
  "leave_all_organizations": false
}
```

| Trường | Bắt buộc | Mô tả |
|---|---|---|
| `reason` | Có | `access_changed` \| `student_inactive` \| `student_reactivated` \| `student_deleted`. Chỉ để lưu vết, **không** đổi hành vi |
| `event_id` | Có | ULID, giữ nguyên qua mọi lần retry (chống trùng như 3.4) |
| `occurred_at` | Có | Thời điểm đổi trên LMS (ISO 8601, UTC) |
| `role_active` | Có | `true` = có role unistudent, `false` = không |
| `organization_ids` | Có | Id lớp OJ (organization pk, số đứng đầu slug: `/organization/25-testdauvao` → `25`) học sinh **phải** là thành viên. Sắp tăng dần, không trùng. Có thể rỗng |
| `leave_all_organizations` | Có | `true` khi nghỉ học / xoá hồ sơ: rời **mọi** lớp, kể cả lớp học sinh tự tham gia. Khi `true` thì luôn đi kèm `role_active: false`, `organization_ids: []` |

**Hành vi:**

1. **Thứ tự** (như 4.5, dùng chung mốc `occurred_at` với lệnh 3, 4): lệnh có `occurred_at` cũ hơn lệnh gần nhất đã áp → bỏ qua, trả `200` kèm trạng thái hiện tại và `"ignored": true`. `event_id` đã xử lý → bỏ qua, trả `200`.
2. Đặt role theo `role_active`.
3. Thêm học sinh vào các lớp trong `organization_ids` còn thiếu — partner thêm thẳng, không cần học sinh xin tham gia, kể cả lớp private (xem 8.4).
4. Rời các lớp mà **LMS đã thêm trước đó** nhưng không còn trong `organization_ids`. Lớp học sinh tự tham gia (không do LMS thêm) giữ nguyên, trừ khi `leave_all_organizations = true`.
   - Cách đơn giản: lưu danh sách lớp do partner thêm cho mỗi học sinh.
   - Nếu không làm được: chấp nhận rời mọi lớp không có trong `organization_ids`, nhưng báo lại để LMS báo trước cho vận hành.
5. Áp cả lệnh trong **một transaction**: hoặc đủ role + lớp, hoặc không đổi gì (để LMS retry an toàn).
6. Không đổi username, mật khẩu, lịch sử nộp bài, tiến độ, báo cáo.

**Lỗi:**

| HTTP | `code` | Khi nào | LMS xử lý |
|---|---|---|---|
| `400` | `INVALID_FIELD` (`field: "organization_ids"`) | Id lớp không tồn tại | `failed`, không retry, admin LMS sửa link lớp |
| `400` | `INVALID_FIELD` | Body sai kiểu | `failed`, không retry |
| `404` | `STUDENT_NOT_FOUND` | Không có tài khoản mang `external_id` | `failed`, không retry |
| `401` / `403` | — | Sai key / key thiếu quyền `Manage partner students` | `failed`, cảnh báo admin |
| `429` / `5xx` / timeout | — | Tạm thời | Retry nền, tôn trọng `Retry-After` |

**Response `200`:**

```json
{
  "data": {
    "external_id": "UNIST-3fa9c01b7e",
    "role_active": false,
    "organization_ids": [25],
    "ignored": false
  }
}
```

`organization_ids` trong response = các lớp **do LMS quản** mà học sinh đang ở sau khi áp (không cần liệt kê lớp tự tham gia). Khi `ignored: true`, trả trạng thái hiện tại.

Lệnh idempotent: gửi lại cùng ảnh chụp không đổi gì.

## 8.4 Thêm / rời organization cho partner

Bước 3–4 ở 8.3 cần UNIOJ cho phép partner (key có quyền `Manage partner students`) thêm và rời thành viên organization **mà không qua luồng xin tham gia / duyệt**, kể cả organization private. Áp cho:

- Lớp Test (id `25`, `testdauvao`) — học sinh test phải vào được ngay sau khi tạo tài khoản.
- Các lớp OJ của lớp PRE (link do vận hành dán trên LMS, có thể thêm lớp mới bất kỳ lúc nào).

LMS không cần endpoint riêng cho việc này; chỉ cần `PUT access` làm được. Nếu UNIOJ muốn giới hạn partner chỉ được quản một danh sách organization cho phép, báo lại để vận hành đăng ký trước khi dán link.

## 8.5 Sửa đổi các mục của tài liệu 21/11

| Mục cũ | Nội dung cũ | Nay |
|---|---|---|
| 1. Bối cảnh | «Roster lớp **không** đồng bộ ở đợt này» | Đồng bộ **lớp Test** và **lớp OJ của lớp PRE** qua 8.3. Lớp basic / adv / 1-1 vẫn chỉ là role, không có lớp OJ |
| 2. Bảng endpoint | 5 endpoint | Thêm #6 `PUT .../access/` (nền, có retry) |
| 4.2 Tạo tài khoản | Luôn gán role học sinh | Gán theo `role_active` (8.2) |
| 4.3, 4.4 Gỡ / bật role | LMS gọi khi nghỉ / học lại / xoá hồ sơ | Sau khi bật đợt 2, LMS **không gọi nữa** — nghỉ / học lại / xoá hồ sơ đi qua `PUT access`. UNIOJ cứ giữ hai endpoint này, không cần xoá |
| 4.5 Thứ tự lệnh | Áp cho 4.3, 4.4 | Áp thêm cho 8.3, dùng **chung** mốc `occurred_at` |
| 6. Ngoài phạm vi | Đồng bộ roster lớp | Đã vào phạm vi một phần (dòng mục 1 ở trên). Đồng bộ mật khẩu / tên đăng nhập và chiều ngược lại vẫn ngoài phạm vi |

## 8.6 Cách LMS gửi lệnh

- **Khi nào LMS gửi `PUT access`**: tạo tài khoản (ngay sau `POST`), đổi giai đoạn học, cho nghỉ / học lại / xoá hồ sơ, xếp hoặc bỏ học sinh khỏi lớp, kết thúc lớp, đổi cách liên kết OJ hoặc link lớp OJ của lớp, đổi khoá của lớp, bật / tắt Liên kết OJ của khoá. Một thao tác trên lớp có thể sinh lệnh cho cả lớp (vd đổi link lớp PRE → mọi học sinh chính thức của lớp).
- **Mỗi học sinh chỉ một lệnh chờ**: lệnh mới thay lệnh chưa gửi. UNIOJ luôn nhận ảnh chụp mới nhất, không nhận chuỗi thay đổi trung gian.
- **Nhịp**: hàng đợi nền, mỗi phút một lượt, tối đa 50 lệnh / lượt, gửi tuần tự.
- **Retry**: `429` / `5xx` / timeout / lỗi mạng → gửi lại sau 1, 2, 4… phút (trần 60 phút), ưu tiên `Retry-After`. `400` / `404` / 4xx khác → dừng, đánh dấu lỗi cho admin LMS. `ignored: true` tính là đã nhận.
- Chỉ gửi cho học sinh **đã có** tài khoản UNIOJ do LMS tạo (có `external_id` trên UNIOJ). Xem 8.7.

## 8.7 Học sinh chưa có tài khoản UNIOJ gắn `external_id`

LMS chỉ quản được quyền của học sinh mà UNIOJ biết `external_id`. Hiện có ba nhóm **chưa** có:

1. Học sinh tạo trên LMS **trước 26/11/2026** (trước khi tích hợp).
2. Học sinh tạo **từ 30/11/2026** đến lúc bật lại (đồng bộ đang ngắt tạm, LMS không gọi `POST`).
3. Hồ sơ tạo bằng cách gắn vào user có sẵn hoặc đổi role user sang học sinh (LMS không có mật khẩu rõ để gửi).

Nhiều học sinh nhóm 1 đã tự có tài khoản trên UNIOJ (không có `external_id`). Nếu không xử lý, sau khi bật đợt 2 các học sinh này **không** được LMS thêm vào lớp Test / lớp PRE hay gỡ quyền khi nghỉ — vận hành vẫn phải làm tay.

LMS đề xuất hai hướng, cần UNIOJ chọn (câu hỏi 5 ở 8.9):

- **(A) Ghép tài khoản có sẵn**: endpoint mới, ví dụ `POST /api/partner-students/<external_id>/link/` body `{ "username": "..." }`, gắn `external_id` vào tài khoản UNIOJ đang có (không đổi mật khẩu, không đổi lịch sử). `404` nếu không có username, `409` nếu username đã gắn `external_id` khác hoặc `external_id` đã gắn tài khoản khác. LMS sẽ thêm ô nhập username OJ trên hồ sơ học sinh để vận hành ghép.
- **(B) Tạo tài khoản mới không cần mật khẩu từ LMS**: `POST /api/partner-students/` cho phép bỏ `password`; UNIOJ sinh mật khẩu tạm hoặc gửi link đặt mật khẩu qua email. Phù hợp nhóm 2, 3.

UNIOJ chọn (A) (08/12, docs API v1.3 mục VI.3); không làm (B).

**LMS đã làm (A) (10/12/2026):** hồ sơ học sinh chưa có `uniojUsername` (instance IT) có nút **Ghép tài khoản UNIOJ** → nhập tên đăng nhập OJ → xác nhận → `POST /student/:id/unioj-link` body `{ "username" }`. Backend:

1. Chặn trên LMS: hồ sơ đã có tài khoản UNIOJ → `409`; username (không phân biệt hoa thường) đã gắn học sinh khác trên LMS → `409` nêu tên học sinh đó.
2. Gọi UNIOJ `POST /api/partner-students/<mã hồ sơ>/link/` body `{ username, full_name }`. Map lỗi: `404 USER_NOT_FOUND` → `400` «Không có tài khoản UNIOJ tên …»; `409 USERNAME_LINKED` / `EXTERNAL_ID_LINKED` → `409`; `409 ACCOUNT_NOT_ALLOWED` → `400`; 5xx / mạng / sai key → `503 UNIOJ_UNAVAILABLE`.
3. Thành công (`201 created: true` hoặc `200 created: false`) → lưu `student_info.unioj_username` = username UNIOJ trả về, ghi lệnh `sync_access` (chỉ khi công tắc bật), action history «Ghép tài khoản UNIOJ có sẵn». UNIOJ đã gắn mà LMS ghi lỗi thì bấm lại an toàn (UNIOJ trả `200 created: false`).

Ghép **không** phụ thuộc công tắc `UNIOJ_STUDENT_SYNC_ENABLED` (chỉ cần instance IT + `UNIOJ_API_KEY`): lệnh `link` không đổi role / lớp / mật khẩu, nên vận hành ghép dần các học sinh nhóm 1 trước khi bật đồng bộ. Khi công tắc tắt, quyền OJ của em chưa đổi; bật công tắc xong cần gửi bù `sync_access` cho các học sinh đã ghép (chưa làm, xem 8.10). Không có thao tác gỡ ghép riêng (UNIOJ không có endpoint); muốn đổi tài khoản thì dùng 8.7a. Ghép hàng loạt theo luật tên đăng nhập = handle LMS: 8.7b.

Nghiệm thu trên staging `https://dev.uniedu.vn` 10/12 (gọi `linkExistingAccount` của LMS): cùng cặp đã gắn → `created: false`; `EXTERNAL_ID_LINKED` → `409`; `USERNAME_LINKED` → `409`; username không tồn tại → `400`. Chưa thử `201 created: true` (staging chưa có tài khoản tự tạo chưa gắn) và `ACCOUNT_NOT_ALLOWED`.

### 8.7a Đổi tài khoản UNIOJ đã ghép (LMS, 10/12/2026)

Tình huống thật (10/12, prod IT): bật đồng bộ xong, LMS tạo học sinh mới kèm tài khoản OJ mới (username = handle LMS) trong khi em đã có tài khoản OJ riêng (đang giữ role unistudent). Hồ sơ gắn nhầm tài khoản trùng; tài khoản thật của em không được LMS quản (nghỉ học vẫn còn role).

UNIOJ **không** có endpoint gỡ / gắn lại: `external_id` đã gắn thì `link` trả `409 EXTERNAL_ID_LINKED`. Vì vậy LMS đổi phía mình — hồ sơ dùng một `external_id` khác cho tài khoản mới (`student_info.unioj_external_id`, `null` = mã hồ sơ):

1. Hồ sơ đã có `uniojUsername` → nút **Đổi tài khoản UNIOJ** cạnh badge «UNIOJ: …» → nhập tên đăng nhập OJ mới → xác nhận → `PUT /student/:id/unioj-link` body `{ "username" }` (Admin, Trưởng phòng Sale & CSKH, CSKH của học sinh; chỉ IT).
2. Chặn trên LMS: hồ sơ chưa ghép → `400` (dùng «Ghép»); trùng tài khoản đang dùng (không phân biệt hoa thường) → `400`; username đã gắn học sinh khác trên LMS → `409`.
3. Mã ứng viên, theo thứ tự, bỏ mã đang dùng: **mã hồ sơ** (đổi về tài khoản ban đầu → UNIOJ trả `200 created: false`), rồi **mã sinh tất định** `UNIST-` + 10 hex đầu `sha256("<mã hồ sơ>:<username thường>")` (bỏ nếu trùng mã hồ sơ / `unioj_external_id` của học sinh khác). Gọi `POST /api/partner-students/<mã>/link/`; mã nào `409 EXTERNAL_ID_LINKED` thì thử mã sau; lỗi khác map như 8.7. Tất định → bấm lại sau lỗi mạng gặp đúng cặp đã gắn (`200`), không sinh mã rác.
4. UNIOJ gắn xong → một transaction LMS: lưu `unioj_username` + `unioj_external_id` (khoá lạc quan theo giá trị cũ, lệch → `409`), ghi `sync_access` cho **mã cũ** `{ role_active: false, organization_ids: [], leave_all_organizations: false }` — gỡ role unistudent + rời các lớp OJ do LMS thêm, **giữ** lớp em tự vào (không `leave_all`); ghi `sync_access` cho mã mới theo trạng thái hiện tại; action history «Đổi tài khoản UNIOJ đã ghép». Hai lệnh chỉ ghi khi công tắc bật (`accessSyncQueued`); công tắc tắt → tài khoản cũ giữ nguyên quyền, vận hành tự gỡ trên OJ.
5. Sau đó LMS không gửi gì tới mã cũ. Tài khoản cũ vẫn tồn tại trên OJ (không xoá được qua API).

> **Nghiệm thu staging 10/12/2026** (LMS local → `https://dev.uniedu.vn`, công tắc bật): 16/16. Học sinh chính thức có lớp PRE (18) ở tài khoản A → đổi sang B (`created: true`, mã dẫn xuất mới): A `false`/`[]`, B `true`/`[18]` → đổi về A (`created: false`, mã = mã hồ sơ): B thu hồi, A khôi phục → đổi sang B lần 2 (`created: false`, cùng mã dẫn xuất) → Nghỉ học / Xoá hồ sơ đi đúng mã của B. Lỗi: trùng tài khoản (khác hoa thường) `400`, username đã gắn `external_id` khác `409`, username không có trên OJ `400`, sai định dạng `400`. Mỗi lần đổi có một dòng lịch sử «Đổi tài khoản UNIOJ đã ghép».

### 8.7b Ghép hàng loạt theo luật tên đăng nhập (LMS, 10/12/2026)

Luật vận hành: tài khoản OJ của học sinh có username = account handle LMS (vd `BaoPCGHT2012`). Nhiều em nhóm 1 (8.7) đã có tài khoản OJ đúng tên đó nhưng chưa gắn `external_id`. Thay vì ghép tay từng hồ sơ, admin gọi `POST /student/unioj-link/backfill` (chỉ admin, chỉ IT, không phụ thuộc công tắc):

1. **Chạy thử** `{ "dryRun": true }` (có thể kèm `studentIds`): lọc học sinh **đang học** (`status = active`), chưa có `uniojUsername`, đã có tài khoản LMS. Mỗi em một dòng: `link` hoặc `skip` với `skipReason` — `INVALID_HANDLE` (handle sai luật username UNIOJ, vd email), `HANDLE_LINKED_IN_LMS` (username đã gắn hồ sơ khác), `NO_OJ_ACCOUNT` (UNIOJ `check-username` không trả `TAKEN`). Dòng `link` kèm `access` = ảnh chụp quyền LMS sẽ gửi sau khi ghép. Không ghi gì (UNIOJ chỉ bị hỏi `check-username`, 4 lệnh song song).
2. **Chạy thật** `{ "dryRun": false, "studentIds": [...] }` (bắt buộc, ≤ 30 em mỗi lượt): với từng em gọi tuần tự đúng luồng 8.7 (`linkUniojAccount`: chặn trên LMS, `link` UNIOJ, lưu username, `sync_access` khi công tắc bật, action history «Ghép tài khoản UNIOJ có sẵn»), nghỉ 400 ms giữa hai em. Em không còn đủ điều kiện → `skip NOT_ELIGIBLE`; lỗi từng em (vd `400` không có tài khoản OJ) → `failed` kèm `error { status, message }`, không dừng cả lượt. Kết quả `{ dryRun, accessSyncEnabled, summary { link, skip, linked, failed }, rows }`.

Cố ý **không**: tạo tài khoản UNIOJ (cần mật khẩu rõ, LMS chỉ giữ hash — em `NO_OJ_ACCOUNT` vận hành xử lý riêng); đụng học sinh nghỉ học (ảnh chụp của các em là `leave_all_organizations: true`, sẽ xoá mọi lớp OJ, kể cả lớp BASIC / ADVANCED em đang ở). Với em đang học, `sync_access` chỉ bật/tắt role và thêm/bớt lớp OJ do LMS quản; lớp có sẵn trên OJ giữ nguyên (nghiệm thu ở đầu tài liệu).

> **Nghiệm thu staging 10/12/2026** (LMS local → `https://dev.uniedu.vn`, công tắc bật): chạy thử toàn bộ 175 em đang học chưa nối → 125 `link`, 47 `NO_OJ_ACCOUNT`, 3 `INVALID_HANDLE` (4,4 s). Chạy thật lô 9 id: 6 `linked` (2 em có lớp OJ riêng `[5,9]`, `[5,17,18,22]` → giữ nguyên; 2 em chưa có role → có role + org 5; 2 em có role không lớp → không đổi), 1 `failed 400` (không có tài khoản OJ), 1 `INVALID_HANDLE`, 1 em nghỉ học `NOT_ELIGIBLE`. 6 lệnh `sync_access` `done`, 6 dòng lịch sử. Chạy lại cùng lô → 6 em đã nối thành `NOT_ELIGIBLE` (không gọi OJ lần hai). Thiếu `studentIds` / 31 id → `400`.

## 8.8 Kịch bản nghiệm thu

UNIOJ kiểm tra bằng các ảnh chụp dưới đây (thứ tự trên cùng một học sinh, `occurred_at` tăng dần), sau mỗi bước so trạng thái thật trên OJ:

| # | Tình huống LMS | `role_active` | `organization_ids` | `leave_all_organizations` | Trên UNIOJ phải thấy |
|---|---|---|---|---|---|
| 1 | Tạo tài khoản (`POST`, `role_active: false`) | — | — | — | Có tài khoản, không role, không lớp |
| 2 | Học sinh test | `false` | `[25]` | `false` | Không role, là thành viên lớp 25 |
| 3 | Sang học thử | `true` | `[]` | `false` | Có role, đã rời lớp 25 |
| 4 | Chính thức, lớp PRE (id 31) | `false` | `[31]` | `false` | Không role, ở lớp 31 |
| 5 | Thêm lớp basic | `true` | `[31]` | `false` | Có role, vẫn ở lớp 31 |
| 6 | Đổi link lớp PRE sang id 32 | `true` | `[32]` | `false` | Rời 31, vào 32 |
| 7 | Nghỉ học | `false` | `[]` | `true` | Không role, không còn lớp nào (kể cả lớp tự tham gia) |
| 8 | Gửi lại lệnh bước 6 (cùng `event_id`) | — | — | — | `200`, không đổi gì |
| 9 | Lệnh có `occurred_at` cũ hơn bước 7 | `true` | `[32]` | `false` | `200` + `ignored: true`, không đổi gì |
| 10 | `organization_ids: [999999]` (không tồn tại) | `true` | `[999999]` | `false` | `400 INVALID_FIELD`, không đổi gì |

Thêm: học sinh tự tham gia một lớp khác (không do LMS thêm) trước bước 3 → sau bước 3–6 vẫn còn lớp đó (nếu UNIOJ làm 8.3 bước 4 theo cách lưu danh sách), mất ở bước 7.

## 8.9 Câu hỏi cho đội UNIOJ

1. Partner thêm / rời organization (8.4) đã làm được chưa? Nếu chưa, khi nào có?
2. Bước rời lớp (8.3 bước 4) có phân biệt được lớp do partner thêm và lớp học sinh tự tham gia không?
3. Lớp Test là organization private — partner thêm thẳng được, hay học sinh vẫn phải được duyệt?
4. Học sinh **không** có role unistudent (học sinh test, học sinh lớp PRE) vẫn xem đề và nộp bài trong lớp OJ được chứ? Nếu không, quy trình 8.1 cần sửa.
5. Học sinh chưa có tài khoản gắn `external_id` (8.7): chọn hướng (A) ghép, (B) tạo không mật khẩu, hay cả hai?
6. Ngày dự kiến UNIOJ xong 8.2 + 8.3 + 8.4?

## 8.10 Kế hoạch bật

1. UNIOJ báo xong 8.2 + 8.3 + 8.4 và trả lời 8.9 (lý tưởng là trên staging trước; nếu có staging, gửi base URL + key thử). *Đã xong 08/12; staging `https://dev.uniedu.vn` (key hiện tại của LMS dùng được).*
2. Hai bên chạy kịch bản 8.8 (staging, hoặc một học sinh thử trên production). *Đã xong 08/12 trên staging: API 10/10, toàn luồng LMS 7/7 (xem 8.0).*
3. LMS cấu hình lớp Test và bật đồng bộ.
4. LMS gửi lại ảnh chụp quyền hiện tại cho mọi học sinh đã có tài khoản UNIOJ (một lượt, tối đa 50 lệnh / phút) — UNIOJ sẽ thấy một loạt `PUT access` trong lúc này. Vì mỗi lệnh là ảnh chụp đầy đủ, lượt này bù luôn các thay đổi trong thời gian ngắt tạm.
5. Sau khi chốt 8.7, xử lý các học sinh chưa có tài khoản gắn `external_id`.
