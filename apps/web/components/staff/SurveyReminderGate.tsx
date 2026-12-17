"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SurveyDeadlineExtensionRequestDialog } from "@/components/survey/SurveyDeadlineExtensionRequestDialog";
import { ResponsiveDialog, ResponsiveDialogBody } from "@/components/ui/ResponsiveDialog";
import type { LessonTaskReportWarning } from "@/dtos/lesson-task-progress-report.dto";
import type { TeacherSurveyWarning } from "@/dtos/survey.dto";
import * as lessonTaskReportsApi from "@/lib/apis/lesson-task-progress-reports.api";
import * as surveysApi from "@/lib/apis/surveys.api";
import {
  getLessonTaskBlockedIds,
  getSurveyBlockedClassIds,
  isOnBlockedLessonTaskPage,
  isOnSurveyBlockedClassPage,
} from "@/lib/survey-deadline-block";
import { staffClassDetailHref } from "@/lib/class-detail-tabs";
import { formatIsoDateVi, getVietnamTodayIso } from "@/lib/vietnam-date-only";

const SESSION_DISMISS_KEY = "survey-reminder-dismissed-session";

function isOverdue(endDate: string | null): boolean {
  if (!endDate) return false;
  return endDate.slice(0, 10) < getVietnamTodayIso();
}

/** Mức nghiêm trọng của popup, quyết định cách dismiss và copy. */
type GateSeverity = "blocking" | "overdue" | "pending";

const GATE_COPY: Record<GateSeverity, { title: string; body: string; headerClass: string }> = {
  blocking: {
    title: "⛔ Có báo cáo bắt buộc phải nộp",
    body: "Popup không đóng được cho tới khi nộp xong (hoặc yêu cầu dời khảo sát được duyệt).",
    headerClass: "bg-danger/10",
  },
  overdue: {
    title: "🔴 Có báo cáo khảo sát đã quá hạn",
    body: "Cảnh báo này sẽ hiển thị lại mỗi khi bạn truy cập cho đến khi báo cáo xong.",
    headerClass: "bg-danger/10",
  },
  pending: {
    title: "⚠️ Sắp tới hạn báo cáo",
    body: "Vui lòng báo cáo sớm.",
    headerClass: "bg-warning/10",
  },
};

type ExtensionTarget = {
  classId: string;
  className: string;
  surveyId: string;
  surveyName: string;
  currentDeadline: string | null;
};

const badgeClass =
  "ml-1.5 rounded-full bg-danger/15 px-1.5 py-0.5 text-[10px] font-semibold text-danger";

/**
 * Popup chặn / nhắc ở mọi trang `/staff`, gộp hai nguồn:
 * - **Khảo sát** (gia sư): lớp running còn thiếu báo cáo bài khảo sát đang mở. Mỗi bài
 *   có nút «Xin dời báo cáo» hoặc trạng thái «Đang chờ duyệt».
 * - **Báo cáo tiến độ giáo án** (instance IT): task tới **mốc báo cáo** (chặn) hoặc
 *   mốc là ngày mai (nhắc).
 *
 * Severity `blocking` (có bất kỳ chặn nào) → không có «Để sau»; chỉ nhường chỗ khi
 * đang ở trang lớp bị chặn hoặc trang task bị chặn để nộp. `overdue` → «Để sau» ẩn
 * trong lượt truy cập; `pending` → ẩn hết phiên (sessionStorage).
 */
/** Giá trị chỉ đọc một lần lúc mount nên không cần subscribe thật. */
const subscribeNoop = () => () => {};

export default function SurveyReminderGate() {
  // Đọc sessionStorage qua useSyncExternalStore: server snapshot luôn là false
  // nên HTML server và lần hydrate đầu khớp nhau.
  const dismissedThisSession = useSyncExternalStore(
    subscribeNoop,
    () => window.sessionStorage.getItem(SESSION_DISMISS_KEY) === "1",
    () => false,
  );
  const [dismissedLocally, setDismissedLocally] = useState(false);
  const [extensionTarget, setExtensionTarget] = useState<ExtensionTarget | null>(null);
  const pathname = usePathname();

  const warningsQuery = useQuery({
    queryKey: ["surveys", "my-warnings"],
    queryFn: () => surveysApi.getMyTeacherSurveyWarnings(),
    staleTime: 60_000,
    retry: false,
  });
  const lessonWarningsQuery = useQuery({
    queryKey: lessonTaskReportsApi.LESSON_TASK_REPORT_WARNINGS_QUERY_KEY,
    queryFn: () => lessonTaskReportsApi.getMyLessonTaskReportWarnings(),
    staleTime: 60_000,
    retry: false,
  });

  const warnings = warningsQuery.data ?? [];
  const lessonWarnings = lessonWarningsQuery.data ?? [];
  const hasOverdue = warnings.some((item) =>
    item.pendingSurveys.some((survey) => isOverdue(survey.endDate)),
  );
  const blockedClassIds = getSurveyBlockedClassIds(warnings);
  const blockedTaskIds = getLessonTaskBlockedIds(lessonWarnings);
  const severity: GateSeverity =
    blockedClassIds.size > 0 || blockedTaskIds.size > 0
      ? "blocking"
      : hasOverdue
        ? "overdue"
        : "pending";
  const isDismissed = {
    blocking: () =>
      isOnSurveyBlockedClassPage(pathname, blockedClassIds) ||
      isOnBlockedLessonTaskPage(pathname, blockedTaskIds),
    overdue: () => dismissedLocally,
    pending: () => dismissedThisSession || dismissedLocally,
  }[severity]();
  const shouldShow = (warnings.length > 0 || lessonWarnings.length > 0) && !isDismissed;

  if (!shouldShow) {
    return null;
  }

  const handleDismiss = () => {
    if (severity === "blocking") return;
    if (severity === "pending") {
      window.sessionStorage.setItem(SESSION_DISMISS_KEY, "1");
    }
    setDismissedLocally(true);
  };

  return (
    <>
      {!extensionTarget ? (
        <ResponsiveDialog
          size="lg"
          className="z-[70]"
          labelledBy="survey-reminder-gate-title"
          describedBy="survey-reminder-gate-description"
          onBackdropClick={handleDismiss}
          contentClassName="max-h-[85vh] border-warning/40"
        >
          <div className={`border-b border-border-default px-5 py-4 ${GATE_COPY[severity].headerClass}`}>
            <h2 id="survey-reminder-gate-title" className="text-base font-semibold text-text-primary">
              {GATE_COPY[severity].title}
            </h2>
            <p id="survey-reminder-gate-description" className="mt-1 text-sm text-text-secondary">{GATE_COPY[severity].body}</p>
          </div>

          <ResponsiveDialogBody className="space-y-4 px-5 py-4">
            {warnings.length > 0 ? (
              <SurveyWarningsSection
                warnings={warnings}
                onNavigate={handleDismiss}
                onRequestExtension={setExtensionTarget}
              />
            ) : null}
            {lessonWarnings.length > 0 ? (
              <LessonTaskWarningsSection warnings={lessonWarnings} onNavigate={handleDismiss} />
            ) : null}
          </ResponsiveDialogBody>

          {severity === "blocking" ? null : (
            <div className="flex justify-end border-t border-border-default px-5 py-3">
              <button
                type="button"
                onClick={handleDismiss}
                className="rounded-md border border-border-default px-4 py-2 text-sm font-semibold text-text-secondary hover:bg-bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
              >
                Để sau
              </button>
            </div>
          )}
        </ResponsiveDialog>
      ) : null}

      {extensionTarget ? (
        <SurveyDeadlineExtensionRequestDialog
          {...extensionTarget}
          overlayClassName="z-[75]"
          onClose={() => setExtensionTarget(null)}
        />
      ) : null}
    </>
  );
}

function SurveyWarningsSection({
  warnings,
  onNavigate,
  onRequestExtension,
}: {
  warnings: TeacherSurveyWarning[];
  onNavigate: () => void;
  onRequestExtension: (target: ExtensionTarget) => void;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-text-muted">
        Khảo sát lớp học ({warnings.length} lớp)
      </h3>
      {warnings.map((item) => (
        <div key={item.classId} className="rounded-lg border border-border-default bg-bg-secondary/40 p-3">
          <p className="text-sm font-semibold text-text-primary">{item.className}</p>
          <ul className="mt-2 space-y-2 text-xs text-text-secondary">
            {item.pendingSurveys.map((survey) => (
              <li key={survey.surveyId} className="space-y-1">
                <p>
                  • {survey.name} ({formatIsoDateVi(survey.startDate)} → {formatIsoDateVi(survey.endDate)})
                  {isOverdue(survey.endDate) ? <span className={badgeClass}>Quá hạn</span> : null}
                  {survey.blocking ? <span className={badgeClass}>Chặn tạo buổi</span> : null}
                </p>
                {survey.extensionDate ? (
                  <p className="pl-3 text-text-muted">
                    Hạn riêng của lớp: {formatIsoDateVi(survey.extensionDate)} (hạn gốc{" "}
                    {formatIsoDateVi(survey.surveyEndDate)})
                  </p>
                ) : null}
                {survey.pendingExtension ? (
                  <p className="pl-3 font-medium text-warning">
                    Đang chờ duyệt, ngày xin: {formatIsoDateVi(survey.pendingExtension.requestedDate)}
                  </p>
                ) : (
                  <div className="pl-3">
                    {survey.latestRejection ? (
                      <p className="mb-1 text-danger">
                        Yêu cầu dời tới {formatIsoDateVi(survey.latestRejection.requestedDate)} bị từ chối
                        {survey.latestRejection.rejectReason
                          ? `: ${survey.latestRejection.rejectReason}`
                          : "."}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        onRequestExtension({
                          classId: item.classId,
                          className: item.className,
                          surveyId: survey.surveyId,
                          surveyName: survey.name,
                          currentDeadline: survey.endDate,
                        })
                      }
                      className="rounded-md border border-border-default px-2.5 py-1 text-[11px] font-semibold text-text-primary hover:bg-bg-secondary"
                    >
                      Xin dời báo cáo
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Link
            href={staffClassDetailHref(item.classId)}
            prefetch={false}
            onClick={onNavigate}
            className="mt-3 inline-flex rounded-md bg-primary px-3 py-2 text-xs font-semibold text-text-inverse transition hover:opacity-90"
          >
            Báo cáo ngay
          </Link>
        </div>
      ))}
    </section>
  );
}

function LessonTaskWarningsSection({
  warnings,
  onNavigate,
}: {
  warnings: LessonTaskReportWarning[];
  onNavigate: () => void;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-text-muted">
        Báo cáo tiến độ giáo án ({warnings.length} công việc)
      </h3>
      {warnings.map((item) => (
        <div key={item.taskId} className="rounded-lg border border-border-default bg-bg-secondary/40 p-3">
          <p className="text-sm font-semibold text-text-primary">
            {item.title ?? "Công việc chưa đặt tên"}
            {item.blocking ? <span className={badgeClass}>Đang chặn</span> : null}
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            Mốc báo cáo: {formatIsoDateVi(item.reportMilestoneDate)}
            {item.blocking ? "" : " (ngày mai)"}
          </p>
          <Link
            href={`/staff/lesson-plans/tasks/${encodeURIComponent(item.taskId)}#progress-report`}
            prefetch={false}
            onClick={onNavigate}
            className="mt-3 inline-flex rounded-md bg-primary px-3 py-2 text-xs font-semibold text-text-inverse transition hover:opacity-90"
          >
            Báo cáo tiến độ
          </Link>
        </div>
      ))}
    </section>
  );
}
