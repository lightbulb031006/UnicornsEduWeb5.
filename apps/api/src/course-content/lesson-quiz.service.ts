import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { LessonKind, QuestionType } from 'generated/enums';
import {
  parseBlankAnswerKey,
  parseBlankChoices,
  parseBlankExplanations,
} from '../attempt/fill-blank';
import { lessonUnits, unitLabels } from '../attempt/compound-layout';
import { seededRng, setSlotOf, shuffleOrderingCards } from '../attempt/shuffle';
import { orderQuizAnswers } from './quiz-review-order';
import { loadLmsProfile } from '../lms-profile/lms-profile';
import { normalizeTrueFalseChoices } from '../attempt/grading';
import { resolveAudioRefs } from '../question/audio-asset.service';
import { setQuestionIdsForLesson } from '../question/set-lesson-sync';
import {
  ActionHistoryActor,
  CourseContentSupportService,
} from './course-content-support.service';
import { assertEssayWithinLimit } from '../attempt/essay-limit';

@Injectable()
export class LessonQuizService extends CourseContentSupportService {
  protected readonly logger = new Logger(LessonQuizService.name);

  /** Ký URL audio của câu + tư liệu (một lần gọi storage cho cả lô). */
  private async withQuizAudio<
    T extends {
      question: {
        audioId: string | null;
        sharedMaterial: { audioId: string | null } | null;
      };
    },
  >(rows: T[]) {
    const refs = await resolveAudioRefs(
      this.prisma,
      rows.flatMap((r) => [
        r.question.audioId,
        r.question.sharedMaterial?.audioId,
      ]),
    );
    const urlOf = (id: string | null | undefined) =>
      id ? (refs.get(id)?.url ?? null) : null;
    return rows.map((r) => ({
      ...r,
      question: {
        ...r.question,
        audioUrl: urlOf(r.question.audioId),
        sharedMaterial: r.question.sharedMaterial && {
          ...r.question.sharedMaterial,
          audioUrl: urlOf(r.question.sharedMaterial.audioId),
        },
      },
    }));
  }

  /**
   * Xếp câu bài ôn theo bố cục tiết: câu đứng riêng, Bộ câu hỏi (liền khối) và
   * Câu lớn (yêu cầu chung + các ý) — kèm nhãn hiển thị ("3", "4.1") và câu lớn
   * chứa câu. Ôn nhẹ không có điểm nên câu lớn chỉ để hiển thị.
   */
  private async layoutQuizzes<
    T extends {
      id: string;
      order: number;
      compoundId: string | null;
      question: { sharedMaterialId: string | null; setPosition: number | null };
    },
  >(lessonId: string, rows: T[]) {
    const compounds = await this.prisma.compoundQuestion.findMany({
      where: { lessonId },
      select: { id: true, order: true, prompt: true },
    });
    const promptOf = new Map(compounds.map((c) => [c.id, c.prompt]));
    const units = lessonUnits(rows, compounds, {
      idOf: (r) => r.id,
      orderOf: (r) => r.order,
      compoundOf: (r) => r.compoundId,
      setOf: (r) => setSlotOf(r.question),
    });
    const labels = unitLabels(units);
    return units
      .flatMap((u) =>
        u.items.map((row) => ({
          row,
          compound:
            u.kind === 'compound'
              ? { id: u.compoundId, prompt: promptOf.get(u.compoundId) ?? '' }
              : null,
        })),
      )
      .map(({ row, compound }, i) => ({ ...row, label: labels[i], compound }));
  }

  private async loadTheoryLesson(lessonId: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
    });
    if (!lesson) {
      throw new NotFoundException(`Lesson ${lessonId} not found`);
    }
    if (lesson.kind !== LessonKind.theory) {
      throw new BadRequestException('Chỉ tiết lý thuyết mới có bài tập ôn nhẹ');
    }
    return lesson;
  }

  /** Thứ tự kế tiếp ở cấp ngoài cùng: sau mọi câu đứng riêng và mọi câu lớn. */
  private async nextTopOrder(lessonId: string): Promise<number> {
    const [quizzes, compounds] = await Promise.all([
      this.prisma.lessonQuiz.aggregate({
        where: { lessonId, compoundId: null },
        _max: { order: true },
      }),
      this.prisma.compoundQuestion.aggregate({
        where: { lessonId },
        _max: { order: true },
      }),
    ]);
    return Math.max(quizzes._max.order ?? -1, compounds._max.order ?? -1) + 1;
  }

  async linkQuizQuestions(
    lessonId: string,
    questionIds: string[],
    actor: ActionHistoryActor,
    compoundId: string | null = null,
  ): Promise<void> {
    const lesson = await this.loadTheoryLesson(lessonId);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);

    if (lesson.courseId) {
      const questions = await this.prisma.question.findMany({
        where: {
          id: { in: questionIds },
          courseId: lesson.courseId,
          deletedAt: null,
        },
        select: { id: true, sharedMaterialId: true },
      });
      if (questions.length !== questionIds.length) {
        throw new BadRequestException(
          'Một số câu hỏi không thuộc khoá học này',
        );
      }
      // Bộ câu hỏi vào bài ôn theo cả bộ (ADR 2026-10-09-question-set).
      if (questions.some((q) => q.sharedMaterialId)) {
        throw new BadRequestException('Câu thuộc bộ — thêm cả bộ vào bài ôn.');
      }
    }

    // Nối cuối bài ôn, hoặc cuối câu lớn khi gắn làm ý.
    let nextOrder: number;
    if (compoundId) {
      if (!loadLmsProfile(process.env).compoundQuestions) {
        throw new BadRequestException(
          'Hồ sơ môn của hệ thống không có câu lớn.',
        );
      }
      const compound = await this.prisma.compoundQuestion.findUnique({
        where: { id: compoundId },
        select: { lessonId: true },
      });
      if (!compound || compound.lessonId !== lessonId) {
        throw new NotFoundException('Câu lớn không có trong tiết.');
      }
      const { _max } = await this.prisma.lessonQuiz.aggregate({
        where: { lessonId, compoundId },
        _max: { order: true },
      });
      nextOrder = (_max.order ?? -1) + 1;
    } else {
      nextOrder = await this.nextTopOrder(lessonId);
    }

    await this.prisma.$transaction(async (tx) => {
      for (const questionId of questionIds) {
        const existing = await tx.lessonQuiz.findUnique({
          where: { lessonId_questionId: { lessonId, questionId } },
        });
        if (!existing) {
          await tx.lessonQuiz.create({
            data: { lessonId, questionId, compoundId, order: nextOrder++ },
          });
        }
      }

      await this.actionHistory.recordCreate(tx, {
        entityType: 'lesson_quiz',
        entityId: lessonId,
        actor,
        afterValue: { lessonId, questionIds },
      });
    });

    this.logger.log(
      `Quiz questions linked to lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  async unlinkQuizQuestion(
    lessonId: string,
    questionId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const lesson = await this.loadTheoryLesson(lessonId);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);

    const link = await this.prisma.lessonQuiz.findUnique({
      where: { lessonId_questionId: { lessonId, questionId } },
      include: { question: { select: { sharedMaterialId: true } } },
    });
    if (!link) {
      throw new NotFoundException('Câu hỏi chưa được gắn vào tiết học này');
    }
    if (link.question.sharedMaterialId) {
      throw new BadRequestException('Câu thuộc bộ — gỡ cả bộ khỏi bài ôn.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.lessonQuiz.delete({
        where: { lessonId_questionId: { lessonId, questionId } },
      });

      await this.actionHistory.recordDelete(tx, {
        entityType: 'lesson_quiz',
        entityId: lessonId,
        actor,
        beforeValue: link,
      });
    });

    this.logger.log(
      `Quiz question ${questionId} unlinked from lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  /** Thêm nguyên Bộ câu hỏi vào bài ôn: mọi câu theo thứ tự bộ, nối cuối. */
  async addSetToQuiz(
    lessonId: string,
    sharedMaterialId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const lesson = await this.loadTheoryLesson(lessonId);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);

    const questionIds = await setQuestionIdsForLesson(
      this.prisma,
      sharedMaterialId,
      lesson.courseId,
    );
    const already = await this.prisma.lessonQuiz.count({
      where: { lessonId, question: { sharedMaterialId } },
    });
    if (already > 0) throw new BadRequestException('Bộ đã có trong bài ôn.');

    const start = await this.nextTopOrder(lessonId);
    await this.prisma.$transaction(async (tx) => {
      await tx.lessonQuiz.createMany({
        data: questionIds.map((questionId, i) => ({
          lessonId,
          questionId,
          order: start + i,
        })),
      });
      await this.actionHistory.recordCreate(tx, {
        entityType: 'lesson_quiz',
        entityId: lessonId,
        actor,
        afterValue: { lessonId, sharedMaterialId, questionIds },
      });
    });
    this.logger.log(
      `Question set ${sharedMaterialId} linked to quiz of lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  /** Gỡ cả Bộ câu hỏi khỏi bài ôn. */
  async removeSetFromQuiz(
    lessonId: string,
    sharedMaterialId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const lesson = await this.loadTheoryLesson(lessonId);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.lessonQuiz.deleteMany({
        where: { lessonId, question: { sharedMaterialId } },
      });
      if (count === 0) {
        throw new NotFoundException('Bộ không có trong bài ôn.');
      }
      await this.actionHistory.recordDelete(tx, {
        entityType: 'lesson_quiz',
        entityId: lessonId,
        actor,
        beforeValue: { lessonId, sharedMaterialId },
      });
    });
    this.logger.log(
      `Question set ${sharedMaterialId} unlinked from quiz of lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  async getLessonQuizzes(lessonId: string, actor: ActionHistoryActor) {
    const lesson = await this.loadTheoryLesson(lessonId);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);

    const rows = await this.prisma.lessonQuiz.findMany({
      where: { lessonId },
      orderBy: { order: 'asc' },
      include: {
        question: {
          select: {
            id: true,
            type: true,
            content: true,
            options: true,
            correctIndex: true,
            tfAnswerKey: true,
            explanation: true,
            answerGuide: true,
            essayInputSize: true,
            essayMaxChars: true,
            tfLabelStyle: true,
            blankAnswerKey: true,
            blankChoices: true,
            blankExplanations: true,
            audioId: true,
            sharedMaterialId: true,
            setPosition: true,
            sharedMaterial: {
              select: { id: true, content: true, audioId: true },
            },
          },
        },
      },
    });
    return this.withQuizAudio(await this.layoutQuizzes(lessonId, rows));
  }

  async getLessonQuizzesForStudent(lessonId: string, studentId: string) {
    await this.loadTheoryLesson(lessonId);

    const quizzes = await this.prisma.lessonQuiz.findMany({
      where: { lessonId },
      orderBy: { order: 'asc' },
      include: {
        question: {
          select: {
            id: true,
            type: true,
            content: true,
            options: true,
            explanation: true,
            answerGuide: true,
            essayInputSize: true,
            essayMaxChars: true,
            tfLabelStyle: true,
            blankAnswerKey: true,
            blankChoices: true,
            blankExplanations: true,
            audioId: true,
            sharedMaterialId: true,
            setPosition: true,
            sharedMaterial: {
              select: { id: true, content: true, audioId: true },
            },
          },
        },
      },
    });

    // Học sinh chỉ biết số ô trống, không thấy đáp án hợp lệ. Thẻ câu sắp xếp
    // xáo theo seed học sinh + câu: tải lại không đổi thứ tự, không lộ đáp án.
    // Câu cùng Bộ câu hỏi đứng liền nhau (tại câu đầu của khối), theo thứ tự bộ;
    // ý của Câu lớn đứng liền nhau dưới yêu cầu chung.
    const grouped = await this.layoutQuizzes(lessonId, quizzes);
    return this.withQuizAudio(
      grouped.map((q) => ({
        ...q,
        question: {
          ...q.question,
          options:
            q.question.type === QuestionType.ordering
              ? shuffleOrderingCards(
                  Array.isArray(q.question.options)
                    ? (q.question.options as string[])
                    : [],
                  seededRng(`${studentId}:${q.question.id}`),
                ).options
              : q.question.options,
          correctIndex: null,
          tfAnswerKey: [],
          blankAnswerKey: null,
          // Phương án ô trắc nghiệm không lộ đáp án — học sinh cần để chọn.
          blankChoices:
            q.question.type === QuestionType.fill_blank
              ? parseBlankChoices(q.question.blankChoices)
              : null,
          blankExplanations:
            q.question.type === QuestionType.fill_blank
              ? parseBlankExplanations(q.question.blankExplanations)
              : null,
          blankCount:
            q.question.type === QuestionType.fill_blank
              ? parseBlankAnswerKey(q.question.blankAnswerKey).length
              : null,
        },
      })),
    );
  }

  async submitQuizAnswers(
    lessonId: string,
    studentId: string,
    answers: {
      questionId: string;
      choiceIndex?: number | null;
      essayAnswer?: string | null;
      tfChoices?: unknown;
      blankAnswers?: (string | null)[] | null;
      orderAnswer?: string[] | null;
    }[],
  ) {
    await this.loadTheoryLesson(lessonId);

    const linked = await this.prisma.lessonQuiz.findMany({
      where: { lessonId },
      select: {
        questionId: true,
        question: { select: { essayMaxChars: true } },
      },
    });
    const linkedQuestionIds = linked.map((q) => q.questionId);

    const linkedQuestionIdSet = new Set(linkedQuestionIds);
    const invalid = answers.filter(
      (a) => !linkedQuestionIdSet.has(a.questionId),
    );
    if (invalid.length) {
      throw new BadRequestException('Một số câu hỏi không thuộc tiết học này');
    }
    assertEssayWithinLimit(
      linked.map((q) => ({
        questionId: q.questionId,
        essayMaxChars: q.question.essayMaxChars,
      })),
      answers,
    );

    await this.prisma.$transaction(
      answers.map((a) =>
        this.prisma.lessonQuizAnswer.upsert({
          where: {
            lessonId_questionId_studentId: {
              lessonId,
              questionId: a.questionId,
              studentId,
            },
          },
          create: {
            lessonId,
            questionId: a.questionId,
            studentId,
            choiceIndex: a.choiceIndex ?? null,
            essayAnswer: a.essayAnswer ?? null,
            ...(a.tfChoices != null && {
              tfChoices: normalizeTrueFalseChoices(a.tfChoices),
            }),
            ...(a.blankAnswers != null && {
              blankAnswers: a.blankAnswers.map((b) =>
                typeof b === 'string' ? b : null,
              ),
            }),
            ...(a.orderAnswer != null && { orderAnswer: a.orderAnswer }),
          },
          update: {
            choiceIndex: a.choiceIndex ?? null,
            essayAnswer: a.essayAnswer ?? null,
            ...(a.tfChoices != null && {
              tfChoices: normalizeTrueFalseChoices(a.tfChoices),
            }),
            ...(a.blankAnswers != null && {
              blankAnswers: a.blankAnswers.map((b) =>
                typeof b === 'string' ? b : null,
              ),
            }),
            ...(a.orderAnswer != null && { orderAnswer: a.orderAnswer }),
          },
        }),
      ),
    );

    const rows = await this.prisma.lessonQuizAnswer.findMany({
      where: { lessonId, studentId },
      include: {
        question: {
          select: {
            id: true,
            type: true,
            content: true,
            options: true,
            correctIndex: true,
            tfAnswerKey: true,
            explanation: true,
            answerGuide: true,
            essayInputSize: true,
            essayMaxChars: true,
            tfLabelStyle: true,
            blankAnswerKey: true,
            blankChoices: true,
            blankExplanations: true,
            audioId: true,
            sharedMaterialId: true,
            setPosition: true,
            sharedMaterial: {
              select: { id: true, content: true, audioId: true },
            },
          },
        },
      },
    });
    return this.withQuizAudio(rows);
  }

  async getQuizAnswers(lessonId: string, studentId: string) {
    const rows = await this.prisma.lessonQuizAnswer.findMany({
      where: { lessonId, studentId },
      include: {
        question: {
          select: {
            id: true,
            type: true,
            content: true,
            options: true,
            correctIndex: true,
            tfAnswerKey: true,
            explanation: true,
            answerGuide: true,
            essayInputSize: true,
            essayMaxChars: true,
            tfLabelStyle: true,
            blankAnswerKey: true,
            blankChoices: true,
            blankExplanations: true,
            audioId: true,
            sharedMaterialId: true,
            setPosition: true,
            sharedMaterial: {
              select: { id: true, content: true, audioId: true },
            },
          },
        },
      },
    });
    const quizzes = await this.layoutQuizzes(
      lessonId,
      await this.prisma.lessonQuiz.findMany({
        where: { lessonId },
        select: {
          id: true,
          questionId: true,
          order: true,
          compoundId: true,
          question: { select: { sharedMaterialId: true, setPosition: true } },
        },
      }),
    );
    const placed = new Map(quizzes.map((q, i) => [q.questionId, { i, q }]));
    return this.withQuizAudio(
      orderQuizAnswers(
        rows,
        new Map([...placed].map(([id, { i }]) => [id, i])),
        (a) => setSlotOf(a.question),
      ).map((a) => ({
        ...a,
        label: placed.get(a.questionId)?.q.label ?? null,
        compound: placed.get(a.questionId)?.q.compound ?? null,
      })),
    );
  }
}
