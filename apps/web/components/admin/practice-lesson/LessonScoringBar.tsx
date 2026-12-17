"use client";

import { cn } from "@/lib/utils";
import { formatPoints, parsePoints } from "@/lib/lesson-scoring";
import type { LessonScoringDraft } from "./useLessonScoringDraft";

/**
 * Thanh thang điểm trên đầu đề (hồ sơ JP): ô tổng điểm + trạng thái chia điểm
 * + Lưu/Huỷ. Ô tổng trống = chia 100 theo trọng số.
 */
export function LessonScoringBar({ draft }: { draft: LessonScoringDraft }) {
  const { check, enabled, dirty } = draft;
  const totalInvalid = enabled && (parsePoints(draft.totalText) ?? 0) <= 0;

  let status: string | null = null;
  if (check?.ok) status = `Đã chia ${formatPoints(check.total)} / ${formatPoints(check.total)} điểm — khớp.`;
  else if (check) {
    const sum = check.sum === null ? "—" : formatPoints(check.sum);
    const total = check.total === null ? "—" : formatPoints(check.total);
    status = `Đã chia ${sum} / ${total} điểm — ${check.reason}`;
  } else if (dirty) status = "Xoá tổng điểm = tắt thang điểm, quay về chia theo trọng số.";

  return (
    <div
      className={cn(
        "sticky top-2 z-20 flex flex-col gap-2 rounded-md border bg-bg-surface px-3 py-2 shadow-sm sm:flex-row sm:items-center",
        dirty ? "border-primary/50" : "border-border-default",
      )}
    >
      <label className="flex items-center gap-2">
        <span className="text-sm font-medium text-text-primary">Tổng điểm</span>
        <input
          inputMode="decimal"
          value={draft.totalText}
          placeholder="Theo trọng số"
          aria-invalid={totalInvalid}
          onChange={(e) => draft.setTotalText(e.target.value)}
          onBlur={draft.commitTotal}
          className={cn(
            "w-32 rounded-md border bg-bg-surface px-2 py-1.5 text-right text-sm text-text-primary focus:outline-none",
            totalInvalid
              ? "border-error focus:border-error"
              : "border-border-default focus:border-border-focus",
          )}
        />
      </label>
      {status ? (
        <p
          role="status"
          className={cn(
            "min-w-0 flex-1 text-xs font-medium",
            check?.ok ? "text-success" : "text-warning",
          )}
        >
          {status}
        </p>
      ) : (
        <p className="min-w-0 flex-1 text-xs text-text-secondary">
          Nhập tổng điểm (vd 10) để tự đặt điểm từng câu.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {enabled ? (
          <button
            type="button"
            onClick={draft.fillEvenly}
            className="min-h-9 rounded-md border border-border-default px-3 text-sm font-medium text-text-secondary hover:bg-bg-tertiary"
          >
            Chia đều
          </button>
        ) : null}
        {dirty ? (
          <>
            <button
              type="button"
              disabled={draft.isSaving}
              onClick={draft.reset}
              className="min-h-9 rounded-md border border-border-default px-3 text-sm font-medium text-text-secondary hover:bg-bg-tertiary disabled:opacity-60"
            >
              Huỷ
            </button>
            <button
              type="button"
              disabled={draft.isSaving || !draft.canSave}
              onClick={() => void draft.save()}
              className="min-h-9 rounded-md bg-primary px-3 text-sm font-medium text-text-inverse hover:bg-primary-hover disabled:opacity-60"
            >
              {draft.isSaving ? "Đang lưu…" : "Lưu điểm"}
            </button>
          </>
        ) : null}
      </div>
      {draft.dialog}
    </div>
  );
}

/** Ô điểm của một câu/ý trên màn soạn đề. */
export function ScoreCellInput({
  value,
  onChange,
  label,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  /** Cho trình đọc màn hình, vd "Điểm câu 3.1". */
  label: string;
  disabled?: boolean;
}) {
  const invalid = value.trim() !== "" && parsePoints(value) === null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-text-secondary">
      <input
        inputMode="decimal"
        value={value}
        placeholder="0"
        aria-label={label}
        aria-invalid={invalid}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "w-16 rounded-md border bg-bg-surface px-2 py-1 text-right text-sm text-text-primary focus:outline-none disabled:opacity-60",
          invalid
            ? "border-error focus:border-error"
            : "border-border-default focus:border-border-focus",
        )}
      />
      điểm
    </span>
  );
}
