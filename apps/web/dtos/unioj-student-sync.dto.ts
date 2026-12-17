/** Lý do UNIOJ không nhận username. */
export type UniojUsernameUnavailableReason = "INVALID_FORMAT" | "TAKEN";

/** `GET /unioj-student-sync/username-check` (instance IT). */
export interface UniojUsernameCheckResult {
  /** `false` = instance không đồng bộ UNIOJ, bỏ qua kết quả. */
  enabled: boolean;
  username: string;
  available: boolean;
  reason: UniojUsernameUnavailableReason | null;
  message: string | null;
}

/** `code` trong body lỗi 503 khi hệ thống UNIOJ sập / LMS không gọi được UNIOJ. */
export const UNIOJ_UNAVAILABLE_ERROR_CODE = "UNIOJ_UNAVAILABLE";

/** `GET /unioj-student-sync/status`. */
export interface UniojStudentSyncStatus {
  /** Instance IT **và** công tắc `UNIOJ_STUDENT_SYNC_ENABLED` bật: tạo được tài khoản OJ. */
  enabled: boolean;
  /** Instance IT: ghép được tài khoản UNIOJ có sẵn. */
  linkAvailable: boolean;
}
