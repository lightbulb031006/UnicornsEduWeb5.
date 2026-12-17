"use client";

import { useState, type SyntheticEvent } from "react";
import { toast } from "sonner";
import type { MissedTeachingAlert } from "@/dtos/session.dto";
import type { SessionMakeupLink } from "@/dtos/staff-ops.dto";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import { formatVnDate } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { AlertStatusBadge } from "./MissedTeachingAlertsCard";

type Props = {
  /** Ngày/giờ buổi đang tạo — chỉ để hiển thị. */
  sessionDate: string;
  sessionStartTime: string;
  /** Cảnh báo chưa dạy (chưa xếp bù) của gia sư dạy buổi này. */
  alerts: MissedTeachingAlert[];
  onConfirm: (makeup: SessionMakeupLink) => void;
  onCancel: () => void;
};

function formatDateLabel(value: string) {
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return formatVnDate(parsed);
}

function formatTime(value?: string | null) {
  return value ? value.slice(0, 5) : "--:--";
}

/**
 * Hỏi «buổi lệch lịch này có phải buổi bù không» khi tạo buổi: chọn buổi gốc
 * chưa dạy (chưa xếp bù), nhập giải trình nếu chưa có → tạo buổi bù + buổi học
 * trong một lần, không phải qua card «Cảnh báo chưa dạy» trước.
 */
export default function SessionMakeupPromptDialog({
  sessionDate,
  sessionStartTime,
  alerts,
  onConfirm,
  onCancel,
}: Props) {
  const [selectedAlertId, setSelectedAlertId] = useState<string>(
    () => (alerts.length === 1 ? alerts[0].id : ""),
  );
  const [reason, setReason] = useState("");
  const selectedAlert = alerts.find((alert) => alert.id === selectedAlertId);
  const needsReason = selectedAlert?.status === "pending_explanation";

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedAlert) {
      toast.error("Vui lòng chọn buổi gốc cần bù.");
      return;
    }
    const trimmedReason = reason.trim();
    if (needsReason && !trimmedReason) {
      toast.error("Vui lòng nhập lý do giải trình.");
      return;
    }
    onConfirm({
      scheduleEntryId: selectedAlert.scheduleEntryId,
      originalDate: selectedAlert.originalDate,
      ...(needsReason ? { explanationReason: trimmedReason } : {}),
    });
  };

  return (
    <ResponsiveDialog
      size="lg"
      labelledBy="session-makeup-prompt-title"
      describedBy="session-makeup-prompt-desc"
      onBackdropClick={onCancel}
    >
      <div className="border-b border-border-default px-4 py-3 sm:px-5">
        <h2
          id="session-makeup-prompt-title"
          className="text-base font-semibold text-text-primary"
        >
          Đây có phải buổi bù không?
        </h2>
        <p id="session-makeup-prompt-desc" className="mt-1 text-sm text-text-secondary">
          Buổi ngày {formatDateLabel(sessionDate)} lúc {formatTime(sessionStartTime)} không
          trùng lịch cố định hay lịch bù nào.
          {alerts.length > 0
            ? " Nếu đây là buổi bù, chọn buổi gốc chưa dạy để tạo buổi bù ngay."
            : null}
        </p>
      </div>
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <ResponsiveDialogBody>
          {alerts.length === 0 ? (
            <p className="rounded-xl border border-border-default bg-bg-secondary px-3 py-3 text-sm text-text-secondary">
              Không có buổi chưa dạy nào cần bù trong 31 ngày qua. Vui lòng kiểm tra lại
              ngày/giờ buổi học hoặc xếp lịch bù trước.
            </p>
          ) : (
            <div className="space-y-4">
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium text-text-secondary">
                  Buổi gốc cần bù
                </legend>
                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {alerts.map((alert) => {
                    const checked = alert.id === selectedAlertId;
                    return (
                      <label
                        key={alert.id}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-colors",
                          checked
                            ? "border-primary bg-primary/5"
                            : "border-border-default bg-bg-surface hover:bg-bg-secondary",
                        )}
                      >
                        <input
                          type="radio"
                          name="session-makeup-alert"
                          value={alert.id}
                          checked={checked}
                          onChange={() => setSelectedAlertId(alert.id)}
                          className="mt-1 size-4 accent-[var(--ue-primary)]"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-text-primary">
                              {formatDateLabel(alert.originalDate)}
                            </span>
                            <span className="text-sm tabular-nums text-text-secondary">
                              {formatTime(alert.scheduledStartTime)}
                              {alert.scheduledEndTime
                                ? ` – ${formatTime(alert.scheduledEndTime)}`
                                : ""}
                            </span>
                            <AlertStatusBadge alert={alert} />
                          </span>
                          {alert.explanation?.reason ? (
                            <span className="line-clamp-2 text-xs text-text-muted">
                              Giải trình: {alert.explanation.reason}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {needsReason ? (
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-text-secondary">
                    Lý do giải trình <span className="text-error">*</span>
                  </span>
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    rows={3}
                    placeholder="Vì sao buổi gốc không dạy đúng lịch?"
                    className="w-full rounded-xl border border-border-default bg-bg-surface px-3 py-2 text-base text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:text-sm"
                  />
                </label>
              ) : null}
            </div>
          )}
        </ResponsiveDialogBody>
        <ResponsiveActionFooter>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-border-default bg-bg-surface px-4 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            {alerts.length === 0 ? "Quay lại sửa" : "Không, quay lại sửa"}
          </button>
          {alerts.length > 0 ? (
            <button
              type="submit"
              disabled={!selectedAlert}
              className="min-h-11 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-text-inverse transition-colors hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
              Tạo buổi bù
            </button>
          ) : null}
        </ResponsiveActionFooter>
      </form>
    </ResponsiveDialog>
  );
}
