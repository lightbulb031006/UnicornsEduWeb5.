"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SURVEY_DEADLINE_EXTENSION_QUERY_KEY,
  SurveyDeadlineExtensionRequestDialog,
} from "@/components/survey/SurveyDeadlineExtensionRequestDialog";
import { SurveyDeadlineExtensionList } from "@/components/survey/SurveyDeadlineExtensionList";
import type { SurveyDeadlineExtension } from "@/dtos/survey-deadline-extension.dto";
import * as extensionsApi from "@/lib/apis/survey-deadline-extensions.api";
import { formatIsoDateVi, maxIsoDate } from "@/lib/vietnam-date-only";

type OpenSurvey = {
  id: string;
  name: string | null;
  endDate: string | null;
};

/** Hạn riêng đã duyệt muộn nhất của lớp cho từng bài khảo sát. */
function approvedExtensionBySurvey(items: SurveyDeadlineExtension[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const item of items) {
    if (item.status !== "approved") continue;
    const current = result.get(item.surveyId);
    result.set(item.surveyId, maxIsoDate(current, item.requestedDate) ?? item.requestedDate);
  }
  return result;
}

/**
 * Khối «Dời báo cáo khảo sát» trên trang lớp: hạn áp từng bài lớp **chưa báo cáo**
 * (gốc / **hạn riêng**), nút
 * «Xin dời báo cáo» (gia sư phụ trách / Quản lý lớp) và lịch sử yêu cầu của lớp.
 */
export function ClassSurveyDeadlineExtensionsSection({
  classId,
  className,
  openSurveys,
  canRequest,
}: {
  classId: string;
  className: string;
  openSurveys: OpenSurvey[];
  /** Người xem là gia sư phụ trách hoặc Quản lý lớp, lớp đang chạy. */
  canRequest: boolean;
}) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<{
    surveyId: string;
    surveyName: string;
    currentDeadline: string | null;
  } | null>(null);
  const historyQuery = useQuery({
    queryKey: [...SURVEY_DEADLINE_EXTENSION_QUERY_KEY, "class", classId],
    queryFn: () => extensionsApi.listClassSurveyDeadlineExtensions(classId),
    enabled: Boolean(classId),
    retry: false,
  });
  // Chỉ bài lớp còn phải báo cáo mới xin dời được (server áp cùng điều kiện khi tạo).
  const outstandingQuery = useQuery({
    queryKey: [...SURVEY_DEADLINE_EXTENSION_QUERY_KEY, "class", classId, "outstanding"],
    queryFn: () => extensionsApi.listClassOutstandingSurveys(classId),
    enabled: Boolean(classId),
    retry: false,
  });

  const history = historyQuery.data ?? [];
  const extensionBySurvey = approvedExtensionBySurvey(history);
  const pendingSurveyIds = new Set(
    history.filter((item) => item.status === "pending").map((item) => item.surveyId),
  );
  const outstandingIds = new Set(outstandingQuery.data?.surveyIds ?? []);
  const surveysWithDeadline = openSurveys.filter(
    (survey) => survey.endDate && outstandingIds.has(survey.id),
  );

  if (surveysWithDeadline.length === 0 && history.length === 0) return null;

  return (
    <section className="mt-4 rounded-xl border border-border-default bg-bg-surface p-4">
      <h3 className="text-sm font-semibold text-text-primary">Hạn báo cáo khảo sát của lớp</h3>
      {surveysWithDeadline.length > 0 ? (
        <ul className="mt-3 space-y-2 text-sm">
          {surveysWithDeadline.map((survey) => {
            const extension = extensionBySurvey.get(survey.id) ?? null;
            const effective = maxIsoDate(survey.endDate, extension);
            const isPending = pendingSurveyIds.has(survey.id);
            return (
              <li
                key={survey.id}
                className="flex flex-col gap-2 rounded-lg bg-bg-secondary/40 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-medium text-text-primary">{survey.name ?? "Khảo sát"}</p>
                  <p className="text-xs text-text-secondary">
                    Hạn: {formatIsoDateVi(effective)}
                    {extension && extension !== survey.endDate
                      ? ` (hạn riêng · gốc ${formatIsoDateVi(survey.endDate)})`
                      : ""}
                  </p>
                </div>
                {isPending ? (
                  <span className="text-xs font-semibold text-warning">Đang chờ duyệt</span>
                ) : canRequest ? (
                  <button
                    type="button"
                    onClick={() =>
                      setTarget({
                        surveyId: survey.id,
                        surveyName: survey.name ?? "Khảo sát",
                        currentDeadline: effective,
                      })
                    }
                    className="h-9 shrink-0 rounded-lg border border-border-default px-3 text-xs font-semibold text-text-primary hover:bg-bg-secondary"
                  >
                    Xin dời báo cáo
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {history.length > 0 ? (
        <div className="mt-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-text-muted">
            Lịch sử yêu cầu dời
          </h4>
          <SurveyDeadlineExtensionList
            items={history}
            onChanged={() =>
              queryClient.invalidateQueries({ queryKey: SURVEY_DEADLINE_EXTENSION_QUERY_KEY })
            }
          />
        </div>
      ) : null}

      {target ? (
        <SurveyDeadlineExtensionRequestDialog
          classId={classId}
          className={className}
          {...target}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </section>
  );
}
