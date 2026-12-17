"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import {
  ASSIGNMENT_DURATION_MAX_MINUTES,
  ASSIGNMENT_DURATION_MIN_MINUTES,
  parseAssignmentDurationMinutes,
} from "@/lib/assignment-schedule.helpers";
import { cn } from "@/lib/utils";

const RANGE_ERROR = `Thời lượng phải là số phút nguyên từ ${ASSIGNMENT_DURATION_MIN_MINUTES} đến ${ASSIGNMENT_DURATION_MAX_MINUTES}.`;

/**
 * Thời lượng làm bài (phút/lượt) của tiết thực hành cấp khoá — ô nhập số.
 * `commitOn="change"` (form tạo tiết): báo mọi lần gõ. `commitOn="blur"` (trang
 * tiết, lưu ngay): chỉ báo khi rời ô / Enter và giá trị hợp lệ, khác giá trị cũ.
 */
export function PracticeDurationField({
  value,
  onValueChange,
  disabled = false,
  hint,
  commitOn = "change",
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  hint?: string;
  commitOn?: "change" | "blur";
}) {
  const id = useId();
  // Nháp chỉ dùng ở chế độ blur; null = đang hiện giá trị từ props.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = commitOn === "blur" ? (draft ?? value) : value;
  const invalid = shown.trim() !== "" && parseAssignmentDurationMinutes(shown) == null;

  const commit = () => {
    if (commitOn !== "blur" || draft === null) return;
    setDraft(null);
    if (draft.trim() === value.trim()) return;
    if (parseAssignmentDurationMinutes(draft) == null) {
      toast.error(RANGE_ERROR);
      return;
    }
    onValueChange(draft.trim());
  };

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-text-muted">
        Thời lượng làm bài <span className="text-error">*</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={ASSIGNMENT_DURATION_MIN_MINUTES}
          max={ASSIGNMENT_DURATION_MAX_MINUTES}
          step={1}
          value={shown}
          placeholder="VD: 45"
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) =>
            commitOn === "blur" ? setDraft(e.target.value) : onValueChange(e.target.value)
          }
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape" && commitOn === "blur") {
              setDraft(null);
            }
          }}
          className={cn(
            "w-28 rounded-md border bg-bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-60",
            invalid ? "border-error focus:border-error" : "border-border-default focus:border-border-focus",
          )}
        />
        <span className="text-sm text-text-secondary">phút</span>
      </div>
      <p className={cn("mt-1 text-xs", invalid ? "text-error" : "text-text-muted")}>
        {invalid
          ? RANGE_ERROR
          : (hint ?? "Tính từ lúc học sinh bấm bắt đầu, áp cho mọi lớp được giao tiết này.")}
      </p>
    </div>
  );
}
