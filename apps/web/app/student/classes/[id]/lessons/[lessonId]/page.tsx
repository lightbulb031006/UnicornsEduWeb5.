"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  PlayCircle,
  Calendar,
  BookOpen,
  AlertCircle,
  FileText,
  List,
  CheckCircle,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import {
  getMyClassDetail,
  getMyClassLesson,
  getMyLessonQuizzes,
  getMyQuizAnswers,
  recordMyTheoryLessonView,
  submitMyQuizAnswers,
} from "@/lib/apis/student-class.api";
import { getStudentClassContent } from "@/lib/apis/class.api";
import { Skeleton } from "@/components/ui/skeleton";
import ProtectedVideoPlayer from "@/components/ui/ProtectedVideoPlayer";
import { Card, CardContent } from "@/components/ui/card";
import MathContent from "@/components/ui/MathContent";
import QuestionAudio from "@/components/student/QuestionAudio";
import { cn } from "@/lib/utils";
import CompoundBlock from "@/components/student/CompoundBlock";
import type {
  LessonQuizQuestion,
  LessonQuizAnswer,
} from "@/dtos/course-content.dto";
import type { BlankAnswers, TrueFalseChoices } from "@/dtos/attempt.dto";
import FillBlankInputs from "@/components/student/FillBlankInputs";
import OrderingCards from "@/components/student/OrderingCards";
import { numberBlanks } from "@/lib/fill-blank";
import { isLightQuizAnswerCorrect } from "@/lib/light-quiz";
import { assertNever } from "@/lib/assert-never";
import TrueFalseStatements from "@/components/student/TrueFalseStatements";
import TrueFalseChoice from "@/components/student/TrueFalseChoice";
import EssayAnswerInput from "@/components/student/EssayAnswerInput";
import SharedMaterialPanel from "@/components/student/SharedMaterialPanel";
import MaterialBlock from "@/components/student/MaterialBlock";
import { openAudio } from "@/lib/attempt-audio";
import {
  compoundSegments,
  materialHeaders,
  materialSegments,
} from "@/lib/exam-layout";
import { CONTENT_LIMITS, overLimitMessage } from "@/dtos/content-limits";
import { formatVnDate } from "@/lib/formatters";
import { studentClassLessonsHref } from "@/lib/course-content-routes";

function formatDate(date?: Date | string | null): string {
  if (!date) return "—";
  try {
    return formatVnDate(new Date(date));
  } catch {
    return "—";
  }
}

export default function StudentTopicDetailPage() {
  const params = useParams();
  const classId = params.id as string;
  const lessonId = params.lessonId as string;
  const queryClient = useQueryClient();
  const recordedTheoryViewKeyRef = useRef<string | null>(null);

  const { data: classDetail } = useQuery({
    queryKey: ["student-class-detail", classId],
    queryFn: () => getMyClassDetail(classId),
    staleTime: 60_000,
  });

  const {
    data: topic,
    isLoading: topicLoading,
    isError: topicError,
    error: topicErr,
  } = useQuery({
    queryKey: ["student-class-lesson", classId, lessonId],
    queryFn: () => getMyClassLesson(classId, lessonId),
    staleTime: 60_000,
  });

  const { mutate: recordTheoryTopicView } = useMutation({
    mutationFn: recordMyTheoryLessonView,
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: ["class-theory-progress", variables.classId],
      });
    },
  });

  useEffect(() => {
    if (topic?.kind !== "theory") return;
    const viewKey = `${classId}:${lessonId}`;
    if (recordedTheoryViewKeyRef.current === viewKey) return;
    recordedTheoryViewKeyRef.current = viewKey;
    recordTheoryTopicView({ classId, lessonId });
  }, [classId, recordTheoryTopicView, topic?.kind, lessonId]);

  const isLoading = topicLoading;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2">
          <Skeleton className="h-5 w-48 rounded-md" />
        </div>
        <div className="rounded-2xl border border-border-default bg-bg-surface p-5 sm:p-6 shadow-sm space-y-3">
          <Skeleton className="h-5 w-28 rounded-full" />
          <Skeleton className="h-8 w-3/4 sm:w-1/2 rounded-lg" />
          <Skeleton className="h-4 w-40 rounded-md" />
        </div>
        <div className="space-y-6">
          <div className="max-w-4xl mx-auto w-full space-y-2">
            <Skeleton className="w-full aspect-video rounded-2xl" />
          </div>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (topicError || !topic) {
    const errorMessage =
      (topicErr as { response?: { data?: { message?: string } } })?.response
        ?.data?.message ??
      "Không tìm thấy tiết học hoặc bạn không có quyền truy cập tiết học của lớp này.";

    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2 text-sm text-text-muted">
          <Link
            href={studentClassLessonsHref(classId)}
            className="inline-flex items-center gap-1 font-medium text-text-muted transition-colors hover:text-primary"
          >
            <ChevronLeft className="size-4" />
            Quay lại lớp học
          </Link>
        </div>

        <div className="rounded-2xl border border-error/30 bg-error/10 p-6 sm:p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-error/20 text-error">
            <AlertCircle className="size-6" />
          </div>
          <h2 className="text-base font-semibold text-text-primary">
            Không tải được tiết học
          </h2>
          <p className="mt-1 text-sm text-text-muted max-w-md mx-auto">
            {errorMessage}
          </p>
          <div className="mt-5">
            <Link
              href={studentClassLessonsHref(classId)}
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-text-inverse transition-colors hover:bg-primary-hover"
            >
              Về lớp học
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isPractice = topic.kind === "practice";
  if (isPractice) {
    return (
      <PracticeLessonRedirect
        classId={classId}
        lessonId={lessonId}
        title={topic.title}
      />
    );
  }
  const hasVideo = Boolean(topic.hasVideo);
  const hasContent = Boolean(topic.content);

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm text-text-muted">
        <Link
          href="/student"
          className="font-medium text-text-muted transition-colors hover:text-primary"
        >
          Lớp học
        </Link>
        <span>/</span>
        <Link
          href={studentClassLessonsHref(classId)}
          className="inline-flex items-center gap-1 font-medium text-text-muted transition-colors hover:text-primary max-w-[200px] sm:max-w-xs truncate"
        >
          {classDetail?.className || "Chi tiết lớp"}
        </Link>
        <span>/</span>
        <span className="font-semibold text-text-primary max-w-[220px] sm:max-w-sm truncate">
          {topic.title}
        </span>
      </div>

      {/* Header */}
      <header className="rounded-2xl border border-border-default bg-bg-surface p-5 sm:p-6 shadow-sm">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              <BookOpen className="size-3.5" />
              Tiết lý thuyết
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold text-text-primary">
            {topic.title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted pt-1 border-t border-border-subtle">
            <span className="inline-flex items-center gap-1">
              <Calendar className="size-3.5 text-text-muted/70" />
              Ngày đăng:{" "}
              <strong className="font-medium text-text-secondary">
                {formatDate(topic.createdAt)}
              </strong>
            </span>
          </div>
        </div>
      </header>

      {/* Video */}
      {hasVideo && (
        <section
          aria-label="Video tiết học"
          className="space-y-3 max-w-4xl mx-auto w-full"
        >
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary flex items-center gap-1.5">
              <PlayCircle className="size-4" />
              {topic.title || "Video tiết học"}
            </span>
            <span className="text-[11px] text-text-muted">
              Bảo mật nội dung
            </span>
          </div>
          <div className="overflow-hidden rounded-2xl shadow-xl border border-border-default bg-black">
            <ProtectedVideoPlayer
              source={{ kind: "lesson", classId, lessonId }}
              title={topic.title}
            />
          </div>
        </section>
      )}

      {/* Content */}
      {hasContent && (
        <section aria-label="Nội dung tiết học" className="w-full">
          <Card className="rounded-2xl border border-border-default bg-bg-surface shadow-sm">
            <CardContent className="p-5 sm:p-7 md:p-8">
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border-subtle">
                <FileText className="size-4 text-primary" />
                <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-text-secondary">
                  {topic.title || "Nội dung chi tiết"}
                </h2>
              </div>
              <div className="text-text-primary text-sm sm:text-base leading-relaxed">
                <MathContent content={topic.content!} markdown />
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {/* Quiz Section */}
      <LessonQuizSection classId={classId} lessonId={lessonId} />

      {!hasVideo && !hasContent && (
        <div className="rounded-2xl border border-dashed border-border-default bg-bg-surface p-10 text-center text-sm text-text-muted">
          Tiết học này hiện chưa có nội dung văn bản hoặc video đính kèm.
        </div>
      )}
    </div>
  );
}

function PracticeLessonRedirect({
  classId,
  lessonId,
  title,
}: {
  classId: string;
  lessonId: string;
  title: string;
}) {
  const router = useRouter();
  const { data: items } = useQuery({
    queryKey: ["student-class-content", classId],
    queryFn: () => getStudentClassContent(classId),
  });
  const assignment = items?.find(
    (item) => item.lessonId === lessonId && item.lessonKind === "practice",
  );

  useEffect(() => {
    if (assignment) {
      router.replace(
        `/student/classes/${classId}/assignments/${assignment.id}`,
      );
    }
  }, [assignment, classId, router]);

  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">
        Đang mở tiết thực hành «{title}»…
      </p>
      <Skeleton className="h-32 w-full rounded-2xl" />
    </div>
  );
}

// ─── Lecture Quiz Section ─────────────────────────────────────

type QuizDraftAnswer = {
  choiceIndex?: number | null;
  essayAnswer?: string | null;
  tfChoices?: TrueFalseChoices | null;
  blankAnswers?: BlankAnswers | null;
  orderAnswer?: string[] | null;
};

function LessonQuizSection({
  classId,
  lessonId,
}: {
  classId: string;
  lessonId: string;
}) {
  const queryClient = useQueryClient();
  const [draftAnswers, setDraftAnswers] = useState<
    Record<string, QuizDraftAnswer>
  >({});

  const { data: quizzes = [], isLoading: quizzesLoading } = useQuery({
    queryKey: ["student-lesson-quizzes", classId, lessonId],
    queryFn: () => getMyLessonQuizzes(classId, lessonId),
    staleTime: 60_000,
  });

  const { data: savedAnswers = [] } = useQuery({
    queryKey: ["student-quiz-answers", classId, lessonId],
    queryFn: () => getMyQuizAnswers(classId, lessonId),
    staleTime: 60_000,
  });
  const quizMaterials = materialHeaders(
    quizzes,
    (q) => withOpenAudio(q.question.sharedMaterial),
    (i) => quizNumber(quizzes, i),
  );
  const quizGapNumbers = new Map(
    quizzes.map((q, i) => [q.questionId, quizNumber(quizzes, i)]),
  );

  const submitMutation = useMutation({
    mutationFn: () => {
      const answers = quizzes.map((q) => ({
        questionId: q.questionId,
        choiceIndex: draftAnswers[q.questionId]?.choiceIndex ?? null,
        essayAnswer: draftAnswers[q.questionId]?.essayAnswer ?? null,
        tfChoices: draftAnswers[q.questionId]?.tfChoices ?? null,
        blankAnswers: draftAnswers[q.questionId]?.blankAnswers ?? null,
        orderAnswer: draftAnswers[q.questionId]?.orderAnswer ?? null,
      }));
      if (
        answers.some(
          (a) => (a.essayAnswer?.length ?? 0) > CONTENT_LIMITS.essayAnswer,
        )
      ) {
        throw new Error(
          overLimitMessage("Câu trả lời", CONTENT_LIMITS.essayAnswer),
        );
      }
      return submitMyQuizAnswers(classId, lessonId, answers);
    },
    onSuccess: () => {
      toast.success("Đã nộp bài tập ôn nhẹ.");
      queryClient.invalidateQueries({
        queryKey: ["student-quiz-answers", classId, lessonId],
      });
    },
    onError: (error) => {
      toast.error(
        error instanceof Error
          ? error.message
          : "Không thể nộp bài. Vui lòng thử lại.",
      );
    },
  });

  if (quizzesLoading) {
    return (
      <Card className="rounded-2xl border border-border-default bg-bg-surface shadow-sm">
        <CardContent className="p-5 sm:p-7">
          <Skeleton className="h-5 w-48 mb-4" />
          <Skeleton className="h-24 w-full mb-3" />
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (quizzes.length === 0) return null;

  const hasSavedAnswers = savedAnswers.length > 0;

  return (
    <section aria-label="Bài tập ôn nhẹ" className="w-full">
      <Card className="rounded-2xl border border-border-default bg-bg-surface shadow-sm">
        <CardContent className="p-5 sm:p-7 md:p-8">
          <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border-subtle">
            <CheckCircle className="size-4 text-primary" />
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-text-secondary">
              Bài tập ôn nhẹ — {quizzes.length} câu hỏi
            </h2>
          </div>

          {hasSavedAnswers ? (
            <QuizReview answers={savedAnswers} />
          ) : (
            <div className="space-y-4">
              {compoundSegments(
                materialSegments(quizMaterials),
                quizzes,
                (q) => q.compound,
                (i) => quizNumber(quizzes, i),
              ).map(({ header, indices, compound }) => {
                const inputs = indices.map((idx) => {
                  const quiz = quizzes[idx];
                  return (
                    <QuizQuestionInput
                      key={quiz.questionId}
                      quiz={quiz}
                      index={idx}
                      value={draftAnswers[quiz.questionId]}
                      onChange={(val) =>
                        setDraftAnswers((prev) => ({
                          ...prev,
                          [quiz.questionId]: val,
                        }))
                      }
                    />
                  );
                });
                const key = quizzes[indices[0]].questionId;
                // -1rem: dính sát dưới navbar (xem ghi chú ở student layout).
                return header ? (
                  <MaterialBlock
                    key={key}
                    header={header}
                    gapNumbers={quizGapNumbers}
                    stickyTop="-1rem"
                    className="space-y-4"
                  >
                    {inputs}
                  </MaterialBlock>
                ) : compound ? (
                  <CompoundBlock key={key} {...compound}>
                    {inputs}
                  </CompoundBlock>
                ) : (
                  <Fragment key={key}>{inputs}</Fragment>
                );
              })}
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => submitMutation.mutate()}
                  disabled={submitMutation.isPending}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-medium text-text-inverse transition-colors hover:bg-primary-hover disabled:opacity-50"
                >
                  <Send className="size-4" />
                  {submitMutation.isPending ? "Đang nộp..." : "Nộp bài"}
                </button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

// ─── Quiz Question Input ─────────────────────────────────────

function QuizQuestionInput({
  quiz,
  index,
  value,
  onChange,
}: {
  quiz: LessonQuizQuestion;
  index: number;
  value?: QuizDraftAnswer;
  onChange: (val: QuizDraftAnswer) => void;
}) {
  const isSingleChoice = quiz.question.type === "single_choice";

  return (
    <div className="rounded-xl border border-border-default p-4">
      <div className="text-sm font-medium text-text-primary mb-3">
        <span className="text-primary mr-1">
          Câu {quiz.label ?? index + 1}.
        </span>
        <MathContent
          content={
            quiz.question.type === "fill_blank"
              ? numberBlanks(quiz.question.content)
              : quiz.question.content
          }
          className="inline [&>p:first-child]:inline"
        />
      </div>
      {quiz.question.audioUrl ? (
        <div className="mb-3">
          <QuestionAudio url={quiz.question.audioUrl} />
        </div>
      ) : null}

      <QuizAnswerField quiz={quiz} value={value} onChange={onChange} />
      {!isSingleChoice &&
        (value?.essayAnswer?.length ?? 0) > CONTENT_LIMITS.essayAnswer && (
          <p className="mt-1 text-xs text-error">
            {overLimitMessage("Câu trả lời", CONTENT_LIMITS.essayAnswer)}
          </p>
        )}
    </div>
  );
}

/** Ô trả lời ôn nhẹ theo loại câu. */
function QuizAnswerField({
  quiz,
  value,
  onChange,
}: {
  quiz: LessonQuizQuestion;
  value?: QuizDraftAnswer;
  onChange: (val: QuizDraftAnswer) => void;
}) {
  const options: string[] = quiz.question.options ?? [];
  switch (quiz.question.type) {
    case "ordering":
      return (
        <OrderingCards
          cards={options}
          orderAnswer={value?.orderAnswer}
          disabled={false}
          reveal={false}
          onChange={(orderAnswer) => onChange({ orderAnswer })}
        />
      );
    case "fill_blank":
      return (
        <FillBlankInputs
          name={`quiz-${quiz.questionId}`}
          count={quiz.question.blankCount ?? 0}
          choices={quiz.question.blankChoices}
          answers={value?.blankAnswers}
          disabled={false}
          reveal={false}
          onChange={(blankAnswers) => onChange({ blankAnswers })}
        />
      );
    case "true_false":
      return (
        <TrueFalseChoice
          choices={value?.tfChoices}
          labelStyle={quiz.question.tfLabelStyle}
          disabled={false}
          reveal={false}
          onChange={(tfChoices) => onChange({ tfChoices })}
        />
      );
    case "true_false_group":
      return (
        <TrueFalseStatements
          name={`quiz-${quiz.questionId}`}
          statements={options}
          choices={value?.tfChoices ?? null}
          disabled={false}
          reveal={false}
          onChange={(tfChoices) => onChange({ tfChoices })}
        />
      );
    case "single_choice":
      return (
        <div className="space-y-2">
          {options.map((opt, i) => (
            <label
              key={i}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                value?.choiceIndex === i
                  ? "border-primary bg-primary/5 text-text-primary"
                  : "border-border-default hover:bg-bg-secondary/50 text-text-secondary",
              )}
            >
              <input
                type="radio"
                name={`quiz-${quiz.questionId}`}
                checked={value?.choiceIndex === i}
                onChange={() => onChange({ choiceIndex: i })}
                className="accent-primary"
              />
              <span className="font-medium text-text-muted mr-1">
                {String.fromCharCode(65 + i)}.
              </span>
              <MathContent content={opt} className="text-sm" />
            </label>
          ))}
        </div>
      );
    case "essay":
      return (
        <EssayAnswerInput
          value={value?.essayAnswer}
          size={quiz.question.essayInputSize}
          maxChars={quiz.question.essayMaxChars}
          rows={4}
          className="rounded-lg"
          onChange={(essayAnswer) => onChange({ essayAnswer })}
        />
      );
    default:
      return assertNever(quiz.question.type, "question type");
  }
}

// ─── Quiz Review (after submission) ──────────────────────────

/** Ôn nhẹ: audio tư liệu không giới hạn lượt nghe. */
function withOpenAudio(
  material:
    | { id: string; content: string; audioUrl?: string | null }
    | null
    | undefined,
) {
  return material
    ? {
        id: material.id,
        content: material.content,
        audio: openAudio(material.audioUrl),
      }
    : material;
}

/** Số câu (phần trước dấu chấm của nhãn "3.1"); không có nhãn thì i + 1. */
function quizNumber(rows: { label?: string | null }[], i: number): number {
  const n = Number.parseInt(rows[i]?.label ?? "", 10);
  return Number.isNaN(n) ? i + 1 : n;
}

function QuizReview({ answers }: { answers: LessonQuizAnswer[] }) {
  const reviewMaterials = materialHeaders(
    answers,
    (a) => withOpenAudio(a.question.sharedMaterial),
    (i) => quizNumber(answers, i),
  );
  const reviewGapNumbers = new Map(
    answers.map((a, i) => [a.questionId, quizNumber(answers, i)]),
  );
  return (
    <div className="space-y-4">
      <p className="text-xs text-text-muted mb-2">
        Bạn đã nộp bài. Dưới đây là câu trả lời của bạn kèm đáp án đúng.
      </p>
      {compoundSegments(
        answers.map((_, i) => ({ header: null, indices: [i] })),
        answers,
        (a) => a.compound,
        (i) => quizNumber(answers, i),
      ).map(({ indices, compound }) => {
        const items = indices.map((idx) => {
          const ans = answers[idx];
          const isCorrect = isLightQuizAnswerCorrect(ans);
          const isEssay = ans.question.type === "essay";
          return (
            <Fragment key={ans.questionId}>
              {reviewMaterials[idx] && (
                <SharedMaterialPanel
                  header={reviewMaterials[idx]}
                  gapNumbers={reviewGapNumbers}
                />
              )}
              <div
                className={cn(
                  "rounded-xl border p-4",
                  isCorrect
                    ? "border-success/30 bg-success/5"
                    : isEssay
                      ? "border-border-default"
                      : "border-error/30 bg-error/5",
                )}
              >
                <div className="text-sm font-medium text-text-primary mb-2">
                  <span className="text-primary mr-1">
                    Câu {ans.label ?? idx + 1}.
                  </span>
                  <MathContent
                    content={
                      ans.question.type === "fill_blank"
                        ? numberBlanks(ans.question.content)
                        : ans.question.content
                    }
                    className="inline [&>p:first-child]:inline"
                  />
                </div>
                {ans.question.audioUrl ? (
                  <div className="mb-2">
                    <QuestionAudio url={ans.question.audioUrl} />
                  </div>
                ) : null}

                {/* Student answer */}
                <div className="mb-2">
                  <span className="text-xs font-semibold text-text-muted">
                    Câu trả lời của bạn:{" "}
                  </span>
                  <QuizReviewAnswer ans={ans} />
                </div>

                {/* Correct answer (for single_choice) */}
                {ans.question.type === "single_choice" &&
                  ans.question.correctIndex !== null && (
                    <div className="mb-1">
                      <span className="text-xs font-semibold text-text-muted">
                        Đáp án đúng:{" "}
                      </span>
                      <span className="inline-flex flex-wrap items-baseline gap-1 text-sm font-medium text-success">
                        <span>
                          {String.fromCharCode(65 + ans.question.correctIndex)}.
                        </span>
                        <MathContent
                          content={
                            (ans.question.options ?? [])[
                              ans.question.correctIndex
                            ] ?? ""
                          }
                          className="inline text-sm text-success [&_.katex]:text-success"
                        />
                      </span>
                    </div>
                  )}

                {/* Explanation */}
                {ans.question.explanation && (
                  <div className="mt-2 rounded-lg bg-bg-secondary/50 p-2.5">
                    <span className="text-xs font-semibold text-text-muted">
                      Giải thích:{" "}
                    </span>
                    <MathContent
                      content={ans.question.explanation}
                      className="text-xs text-text-secondary"
                    />
                  </div>
                )}

                {/* Answer guide for essay */}
                {isEssay && ans.question.answerGuide && (
                  <div className="mt-2 rounded-lg bg-bg-secondary/50 p-2.5">
                    <span className="text-xs font-semibold text-text-muted">
                      Hướng dẫn:{" "}
                    </span>
                    <MathContent
                      content={ans.question.answerGuide}
                      className="text-xs text-text-secondary"
                    />
                  </div>
                )}
              </div>
            </Fragment>
          );
        });
        const key = answers[indices[0]].questionId;
        return compound ? (
          <CompoundBlock key={key} {...compound}>
            {items}
          </CompoundBlock>
        ) : (
          <Fragment key={key}>{items}</Fragment>
        );
      })}
    </div>
  );
}

/** Câu trả lời của học sinh khi xem lại ôn nhẹ, theo loại câu. */
function QuizReviewAnswer({ ans }: { ans: LessonQuizAnswer }) {
  switch (ans.question.type) {
    case "ordering":
      return (
        <div className="mt-2">
          <OrderingCards
            cards={ans.question.options ?? []}
            orderAnswer={ans.orderAnswer}
            orderingKey={ans.question.options ?? []}
            disabled
            reveal
            onChange={() => {}}
          />
        </div>
      );
    case "fill_blank":
      return (
        <div className="mt-2">
          <FillBlankInputs
            name={`quiz-review-${ans.questionId}`}
            count={ans.question.blankAnswerKey?.length ?? 0}
            choices={ans.question.blankChoices}
            answers={ans.blankAnswers}
            answerKey={ans.question.blankAnswerKey}
            explanations={ans.question.blankExplanations}
            disabled
            reveal
            onChange={() => {}}
          />
        </div>
      );
    case "true_false":
      return (
        <div className="mt-2">
          <TrueFalseChoice
            choices={ans.tfChoices}
            labelStyle={ans.question.tfLabelStyle}
            answerKey={ans.question.tfAnswerKey}
            disabled
            reveal
            onChange={() => {}}
          />
        </div>
      );
    case "true_false_group":
      return (
        <div className="mt-2">
          <TrueFalseStatements
            name={`quiz-review-${ans.questionId}`}
            statements={ans.question.options ?? []}
            choices={ans.tfChoices ?? null}
            answerKey={ans.question.tfAnswerKey}
            disabled
            reveal
            onChange={() => {}}
          />
        </div>
      );
    case "essay":
      return (
        <p className="mt-1 text-sm text-text-secondary whitespace-pre-wrap">
          {ans.essayAnswer || "(chưa trả lời)"}
        </p>
      );
    case "single_choice":
      return (
        <span className="text-sm text-text-secondary">
          {ans.choiceIndex !== null
            ? `${String.fromCharCode(65 + ans.choiceIndex)}. ${
                (ans.question.options ?? [])[ans.choiceIndex] ?? ""
              }`
            : "(chưa chọn)"}
        </span>
      );
    default:
      return assertNever(ans.question.type, "question type");
  }
}
