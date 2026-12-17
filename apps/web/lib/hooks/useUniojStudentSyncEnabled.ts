"use client";

import { useQuery } from "@tanstack/react-query";
import { getUniojStudentSyncStatus } from "@/lib/apis/unioj-student-sync.api";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { uniojStudentSyncKeys } from "@/lib/query-keys";

/**
 * `GET /unioj-student-sync/status`. Chỉ gọi trên instance IT và khi `allowed`.
 * - `enabled`: instance IT **và** công tắc `UNIOJ_STUDENT_SYNC_ENABLED` bật.
 * - `linkAvailable`: chỉ cần instance IT.
 * Chưa có dữ liệu / lỗi → coi như tắt.
 */
export function useUniojStudentSyncStatus(allowed = true) {
  const { data: appConfig } = useAppConfig();
  const query = useQuery({
    queryKey: uniojStudentSyncKeys.status,
    queryFn: getUniojStudentSyncStatus,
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

/** Đồng bộ học sinh UNIOJ có bật không (instance IT **và** công tắc env). */
export function useUniojStudentSyncEnabled(allowed = true) {
  return useUniojStudentSyncStatus(allowed).enabled;
}
