"use client";

import { useState } from "react";
import { useMoodleStudentSyncStatus } from "@/lib/hooks/useMoodleStudentSyncStatus";
import { useMoodleUsernameCheck } from "@/lib/hooks/useMoodleUsernameCheck";
import { useUniojStudentSyncStatus } from "@/lib/hooks/useUniojStudentSyncEnabled";
import { useUniojUsernameCheck } from "@/lib/hooks/useUniojUsernameCheck";

export type CreatePartnerAccountFlags = {
  create_unioj_account?: boolean;
  create_moodle_account?: boolean;
};

/**
 * Hai công tắc «Tạo tài khoản OJ» / «Tạo tài khoản Moodle» khi tạo học sinh (mặc định tắt).
 * Mỗi công tắc hiện trên instance IT (`linkAvailable`); khi đồng bộ tương ứng chưa bật
 * (`enabled = false`) thì hiện nhưng khoá, vì backend sẽ từ chối cờ tạo tài khoản.
 * Chỉ kiểm tra tên đăng nhập với hệ thống được bật.
 *
 * @param active `false` = form không tạo học sinh (vd role khác) → ẩn hết, không gọi API.
 */
export function useCreatePartnerAccountOptions(rawHandle: string, active = true) {
  const uniojStatus = useUniojStudentSyncStatus(active);
  const moodleStatus = useMoodleStudentSyncStatus(active);
  const [createUnioj, setCreateUnioj] = useState(false);
  const [createMoodle, setCreateMoodle] = useState(false);

  const showUnioj = active && uniojStatus.linkAvailable;
  const showMoodle = active && moodleStatus.linkAvailable;
  const uniojEnabled = showUnioj && uniojStatus.enabled;
  const moodleEnabled = showMoodle && moodleStatus.enabled;
  const wantUnioj = uniojEnabled && createUnioj;
  const wantMoodle = moodleEnabled && createMoodle;
  const uniojCheck = useUniojUsernameCheck(rawHandle, wantUnioj);
  const moodleCheck = useMoodleUsernameCheck(rawHandle, wantMoodle);

  /** Lỗi tên đăng nhập do hệ thống đã chọn báo về (chặn submit); `null` khi không có. */
  const getHandleError = (): string | null => {
    if (wantMoodle && moodleCheck.result && !moodleCheck.result.available) {
      return moodleCheck.result.message ?? "Tên đăng nhập không dùng được trên Moodle.";
    }
    if (wantUnioj && uniojCheck.result && !uniojCheck.result.available) {
      return uniojCheck.result.message ?? "Tên đăng nhập không dùng được trên UNIOJ.";
    }
    return null;
  };

  const flags: CreatePartnerAccountFlags = {
    ...(wantUnioj ? { create_unioj_account: true } : {}),
    ...(wantMoodle ? { create_moodle_account: true } : {}),
  };

  const reset = () => {
    setCreateUnioj(false);
    setCreateMoodle(false);
  };

  return {
    showUnioj,
    showMoodle,
    uniojEnabled,
    moodleEnabled,
    createUnioj: wantUnioj,
    createMoodle: wantMoodle,
    setCreateUnioj,
    setCreateMoodle,
    uniojCheck,
    moodleCheck,
    getHandleError,
    flags,
    reset,
    isDirty: wantUnioj || wantMoodle,
  };
}

export type CreatePartnerAccountOptions = ReturnType<typeof useCreatePartnerAccountOptions>;
