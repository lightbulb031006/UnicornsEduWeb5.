"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SURVEY_DEADLINE_EXTENSION_QUERY_KEY } from "@/components/survey/SurveyDeadlineExtensionRequestDialog";
import { SurveyDeadlineExtensionList } from "@/components/survey/SurveyDeadlineExtensionList";
import {
  SURVEY_DEADLINE_EXTENSION_STATUS_LABELS,
  SURVEY_DEADLINE_EXTENSION_STATUSES,
  type SurveyDeadlineExtensionStatus,
} from "@/dtos/survey-deadline-extension.dto";
import * as extensionsApi from "@/lib/apis/survey-deadline-extensions.api";
import { cn } from "@/lib/utils";

type StatusFilter = SurveyDeadlineExtensionStatus | "all";

const FILTERS: StatusFilter[] = [...SURVEY_DEADLINE_EXTENSION_STATUSES, "all"];

/**
 * Trang «Yêu cầu dời báo cáo» (`/admin` + `/staff` re-export). Mặc định lọc chờ duyệt;
 * phạm vi lớp do API quyết định (Admin / Trưởng ban Đào tạo: mọi lớp; Quản lý lớp: lớp mình).
 */
export default function SurveyDeadlineExtensionsPage() {
  const [status, setStatus] = useState<StatusFilter>("pending");
  const queryClient = useQueryClient();
  const listQuery = useQuery({
    queryKey: [...SURVEY_DEADLINE_EXTENSION_QUERY_KEY, "review", status],
    queryFn: () =>
      extensionsApi.listSurveyDeadlineExtensions(
        status === "all" ? undefined : { status },
      ),
    retry: false,
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: SURVEY_DEADLINE_EXTENSION_QUERY_KEY });

  return (
    <div className="min-h-screen bg-bg-primary px-4 py-6 text-text-primary sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <header className="border-b border-border-default pb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-text-muted">
            Khảo sát
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-text-primary sm:text-3xl">
            Yêu cầu dời báo cáo
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-text-secondary">
            Duyệt nguyên văn hoặc từ chối (bắt buộc lý do). Không tự duyệt yêu cầu của chính
            mình. Duyệt xong, lớp có hạn riêng mới cho bài khảo sát đó.
          </p>
        </header>

        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Lọc trạng thái">
          {FILTERS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatus(value)}
              className={cn(
                "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                value === status
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border-default bg-bg-surface text-text-secondary hover:text-text-primary",
              )}
            >
              {value === "all" ? "Tất cả" : SURVEY_DEADLINE_EXTENSION_STATUS_LABELS[value]}
            </button>
          ))}
        </nav>

        {listQuery.isLoading ? (
          <p className="text-sm text-text-muted">Đang tải…</p>
        ) : listQuery.isError ? (
          <p className="text-sm text-danger">Không tải được danh sách (có thể bạn không có quyền duyệt).</p>
        ) : (
          <SurveyDeadlineExtensionList
            items={listQuery.data ?? []}
            showClass
            onChanged={refresh}
          />
        )}
      </div>
    </div>
  );
}
