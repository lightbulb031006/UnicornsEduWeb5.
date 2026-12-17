# ADR: Đồng bộ học sinh Moodle THPTQG — outbox, công tắc riêng, gom qua một dispatcher

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Moodle THPTQG (`tinthpt.uniedu.vn/local/unipartner/api.php`) làm API theo đúng hợp đồng partner-students của UNIOJ (envelope, mã lỗi, `event_id`/`occurred_at`), chỉ khác phần ảnh chụp quyền (`course_ids`, `leave_all_courses` thay cho `role_active`, `organization_ids`, `leave_all_organizations`). Đồng bộ UNIOJ đang chạy trên production; mọi chỗ đổi quyền học sinh gọi thẳng `UniojStudentSyncService.enqueueAccessSync`, và một số chỗ (`ClassService`, `CourseService`) `return` sớm khi công tắc UNIOJ tắt.

## Decision

1. Moodle có module riêng `moodle-student-sync`: bảng outbox `moodle_student_sync_events`, client, cron, công tắc `MOODLE_STUDENT_SYNC_ENABLED`, cột `student_info.moodle_username`. Bảng `unioj_student_sync_events` không đổi.
2. Mọi chỗ đổi quyền học sinh gọi `StudentAccessSyncService` (dispatcher): trong cùng transaction, lần lượt ghi lệnh cho UNIOJ và Moodle; mỗi đích tự kiểm tra công tắc và username của mình. Caller không còn kiểm tra công tắc của một đích cụ thể.
3. Hàm thuần dùng chung (ULID, backoff) để ở `src/partner-sync/`; mỗi đích có hàm tính ảnh chụp riêng (`computeUniojAccess`, `computeMoodleAccess`).

## Considered options

- **Một bảng `partner_student_sync_events` có cột `target`:** ít code lặp hơn, nhưng phải migrate bảng UNIOJ đang chạy và sửa luồng gửi UNIOJ; lỗi ở phần dùng chung làm hỏng cả hai đích. Chọn tách để không đụng OJ.
- **Gọi thêm `moodleSync.enqueueAccessSync` cạnh mỗi chỗ gọi UNIOJ:** ít thay đổi nhất, nhưng các chỗ `return` sớm theo công tắc UNIOJ sẽ tắt luôn Moodle, và mỗi điểm đổi quyền mới phải nhớ gọi đủ hai đích.

## Consequences

- Thêm một đối tác thứ ba = thêm một module + một dòng trong dispatcher.
- Luồng tạo/sửa trạng thái gửi lệnh lặp ở hai module (`syncTick`), chấp nhận đổi lấy an toàn cho OJ.
- Thứ tự `occurred_at` của hai đích độc lập: OJ có thể đã nhận trong khi Moodle còn retry, và ngược lại.
