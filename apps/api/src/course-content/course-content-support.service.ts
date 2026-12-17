import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ProtectedVideoService } from 'src/protected-video/protected-video.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { ActionHistoryService } from 'src/action-history/action-history.service';
import { CourseAccessService } from 'src/class/course-access.service';
import { hasTrainingAccess } from 'src/common/training-access';
import type { Prisma } from '../../generated/client';
import {
  ClassContentRemovalImpactDto,
  LessonCreateDto,
} from 'src/dtos/course-content.dto';
import {
  AttemptStatus,
  LessonKind,
  QuestionType,
  UserRole,
} from 'generated/enums';

export const CLASS_OWNED_LESSON_DISABLED_MESSAGE =
  'Lớp không tạo tiết riêng nữa. Hãy thêm tiết có sẵn của khoá.';

export const ARCHIVED_LESSON_READ_ONLY_MESSAGE =
  'Tiết học đã lưu trữ, không sửa hay xoá được.';

export const LESSON_NOT_IN_CLASS_COURSE_MESSAGE =
  'Tiết học không thuộc khoá của lớp.';

export interface ActionHistoryActor {
  userId: string;
  userEmail: string;
  roleType: UserRole;
}

@Injectable()
export class CourseContentSupportService {
  protected readonly logger = new Logger(CourseContentSupportService.name);

  /** Video bảo vệ: đồng bộ khi lưu link, ký link phát cho học sinh (Optional: spec dựng service bằng `new`). */
  @Optional()
  @Inject(ProtectedVideoService)
  protected readonly protectedVideos?: ProtectedVideoService;

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly actionHistory: ActionHistoryService,
    protected readonly courseAccess: CourseAccessService,
  ) {}

  async findStudentIdByUserId(userId: string): Promise<string | null> {
    const studentInfo = await this.prisma.studentInfo.findFirst({
      where: { userId },
      select: { id: true },
    });
    return studentInfo?.id ?? null;
  }

  protected hasMediaValue(value: string | null | undefined): boolean {
    return typeof value === 'string' && value.trim() !== '';
  }

  protected assertPracticeHasNoMedia(
    kind: LessonKind | string,
    videoUrl?: string | null,
    content?: string | null,
  ): void {
    if (kind !== LessonKind.practice) return;
    if (this.hasMediaValue(videoUrl) || this.hasMediaValue(content)) {
      throw new BadRequestException(
        'Tiết thực hành không được kèm video hoặc nội dung — chỉ gồm tập câu hỏi.',
      );
    }
  }

  protected async validateLessonOwnership(dto: LessonCreateDto): Promise<void> {
    // Tiết riêng của lớp đã bỏ (ADR 2026-10-02); tiết cũ chỉ còn ở trạng thái lưu trữ.
    if (dto.classId) {
      throw new BadRequestException(CLASS_OWNED_LESSON_DISABLED_MESSAGE);
    }

    if (!dto.courseId) {
      throw new BadRequestException(
        'Tiết học phải thuộc một chuyên đề cấp khoá',
      );
    }

    if (!dto.moduleId) {
      throw new BadRequestException(
        'Tiết học thuộc khoá phải nằm trong một chuyên đề',
      );
    }

    const courseModule = await this.prisma.module.findUnique({
      where: { id: dto.moduleId },
    });
    if (!courseModule || courseModule.courseId !== dto.courseId) {
      throw new BadRequestException(
        `Chuyên đề ${dto.moduleId} không thuộc khoá ${dto.courseId}`,
      );
    }

    this.assertPracticeHasNoMedia(dto.kind, dto.videoUrl, dto.content);
  }

  protected async validateLessonExists(lessonId: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
    });
    if (!lesson) {
      throw new NotFoundException(`Lesson ${lessonId} not found`);
    }
    return lesson;
  }

  protected async validateCourseExists(courseId: string): Promise<void> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
    });
    if (!course) {
      throw new NotFoundException(`Course ${courseId} not found`);
    }
  }

  /**
   * Soạn nội dung cấp khoá (cây Kiến thức, thư viện đề, đáp án).
   * Không dùng assertCanWriteCourseQuestions — quyền đó chỉ cho ngân hàng câu hỏi.
   */
  protected async assertCanManageCourseContent(
    actor: ActionHistoryActor,
    courseId: string,
  ): Promise<void> {
    const courseActor = await this.courseAccess.resolveActor(
      actor.userId,
      actor.roleType,
    );
    await this.courseAccess.assertCanManageCourse(courseActor, courseId);
  }

  /** Course-owned academic content vs class-owned (gia sư lớp). */
  protected async assertCanManageOwnedAcademicContent(
    actor: ActionHistoryActor,
    owner: { courseId: string | null; classId: string | null },
  ): Promise<void> {
    if (owner.classId) {
      await this.validateStaffClassAccess(owner.classId, actor);
      return;
    }
    if (owner.courseId) {
      await this.assertCanManageCourseContent(actor, owner.courseId);
    }
  }

  protected async validateModuleExists(moduleId: string) {
    const courseModule = await this.prisma.module.findUnique({
      where: { id: moduleId },
    });
    if (!courseModule) {
      throw new NotFoundException(`Module ${moduleId} not found`);
    }
    return courseModule;
  }

  protected async validateClassExists(classId: string): Promise<void> {
    const cls = await this.prisma.class.findUnique({ where: { id: classId } });
    if (!cls) {
      throw new NotFoundException(`Class ${classId} not found`);
    }
  }

  protected async validateStaffClassAccess(
    classId: string,
    actor: ActionHistoryActor,
  ): Promise<void> {
    if (actor.roleType === UserRole.admin) return;

    const staffInfo = await this.prisma.staffInfo.findFirst({
      where: { userId: actor.userId },
    });
    if (!staffInfo) {
      throw new ForbiddenException('Staff profile not found');
    }

    const isTeacher = await this.prisma.classTeacher.findFirst({
      where: { classId, teacherId: staffInfo.id, status: 'active' },
      select: { teacherId: true },
    });
    if (isTeacher) return;

    // 16/12/2026: Quản lý lớp (Ban Đào tạo được giao lớp) quản lý nội dung lớp
    // như gia sư — cùng phạm vi #275 (làm mọi việc của gia sư trên lớp mình).
    if (hasTrainingAccess(staffInfo.roles)) {
      const managedClass = await this.prisma.class.findFirst({
        where: { id: classId, trainingManagerStaffId: staffInfo.id },
        select: { id: true },
      });
      if (managedClass) return;
    }

    // #267: Trưởng phòng Sale & CSKH / CSKH / Kế toán / Trưởng ban Đào tạo không
    // quản lý lớp không vào nội dung lớp (Admin đã xử lý phía trên).
    throw new ForbiddenException(
      'Chỉ Admin, gia sư hoặc Quản lý lớp mới quản lý được nội dung lớp này.',
    );
  }

  protected async validateStudentClassAccess(
    classId: string,
    studentId: string,
  ): Promise<void> {
    const enrollment = await this.prisma.studentClass.findFirst({
      where: { classId, studentId, status: 'active' },
      include: { class: { select: { contentAccessExpiresAt: true } } },
    });
    if (!enrollment) {
      throw new ForbiddenException('You are not enrolled in this class');
    }
    if (
      enrollment.class.contentAccessExpiresAt &&
      enrollment.class.contentAccessExpiresAt < new Date()
    ) {
      throw new ForbiddenException('This class has expired');
    }
  }

  /** StaffInfo.id của người thao tác (ghi `hidden_by_staff_id`); admin không có hồ sơ staff → null. */
  protected async resolveHiddenByStaffId(
    actor: ActionHistoryActor,
  ): Promise<string | null> {
    const staff = await this.prisma.staffInfo.findFirst({
      where: { userId: actor.userId },
      select: { id: true },
    });
    return staff?.id ?? null;
  }

  /**
   * Ảnh hưởng nếu gỡ khỏi lớp các lần giao khớp `assignmentWhere`, tính trên lượt làm mới
   * nhất mỗi học sinh mỗi lần giao (giống hàng đợi chấm). Chỉ để cảnh báo; gỡ không bị chặn.
   */
  protected async computeRemovalImpact(
    assignmentWhere: Prisma.ClassContentItemWhereInput,
  ): Promise<ClassContentRemovalImpactDto> {
    const latestAttempts = await this.prisma.attempt.findMany({
      where: { assignment: { ...assignmentWhere, removedAt: null } },
      orderBy: [
        { assignmentId: 'asc' },
        { studentId: 'asc' },
        { startedAt: 'desc' },
      ],
      distinct: ['assignmentId', 'studentId'],
      select: {
        studentId: true,
        status: true,
        hasUngradedEssay: true,
        _count: {
          select: {
            answers: {
              where: { type: QuestionType.essay, pointsAwarded: null },
            },
          },
        },
      },
    });

    let ungradedEssayCount = 0;
    const inProgressStudentIds = new Set<string>();
    for (const attempt of latestAttempts) {
      if (attempt.status === AttemptStatus.in_progress) {
        inProgressStudentIds.add(attempt.studentId);
      } else if (attempt.hasUngradedEssay) {
        ungradedEssayCount += attempt._count.answers;
      }
    }
    return {
      ungradedEssayCount,
      inProgressStudentCount: inProgressStudentIds.size,
    };
  }

  /**
   * Block course-level Module/Lesson deletes while any class still
   * references the lesson via ClassContentItem (including hidden items).
   * Item đã gỡ khỏi lớp (`removedAt`) chỉ chặn khi còn bài làm — gỡ rồi mà chưa ai
   * làm thì caller xoá cùng tiết, không giữ lại lịch sử nào.
   * Callers pass practice lesson ids only: theory items follow the lesson.
   */
  protected async assertLessonsNotUsedByClasses(
    lessonIds: string[],
    entityLabel: 'Chuyên đề' | 'Tiết học',
  ): Promise<void> {
    if (lessonIds.length === 0) return;
    const used = await this.prisma.classContentItem.findMany({
      where: {
        lessonId: { in: lessonIds },
        OR: [{ removedAt: null }, { attempts: { some: {} } }],
      },
      select: {
        classId: true,
        hiddenAt: true,
        removedAt: true,
        class: { select: { name: true } },
      },
    });
    if (used.length === 0) return;

    const byClass = new Map<
      string,
      { name: string; hidden: number; visible: number; removed: number }
    >();
    for (const row of used) {
      const cur = byClass.get(row.classId) ?? {
        name: row.class.name,
        hidden: 0,
        visible: 0,
        removed: 0,
      };
      if (row.removedAt) cur.removed += 1;
      else if (row.hiddenAt) cur.hidden += 1;
      else cur.visible += 1;
      byClass.set(row.classId, cur);
    }
    const parts = [...byClass.values()].map((cls) => {
      const bits: string[] = [];
      if (cls.visible) bits.push(`${cls.visible} lần giao đang hiện`);
      if (cls.hidden) bits.push(`${cls.hidden} lần giao đang ẩn`);
      if (cls.removed)
        bits.push(`${cls.removed} lần giao đã gỡ nhưng còn bài làm`);
      return `${cls.name} (${bits.join(', ')})`;
    });
    throw new ConflictException(
      `Không thể xoá ${entityLabel.toLowerCase()}: còn ${byClass.size} lớp đang tham chiếu — ${parts.join('; ')}.`,
    );
  }
}
