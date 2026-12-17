"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DateInput } from "@/components/ui/DateInput";
import type {
  CreateLessonTaskProgressReportPayload,
  LessonTaskProgressReport,
} from "@/dtos/lesson-task-progress-report.dto";
import * as reportsApi from "@/lib/apis/lesson-task-progress-reports.api";
import { formatVnDateTime } from "@/lib/formatters";
import { useGiftedLessonPlanEnabled } from "@/lib/gifted-lesson-plan";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import { cn } from "@/lib/utils";
import {
  addDaysIso,
  formatIsoDateVi,
  getVietnamTodayIso,
} from "@/lib/vietnam-date-only";

export const lessonTaskProgressQueryKey = (taskId: string) =>
  ["lesson-task-progress-reports", "task", taskId] as const;

const fieldClass =
  "w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary";

/**
 * **Báo cáo tiến độ giáo án** trên trang chi tiết task (chỉ instance IT): form nộp cho
 * **mốc báo cáo** hiện tại (người thực hiện) + lịch sử báo cáo.
 */
export function LessonTaskProgressReportPanel({ taskId }: { taskId: string }) {
  const giftedEnabled = useGiftedLessonPlanEnabled();
  const stateQuery = useQuery({
    queryKey: lessonTaskProgressQueryKey(taskId),
    queryFn: () => reportsApi.getLessonTaskProgressState(taskId),
    enabled: Boolean(taskId) && giftedEnabled === true,
    retry: false,
  });

  if (giftedEnabled !== true || !stateQuery.data) return null;
  const state = stateQuery.data;
  const today = getVietnamTodayIso();
  const milestone = state.reportMilestoneDate;
  // Task đã hoàn thành / huỷ không còn mốc báo cáo dù cột DB còn giá trị cũ.
  const isClosed = state.status === "completed" || state.status === "cancelled";
  const milestoneLabel = isClosed
    ? "Công việc đã đóng — không cần báo cáo thêm"
    : !milestone
    ? "Không có mốc báo cáo"
    : milestone <= today
      ? `Đến mốc ${formatIsoDateVi(milestone)} — cần nộp ngay`
      : `Mốc kế tiếp: ${formatIsoDateVi(milestone)}`;

  return (
    <section
      id="progress-report"
      className="scroll-mt-24 rounded-[1.5rem] border border-border-default bg-bg-surface p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-bold text-text-primary">Báo cáo tiến độ</h2>
        <p
          className={cn(
            "text-sm",
            milestone && milestone <= today && state.canReport
              ? "font-semibold text-danger"
              : "text-text-secondary",
          )}
        >
          {milestoneLabel}
        </p>
      </div>

      {state.canReport && milestone ? (
        <ProgressReportForm taskId={taskId} key={milestone} />
      ) : null}

      <ProgressReportHistory reports={state.reports} />
    </section>
  );
}

function ProgressReportForm({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const minExpected = addDaysIso(getVietnamTodayIso(), 1);
  const [isDone, setIsDone] = useState<boolean | null>(null);
  const [workSummary, setWorkSummary] = useState("");
  const [blockers, setBlockers] = useState("");
  const [delayReason, setDelayReason] = useState("");
  const [expectedDoneDate, setExpectedDoneDate] = useState("");

  const mutation = useMutation({
    mutationFn: (payload: CreateLessonTaskProgressReportPayload) =>
      reportsApi.submitLessonTaskProgressReport(taskId, payload),
    onSuccess: async (_state, payload) => {
      toast.success(
        payload.is_done
          ? "Đã nộp báo cáo — công việc chuyển Hoàn thành."
          : "Đã nộp báo cáo — mốc kế tiếp là ngày dự kiến xong.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: lessonTaskProgressQueryKey(taskId) }),
        queryClient.invalidateQueries({ queryKey: reportsApi.LESSON_TASK_REPORT_WARNINGS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["lesson"] }),
      ]);
    },
    onError: (error) => {
      toast.error(getMutationErrorMessage(error, "Không nộp được báo cáo tiến độ."));
    },
  });

  const submit = () => {
    if (isDone === null) return toast.error("Chọn đã xong hay chưa xong.");
    if (!workSummary.trim()) return toast.error("Nhập những việc đã làm.");
    if (!isDone) {
      if (!delayReason.trim()) return toast.error("Nhập lý do chưa xong.");
      if (!expectedDoneDate || expectedDoneDate < minExpected) {
        return toast.error(
          `Ngày dự kiến xong phải từ ${formatIsoDateVi(minExpected)} trở đi.`,
        );
      }
    }
    mutation.mutate({
      is_done: isDone,
      work_summary: workSummary.trim(),
      blockers: blockers.trim() || undefined,
      delay_reason: isDone ? undefined : delayReason.trim(),
      expected_done_date: isDone ? undefined : expectedDoneDate,
    });
  };

  return (
    <form
      className="mt-4 space-y-3 rounded-xl border border-border-default bg-bg-secondary/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tình trạng">
        {[
          { value: true, label: "Đã xong" },
          { value: false, label: "Chưa xong" },
        ].map((option) => (
          <button
            key={option.label}
            type="button"
            role="radio"
            aria-checked={isDone === option.value}
            onClick={() => setIsDone(option.value)}
            className={cn(
              "h-10 rounded-lg border text-sm font-semibold transition-colors",
              isDone === option.value
                ? "border-primary bg-primary text-text-inverse"
                : "border-border-default text-text-secondary hover:bg-bg-secondary",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-text-primary">Đã làm gì</span>
        <textarea
          value={workSummary}
          onChange={(event) => setWorkSummary(event.target.value)}
          rows={3}
          maxLength={4000}
          className={fieldClass}
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-text-primary">
          Vướng mắc <span className="font-normal text-text-muted">(không bắt buộc)</span>
        </span>
        <textarea
          value={blockers}
          onChange={(event) => setBlockers(event.target.value)}
          rows={2}
          maxLength={4000}
          className={fieldClass}
        />
      </label>
      {isDone === false ? (
        <>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-text-primary">Lý do chưa xong</span>
            <textarea
              value={delayReason}
              onChange={(event) => setDelayReason(event.target.value)}
              rows={2}
              maxLength={4000}
              className={fieldClass}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-text-primary">Ngày dự kiến xong</span>
            <DateInput
              value={expectedDoneDate}
              min={minExpected}
              onChange={(event) => setExpectedDoneDate(event.target.value)}
              className={cn(fieldClass, "h-10 py-0")}
            />
          </label>
        </>
      ) : null}
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={mutation.isPending}
          className="h-10 w-full rounded-lg bg-primary px-4 text-sm font-semibold text-text-inverse hover:opacity-90 disabled:opacity-60 sm:w-auto"
        >
          {mutation.isPending ? "Đang nộp…" : "Nộp báo cáo"}
        </button>
      </div>
    </form>
  );
}

export function ProgressReportHistory({
  reports,
  showTaskTitle = false,
}: {
  reports: LessonTaskProgressReport[];
  showTaskTitle?: boolean;
}) {
  if (reports.length === 0) {
    return <p className="mt-4 text-sm italic text-text-muted">Chưa có báo cáo nào.</p>;
  }
  return (
    <ul className="mt-4 space-y-3">
      {reports.map((report) => (
        <li key={report.id} className="rounded-xl border border-border-default p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-bold",
                report.isDone ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
              )}
            >
              {report.isDone ? "Đã xong" : "Chưa xong"}
            </span>
            {showTaskTitle ? (
              <span className="font-semibold text-text-primary">
                {report.lessonTaskTitle ?? "Công việc chưa đặt tên"}
              </span>
            ) : null}
            <span className="text-xs text-text-muted">
              Mốc {formatIsoDateVi(report.milestoneDate)} · {report.reportedByName} ·{" "}
              {formatVnDateTime(report.createdAt)}
            </span>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-text-secondary">{report.workSummary}</p>
          {report.blockers ? (
            <p className="mt-1 whitespace-pre-wrap text-text-secondary">
              <b>Vướng mắc:</b> {report.blockers}
            </p>
          ) : null}
          {!report.isDone ? (
            <p className="mt-1 whitespace-pre-wrap text-text-secondary">
              <b>Lý do:</b> {report.delayReason} · <b>Dự kiến xong:</b>{" "}
              {formatIsoDateVi(report.expectedDoneDate)}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
