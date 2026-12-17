import type {
  MoodleStudentSyncStatus,
  MoodleUsernameCheckResult,
} from "@/dtos/moodle-student-sync.dto";
import { api } from "../client";

/** Đồng bộ Moodle THPTQG có bật không (`enabled`) và có ghép tài khoản được không (`linkAvailable`). */
export async function getMoodleStudentSyncStatus(): Promise<MoodleStudentSyncStatus> {
  const response = await api.get<MoodleStudentSyncStatus>("/moodle-student-sync/status");
  return response.data;
}

/** Kiểm tra tên đăng nhập dùng được cho Tài khoản Moodle (không giữ chỗ). */
export async function checkMoodleUsername(
  username: string,
): Promise<MoodleUsernameCheckResult> {
  const response = await api.get<MoodleUsernameCheckResult>(
    "/moodle-student-sync/username-check",
    { params: { username } },
  );
  return response.data;
}
