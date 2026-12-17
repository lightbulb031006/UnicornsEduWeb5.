import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { LessonKind } from 'generated/enums';
import {
  CompoundQuestionCreateDto,
  CompoundQuestionResponseDto,
  CompoundQuestionUpdateDto,
  LessonLayoutItemDto,
} from 'src/dtos/course-content.dto';
import { loadLmsProfile } from 'src/lms-profile/lms-profile';
import {
  ActionHistoryActor,
  CourseContentSupportService,
} from './course-content-support.service';
import { setsContiguous } from './practice-question-link.service';

type LessonRow = {
  id: string;
  kind: LessonKind;
  courseId: string | null;
  classId: string | null;
};

/** Câu của tiết dùng cho bố cục — từ `question_links` (thực hành) hoặc `lesson_quizzes` (ôn nhẹ). */
type LayoutRow = {
  questionId: string;
  compoundId: string | null;
  order: number | null;
  sharedMaterialId: string | null;
};

const toResponse = (c: {
  id: string;
  lessonId: string;
  prompt: string;
  order: number;
  points: number | null;
}): CompoundQuestionResponseDto => ({
  id: c.id,
  lessonId: c.lessonId,
  prompt: c.prompt,
  order: c.order,
  points: c.points,
});

/**
 * Câu lớn (CONTEXT.md — Câu lớn, Ý; hồ sơ JP): yêu cầu chung + các ý trong một
 * tiết thực hành (ý = `question_links`) hoặc bài tập ôn nhẹ của tiết lý thuyết
 * (ý = `lesson_quizzes`). Câu lớn và câu đứng riêng dùng chung không gian `order`
 * ở cấp ngoài cùng; ý có `order` riêng trong câu lớn.
 */
@Injectable()
export class CompoundQuestionService extends CourseContentSupportService {
  protected readonly logger = new Logger(CompoundQuestionService.name);

  private assertEnabled(): void {
    if (!loadLmsProfile(process.env).compoundQuestions) {
      throw new BadRequestException('Hồ sơ môn của hệ thống không có câu lớn.');
    }
  }

  private async loadLesson(
    lessonId: string,
    actor: ActionHistoryActor,
  ): Promise<LessonRow> {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { id: true, kind: true, courseId: true, classId: true },
    });
    if (!lesson) throw new NotFoundException(`Lesson ${lessonId} not found`);
    await this.assertCanManageOwnedAcademicContent(actor, lesson);
    return lesson;
  }

  private async layoutRows(lesson: LessonRow): Promise<LayoutRow[]> {
    const select = {
      questionId: true,
      compoundId: true,
      order: true,
      question: { select: { sharedMaterialId: true } },
    } as const;
    const rows =
      lesson.kind === LessonKind.practice
        ? await this.prisma.questionLink.findMany({
            where: { lessonId: lesson.id },
            select,
          })
        : await this.prisma.lessonQuiz.findMany({
            where: { lessonId: lesson.id },
            select,
          });
    return rows.map((r) => ({
      questionId: r.questionId,
      compoundId: r.compoundId,
      order: r.order,
      sharedMaterialId: r.question.sharedMaterialId,
    }));
  }

  /** Thứ tự kế tiếp ở cấp ngoài cùng (sau mọi câu đứng riêng và câu lớn). */
  private async nextTopOrder(lesson: LessonRow): Promise<number> {
    const [rows, compounds] = await Promise.all([
      this.layoutRows(lesson),
      this.prisma.compoundQuestion.aggregate({
        where: { lessonId: lesson.id },
        _max: { order: true },
      }),
    ]);
    const topMax = rows
      .filter((r) => r.compoundId === null)
      .reduce((max, r) => Math.max(max, r.order ?? -1), -1);
    return Math.max(topMax, compounds._max.order ?? -1) + 1;
  }

  async list(
    lessonId: string,
    actor: ActionHistoryActor,
  ): Promise<CompoundQuestionResponseDto[]> {
    await this.loadLesson(lessonId, actor);
    const rows = await this.prisma.compoundQuestion.findMany({
      where: { lessonId },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toResponse);
  }

  async create(
    lessonId: string,
    dto: CompoundQuestionCreateDto,
    actor: ActionHistoryActor,
  ): Promise<CompoundQuestionResponseDto> {
    this.assertEnabled();
    const lesson = await this.loadLesson(lessonId, actor);
    const created = await this.prisma.compoundQuestion.create({
      data: {
        lessonId,
        prompt: dto.prompt,
        order: await this.nextTopOrder(lesson),
        points:
          lesson.kind === LessonKind.practice ? (dto.points ?? null) : null,
      },
    });
    this.logger.log(
      `Compound question ${created.id} created in lesson ${lessonId} by ${actor.userEmail}`,
    );
    return toResponse(created);
  }

  private async findOwned(lessonId: string, compoundId: string) {
    const compound = await this.prisma.compoundQuestion.findUnique({
      where: { id: compoundId },
    });
    if (!compound || compound.lessonId !== lessonId) {
      throw new NotFoundException('Câu lớn không có trong tiết.');
    }
    return compound;
  }

  async update(
    lessonId: string,
    compoundId: string,
    dto: CompoundQuestionUpdateDto,
    actor: ActionHistoryActor,
  ): Promise<CompoundQuestionResponseDto> {
    this.assertEnabled();
    const lesson = await this.loadLesson(lessonId, actor);
    await this.findOwned(lessonId, compoundId);
    const updated = await this.prisma.compoundQuestion.update({
      where: { id: compoundId },
      data: {
        ...(dto.prompt !== undefined && { prompt: dto.prompt }),
        ...(dto.points !== undefined &&
          lesson.kind === LessonKind.practice && { points: dto.points }),
      },
    });
    return toResponse(updated);
  }

  /** Gỡ câu lớn là gỡ cả các ý khỏi tiết (FK cascade); câu hỏi vẫn ở ngân hàng. */
  async remove(
    lessonId: string,
    compoundId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    await this.loadLesson(lessonId, actor);
    await this.findOwned(lessonId, compoundId);
    await this.prisma.compoundQuestion.delete({ where: { id: compoundId } });
    this.logger.log(
      `Compound question ${compoundId} removed from lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  /**
   * Đặt lại toàn bộ bố cục tiết: thứ tự cấp ngoài cùng, ý nào thuộc câu lớn nào
   * và thứ tự ý. Gửi đủ mọi câu và mọi câu lớn của tiết, mỗi thứ đúng một lần.
   */
  async setLayout(
    lessonId: string,
    items: LessonLayoutItemDto[],
    actor: ActionHistoryActor,
  ): Promise<void> {
    const lesson = await this.loadLesson(lessonId, actor);
    const [rows, compounds] = await Promise.all([
      this.layoutRows(lesson),
      this.prisma.compoundQuestion.findMany({
        where: { lessonId },
        select: { id: true },
      }),
    ]);
    const setOf = new Map(rows.map((r) => [r.questionId, r.sharedMaterialId]));
    const knownCompounds = new Set(compounds.map((c) => c.id));

    const seenQuestions = new Set<string>();
    const seenCompounds = new Set<string>();
    const useQuestion = (questionId: string) => {
      if (!setOf.has(questionId) || seenQuestions.has(questionId)) {
        throw new BadRequestException(
          'Bố cục có câu không thuộc tiết hoặc lặp lại.',
        );
      }
      seenQuestions.add(questionId);
    };

    type Plan = {
      questionId: string;
      compoundId: string | null;
      order: number;
    };
    const plans: Plan[] = [];
    const compoundOrders: { id: string; order: number }[] = [];
    const topSets: (string | null)[] = [];
    items.forEach((item, index) => {
      if (item.compoundId) {
        if (item.questionId) {
          throw new BadRequestException(
            'Mỗi mục là một câu hoặc một câu lớn, không phải cả hai.',
          );
        }
        if (
          !knownCompounds.has(item.compoundId) ||
          seenCompounds.has(item.compoundId)
        ) {
          throw new BadRequestException(
            'Bố cục có câu lớn không thuộc tiết hoặc lặp lại.',
          );
        }
        seenCompounds.add(item.compoundId);
        compoundOrders.push({ id: item.compoundId, order: index });
        topSets.push(null);
        (item.questionIds ?? []).forEach((questionId, k) => {
          useQuestion(questionId);
          if (setOf.get(questionId)) {
            throw new BadRequestException(
              'Câu thuộc Bộ câu hỏi không đặt được vào câu lớn.',
            );
          }
          plans.push({ questionId, compoundId: item.compoundId!, order: k });
        });
        return;
      }
      if (!item.questionId) {
        throw new BadRequestException('Mục bố cục thiếu câu hoặc câu lớn.');
      }
      useQuestion(item.questionId);
      topSets.push(setOf.get(item.questionId) ?? null);
      plans.push({
        questionId: item.questionId,
        compoundId: null,
        order: index,
      });
    });
    if (
      seenQuestions.size !== rows.length ||
      seenCompounds.size !== knownCompounds.size
    ) {
      throw new BadRequestException(
        'Bố cục phải gồm mọi câu và mọi câu lớn của tiết.',
      );
    }
    if (!setsContiguous(topSets)) {
      throw new BadRequestException(
        'Bộ câu hỏi phải là một mục liền trong tiết.',
      );
    }
    const inCompound = plans.some((p) => p.compoundId !== null);
    if (inCompound) this.assertEnabled();

    await this.prisma.$transaction([
      ...compoundOrders.map(({ id, order }) =>
        this.prisma.compoundQuestion.update({
          where: { id },
          data: { order },
        }),
      ),
      ...plans.map(({ questionId, compoundId, order }) =>
        lesson.kind === LessonKind.practice
          ? this.prisma.questionLink.update({
              where: { lessonId_questionId: { lessonId, questionId } },
              data: { compoundId, order },
            })
          : this.prisma.lessonQuiz.update({
              where: { lessonId_questionId: { lessonId, questionId } },
              data: { compoundId, order },
            }),
      ),
    ]);
    this.logger.log(
      `Lesson layout updated for ${lessonId} by ${actor.userEmail}`,
    );
  }
}
