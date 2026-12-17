"use client";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import MathContent from "@/components/ui/MathContent";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { numberBlanks } from "@/lib/fill-blank";
import { type Question, QuestionTypeDto } from "@/dtos/question.dto";

type PreviewQuestion = Pick<
  Question,
  "type" | "content" | "options" | "correctIndex" | "blankAnswerKey"
>;

/**
 * Nội dung câu trong danh sách chọn câu: mặc định thu gọn (~2 dòng, mờ dần ở
 * đáy), bấm để mở đủ đề + phương án (tô đáp án đúng). Cắt bằng max-height chứ
 * không dùng line-clamp: đề là HTML nhiều khối (đoạn văn, ảnh, bảng) nên
 * line-clamp không cắt được.
 */
export default function CollapsibleQuestionPreview({
  question,
  children,
}: {
  question: PreviewQuestion;
  /** Dòng phụ dưới nội dung (loại câu, số đáp án…), luôn hiện. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const content =
    question.type === QuestionTypeDto.fill_blank
      ? numberBlanks(question.content)
      : question.content;
  const options = Array.isArray(question.options) ? question.options : [];
  const showOptions =
    question.type === QuestionTypeDto.single_choice ||
    question.type === QuestionTypeDto.ordering;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0 flex-1">
      <CollapsibleTrigger
        className="group block w-full rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        aria-label={open ? "Thu gọn câu hỏi" : "Xem chi tiết câu hỏi"}
      >
        <div
          className={cn(
            "relative text-sm text-text-primary",
            !open &&
              "max-h-11 overflow-hidden [mask-image:linear-gradient(to_bottom,black_55%,transparent)]",
          )}
        >
          <MathContent content={content} />
        </div>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {showOptions && options.length > 0 ? (
          <ol className="mt-2 space-y-1">
            {options.map((opt, i) => {
              const correct =
                question.type === QuestionTypeDto.single_choice &&
                question.correctIndex === i;
              return (
                <li
                  key={i}
                  className={cn(
                    "flex items-start gap-2 rounded-md border px-2 py-1 text-xs",
                    correct
                      ? "border-success/40 bg-success/5 text-text-primary"
                      : "border-border-default/60 text-text-secondary",
                  )}
                >
                  <span className="font-semibold">
                    {question.type === QuestionTypeDto.ordering
                      ? `${i + 1}.`
                      : `${String.fromCharCode(65 + i)}.`}
                  </span>
                  <MathContent content={opt} className="min-w-0 flex-1" />
                  {correct ? (
                    <Check
                      className="size-3.5 shrink-0 text-success"
                      aria-label="Đáp án đúng"
                    />
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        {question.type === QuestionTypeDto.fill_blank &&
        question.blankAnswerKey?.length ? (
          <p className="mt-2 text-xs text-text-secondary">
            Đáp án:{" "}
            {question.blankAnswerKey
              .map((acc, i) => `【${i + 1}】${acc.join(" / ")}`)
              .join("  ")}
          </p>
        ) : null}
      </CollapsibleContent>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {children}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
        >
          {open ? "Thu gọn" : "Xem chi tiết"}
          <ChevronDown
            className={cn("size-3 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </button>
      </div>
    </Collapsible>
  );
}
