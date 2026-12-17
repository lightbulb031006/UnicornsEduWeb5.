"use client";

import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { isBlankAnswerAccepted } from "@/lib/fill-blank";
import BlankExplanationNote from "@/components/student/BlankExplanationNote";

/**
 * Một ô trắc nghiệm của câu đọc hiểu đục lỗ: nhãn 【n】 khớp với đề, phương án
 * đánh số 1, 2, 3… (như JLPT), bấm để chọn — bấm lại phương án đang chọn để bỏ.
 * Học sinh gửi chữ của phương án nên chấm giống ô tự gõ.
 *
 * Xem lại (`accepted`): phương án đúng viền xanh ✓, phương án đã chọn mà sai
 * viền đỏ ✗.
 */
export default function BlankChoiceGroup({
  blank,
  options,
  value,
  accepted,
  explanation,
  disabled,
  onChange,
}: {
  /** Số thứ tự ô (0-based). */
  blank: number;
  options: string[];
  /** Chữ phương án đang chọn; "" = chưa chọn. */
  value: string;
  /** Đáp án của ô — chỉ có khi xem lại. */
  accepted?: string[] | null;
  /** Giải thích riêng của ô — chỉ hiện khi xem lại. */
  explanation?: string | null;
  disabled: boolean;
  onChange: (next: string) => void;
}) {
  const reveal = accepted != null;
  const right = reveal && isBlankAnswerAccepted(value, accepted);
  const correctNo = reveal
    ? options.findIndex((o) => isBlankAnswerAccepted(o, accepted)) + 1
    : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-text-muted">
          【{blank + 1}】
        </span>
        {!reveal && !value && (
          <span className="text-xs text-text-muted">Chọn một phương án</span>
        )}
      </div>
      <div
        role="radiogroup"
        aria-label={`Ô ${blank + 1}`}
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {options.map((option, i) => {
          const selected = value !== "" && value === option;
          const isKey = reveal && isBlankAnswerAccepted(option, accepted);
          const wrongPick = reveal && selected && !isKey;
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(selected ? "" : option)}
              className={cn(
                "flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-base transition-colors sm:text-sm",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus",
                "disabled:cursor-default",
                !reveal &&
                  (selected
                    ? "border-primary bg-primary/10 text-text-primary"
                    : "border-border-default bg-bg-surface text-text-primary hover:border-primary/50 disabled:hover:border-border-default"),
                isKey && "border-success bg-success/10 text-text-primary",
                wrongPick && "border-error bg-error/10 text-text-primary",
                reveal &&
                  !isKey &&
                  !wrongPick &&
                  "border-border-default bg-bg-surface text-text-muted",
              )}
            >
              <span
                className={cn(
                  "inline-flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
                  selected && !reveal
                    ? "border-primary bg-primary text-text-inverse"
                    : isKey
                      ? "border-success bg-success text-text-inverse"
                      : wrongPick
                        ? "border-error bg-error text-text-inverse"
                        : "border-border-default text-text-muted",
                )}
                aria-hidden
              >
                {isKey ? (
                  <Check className="size-4" strokeWidth={3} />
                ) : wrongPick ? (
                  <X className="size-4" strokeWidth={3} />
                ) : (
                  i + 1
                )}
              </span>
              <span className="min-w-0 break-words">{option}</span>
            </button>
          );
        })}
      </div>
      {reveal && (
        <p
          className={cn(
            "inline-flex items-start gap-1 text-xs font-medium",
            right ? "text-success" : "text-error",
          )}
        >
          {right ? (
            <Check className="mt-px size-3.5 shrink-0" />
          ) : (
            <X className="mt-px size-3.5 shrink-0" />
          )}
          <span>
            {right
              ? "Bạn chọn đúng"
              : `Đáp án: ${correctNo > 0 ? `${correctNo}. ` : ""}${accepted.join(" / ")}${value.trim() === "" ? " · bạn bỏ trống" : ""}`}
          </span>
        </p>
      )}
      {reveal && <BlankExplanationNote text={explanation} />}
    </div>
  );
}
