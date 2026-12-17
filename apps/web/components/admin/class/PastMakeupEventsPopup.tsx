"use client";

import type { MakeupScheduleEventRecord } from "@/dtos/class-schedule.dto";
import { formatVnDate } from "@/lib/formatters";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";

export type PastMakeupEventAccess = {
  /** Mở được dialog chi tiết (sửa hoặc chỉ xem). */
  canOpen: boolean;
  /** Được sửa ngày/giờ/gia sư/ghi chú — chỉ buổi bù chưa dạy. */
  canEdit: boolean;
};

type PastMakeupEventsPopupProps = {
  range: { startDate: string; endDate: string };
  items: MakeupScheduleEventRecord[];
  isLoading: boolean;
  isError: boolean;
  resolveTeacherName: (event: MakeupScheduleEventRecord) => string;
  getAccess: (event: MakeupScheduleEventRecord) => PastMakeupEventAccess;
  onOpenEvent: (event: MakeupScheduleEventRecord, access: PastMakeupEventAccess) => void;
  onClose: () => void;
};

/** Buổi bù chưa dạy = chưa có buổi học liên kết (chưa có nhận xét buổi học). */
export function isUntaughtMakeupEvent(event: MakeupScheduleEventRecord): boolean {
  return !event.linkedSessionId;
}

function formatDateLabel(value?: string | null) {
  if (!value) return "--";
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return value;
  return formatVnDate(parsed);
}

function formatTime(value?: string | null) {
  return value ? value.slice(0, 5) : "--:--";
}

function PastMakeupStatusBadge({ untaught }: { untaught: boolean }) {
  return untaught ? (
    <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
      Chưa dạy
    </span>
  ) : (
    <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
      Đã dạy
    </span>
  );
}

function PastMakeupEventRow({
  event,
  teacherName,
  access,
  onOpen,
}: {
  event: MakeupScheduleEventRecord;
  teacherName: string;
  access: PastMakeupEventAccess;
  onOpen: () => void;
}) {
  const untaught = isUntaughtMakeupEvent(event);

  return (
    <article className="rounded-lg border border-border-default bg-bg-primary px-3 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PastMakeupStatusBadge untaught={untaught} />
            <span className="font-medium text-text-primary">
              {formatDateLabel(event.date)} · {formatTime(event.startTime)}
              {event.endTime ? `-${formatTime(event.endTime)}` : ""}
            </span>
          </div>
          <div className="text-xs text-text-secondary">{teacherName}</div>
          {event.originalDate ? (
            <div className="text-xs text-text-muted">
              Buổi gốc: {formatDateLabel(event.originalDate)}
            </div>
          ) : null}
          {event.note ? (
            <p className="text-xs text-text-secondary">{event.note}</p>
          ) : null}
        </div>

        {access.canOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex min-h-10 w-full shrink-0 items-center justify-center rounded-lg border border-border-default bg-bg-secondary px-3 py-2 text-xs font-semibold text-text-primary transition-colors hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
          >
            {access.canEdit ? "Chỉnh sửa" : "Xem"}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export default function PastMakeupEventsPopup({
  range,
  items,
  isLoading,
  isError,
  resolveTeacherName,
  getAccess,
  onOpenEvent,
  onClose,
}: PastMakeupEventsPopupProps) {
  return (
    <ResponsiveDialog labelledBy="past-makeup-title" onBackdropClick={onClose} size="2xl">
      <div className="flex items-start justify-between gap-3 border-b border-border-subtle p-4 sm:p-5">
        <div>
          <h2 id="past-makeup-title" className="text-base font-semibold text-text-primary">
            Buổi bù đã qua
          </h2>
          <p className="mt-1 text-xs text-text-secondary">
            {formatDateLabel(range.startDate)} - {formatDateLabel(range.endDate)} · Buổi chưa dạy
            (chưa có nhận xét buổi học) được dời sang ngày, giờ khác.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-md border border-border-default px-3 py-2 text-sm font-medium text-text-primary transition hover:bg-bg-tertiary"
        >
          Đóng
        </button>
      </div>

      <ResponsiveDialogBody>
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="h-16 animate-pulse rounded-lg bg-bg-secondary" />
            ))}
          </div>
        ) : isError ? (
          <p className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-sm text-error">
            Không tải được danh sách buổi bù đã qua.
          </p>
        ) : items.length === 0 ? (
          <p className="rounded-lg border border-border-default bg-bg-secondary px-3 py-3 text-sm text-text-secondary">
            Không có buổi bù đã qua trong 1 tháng gần nhất.
          </p>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const access = getAccess(item);
              return (
                <PastMakeupEventRow
                  key={item.id}
                  event={item}
                  teacherName={resolveTeacherName(item)}
                  access={access}
                  onOpen={() => onOpenEvent(item, access)}
                />
              );
            })}
          </div>
        )}
      </ResponsiveDialogBody>
    </ResponsiveDialog>
  );
}
