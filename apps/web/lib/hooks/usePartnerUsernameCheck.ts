"use client";

import { useEffect, useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";

const DEBOUNCE_MS = 400;
const MIN_LENGTH = 3;

/** Dạng chung của `GET /unioj-student-sync/username-check` và `GET /moodle-student-sync/username-check`. */
export type PartnerUsernameCheckResponse = {
  enabled: boolean;
  username: string;
  available: boolean;
  reason: string | null;
  message: string | null;
};

type Options = {
  rawHandle: string;
  /** `false` = không hỏi đối tác (instance khác, hoặc người tạo không chọn tạo tài khoản). */
  active: boolean;
  queryKey: (username: string) => QueryKey;
  queryFn: (username: string) => Promise<PartnerUsernameCheckResponse>;
};

export type PartnerUsernameCheck = {
  /** Có đang kiểm tra với đối tác không (ẩn gợi ý khi `false`). */
  syncEnabled: boolean;
  /** Đang chờ người dùng ngừng gõ hoặc đang hỏi đối tác. */
  isChecking: boolean;
  /** Kết quả cho đúng giá trị đang nhập; `undefined` khi chưa có. */
  result: PartnerUsernameCheckResponse | undefined;
  isError: boolean;
  /** Backend báo công tắc đồng bộ đang tắt (`enabled: false`): không tạo được tài khoản. */
  switchOff: boolean;
};

/** Kiểm tra tên đăng nhập với hệ thống đối tác (UNIOJ / Moodle) khi người dùng ngừng gõ. */
export function usePartnerUsernameCheck({
  rawHandle,
  active,
  queryKey,
  queryFn,
}: Options): PartnerUsernameCheck {
  const handle = rawHandle.trim();
  const [debounced, setDebounced] = useState(handle);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(handle), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [handle]);

  const query = useQuery({
    queryKey: queryKey(debounced),
    queryFn: () => queryFn(debounced),
    enabled: active && debounced.length >= MIN_LENGTH,
    staleTime: 30_000,
    retry: false,
  });

  const settled = debounced === handle;
  return {
    syncEnabled: active,
    isChecking: active && handle.length >= MIN_LENGTH && (!settled || query.isFetching),
    result: active && settled && query.data?.enabled ? query.data : undefined,
    isError: active && settled && query.isError,
    switchOff: active && settled && query.data?.enabled === false,
  };
}
