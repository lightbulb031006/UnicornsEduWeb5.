"use client";

import { useQuery } from "@tanstack/react-query";
import { getMoodleStudentSyncStatus } from "@/lib/apis/moodle-student-sync.api";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { moodleStudentSyncKeys } from "@/lib/query-keys";

/**
 * `GET /moodle-student-sync/status`. Chỉ gọi trên instance IT và khi người xem có quyền
 * (Admin, Trưởng phòng Sale & CSKH, CSKH) — truyền `allowed = false` để không gọi.
 * Chưa có dữ liệu / lỗi → coi như tắt.
 */
export function useMoodleStudentSyncStatus(allowed = true) {
  const { data: appConfig } = useAppConfig();
  const query = useQuery({
    queryKey: moodleStudentSyncKeys.status,
    queryFn: getMoodleStudentSyncStatus,
    enabled: allowed && appConfig?.profile === "it",
    staleTime: 5 * 60_000,
    retry: false,
  });
  return {
    enabled: query.data?.enabled === true,
    linkAvailable: query.data?.linkAvailable === true,
    isLoading: query.isLoading,
  };
}
