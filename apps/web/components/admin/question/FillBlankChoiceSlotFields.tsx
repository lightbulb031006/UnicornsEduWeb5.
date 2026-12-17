"use client";

import { useRef } from "react";
import { X } from "lucide-react";
import CorrectOptionToggle from "@/components/admin/question/CorrectOptionToggle";
import {
  BLANK_ANSWER_MAX_LENGTH,
  MAX_CHOICES_PER_BLANK,
  MIN_CHOICES_PER_BLANK,
} from "@/dtos/question.dto";
import type { BlankChoiceSlot } from "@/lib/fill-blank";
import { cn } from "@/lib/utils";

/**
 * Phương án của một ô trắc nghiệm (đọc hiểu đục lỗ): đánh số 1, 2, 3… như đề
 * JLPT, tick ✓ phương án đúng. Enter ở một phương án nhảy xuống phương án dưới
 * (hết thì thêm mới) — gõ liền 4 phương án không phải rời bàn phím.
 */
export default function FillBlankChoiceSlotFields({
  blank,
  slot,
  onChange,
}: {
  /** Số thứ tự ô (0-based). */
  blank: number;
  slot: BlankChoiceSlot;
  onChange: (slot: BlankChoiceSlot) => void;
}) {
  const inputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocusRef = useRef<number | null>(null);
  const { options, correct } = slot;
  const correctFilled =
    correct !== null && (options[correct] ?? "").trim() !== "";

  const setOption = (i: number, text: string) =>
    onChange({ ...slot, options: options.map((o, j) => (j === i ? text : o)) });

  const addOption = () => {
    pendingFocusRef.current = options.length;
    onChange({ ...slot, options: [...options, ""] });
  };

  const removeOption = (i: number) =>
    onChange({
      options: options.filter((_, j) => j !== i),
      // Phương án đúng giữ đúng chữ: xoá phía trên thì dời lên, xoá chính nó thì bỏ chọn.
      correct:
        correct === null || correct === i
          ? null
          : correct > i
            ? correct - 1
            : correct,
    });

  const focusNext = (i: number) => {
    if (i + 1 < options.length) inputsRef.current[i + 1]?.focus();
    else if (options.length < MAX_CHOICES_PER_BLANK) addOption();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-text-secondary">
          Ô 【{blank + 1}】
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            correctFilled
              ? "bg-success/10 text-success"
              : "bg-warning/10 text-warning",
          )}
        >
          {correctFilled ? `Đáp án: ${correct + 1}` : "Chưa chọn đáp án"}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={`Đáp án đúng của ô ${blank + 1}`}
        className="space-y-2"
      >
        {options.map((option, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-center text-sm font-bold text-text-muted">
              {i + 1}
            </span>
            <input
              ref={(node) => {
                inputsRef.current[i] = node;
                if (node && pendingFocusRef.current === i) {
                  pendingFocusRef.current = null;
                  node.focus();
                }
              }}
              value={option}
              maxLength={BLANK_ANSWER_MAX_LENGTH}
              onChange={(e) => setOption(i, e.target.value)}
              onKeyDown={(e) => {
                // Bỏ qua Enter lúc đang gõ IME (chọn kanji) — chỉ Enter thật mới nhảy ô.
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                focusNext(i);
              }}
              aria-label={`Ô ${blank + 1} — phương án ${i + 1}`}
              placeholder={`Phương án ${i + 1}`}
              className={cn(
                "min-h-10 min-w-0 flex-1 rounded-md border bg-bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus",
                correct === i
                  ? "border-success bg-success/5"
                  : "border-border-default",
              )}
            />
            <CorrectOptionToggle
              label={`phương án ${i + 1}`}
              checked={correct === i}
              onSelect={() => onChange({ ...slot, correct: i })}
            />
            {options.length > MIN_CHOICES_PER_BLANK && (
              <button
                type="button"
                onClick={() => removeOption(i)}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-error/10 hover:text-error"
                aria-label={`Xoá phương án ${i + 1} của ô ${blank + 1}`}
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {options.length < MAX_CHOICES_PER_BLANK && (
        <button
          type="button"
          onClick={addOption}
          className="text-sm text-primary hover:underline"
        >
          + Thêm phương án
        </button>
      )}
    </div>
  );
}
