import type {
  UniojStudentSyncStatus,
  UniojUsernameCheckResult,
} from "@/dtos/unioj-student-sync.dto";
import { api } from "../client";

/** Kiểm tra tên đăng nhập dùng được cho tài khoản UNIOJ (không giữ chỗ). */
export async function checkUniojUsername(
  username: string,
): Promise<UniojUsernameCheckResult> {
  const response = await api.get<UniojUsernameCheckResult>(
    "/unioj-student-sync/username-check",
    { params: { username } },
  );
  return response.data;
}

/** Trạng thái tích hợp UNIOJ (công tắc đồng bộ, ghép được không). */
export async function getUniojStudentSyncStatus(): Promise<UniojStudentSyncStatus> {
  const response = await api.get<UniojStudentSyncStatus>(
    "/unioj-student-sync/status",
  );
  return response.data;
}
