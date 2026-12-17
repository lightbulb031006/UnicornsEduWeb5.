"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ProgressReportHistory } from "@/components/admin/lesson-plans/LessonTaskProgressReportPanel";
import * as reportsApi from "@/lib/apis/lesson-task-progress-reports.api";
import { cn } from "@/lib/utils";

type Filter = "all" | "not-done" | "done";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "not-done", label: "Chưa xong" },
  { value: "done", label: "Đã xong" },
  { value: "all", label: "Tất cả" },
];

/**
 * Danh sách **Báo cáo tiến độ giáo án** (instance IT) cho Admin và Trưởng ban Chuyên môn
 * (`/admin` + `/staff` re-export). Mặc định lọc «Chưa xong».
 */
export default function LessonTaskProgressReportsPage() {
  const [filter, setFilter] = useState<Filter>("not-done");
  const listQuery = useQuery({
    queryKey: ["lesson-task-progress-reports", "list", filter],
    queryFn: () =>
      reportsApi.listLessonTaskProgressReports(
        filter === "all" ? undefined : { isDone: filter === "done" },
      ),
    retry: false,
  });

  return (
    <div className="min-h-screen bg-bg-primary px-4 py-6 text-text-primary sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <header className="border-b border-border-default pb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-text-muted">
            Giáo án
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-text-primary sm:text-3xl">
            Báo cáo tiến độ
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-text-secondary">
            Báo cáo người thực hiện nộp khi công việc tới mốc báo cáo. 200 báo cáo gần nhất.
          </p>
        </header>

        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Lọc báo cáo">
          {FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setFilter(option.value)}
              className={cn(
                "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                option.value === filter
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border-default bg-bg-surface text-text-secondary hover:text-text-primary",
              )}
            >
              {option.label}
            </button>
          ))}
        </nav>

        {listQuery.isLoading ? (
          <p className="text-sm text-text-muted">Đang tải…</p>
        ) : listQuery.isError ? (
          <p className="text-sm text-danger">Không tải được danh sách báo cáo.</p>
        ) : (
          <ProgressReportHistory reports={listQuery.data ?? []} showTaskTitle />
        )}
      </div>
    </div>
  );
}
