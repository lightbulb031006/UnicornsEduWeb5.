import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AttendanceStatus,
  ClassPricingMode,
  Prisma,
  StudentClassStatus,
} from '../../generated/client';
import { assertCanEnableOneTimeCourse } from 'src/common/class-pricing-mode.util';
import { lockOneTimePackagesForActiveStudents } from 'src/common/one-time-package-lock';
import { PrismaService } from 'src/prisma/prisma.service';
import { UniojStudentSyncService } from 'src/unioj-student-sync/unioj-student-sync.service';
import { MoodleStudentSyncService } from 'src/moodle-student-sync/moodle-student-sync.service';
import {
  MOODLE_COURSE_URL_RULE,
  MOODLE_MAX_COURSES_PER_COURSE,
  normalizeMoodleCourseUrls,
} from 'src/moodle-student-sync/moodle-student-sync.events';
import { getPreferredUserFullName } from 'src/common/user-name.util';
import {
  AssignCourseLessonPlanMembersDto,
  CreateCourseDifficultyLevelDto,
  CreateCourseDto,
  ReorderCourseDifficultyLevelsDto,
  UpdateCourseDifficultyLevelDto,
  UpdateCourseDto,
} from 'src/dtos/course.dto';
import { CourseAccessService, type CourseActor } from './course-access.service';

const lessonPlanMemberInclude = {
  staff: {
    select: {
      id: true,
      roles: true,
      status: true,
      user: {
        select: {
          id: true,
          first_name: true,
          last_name: true,
          accountHandle: true,
          email: true,
        },
      },
    },
  },
} satisfies Prisma.CourseLessonPlanMemberInclude;

type LessonPlanMemberRow = Prisma.CourseLessonPlanMemberGetPayload<{
  include: typeof lessonPlanMemberInclude;
}>;

function toLessonPlanMember(member: LessonPlanMemberRow) {
  return {
    id: member.id,
    courseId: member.courseId,
    staff: {
      id: member.staff.id,
      fullName: getPreferredUserFullName(member.staff.user) ?? '',
      roles: member.staff.roles,
      status: member.staff.status,
    },
  };
}

/** So hai danh sách link không kể thứ tự. */
function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sorted = [...b].sort();
  return [...a].sort().every((value, index) => value === sorted[index]);
}

@Injectable()
export class CourseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courseAccess: CourseAccessService,
    @Optional()
    private readonly uniojStudentSync?: UniojStudentSyncService,
    @Optional()
    private readonly moodleStudentSync?: MoodleStudentSyncService,
  ) {}

  /**
   * Danh sách khoá: MỌI người gọi thấy MỌI khoá (tên khoá không nhạy cảm).
   * `contentCourseIds` = phạm vi được vào nội dung (`resolveViewableCourseIds`):
   * `null` = mọi khoá, mảng = chỉ các id đó. Chỉ dùng để gắn cờ `canAccessContent`,
   * không lọc danh sách.
   */
  async list(
    includeInactive = false,
    contentCourseIds: string[] | null = null,
  ) {
    const courses = await this.prisma.course.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: {
            classes: true,
            lessonPlanMembers: true,
            difficultyLevels: { where: { isActive: true } },
          },
        },
      },
    });
    const accessible = contentCourseIds ? new Set(contentCourseIds) : null;
    return courses.map((course) => ({
      ...course,
      canAccessContent: accessible ? accessible.has(course.id) : true,
    }));
  }

  async getDetail(id: string) {
    const course = await this.prisma.course.findUnique({
      where: { id },
      include: {
        _count: { select: { classes: true } },
        difficultyLevels: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] },
        lessonPlanMembers: {
          orderBy: { createdAt: 'asc' },
          include: lessonPlanMemberInclude,
        },
      },
    });
    if (!course) {
      throw new NotFoundException('Không tìm thấy khoá học.');
    }
    return {
      ...course,
      lessonPlanMembers: course.lessonPlanMembers.map(toLessonPlanMember),
    };
  }

  async create(actor: CourseActor, dto: CreateCourseDto) {
    // Trưởng ban Chuyên môn chỉ thấy khoá được gán: tự gán người tạo để khoá không "biến mất".
    const creatorStaffId =
      !this.courseAccess.isManager(actor) && actor.staffId
        ? actor.staffId
        : null;
    if (dto.is_one_time) {
      this.assertCanChangeSaleMode(actor);
    }
    if (dto.unioj_linked === false) {
      this.assertCanChangeUniojLink(actor);
    }
    return this.prisma.course.create({
      data: {
        name: dto.name,
        defaultDurationDays: dto.default_duration_days ?? null,
        sortOrder: dto.sort_order ?? 0,
        isOneTime: dto.is_one_time ?? false,
        recordSessions: dto.record_sessions ?? false,
        uniojLinked: dto.unioj_linked ?? true,
        ...(creatorStaffId
          ? { lessonPlanMembers: { create: { staffId: creatorStaffId } } }
          : {}),
      },
    });
  }

  async update(actor: CourseActor, id: string, dto: UpdateCourseDto) {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy khoá học.');
    }
    await this.courseAccess.assertCanManageCourse(actor, id, existing.name);

    const saleModeChanged =
      dto.is_one_time !== undefined && dto.is_one_time !== existing.isOneTime;
    if (saleModeChanged) {
      this.assertCanChangeSaleMode(actor);
    }
    const uniojLinkChanged =
      dto.unioj_linked !== undefined &&
      dto.unioj_linked !== existing.uniojLinked;
    if (uniojLinkChanged) {
      this.assertCanChangeUniojLink(actor);
    }
    const nextMoodleCourseUrls =
      dto.moodle_course_urls !== undefined
        ? this.normalizeMoodleCourseUrlsOrThrow(dto.moodle_course_urls)
        : null;
    const moodleLinkChanged =
      nextMoodleCourseUrls !== null &&
      !sameStringList(nextMoodleCourseUrls, existing.moodleCourseUrls);
    if (moodleLinkChanged) {
      this.assertCanChangeMoodleLink(actor);
    }

    return this.prisma.$transaction(async (tx) => {
      if (saleModeChanged && dto.is_one_time) {
        const chargedAttendanceCount = await tx.attendance.count({
          where: {
            status: {
              in: [AttendanceStatus.present, AttendanceStatus.excused],
            },
            tuitionFee: { gt: 0 },
            session: { class: { courseId: id } },
          },
        });
        assertCanEnableOneTimeCourse(chargedAttendanceCount);
        // Follow-up grill 13/11: chỉ lớp đang có học sinh học mới bắt buộc
        // gói > 0đ; lớp còn trống được để trống (điền trước học sinh đầu tiên).
        // Gói 0đ / âm luôn bị chặn vì không phải gói bán một lần hợp lệ.
        const missingPackageCount = await tx.class.count({
          where: {
            courseId: id,
            OR: [
              { tuitionPackageTotal: { lte: 0 } },
              {
                tuitionPackageTotal: null,
                students: {
                  some: {
                    OR: [
                      { status: null },
                      { status: StudentClassStatus.active },
                    ],
                  },
                },
              },
            ],
          },
        });
        if (missingPackageCount > 0) {
          throw new BadRequestException(
            `Còn ${missingPackageCount} lớp của khoá đang có học sinh học hoặc có Tổng gói 0đ mà chưa có Tổng gói > 0đ. Nhập gói cho các lớp đó trước khi bật bán một lần.`,
          );
        }
      }

      const updated = await tx.course.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.default_duration_days !== undefined
            ? { defaultDurationDays: dto.default_duration_days }
            : {}),
          ...(dto.sort_order !== undefined
            ? { sortOrder: dto.sort_order }
            : {}),
          ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
          ...(saleModeChanged ? { isOneTime: dto.is_one_time } : {}),
          ...(dto.record_sessions !== undefined
            ? { recordSessions: dto.record_sessions }
            : {}),
          ...(uniojLinkChanged ? { uniojLinked: dto.unioj_linked } : {}),
          ...(moodleLinkChanged
            ? { moodleCourseUrls: nextMoodleCourseUrls }
            : {}),
        },
      });

      if (uniojLinkChanged) {
        await this.enqueueUniojAccessForCourse(tx, id);
      }
      if (moodleLinkChanged) {
        await this.enqueueMoodleAccessForCourse(tx, id);
      }

      // Chế độ lớp đi theo khoá. Tắt bán một lần đưa lớp về theo buổi, không
      // tính lại buổi nào (khoản đã thu giữ nguyên).
      if (saleModeChanged) {
        await tx.class.updateMany({
          where: { courseId: id },
          data: {
            pricingMode: dto.is_one_time
              ? ClassPricingMode.one_time
              : ClassPricingMode.per_session,
          },
        });

        if (dto.is_one_time) {
          // 16/11: học sinh đang học chưa có gói riêng được chốt theo gói lớp
          // lúc chuyển sang bán một lần.
          const classes = await tx.class.findMany({
            where: { courseId: id },
            select: { id: true },
          });
          await lockOneTimePackagesForActiveStudents(
            tx,
            classes.map((row) => row.id),
          );
        } else {
          // 16/11: tắt bán một lần xoá học phí riêng (gói đã chốt + học phí
          // riêng / buổi suy từ gói) để các buổi sau thu theo học phí lớp.
          await tx.studentClass.updateMany({
            where: { class: { courseId: id } },
            data: {
              customStudentTuitionPerSession: null,
              customTuitionPerBlock: null,
              customTuitionPackageTotal: null,
              customTuitionPackageSession: null,
            },
          });
        }
      }

      return updated;
    });
  }

  /**
   * Instance IT: khoá bật/tắt Liên kết OJ → ghi lệnh đồng bộ quyền UNIOJ cho mọi học sinh
   * đang học một lớp của khoá. Gọi trong transaction, sau khi đã đổi cờ.
   */
  private async enqueueUniojAccessForCourse(
    tx: Prisma.TransactionClient,
    courseId: string,
  ): Promise<void> {
    if (!this.uniojStudentSync?.enabled) return;
    const rows = await tx.studentClass.findMany({
      where: {
        class: { courseId },
        OR: [{ status: null }, { status: StudentClassStatus.active }],
      },
      select: { studentId: true },
    });
    await this.uniojStudentSync.enqueueAccessSync(
      tx,
      rows.map((row) => row.studentId),
    );
  }

  /** Liên kết OJ quyết định quyền OJ của cả khoá: chỉ admin, không cho trưởng ban Chuyên môn. */
  /**
   * Khoá đổi Liên kết Moodle → ghi lệnh quyền Moodle cho mọi học sinh đang học một lớp của khoá
   * (học sinh chưa có Tài khoản Moodle tự bị bỏ qua). Gọi trong transaction, sau khi đã đổi.
   */
  private async enqueueMoodleAccessForCourse(
    tx: Prisma.TransactionClient,
    courseId: string,
  ): Promise<void> {
    if (!this.moodleStudentSync?.enabled) return;
    const rows = await tx.studentClass.findMany({
      where: {
        class: { courseId },
        OR: [{ status: null }, { status: StudentClassStatus.active }],
      },
      select: { studentId: true },
    });
    await this.moodleStudentSync.enqueueAccessSync(
      tx,
      rows.map((row) => row.studentId),
    );
  }

  /** Trim / bỏ trùng / kiểm tra dạng link; công tắc Moodle tắt → 400. */
  private normalizeMoodleCourseUrlsOrThrow(raw: string[]): string[] {
    if (!this.moodleStudentSync?.enabled) {
      throw new BadRequestException(
        'Đồng bộ Moodle đang tắt, chưa đổi được Liên kết Moodle của khoá.',
      );
    }
    const { urls, invalid } = normalizeMoodleCourseUrls(raw);
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Link khoá Moodle không hợp lệ: ${invalid.slice(0, 3).join(', ')}. ${MOODLE_COURSE_URL_RULE}`,
      );
    }
    if (urls.length > MOODLE_MAX_COURSES_PER_COURSE) {
      throw new BadRequestException(
        `Một khoá học liên kết tối đa ${MOODLE_MAX_COURSES_PER_COURSE} khoá Moodle.`,
      );
    }
    return urls;
  }

  /** Liên kết Moodle quyết định quyền Moodle của cả khoá: chỉ admin. */
  private assertCanChangeMoodleLink(actor: CourseActor) {
    if (!this.courseAccess.isManager(actor)) {
      throw new ForbiddenException(
        'Chỉ admin được đổi Liên kết Moodle của khoá.',
      );
    }
  }

  private assertCanChangeUniojLink(actor: CourseActor) {
    if (!this.courseAccess.isManager(actor)) {
      throw new ForbiddenException('Chỉ admin được đổi Liên kết OJ của khoá.');
    }
  }

  /** Bán một lần đụng tới học phí: chỉ admin, không cho trưởng ban Chuyên môn. */
  private assertCanChangeSaleMode(actor: CourseActor) {
    if (!this.courseAccess.isManager(actor)) {
      throw new ForbiddenException(
        'Chỉ admin được đổi cài đặt bán một lần của khoá.',
      );
    }
  }

  async remove(actor: CourseActor, id: string) {
    const existing = await this.prisma.course.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy khoá học.');
    }
    await this.courseAccess.assertCanManageCourse(actor, id, existing.name);

    const classCount = await this.prisma.class.count({
      where: { courseId: id },
    });
    if (classCount > 0) {
      throw new BadRequestException(
        `Không thể xoá: còn ${classCount} lớp đang dùng khoá học này. Hãy chuyển lớp sang khoá khác hoặc chỉ ẩn (is_active=false) khoá học này.`,
      );
    }

    await this.prisma.course.delete({ where: { id } });
    return { success: true };
  }

  // ── Difficulty levels ──

  async listDifficultyLevels(courseId: string, includeInactive = false) {
    await this.courseAccess.assertCourseExists(courseId);
    return this.prisma.courseDifficultyLevel.findMany({
      where: { courseId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createDifficultyLevel(
    actor: CourseActor,
    courseId: string,
    dto: CreateCourseDifficultyLevelDto,
  ) {
    await this.courseAccess.assertCourseExists(courseId);
    await this.courseAccess.assertCanManageCourse(actor, courseId);

    const name = dto.name.trim();
    const existing = await this.prisma.courseDifficultyLevel.findUnique({
      where: { courseId_name: { courseId, name } },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(`Khoá học đã có mức độ khó "${name}".`);
    }

    return this.prisma.courseDifficultyLevel.create({
      data: {
        courseId,
        name,
        sortOrder: dto.sort_order ?? 0,
      },
    });
  }

  async updateDifficultyLevel(
    actor: CourseActor,
    courseId: string,
    levelId: string,
    dto: UpdateCourseDifficultyLevelDto,
  ) {
    await this.courseAccess.assertCourseExists(courseId);
    await this.courseAccess.assertCanManageCourse(actor, courseId);
    const level = await this.findDifficultyLevelOrThrow(courseId, levelId);

    const nextName = dto.name !== undefined ? dto.name.trim() : level.name;
    if (nextName !== level.name) {
      const existing = await this.prisma.courseDifficultyLevel.findUnique({
        where: { courseId_name: { courseId, name: nextName } },
        select: { id: true },
      });
      if (existing && existing.id !== levelId) {
        throw new BadRequestException(
          `Khoá học đã có mức độ khó "${nextName}".`,
        );
      }
    }

    return this.prisma.courseDifficultyLevel.update({
      where: { id: levelId },
      data: {
        ...(dto.name !== undefined ? { name: nextName } : {}),
        ...(dto.sort_order !== undefined ? { sortOrder: dto.sort_order } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
      },
    });
  }

  async removeDifficultyLevel(
    actor: CourseActor,
    courseId: string,
    levelId: string,
  ) {
    await this.courseAccess.assertCourseExists(courseId);
    await this.courseAccess.assertCanManageCourse(actor, courseId);
    await this.findDifficultyLevelOrThrow(courseId, levelId);
    await this.prisma.courseDifficultyLevel.delete({ where: { id: levelId } });
    return { success: true };
  }

  async reorderDifficultyLevels(
    actor: CourseActor,
    courseId: string,
    dto: ReorderCourseDifficultyLevelsDto,
  ) {
    await this.courseAccess.assertCourseExists(courseId);
    await this.courseAccess.assertCanManageCourse(actor, courseId);

    await this.prisma.$transaction(
      dto.levels.map((item, index) =>
        this.prisma.courseDifficultyLevel.updateMany({
          where: { id: item.id, courseId },
          data: { sortOrder: index },
        }),
      ),
    );

    return this.prisma.courseDifficultyLevel.findMany({
      where: { courseId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  // ── Lesson plan members ──

  async listLessonPlanMembers(courseId: string) {
    await this.courseAccess.assertCourseExists(courseId);
    const members = await this.prisma.courseLessonPlanMember.findMany({
      where: { courseId },
      orderBy: { createdAt: 'asc' },
      include: lessonPlanMemberInclude,
    });
    return members.map(toLessonPlanMember);
  }

  async assignLessonPlanMembers(
    actor: CourseActor,
    courseId: string,
    dto: AssignCourseLessonPlanMembersDto,
  ) {
    await this.courseAccess.assertCourseExists(courseId);
    await this.courseAccess.assertCanManageCourse(actor, courseId);

    const staffIds = [...new Set(dto.staff_ids)];

    // Chỉ gán được nhân sự active có vai trò thuộc đội giáo án.
    const validStaff = await this.prisma.staffInfo.findMany({
      where: {
        id: { in: staffIds },
        status: 'active',
        roles: { hasSome: ['lesson_plan', 'lesson_plan_head'] },
      },
      select: { id: true },
    });
    const validIdSet = new Set(validStaff.map((s) => s.id));
    const invalidIds = staffIds.filter((id) => !validIdSet.has(id));
    if (invalidIds.length > 0) {
      throw new BadRequestException(
        `Không thể gán: ${invalidIds.length} nhân sự không tồn tại, đang ngừng hoạt động, hoặc không có vai trò đội chuyên môn (lesson_plan/lesson_plan_head).`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.courseLessonPlanMember.deleteMany({ where: { courseId } }),
      ...(validIdSet.size > 0
        ? validStaff.map((s) =>
            this.prisma.courseLessonPlanMember.create({
              data: { courseId, staffId: s.id },
            }),
          )
        : []),
    ]);

    return this.listLessonPlanMembers(courseId);
  }

  // ── helpers ──

  /** Tìm nhân sự active có vai trò lesson_plan/lesson_plan_head — dùng cho picker gán đội giáo án. */
  async searchLessonPlanStaff(search?: string, limit = 100) {
    const trimmed = search?.trim();
    const safeLimit =
      Number.isInteger(limit) && limit >= 1 ? Math.min(limit, 200) : 100;

    const rows = await this.prisma.staffInfo.findMany({
      where: {
        status: 'active',
        roles: { hasSome: ['lesson_plan', 'lesson_plan_head'] },
        ...(trimmed
          ? {
              user: {
                OR: [
                  { first_name: { contains: trimmed, mode: 'insensitive' } },
                  { last_name: { contains: trimmed, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      },
      select: {
        id: true,
        roles: true,
        user: {
          select: {
            first_name: true,
            last_name: true,
            accountHandle: true,
            email: true,
          },
        },
      },
      orderBy: [
        { user: { first_name: 'asc' } },
        { user: { last_name: 'asc' } },
      ],
      take: safeLimit,
    });

    return rows.map(({ user, ...staff }) => ({
      ...staff,
      fullName: getPreferredUserFullName(user) ?? '',
    }));
  }

  private async findDifficultyLevelOrThrow(courseId: string, levelId: string) {
    const level = await this.prisma.courseDifficultyLevel.findFirst({
      where: { id: levelId, courseId },
    });
    if (!level) {
      throw new NotFoundException('Không tìm thấy mức độ khó.');
    }
    return level;
  }
}
