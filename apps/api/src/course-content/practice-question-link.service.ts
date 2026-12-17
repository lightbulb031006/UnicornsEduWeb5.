import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LessonScoringUpdateDto,
  QuestionLinkCreateDto,
  QuestionLinkUpdateDto,
  QuestionLinkResponseDto,
  QuestionLinkSummaryDto,
} from 'src/dtos/course-content.dto';
import { LessonKind, QuestionSlot } from 'generated/enums';
import { Prisma } from '../../generated/client';
import { examFormError } from 'src/attempt/exam-form';
import {
  parseBlankAnswerKey,
  parseBlankChoices,
  parseBlankExplanations,
} from 'src/attempt/fill-blank';
import { questionWeight } from 'src/attempt/split-total-points';
import { loadLmsProfile } from 'src/lms-profile/lms-profile';
import { setQuestionIdsForLesson } from 'src/question/set-lesson-sync';
import {
  ActionHistoryActor,
  CourseContentSupportService,
} from './course-content-support.service';

const LINK_INCLUDE = {
  question: {
    select: {
      id: true,
      courseId: true,
      moduleId: true,
      difficultyLevelId: true,
      skills: true,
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
      sharedMaterialId: true,
      setPosition: true,
      sharedMaterial: { select: { id: true, title: true } },
      audioId: true,
      audio: { select: { id: true, originalName: true } },
    },
  },
} satisfies Prisma.QuestionLinkInclude;

type LinkWithQuestion = Prisma.QuestionLinkGetPayload<{
  include: typeof LINK_INCLUDE;
}>;

function toLinkResponse(link: LinkWithQuestion): QuestionLinkResponseDto {
  return {
    id: link.id,
    lessonId: link.lessonId,
    questionId: link.questionId,
    compoundId: link.compoundId,
    order: link.order,
    points: link.points,
    score: link.score,
    slot: link.slot,
    question: {
      ...link.question,
      blankAnswerKey:
        link.question.blankAnswerKey == null
          ? null
          : parseBlankAnswerKey(link.question.blankAnswerKey),
      blankChoices: parseBlankChoices(link.question.blankChoices),
      blankExplanations: parseBlankExplanations(
        link.question.blankExplanations,
      ),
    },
  };
}

/** Mỗi bộ chiếm một đoạn liền: không gặp lại bộ đã rời khỏi. */
export function setsContiguous(sets: (string | null)[]): boolean {
  const closed = new Set<string>();
  let current: string | null = null;
  for (const set of sets) {
    if (set !== current && current !== null) closed.add(current);
    if (set !== null && closed.has(set)) return false;
    current = set;
  }
  return true;
}

@Injectable()
export class PracticeQuestionLinkService extends CourseContentSupportService {
  protected readonly logger = new Logger(PracticeQuestionLinkService.name);

  // ─── Question Link CRUD (Practice Topic / Đề) ───

  private async validatePracticeLesson(lessonId: string) {
    const topic = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
    });
    if (!topic) {
      throw new NotFoundException(`Lesson ${lessonId} not found`);
    }
    if (topic.kind !== LessonKind.practice) {
      throw new BadRequestException(
        'Chỉ tiết thực hành mới có danh sách câu hỏi',
      );
    }
    let courseId = topic.courseId;
    if (!courseId) {
      if (!topic.classId) {
        throw new BadRequestException(
          'Tiết thực hành phải thuộc một khoá học hoặc một lớp',
        );
      }
      const cls = await this.prisma.class.findUnique({
        where: { id: topic.classId },
        select: { courseId: true },
      });
      if (!cls) {
        throw new NotFoundException(`Class ${topic.classId} not found`);
      }
      courseId = cls.courseId;
    }
    return { topic, courseId };
  }

  /**
   * Course-level đề / cây Kiến thức: assertCanManageCourse — dạy lớp ≠ soạn giáo án.
   * Class-owned practice: staff who can access that class (incl. gia sư).
   */

  /**
   * Course-level đề / cây Kiến thức: assertCanManageCourse — dạy lớp ≠ soạn giáo án.
   * Class-owned practice: staff who can access that class (incl. gia sư).
   */
  private async assertCanLinkPracticeQuestions(
    topic: { classId: string | null; courseId: string | null },
    courseId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    if (topic.classId) {
      await this.validateStaffClassAccess(topic.classId, actor);
      return;
    }
    await this.assertCanManageCourseContent(actor, courseId);
  }

  /** Chỉ hồ sơ có nhóm tự chọn (IT) mới đặt được vị trí khác Bắt buộc. */
  private resolveSlot(slot: QuestionSlot | undefined): QuestionSlot {
    if (!slot || slot === QuestionSlot.required) return QuestionSlot.required;
    if (!loadLmsProfile(process.env).electiveGroups) {
      throw new BadRequestException(
        'Hồ sơ môn của hệ thống không có nhóm tự chọn.',
      );
    }
    return slot;
  }

  /** Hồ sơ có trọng số (JP): trọng số 0 làm câu mất điểm — bắt buộc ≥ 1 hoặc để trống. */
  private assertPoints(points: number | null | undefined): void {
    if (points === 0 && loadLmsProfile(process.env).questionWeights) {
      throw new BadRequestException('Trọng số câu phải ≥ 1.');
    }
  }

  /**
   * Thứ tự kế tiếp ở cấp ngoài cùng của tiết: sau mọi câu đứng riêng và mọi câu
   * lớn (ý có `order` riêng trong câu lớn nên không tính).
   */
  private async nextTopOrder(lessonId: string): Promise<number> {
    const [links, compounds] = await Promise.all([
      this.prisma.questionLink.aggregate({
        where: { lessonId, compoundId: null },
        _max: { order: true },
      }),
      this.prisma.compoundQuestion.aggregate({
        where: { lessonId },
        _max: { order: true },
      }),
    ]);
    return Math.max(links._max.order ?? -1, compounds._max.order ?? -1) + 1;
  }

  /** Câu lớn đích (hồ sơ JP) + thứ tự kế tiếp trong câu lớn. */
  private async compoundTarget(lessonId: string, compoundId: string) {
    if (!loadLmsProfile(process.env).compoundQuestions) {
      throw new BadRequestException('Hồ sơ môn của hệ thống không có câu lớn.');
    }
    const compound = await this.prisma.compoundQuestion.findUnique({
      where: { id: compoundId },
      select: { lessonId: true },
    });
    if (!compound || compound.lessonId !== lessonId) {
      throw new NotFoundException('Câu lớn không có trong tiết.');
    }
    const { _max } = await this.prisma.questionLink.aggregate({
      where: { lessonId, compoundId },
      _max: { order: true },
    });
    return (_max.order ?? -1) + 1;
  }

  async getQuestionsByLessonId(
    lessonId: string,
    actor: ActionHistoryActor,
  ): Promise<QuestionLinkResponseDto[]> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    const links = await this.prisma.questionLink.findMany({
      where: { lessonId },
      orderBy: { order: 'asc' },
      include: LINK_INCLUDE,
    });

    return links.map((link) => toLinkResponse(link));
  }

  async addQuestionToLesson(
    lessonId: string,
    dto: QuestionLinkCreateDto,
    actor: ActionHistoryActor,
  ): Promise<QuestionLinkResponseDto> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);
    this.assertPoints(dto.points);

    // Validate question exists and belongs to same course
    const question = await this.prisma.question.findUnique({
      where: { id: dto.questionId },
    });
    if (!question || question.deletedAt) {
      throw new NotFoundException(`Question ${dto.questionId} not found`);
    }
    if (question.courseId !== courseId) {
      throw new BadRequestException(
        'Câu hỏi phải thuộc cùng khoá học với chuyên đề',
      );
    }
    // Tiết lấy nguyên bộ (ADR 2026-10-09-question-set).
    if (question.sharedMaterialId != null) {
      throw new BadRequestException('Câu thuộc bộ — thêm cả bộ vào tiết.');
    }

    // Check duplicate
    const existing = await this.prisma.questionLink.findUnique({
      where: { lessonId_questionId: { lessonId, questionId: dto.questionId } },
    });
    if (existing) {
      throw new BadRequestException('Câu hỏi đã được thêm vào chuyên đề này');
    }

    // Nối cuối tiết, hoặc cuối câu lớn khi thêm làm ý.
    const compoundId = dto.compoundId ?? null;
    const nextOrder = compoundId
      ? await this.compoundTarget(lessonId, compoundId)
      : await this.nextTopOrder(lessonId);

    const link = await this.prisma.questionLink.create({
      data: {
        lessonId,
        questionId: dto.questionId,
        compoundId,
        order: dto.order ?? nextOrder,
        points: dto.points ?? null,
        slot: this.resolveSlot(dto.slot),
      },
      include: LINK_INCLUDE,
    });

    this.logger.log(
      `Question linked to topic: question ${dto.questionId} → topic ${lessonId} by ${actor.userEmail}`,
    );

    return toLinkResponse(link);
  }

  async updateQuestionLink(
    lessonId: string,
    linkId: string,
    dto: QuestionLinkUpdateDto,
    actor: ActionHistoryActor,
  ): Promise<QuestionLinkResponseDto> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    const link = await this.prisma.questionLink.findUnique({
      where: { id: linkId },
    });
    if (!link || link.lessonId !== lessonId) {
      throw new NotFoundException('Question link not found');
    }
    this.assertPoints(dto.points);

    const updated = await this.prisma.questionLink.update({
      where: { id: linkId },
      data: {
        ...(dto.order !== undefined && { order: dto.order }),
        ...(dto.points !== undefined && { points: dto.points }),
        ...(dto.slot !== undefined && { slot: this.resolveSlot(dto.slot) }),
      },
      include: LINK_INCLUDE,
    });

    this.logger.log(`Question link updated: ${linkId} by ${actor.userEmail}`);

    return toLinkResponse(updated);
  }

  async removeQuestionFromLesson(
    lessonId: string,
    linkId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    const link = await this.prisma.questionLink.findUnique({
      where: { id: linkId },
      include: { question: { select: { sharedMaterialId: true } } },
    });
    if (!link || link.lessonId !== lessonId) {
      throw new NotFoundException('Question link not found');
    }
    if (link.question?.sharedMaterialId != null) {
      throw new BadRequestException('Câu thuộc bộ — gỡ cả bộ khỏi tiết.');
    }

    await this.prisma.questionLink.delete({ where: { id: linkId } });
    this.logger.log(
      `Question unlinked from topic: link ${linkId} from topic ${lessonId} by ${actor.userEmail}`,
    );
  }

  async reorderQuestionLinks(
    lessonId: string,
    linkIds: string[],
    actor: ActionHistoryActor,
  ): Promise<void> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    // Gửi đủ mọi câu của tiết, mỗi câu một lần — mới kiểm được bộ liền khối.
    const owned = await this.prisma.questionLink.findMany({
      where: { lessonId },
      select: { id: true, question: { select: { sharedMaterialId: true } } },
    });
    const setOf = new Map(
      owned.map((l) => [l.id, l.question.sharedMaterialId]),
    );
    if (
      owned.length !== linkIds.length ||
      new Set(linkIds).size !== linkIds.length ||
      linkIds.some((id) => !setOf.has(id))
    ) {
      throw new BadRequestException(
        'Một số ID không thuộc tiết học này hoặc không tồn tại',
      );
    }
    if (!setsContiguous(linkIds.map((id) => setOf.get(id) ?? null))) {
      throw new BadRequestException(
        'Bộ câu hỏi phải là một mục liền trong tiết.',
      );
    }

    await this.prisma.$transaction(
      linkIds.map((id, index) =>
        this.prisma.questionLink.update({
          where: { id },
          data: { order: index },
        }),
      ),
    );

    this.logger.log(
      `Question links reordered for topic ${lessonId} by ${actor.userEmail}`,
    );
  }

  /** Thêm cả Bộ câu hỏi vào cuối tiết: mọi câu của bộ theo thứ tự bộ, trọng số mặc định. */
  async addSetToLesson(
    lessonId: string,
    sharedMaterialId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    const questionIds = await setQuestionIdsForLesson(
      this.prisma,
      sharedMaterialId,
      courseId,
    );
    const already = await this.prisma.questionLink.count({
      where: { lessonId, question: { sharedMaterialId } },
    });
    if (already > 0) throw new BadRequestException('Bộ đã có trong tiết.');

    const start = await this.nextTopOrder(lessonId);
    await this.prisma.questionLink.createMany({
      data: questionIds.map((questionId, i) => ({
        lessonId,
        questionId,
        order: start + i,
        points: null,
      })),
    });
    this.logger.log(
      `Question set ${sharedMaterialId} linked to lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  /** Gỡ cả Bộ câu hỏi khỏi tiết. */
  async removeSetFromLesson(
    lessonId: string,
    sharedMaterialId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    const { count } = await this.prisma.questionLink.deleteMany({
      where: { lessonId, question: { sharedMaterialId } },
    });
    if (count === 0) throw new NotFoundException('Bộ không có trong tiết.');
    this.logger.log(
      `Question set ${sharedMaterialId} unlinked from lesson ${lessonId} by ${actor.userEmail}`,
    );
  }

  /**
   * Đặt tổng điểm + điểm từng câu/ý của tiết (hồ sơ JP, ADR
   * 2026-12-11-jp-custom-lesson-points). Lưu cả bộ một lần để Σ luôn khớp tổng.
   * `totalPoints` null → tắt, tiết quay về chia 100 theo trọng số (giữ `score` cũ).
   * Không chấm lại: lượt đã bắt đầu giữ `points_possible` snapshot.
   */
  async updateLessonScoring(
    lessonId: string,
    dto: LessonScoringUpdateDto,
    actor: ActionHistoryActor,
  ): Promise<QuestionLinkSummaryDto> {
    if (!loadLmsProfile(process.env).questionWeights) {
      throw new BadRequestException(
        'Hồ sơ môn của hệ thống không hỗ trợ đặt tổng điểm tiết.',
      );
    }
    const { topic, courseId } = await this.validatePracticeLesson(lessonId);
    await this.assertCanLinkPracticeQuestions(topic, courseId, actor);

    if (dto.totalPoints === null) {
      await this.prisma.lesson.update({
        where: { id: lessonId },
        data: { totalPoints: null },
      });
      this.logger.log(
        `Lesson ${lessonId} custom points cleared by ${actor.userEmail}`,
      );
      return this.getQuestionLinkSummary(lessonId);
    }

    const links = await this.prisma.questionLink.findMany({
      where: { lessonId },
      select: { id: true },
    });
    const linkIds = new Set(links.map((l) => l.id));
    const given = new Set(dto.scores.map((s) => s.linkId));
    if (given.size !== dto.scores.length) {
      throw new BadRequestException('Một câu bị nhập điểm hai lần.');
    }
    if (
      given.size !== linkIds.size ||
      [...given].some((id) => !linkIds.has(id))
    ) {
      throw new BadRequestException(
        'Danh sách điểm không khớp câu hỏi hiện có của tiết — tải lại rồi thử lại.',
      );
    }
    const sum = dto.scores.reduce((acc, s) => acc + s.score, 0);
    if (sum !== dto.totalPoints) {
      throw new BadRequestException(
        `Tổng điểm các câu (${sum / 100}) phải bằng tổng điểm tiết (${dto.totalPoints / 100}).`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.lesson.update({
        where: { id: lessonId },
        data: { totalPoints: dto.totalPoints },
      }),
      ...dto.scores.map((s) =>
        this.prisma.questionLink.update({
          where: { id: s.linkId },
          data: { score: s.score },
        }),
      ),
    ]);
    this.logger.log(
      `Lesson ${lessonId} custom points set (${dto.totalPoints}) by ${actor.userEmail}`,
    );
    return this.getQuestionLinkSummary(lessonId);
  }

  async getQuestionLinkSummary(
    lessonId: string,
  ): Promise<QuestionLinkSummaryDto> {
    const { topic } = await this.validatePracticeLesson(lessonId);

    const [result, links] = await Promise.all([
      this.prisma.questionLink.aggregate({
        where: { lessonId },
        _count: { id: true },
        _sum: { points: true },
      }),
      this.prisma.questionLink.findMany({
        where: { lessonId },
        select: {
          slot: true,
          points: true,
          score: true,
          question: { select: { type: true } },
        },
      }),
    ]);

    return {
      totalQuestions: result._count.id,
      totalPoints: result._sum.points ?? 0,
      totalWeight: links.reduce(
        (sum, link) => sum + questionWeight(link.points),
        0,
      ),
      customTotalPoints: loadLmsProfile(process.env).questionWeights
        ? topic.totalPoints
        : null,
      scoreSum: links.reduce((sum, link) => sum + (link.score ?? 0), 0),
      formWarning: examFormError(links),
    };
  }

  async isLessonAssignedToClass(lessonId: string): Promise<boolean> {
    const count = await this.prisma.classContentItem.count({
      where: { lessonId },
    });
    return count > 0;
  }
}
