import { toast } from "sonner";
import { MOODLE_UNAVAILABLE_ERROR_CODE } from "@/dtos/moodle-student-sync.dto";

/** Lỗi API do Moodle THPTQG không phản hồi (backend trả `503 { code: MOODLE_UNAVAILABLE }`). */
export function isMoodleUnavailableError(error: unknown): boolean {
  const data = (error as { response?: { data?: { code?: unknown } } })?.response?.data;
  return data?.code === MOODLE_UNAVAILABLE_ERROR_CODE;
}

export const MOODLE_UNAVAILABLE_TITLE = "Hệ thống Moodle đang lỗi";
export const MOODLE_UNAVAILABLE_DESCRIPTION = "Vui lòng báo cáo với kỹ thuật viên.";

/**
 * Toast khi thao tác thất bại vì Moodle sập. Mặc định cho tạo học sinh: học sinh chưa được tạo.
 */
export function toastMoodleUnavailable(outcome = "Chưa tạo được học sinh.") {
  toast.error(MOODLE_UNAVAILABLE_TITLE, {
    description: `${outcome} ${MOODLE_UNAVAILABLE_DESCRIPTION}`,
    duration: 10_000,
  });
}
