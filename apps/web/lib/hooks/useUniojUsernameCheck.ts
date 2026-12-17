"use client";

import { checkUniojUsername } from "@/lib/apis/unioj-student-sync.api";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { usePartnerUsernameCheck } from "@/lib/hooks/usePartnerUsernameCheck";
import { uniojStudentSyncKeys } from "@/lib/query-keys";

/**
 * Instance IT: kiểm tra tên đăng nhập với UNIOJ khi người dùng ngừng gõ.
 * Instance khác hoặc `active = false` (không chọn «Tạo tài khoản OJ») không gọi gì.
 */
export function useUniojUsernameCheck(rawHandle: string, active = true) {
  const { data: appConfig } = useAppConfig();
  return usePartnerUsernameCheck({
    rawHandle,
    active: active && appConfig?.profile === "it",
    queryKey: uniojStudentSyncKeys.usernameCheck,
    queryFn: checkUniojUsername,
  });
}
