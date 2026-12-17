"use client";

import { useRef } from "react";
import { ListChecks, PenLine, Plus, X } from "lucide-react";
import BlankExplanationInput from "@/components/admin/question/BlankExplanationInput";
import FillBlankChoiceSlotFields from "@/components/admin/question/FillBlankChoiceSlotFields";
import {
  BLANK_ANSWER_MAX_LENGTH,
  BLANK_MARKER,
  MAX_ANSWERS_PER_BLANK,
  MAX_BLANKS,
  countBlanks,
} from "@/dtos/question.dto";
import {
  type BlankChoiceSlot,
  resizeBlankChoices,
  resizeBlankExplanations,
  resizeBlankKey,
} from "@/lib/fill-blank";
import { cn } from "@/lib/utils";

type BlankMode = "text" | "choice";

const MODE_OPTIONS: {
  value: BlankMode;
  label: string;
  hint: string;
  icon: typeof PenLine;
}[] = [
  {
    value: "text",
    label: "Học sinh tự gõ",
    hint: "Nhập mọi cách viết chấp nhận được cho từng ô.",
    icon: PenLine,
  },
  {
    value: "choice",
    label: "Chọn phương án",
    hint: "Mỗi ô 2–6 phương án, tick ✓ phương án đúng. Phương án để trống tự bỏ qua.",
    icon: ListChecks,
  },
];

/**
 * Đáp án hợp lệ từng ô của câu điền vào ô trống. Số ô = số `[[___]]` trong đề
 * (thứ tự xuất hiện); mỗi ô nhận nhiều đáp án — học sinh gõ trùng một đáp án
 * (bỏ khoảng trắng đầu/cuối, không phân biệt hoa/thường, số/chữ Latin toàn góc
 * = nửa góc) là đúng. Kana và kanji khác nhau phải nhập thành hai đáp án.
 *
 * Có `choiceMode` thì người soạn chọn thêm được kiểu "Chọn phương án" (đọc hiểu
 * đục lỗ kiểu JLPT): mỗi ô một nhóm phương án đánh số, học sinh bấm chọn.
 */
export default function FillBlankAnswerFields({
  content,
  blankAnswerKey,
  onChange,
  onInsertBlank,
  choiceMode,
  explanations,
}: {
  content: string;
  blankAnswerKey: string[][];
  onChange: (blankAnswerKey: string[][]) => void;
  onInsertBlank: () => void;
  /** Bật lựa chọn kiểu trả lời trắc nghiệm; thiếu = chỉ tự gõ (vd nhập bằng AI). */
  choiceMode?: {
    mode: BlankMode;
    slots: BlankChoiceSlot[];
    onModeChange: (mode: BlankMode) => void;
    onSlotsChange: (slots: BlankChoiceSlot[]) => void;
  };
  /** Giải thích riêng từng ô (cả hai chế độ); thiếu = không có ô giải thích. */
  explanations?: {
    values: string[];
    onChange: (values: string[]) => void;
  };
}) {
  const count = countBlanks(content);
  const key = resizeBlankKey(blankAnswerKey, count);
  const isChoice = choiceMode?.mode === "choice";
  const slots = isChoice ? resizeBlankChoices(choiceMode.slots, count) : [];
  const explanationValues = explanations
    ? resizeBlankExplanations(explanations.values, count)
    : [];
  const explanationField = (blank: number) =>
    explanations ? (
      <BlankExplanationInput
        blank={blank}
        value={explanationValues[blank]}
        onChange={(next) =>
          explanations.onChange(
            explanationValues.map((e, i) => (i === blank ? next : e)),
          )
        }
      />
    ) : null;

  const setAnswers = (blank: number, answers: string[]) =>
    onChange(key.map((a, i) => (i === blank ? answers : a)));
  // Ô đáp án vừa thêm cần focus ngay — không thì người soạn gõ tiếp vẫn nối
  // vào ô cũ đang focus. Ref callback chạy khi input mới mount.
  const pendingFocusRef = useRef<string | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-text-muted">
          Đáp án từng ô ({count}/{MAX_BLANKS} ô)
        </span>
        <button
          type="button"
          onClick={onInsertBlank}
          disabled={count >= MAX_BLANKS}
          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border-default px-3 text-sm text-primary hover:border-primary/50 disabled:opacity-50"
        >
          <Plus className="size-4" aria-hidden />
          Chèn ô trống
        </button>
      </div>
      {choiceMode && (
        <div className="space-y-1.5">
          <div
            role="radiogroup"
            aria-label="Cách học sinh trả lời"
            className="grid grid-cols-2 gap-2"
          >
            {MODE_OPTIONS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={choiceMode.mode === value}
                onClick={() => choiceMode.onModeChange(value)}
                className={cn(
                  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors",
                  choiceMode.mode === value
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border-default text-text-secondary hover:border-primary/50",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-text-muted">
            {MODE_OPTIONS.find((o) => o.value === choiceMode.mode)?.hint}
          </p>
        </div>
      )}
      {count === 0 ? (
        <p className="text-xs text-text-muted">
          Đặt con trỏ trong đề tại chỗ cần điền rồi bấm “Chèn ô trống” (hoặc
          gõ <code>{BLANK_MARKER}</code>).
        </p>
      ) : isChoice ? (
        <ol className="space-y-3">
          {slots.map((slot, blank) => (
            <li
              key={blank}
              className="space-y-3 rounded-lg border border-border-default p-3"
            >
              <FillBlankChoiceSlotFields
                blank={blank}
                slot={slot}
                onChange={(next) =>
                  choiceMode.onSlotsChange(
                    slots.map((s, i) => (i === blank ? next : s)),
                  )
                }
              />
              {explanationField(blank)}
            </li>
          ))}
        </ol>
      ) : (
        <ol className="space-y-3">
          {key.map((answers, blank) => (
            <li
              key={blank}
              className="space-y-2 rounded-lg border border-border-default p-3"
            >
              <span className="text-xs font-semibold text-text-secondary">
                Ô 【{blank + 1}】
              </span>
              {answers.map((answer, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    ref={(node) => {
                      if (node && pendingFocusRef.current === `${blank}-${i}`) {
                        pendingFocusRef.current = null;
                        node.focus();
                      }
                    }}
                    value={answer}
                    maxLength={BLANK_ANSWER_MAX_LENGTH}
                    onChange={(e) =>
                      setAnswers(
                        blank,
                        answers.map((a, j) => (j === i ? e.target.value : a)),
                      )
                    }
                    aria-label={`Ô ${blank + 1} — đáp án ${i + 1}`}
                    placeholder={i === 0 ? "Đáp án" : "Đáp án khác (tuỳ chọn)"}
                    className="min-w-0 flex-1 rounded-md border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  />
                  {answers.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAnswers(
                          blank,
                          answers.filter((_, j) => j !== i),
                        )
                      }
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-error/10 hover:text-error"
                      aria-label={`Xoá đáp án ${i + 1} của ô ${blank + 1}`}
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  )}
                </div>
              ))}
              {answers.length < MAX_ANSWERS_PER_BLANK && (
                <button
                  type="button"
                  onClick={() => {
                    pendingFocusRef.current = `${blank}-${answers.length}`;
                    setAnswers(blank, [...answers, ""]);
                  }}
                  className="text-sm text-primary hover:underline"
                >
                  + Thêm đáp án hợp lệ
                </button>
              )}
              {explanationField(blank)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
