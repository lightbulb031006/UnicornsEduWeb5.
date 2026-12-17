"use client";

import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/context/AuthContext";
import {
  SURVEY_DEADLINE_EXTENSION_STATUS_LABELS,
  type SurveyDeadlineExtension,
  type SurveyDeadlineExtensionStatus,
} from "@/dtos/survey-deadline-extension.dto";
import * as extensionsApi from "@/lib/apis/survey-deadline-extensions.api";
import { formatVnDateTime } from "@/lib/formatters";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import { cn } from "@/lib/utils";
import { formatIsoDateVi } from "@/lib/vietnam-date-only";

const STATUS_CHIP: Record<SurveyDeadlineExtensionStatus, string> = {
  pending: "bg-warning/15 text-warning",
  approved: "bg-success/15 text-success",
  rejected: "bg-danger/15 text-danger",
  cancelled: "bg-bg-secondary text-text-muted",
};

type Action = { kind: "approve" | "reject" | "cancel"; item: SurveyDeadlineExtension };

/**
 * Danh sách **Yêu cầu dời báo cáo khảo sát** + hành động Duyệt / Từ chối (người có quyền,
 * không phải người gửi) và Huỷ (người gửi, khi đang chờ). Dùng ở trang duyệt và tab lớp.
 */
export function SurveyDeadlineExtensionList({
  items,
  showClass = false,
  onChanged,
}: {
  items: SurveyDeadlineExtension[];
  showClass?: boolean;
  onChanged: () => unknown;
}) {
  const { user } = useAuth();
  const [action, setAction] = useState<Action | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  // Radix AlertDialogAction tự đóng sau onClick; cờ này giữ dialog mở khi bấm xác nhận
  // (đóng ở onSuccess, hoặc giữ lại để sửa khi lỗi / thiếu lý do từ chối).
  const confirmClickRef = useRef(false);

  const mutation = useMutation({
    mutationFn: ({ kind, item }: Action) =>
      kind === "approve"
        ? extensionsApi.approveSurveyDeadlineExtension(item.id)
        : kind === "reject"
          ? extensionsApi.rejectSurveyDeadlineExtension(item.id, rejectReason.trim())
          : extensionsApi.cancelSurveyDeadlineExtension(item.id),
    onSuccess: async (_data, { kind }) => {
      toast.success(
        kind === "approve"
          ? "Đã duyệt — lớp có hạn riêng mới."
          : kind === "reject"
            ? "Đã từ chối yêu cầu."
            : "Đã huỷ yêu cầu.",
      );
      setAction(null);
      setRejectReason("");
      await onChanged();
    },
    onError: (error) => {
      toast.error(getMutationErrorMessage(error, "Không xử lý được yêu cầu dời."));
    },
  });

  if (items.length === 0) {
    return <p className="text-sm italic text-text-muted">Không có yêu cầu nào.</p>;
  }

  const confirmCopy = action
    ? {
        approve: {
          title: "Duyệt yêu cầu dời?",
          description: `Hạn của lớp ${action.item.className} cho «${action.item.surveyName}» thành ${formatIsoDateVi(action.item.requestedDate)}.`,
          confirmLabel: "Duyệt",
        },
        reject: {
          title: "Từ chối yêu cầu dời?",
          description: "Người gửi sẽ nhận lý do từ chối và có thể gửi lại.",
          confirmLabel: "Từ chối",
        },
        cancel: {
          title: "Huỷ yêu cầu dời?",
          description: "Yêu cầu sẽ không còn chờ duyệt.",
          confirmLabel: "Huỷ yêu cầu",
        },
      }[action.kind]
    : null;

  return (
    <>
      <ul className="space-y-3">
        {items.map((item) => {
          const isMine = item.requestedByUserId === user.id;
          const isPending = item.status === "pending";
          return (
            <li
              key={item.id}
              className="rounded-xl border border-border-default bg-bg-surface p-4 text-sm"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    STATUS_CHIP[item.status],
                  )}
                >
                  {SURVEY_DEADLINE_EXTENSION_STATUS_LABELS[item.status]}
                </span>
                <span className="font-semibold text-text-primary">{item.surveyName}</span>
                {showClass ? (
                  <span className="text-text-secondary">· {item.className}</span>
                ) : null}
              </div>
              <p className="mt-2 text-text-secondary">
                Xin dời tới <b className="text-text-primary">{formatIsoDateVi(item.requestedDate)}</b>{" "}
                (hạn gốc {formatIsoDateVi(item.surveyEndDate)})
              </p>
              <p className="mt-1 whitespace-pre-wrap text-text-secondary">
                <b>Lý do:</b> {item.reason}
              </p>
              {item.rejectReason ? (
                <p className="mt-1 whitespace-pre-wrap text-danger">
                  <b>Lý do từ chối:</b> {item.rejectReason}
                </p>
              ) : null}
              <p className="mt-2 text-xs text-text-muted">
                Gửi bởi {item.requestedByName} · {formatVnDateTime(item.createdAt)}
                {item.reviewedByName && item.reviewedAt
                  ? ` · Xử lý bởi ${item.reviewedByName} · ${formatVnDateTime(item.reviewedAt)}`
                  : ""}
              </p>
              {isPending && (item.canReview || isMine) ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-end">
                  {item.canReview ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setAction({ kind: "reject", item })}
                        className="h-9 rounded-lg border border-danger/40 px-4 text-sm font-semibold text-danger hover:bg-danger/10"
                      >
                        Từ chối
                      </button>
                      <button
                        type="button"
                        onClick={() => setAction({ kind: "approve", item })}
                        className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-text-inverse hover:opacity-90"
                      >
                        Duyệt
                      </button>
                    </>
                  ) : null}
                  {isMine ? (
                    <button
                      type="button"
                      onClick={() => setAction({ kind: "cancel", item })}
                      className="h-9 rounded-lg border border-border-default px-4 text-sm font-semibold text-text-secondary hover:bg-bg-secondary"
                    >
                      Huỷ yêu cầu
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={action !== null}
        onOpenChange={(open) => {
          if (confirmClickRef.current) {
            confirmClickRef.current = false;
            return;
          }
          if (!open && !mutation.isPending) {
            setAction(null);
            setRejectReason("");
          }
        }}
        title={confirmCopy?.title ?? ""}
        description={confirmCopy?.description}
        confirmLabel={confirmCopy?.confirmLabel}
        cancelLabel="Đóng"
        variant={action?.kind === "approve" ? "default" : "destructive"}
        confirmPending={mutation.isPending}
        onConfirm={() => {
          confirmClickRef.current = true;
          if (!action) return;
          if (action.kind === "reject" && !rejectReason.trim()) {
            toast.error("Nhập lý do từ chối.");
            return;
          }
          mutation.mutate(action);
        }}
      >
        {action?.kind === "reject" ? (
          <textarea
            value={rejectReason}
            onChange={(event) => setRejectReason(event.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Lý do từ chối (bắt buộc)"
            className="w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary"
          />
        ) : null}
      </ConfirmDialog>
    </>
  );
}
