/** `GET /moodle-student-sync/status` (instance IT). */
export interface MoodleStudentSyncStatus {
  /** Instance IT **và** công tắc `MOODLE_STUDENT_SYNC_ENABLED` bật: tạo tài khoản Moodle, Liên kết Moodle. */
  enabled: boolean;
  /** Instance IT (không phụ thuộc công tắc): ghép Tài khoản Moodle có sẵn. */
  linkAvailable: boolean;
}

/** Lý do Moodle không nhận username. */
export type MoodleUsernameUnavailableReason = "INVALID_FORMAT" | "TAKEN";

/** `GET /moodle-student-sync/username-check` — cùng dạng với kiểm tra username UNIOJ. */
export interface MoodleUsernameCheckResult {
  /** `false` = đồng bộ Moodle tắt, bỏ qua kết quả. */
  enabled: boolean;
  username: string;
  available: boolean;
  reason: MoodleUsernameUnavailableReason | null;
  message: string | null;
}

/** `code` trong body lỗi 503 khi LMS không gọi được Moodle THPTQG. */
export const MOODLE_UNAVAILABLE_ERROR_CODE = "MOODLE_UNAVAILABLE";

/** Trạng thái lệnh đồng bộ quyền Moodle mới nhất của học sinh. */
export type MoodleSyncState = "synced" | "pending" | "failed";

/** `moodleSync` trong chi tiết học sinh; `null` = chưa có lệnh nào. */
export interface StudentMoodleSync {
  /** `pending`: lệnh chờ quá 30 phút; `failed`: Moodle từ chối hẳn, không tự gửi lại. */
  state: MoodleSyncState;
  lastError: string | null;
  /** ISO — thời điểm ghi lệnh mới nhất. */
  since: string;
}

/** Ví dụ định dạng Liên kết Moodle (của khoá). */
export const MOODLE_COURSE_URL_EXAMPLE = "https://tinthpt.uniedu.vn/course/view.php?id=2";
/** Kiểm tra sơ bộ phía client; backend kiểm tra chính thức (`id ≥ 2`). */
export const MOODLE_COURSE_URL_PATTERN = /^https?:\/\/[^\s/]+\/course\/view\.php\?id=\d+(?:[&#].*)?$/i;
export const MOODLE_COURSE_URLS_MAX = 20;
