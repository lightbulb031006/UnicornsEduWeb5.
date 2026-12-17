"use client";

import { checkMoodleUsername } from "@/lib/apis/moodle-student-sync.api";
import { usePartnerUsernameCheck } from "@/lib/hooks/usePartnerUsernameCheck";
import { moodleStudentSyncKeys } from "@/lib/query-keys";

/** Kiểm tra tên đăng nhập với Moodle THPTQG khi đã chọn «Tạo tài khoản Moodle». */
export function useMoodleUsernameCheck(rawHandle: string, active: boolean) {
  return usePartnerUsernameCheck({
    rawHandle,
    active,
    queryKey: moodleStudentSyncKeys.usernameCheck,
    queryFn: checkMoodleUsername,
  });
}
