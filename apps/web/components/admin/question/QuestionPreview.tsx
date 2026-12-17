"use client";

import StudentAttemptQuestion from "@/components/student/StudentAttemptQuestion";
import type { AttemptQuestionDto } from "@/dtos/attempt.dto";
import { QuestionTypeDto, countBlanks } from "@/dtos/question.dto";
import { openAudio } from "@/lib/attempt-audio";
import {
  resizeBlankChoices,
  resizeBlankExplanations,
  resizeBlankKey,
} from "@/lib/fill-blank";
import { assertNever } from "@/lib/assert-never";
import { CONTENT_LIMITS } from "@/dtos/content-limits";
import type { QuestionFormValue } from "@/components/admin/question/QuestionFormFields";
import SharedMaterialPanel from "@/components/student/SharedMaterialPanel";

const NOOP = () => {};

/** HTML editor rỗng (`<p></p>`) nhưng vẫn giữ node công thức (phần tử rỗng có `data-latex`). */
function isBlankHtml(html: string): boolean {
  if (/data-latex=/i.test(html)) return false;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";
}

function optionalHtml(html: string): string | null {
  return isBlankHtml(html) ? null : html;
}

type AnswerFields = Pick<
  AttemptQuestionDto,
  | "options"
  | "tfAnswerKey"
  | "tfLabelStyle"
  | "blankCount"
  | "blankAnswerKey"
  | "blankChoices"
  | "blankExplanations"
  | "orderingKey"
  | "correctIndex"
>;

const NO_ANSWER_FIELDS: AnswerFields = {
  options: null,
  tfAnswerKey: undefined,
  tfLabelStyle: null,
  blankCount: null,
  blankAnswerKey: null,
  blankChoices: null,
  blankExplanations: null,
  orderingKey: null,
  correctIndex: null,
};

/** Lựa chọn + đáp án của câu theo loại, như học sinh nhận khi xem lại. */
function previewAnswerFields(value: QuestionFormValue): Partial<AnswerFields> {
  switch (value.type) {
    case QuestionTypeDto.single_choice:
      return { options: value.options, correctIndex: value.correctIndex };
    case QuestionTypeDto.true_false_group:
      return { options: value.statements, tfAnswerKey: value.tfAnswerKey };
    case QuestionTypeDto.true_false:
      return {
        tfAnswerKey: value.tfAnswerKey.slice(0, 1),
        tfLabelStyle: value.tfLabelStyle,
      };
    case QuestionTypeDto.fill_blank: {
      const blankCount = countBlanks(value.content);
      const blankExplanations = resizeBlankExplanations(
        value.blankExplanations,
        blankCount,
      );
      if (value.blankMode === "choice") {
        // Xem trước như học sinh: phương án không trống, phương án đúng là đáp án.
        const slots = resizeBlankChoices(value.blankChoices, blankCount);
        return {
          blankCount,
          blankExplanations,
          blankChoices: slots.map((s) =>
            s.options.map((o) => o.trim()).filter(Boolean),
          ),
          blankAnswerKey: slots.map((s) => {
            const correct =
              s.correct === null ? "" : (s.options[s.correct] ?? "").trim();
            return correct ? [correct] : [];
          }),
        };
      }
      return {
        blankCount,
        blankExplanations,
        blankAnswerKey: resizeBlankKey(value.blankAnswerKey, blankCount).map(
          (answers) => answers.map((a) => a.trim()).filter(Boolean),
        ),
      };
    }
    case QuestionTypeDto.ordering:
      return { options: value.options, orderingKey: value.options };
    case QuestionTypeDto.essay:
      return {};
    default:
      return assertNever(value.type, "question type");
  }
}

/** Chuỗi ô "Giới hạn ký tự" → số hợp lệ 1–max, ngược lại null (không giới hạn). */
function previewEssayMaxChars(raw: string): number | null {
  const n = Number(raw.trim());
  return raw.trim() !== "" &&
    Number.isInteger(n) &&
    n >= 1 &&
    n <= CONTENT_LIMITS.essayMaxChars
    ? n
    : null;
}

/**
 * Xem trước câu hỏi đúng như học sinh thấy sau khi nộp bài (đáp án đúng + giải thích),
 * dùng chính `StudentAttemptQuestion` để render LaTeX/HTML giống hệt phía học sinh.
 */
export default function QuestionPreview({
  value,
  sharedMaterialContent,
  sharedMaterialAudioUrl,
  questionId,
}: {
  value: QuestionFormValue;
  /** Tư liệu dùng chung đang gắn (HTML) — hiện trên câu như học sinh thấy. */
  sharedMaterialContent?: string;
  sharedMaterialAudioUrl?: string | null;
  /** Id câu đang sửa — vị trí trống nối tới câu này hiện số 1 trong xem trước. */
  questionId?: string;
}) {
  if (isBlankHtml(value.content)) {
    return (
      <p className="rounded-xl border border-dashed border-border-default px-4 py-6 text-center text-sm text-text-muted">
        Nhập nội dung câu hỏi để xem trước.
      </p>
    );
  }

  const answerFields = previewAnswerFields(value);
  const question: AttemptQuestionDto = {
    questionId: "preview",
    order: 0,
    pointsPossible: 0,
    type: value.type,
    slot: "required",
    content: value.content,
    ...NO_ANSWER_FIELDS,
    ...answerFields,
    choiceIndex: null,
    essayAnswer: null,
    tfChoices: null,
    // Ô trống: xem trước như bài làm đúng (đáp án đầu tiên) — để trống thì mọi
    // ô báo đỏ "bạn bỏ trống", trông như câu bị sai.
    blankAnswers:
      answerFields.blankAnswerKey?.map((accepted) => accepted[0] ?? "") ??
      null,
    orderAnswer: null,
    markedForReview: false,
    audio: openAudio(value.audio?.url),
    isCorrect: null,
    explanation: optionalHtml(value.explanation),
    answerGuide: optionalHtml(value.answerGuide),
    // Giới hạn đang nhập (hợp lệ) → xem trước có bộ đếm n/N như học sinh thấy.
    essayMaxChars:
      value.type === QuestionTypeDto.essay
        ? previewEssayMaxChars(value.essayMaxChars)
        : null,
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-text-muted">
        Hiển thị như học sinh thấy khi xem lại bài (kèm đáp án đúng và giải thích).
      </p>
      {sharedMaterialContent ? (
        <SharedMaterialPanel
          header={{
            content: sharedMaterialContent,
            audio: openAudio(sharedMaterialAudioUrl),
            firstNumber: 1,
            lastNumber: 1,
          }}
          gapNumbers={new Map(questionId ? [[questionId, 1]] : [])}
        />
      ) : null}
      <StudentAttemptQuestion
        question={question}
        index={0}
        disabled
        reveal
        hidePoints
        onChange={NOOP}
      />
    </div>
  );
}
