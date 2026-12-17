"use client";

import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BlankAnswers } from "@/dtos/attempt.dto";
import { BLANK_ANSWER_MAX_LENGTH } from "@/dtos/question.dto";
import { isBlankAnswerAccepted } from "@/lib/fill-blank";
import BlankChoiceGroup from "@/components/student/BlankChoiceGroup";
import BlankExplanationNote from "@/components/student/BlankExplanationNote";

/**
 * Ô nhập của câu điền vào ô trống: mỗi ô một dòng, nhãn 【n】 khớp với nhãn
 * trong đề. Xem lại: hiện chữ học sinh gõ và mọi đáp án hợp lệ của ô.
 * Ô có `choices` (đọc hiểu đục lỗ) là nhóm phương án bấm chọn thay cho ô gõ.
 */
export default function FillBlankInputs({
  name,
  count,
  answers,
  answerKey,
  choices,
  explanations,
  disabled,
  reveal,
  onChange,
}: {
  name: string;
  count: number;
  answers: BlankAnswers | null | undefined;
  /** Phương án từng ô (câu trắc nghiệm ô trống); null = tự gõ. */
  choices?: string[][] | null;
  /** Đáp án hợp lệ từng ô — chỉ có khi xem lại. */
  answerKey?: string[][] | null;
  /** Giải thích riêng từng ô — chỉ hiện khi xem lại (`reveal`). */
  explanations?: string[] | null;
  disabled: boolean;
  reveal: boolean;
  onChange: (next: BlankAnswers) => void;
}) {
  const values = Array.from({ length: count }, (_, i) => answers?.[i] ?? "");
  const setValue = (i: number, next: string) =>
    onChange(
      values.map((v, j) => (j === i ? next || null : v === "" ? null : v)),
    );

  return (
    <ol className={choices?.some((c) => c.length) ? "space-y-4" : "space-y-2"}>
      {values.map((value, i) => {
        const accepted = reveal ? answerKey?.[i] : undefined;
        const right =
          accepted != null && isBlankAnswerAccepted(value, accepted);
        const options = choices?.[i];
        if (options?.length) {
          return (
            <li key={i}>
              <BlankChoiceGroup
                blank={i}
                options={options}
                value={value}
                accepted={accepted}
                explanation={reveal ? explanations?.[i] : undefined}
                disabled={disabled}
                onChange={(next) => setValue(i, next)}
              />
            </li>
          );
        }
        return (
          <li key={i} className="space-y-1">
            <label className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-sm font-semibold text-text-muted">
                【{i + 1}】
              </span>
              <input
                name={`${name}-${i}`}
                value={value}
                disabled={disabled}
                maxLength={BLANK_ANSWER_MAX_LENGTH}
                autoComplete="off"
                onChange={(e) => setValue(i, e.target.value)}
                aria-label={`Ô ${i + 1}`}
                placeholder="Nhập đáp án..."
                className={cn(
                  "min-h-11 min-w-0 flex-1 rounded-xl border bg-bg-surface px-3 py-2 text-base text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:text-sm",
                  accepted == null && "border-border-default",
                  accepted != null && (right ? "border-success" : "border-error"),
                )}
              />
            </label>
            {accepted != null ? (
              <p
                className={cn(
                  "ml-12 inline-flex items-start gap-1 text-xs font-medium",
                  right ? "text-success" : "text-error",
                )}
              >
                {right ? (
                  <Check className="mt-px size-3.5 shrink-0" />
                ) : (
                  <X className="mt-px size-3.5 shrink-0" />
                )}
                <span>
                  Đáp án: {accepted.join(" / ")}
                  {value.trim() === "" ? " · bạn bỏ trống" : ""}
                </span>
              </p>
            ) : null}
            {reveal && (
              <BlankExplanationNote text={explanations?.[i]} className="ml-12" />
            )}
          </li>
        );
      })}
    </ol>
  );
}
