"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import * as extensionsApi from "@/lib/apis/survey-deadline-extensions.api";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import {
  addDaysIso,
  formatIsoDateVi,
  getVietnamTodayIso,
  maxIsoDate,
} from "@/lib/vietnam-date-only";

export const SURVEY_DEADLINE_EXTENSION_QUERY_KEY = [
  "survey-deadline-extensions",
] as const;

type Props = {
  classId: string;
  className: string;
  surveyId: string;
  surveyName: string;
  /** Hạn đang áp cho lớp (gốc hoặc hạn riêng). Ngày dời phải sau ngày này. */
  currentDeadline: string | null;
  onClose: () => void;
  /** Đặt trên popup chặn (z-71) khi mở từ gate, vd `z-[75]` (ConfirmDialog ở z-80). */
  overlayClassName?: string;
};

/**
 * Form **Yêu cầu dời báo cáo khảo sát** — bắt buộc ngày dời + lý do. Ngày nhỏ nhất =
 * ngày sau (hạn đang áp, hôm nay giờ VN), khớp validate phía API.
 */
export function SurveyDeadlineExtensionRequestDialog({
  classId,
  className,
  surveyId,
  surveyName,
  currentDeadline,
  onClose,
  overlayClassName,
}: Props) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const minDate = addDaysIso(
    maxIsoDate(currentDeadline, getVietnamTodayIso()) ?? getVietnamTodayIso(),
    1,
  );
  const [requestedDate, setRequestedDate] = useState("");
  const [reason, setReason] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const isDirty = requestedDate !== "" || reason.trim() !== "";

  const mutation = useMutation({
    mutationFn: () =>
      extensionsApi.createSurveyDeadlineExtension({
        class_id: classId,
        survey_id: surveyId,
        requested_date: requestedDate,
        reason: reason.trim(),
      }),
    onSuccess: async () => {
      toast.success("Đã gửi yêu cầu dời — chờ duyệt.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["surveys", "my-warnings"] }),
        queryClient.invalidateQueries({
          queryKey: SURVEY_DEADLINE_EXTENSION_QUERY_KEY,
        }),
      ]);
      onClose();
    },
    onError: (error) => {
      toast.error(
        getMutationErrorMessage(error, "Không gửi được yêu cầu dời."),
      );
    },
  });

  const requestClose = () => {
    if (mutation.isPending) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const validationError = !requestedDate
    ? "Chọn ngày dời."
    : requestedDate < minDate
      ? `Ngày dời phải từ ${formatIsoDateVi(minDate)} trở đi.`
      : !reason.trim()
        ? "Nhập lý do xin dời."
        : null;

  return (
    <>
      <ResponsiveDialog
        labelledBy={titleId}
        onBackdropClick={requestClose}
        size="md"
        className={overlayClassName}
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (validationError) {
              toast.error(validationError);
              return;
            }
            mutation.mutate();
          }}
        >
          <ResponsiveDialogBody className="space-y-4">
            <div>
              <h2
                id={titleId}
                className="text-base font-semibold text-text-primary"
              >
                Xin dời báo cáo khảo sát
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                {surveyName} · {className}. Hạn hiện tại:{" "}
                <b>{formatIsoDateVi(currentDeadline)}</b>. Trong lúc chờ duyệt
                lớp vẫn bị chặn như chưa xin.
              </p>
            </div>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-text-primary">
                Ngày dời đến
              </span>
              <DateInput
                value={requestedDate}
                min={minDate}
                onChange={(event) => setRequestedDate(event.target.value)}
                className="h-10 w-full rounded-lg border border-border-default bg-bg-surface px-3 text-sm text-text-primary"
                required
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-text-primary">
                Lý do
              </span>
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={4}
                maxLength={2000}
                className="w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary"
                placeholder="Vì sao lớp cần dời báo cáo?"
                required
              />
            </label>
          </ResponsiveDialogBody>
          <ResponsiveActionFooter>
            <button
              type="button"
              onClick={requestClose}
              disabled={mutation.isPending}
              className="h-10 rounded-lg border border-border-default px-4 text-sm font-semibold text-text-secondary hover:bg-bg-secondary disabled:opacity-60"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-text-inverse hover:opacity-90 disabled:opacity-60"
            >
              {mutation.isPending ? "Đang gửi…" : "Gửi yêu cầu"}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Bỏ yêu cầu đang nhập?"
        description="Ngày dời và lý do bạn đã nhập sẽ mất."
        confirmLabel="Bỏ"
        cancelLabel="Tiếp tục nhập"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
