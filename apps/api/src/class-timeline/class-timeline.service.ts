import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassTimelineItemKind } from '../../generated/enums';
import { Prisma } from '../../generated/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { ProtectedVideoService } from 'src/protected-video/protected-video.service';
import type { ProtectedVideoPlaybackDto } from 'src/dtos/protected-video.dto';
import { StaffOperationsAccessService } from 'src/staff-ops/staff-operations-access.service';
import type { ActionHistoryActor } from 'src/course-content/course-content.service';
import { PRESENT_TIMELINE_ITEM } from 'src/course-content/archived-lesson-filter';
import { getUserFullNameFromParts } from 'src/common/user-name.util';
import { loadSessionOrdinals } from 'src/session/session-ordinal.util';
import type {
  ClassTimelineAttendanceReviewDto,
  ClassTimelineItemDto,
  ClassTimelinePageDto,
} from 'src/dtos/class-timeline.dto';
import { assignmentDurationMinutes } from 'src/attempt/assignment-window';

/**
 * Include dùng chung cho cả staff và student. `studentId` chỉ lọc `studentAssessments`
 * để lấy đúng nhận xét khảo sát của người đang xem; staff truyền `null` nên khối này
 * luôn rỗng (staff đã có `knowledgeAssessment` của cả lớp).
 */
const timelineInclude = (studentId: string | null) =>
  ({
    session: {
      include: {
        teacher: {
          include: { user: { select: { first_name: true, last_name: true } } },
        },
        class: { select: { name: true } },
        makeupScheduleEvent: { select: { originalDate: true } },
        attendance: {
          include: { student: { select: { fullName: true } } },
        },
      },
    },
    classSurvey: {
      include: {
        survey: true,
        teacher: {
          include: { user: { select: { first_name: true, last_name: true } } },
        },
        _count: { select: { studentAssessments: true } },
        studentAssessments: {
          where: { studentId: studentId ?? '' },
          select: { comment: true },
        },
      },
    },
    classContentItem: {
      include: {
        lesson: true,
      },
    },
  }) satisfies Prisma.ClassTimelineItemInclude;

function findTimelineItems(
  prisma: PrismaService,
  args: Omit<Prisma.ClassTimelineItemFindManyArgs, 'include'>,
  studentId: string | null,
) {
  return prisma.classTimelineItem.findMany({
    ...args,
    include: timelineInclude(studentId),
  });
}

type TimelineRow = Awaited<ReturnType<typeof findTimelineItems>>[number];

function toAttendanceReviewDto(item: {
  testCorrectCount: number | null;
  testComment: string | null;
  strengths: string | null;
  improvements: string | null;
  homeworkQuality: string | null;
  homeworkComment: string | null;
}): ClassTimelineAttendanceReviewDto {
  return {
    testCorrectCount: item.testCorrectCount,
    testComment: item.testComment,
    strengths: item.strengths,
    improvements: item.improvements,
    homeworkQuality: item.homeworkQuality,
    homeworkComment: item.homeworkComment,
  };
}

@Injectable()
export class ClassTimelineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccess: StaffOperationsAccessService,
    private readonly protectedVideos: ProtectedVideoService,
  ) {}

  async listForStaff(
    classId: string,
    actor: ActionHistoryActor,
  ): Promise<ClassTimelineItemDto[]> {
    await this.validateStaffClassAccess(classId, actor);
    const rows = await findTimelineItems(
      this.prisma,
      {
        where: { classId, ...PRESENT_TIMELINE_ITEM },
        orderBy: { sortOrder: 'asc' },
      },
      null,
    );
    const ordinals = await this.loadOrdinals(rows);
    const recordingEnabled =
      await this.protectedVideos.isSessionRecordingEnabled(classId);
    return rows.map((row) =>
      this.mapItem(row, null, ordinals, recordingEnabled),
    );
  }

  async listForStudent(
    classId: string,
    studentId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<ClassTimelinePageDto> {
    await this.validateStudentClassAccess(classId, studentId);
    const take = Math.min(Math.max(limit, 1), 50);
    let sortCursor = -1;
    if (cursor) {
      const last = await this.prisma.classTimelineItem.findFirst({
        where: { id: cursor, classId },
        select: { sortOrder: true },
      });
      if (!last) {
        throw new BadRequestException('Invalid timeline cursor');
      }
      sortCursor = last.sortOrder;
    }
    const rows = await findTimelineItems(
      this.prisma,
      {
        where: {
          classId,
          hiddenAt: null,
          ...PRESENT_TIMELINE_ITEM,
          OR: [
            { classContentItemId: null },
            { classContentItem: { hiddenAt: null } },
          ],
          ...(cursor ? { sortOrder: { gt: sortCursor } } : {}),
        },
        orderBy: { sortOrder: 'asc' },
        take: take + 1,
      },
      studentId,
    );
    const hasMore = rows.length > take;
    const page = hasMore ? rows.slice(0, take) : rows;
    const ordinals = await this.loadOrdinals(page);
    const recordingEnabled =
      await this.protectedVideos.isSessionRecordingEnabled(classId);
    return {
      items: page.map((row) =>
        this.mapItem(row, studentId, ordinals, recordingEnabled),
      ),
      nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async findStudentIdByUserId(userId: string): Promise<string | null> {
    const student = await this.prisma.studentInfo.findUnique({
      where: { userId },
      select: { id: true },
    });
    return student?.id ?? null;
  }

  private loadOrdinals(rows: TimelineRow[]) {
    return loadSessionOrdinals(
      this.prisma,
      rows.flatMap((row) => (row.session ? [row.session.id] : [])),
    );
  }

  private mapItem(
    row: TimelineRow,
    studentId: string | null,
    ordinals: Map<string, number>,
    /** Khoá bật «Ghi hình buổi học» — tắt thì học sinh không thấy recording. */
    recordingEnabled: boolean,
  ): ClassTimelineItemDto {
    const isStaffAudience = studentId === null;

    if (row.kind === ClassTimelineItemKind.session && row.session) {
      const teacherName = staffFullName(row.session.teacher);
      const mine = studentId
        ? row.session.attendance.find((a) => a.studentId === studentId)
        : undefined;
      const dateLabel = row.session.date.toISOString().slice(0, 10);
      const staffOnlySession = isStaffAudience
        ? {
            notes: row.session.notes,
            teacherPaymentStatus: row.session.teacherPaymentStatus,
            coefficient: row.session.coefficient
              ? Number(row.session.coefficient)
              : null,
            trainingManagerAllowanceAmount:
              row.session.trainingManagerAllowanceAmount,
            className: row.session.class?.name ?? null,
            makeupOriginalDate:
              row.session.makeupScheduleEvent?.originalDate
                ?.toISOString()
                .slice(0, 10) ?? null,
            teacher: { fullName: teacherName },
            attendance: row.session.attendance.map((item) => ({
              studentId: item.studentId,
              status: item.status as string,
              notes: item.notes,
              ...toAttendanceReviewDto(item),
              student: { fullName: item.student?.fullName ?? null },
            })),
          }
        : {};
      return {
        id: row.id,
        kind: row.kind,
        sortOrder: row.sortOrder,
        title: `Buổi học ${dateLabel}`,
        kindLabel: 'Buổi học',
        occurredAt: row.session.date.toISOString(),
        sessionId: row.session.id,
        classSurveyId: null,
        classContentItemId: null,
        lessonId: null,
        lessonKind: null,
        isOpen: null,
        openAt: null,
        durationMinutes: null,
        hiddenAt: row.hiddenAt?.toISOString() ?? null,
        session: {
          id: row.session.id,
          date: row.session.date.toISOString(),
          startTime: formatTime(row.session.startTime),
          endTime: formatTime(row.session.endTime),
          lessonContent: row.session.lessonContent,
          homework: row.session.homework,
          tutorial: row.session.tutorial,
          ordinal: ordinals.get(row.session.id) ?? null,
          progressStatus: row.session.progressStatus,
          progressDone: row.session.progressDone,
          progressRemaining: row.session.progressRemaining,
          hasInClassTest: row.session.hasInClassTest,
          inClassTestContent: row.session.inClassTestContent,
          inClassTestTotal: row.session.inClassTestTotal,
          homeworkDueAt: row.session.homeworkDueAt?.toISOString() ?? null,
          nextSessionPlan: row.session.nextSessionPlan,
          hasRetest: row.session.hasRetest,
          retestContent: row.session.retestContent,
          // Học sinh không nhận link YouTube gốc (Video bảo vệ) — xin link qua `…/playback`.
          recordingUrl: isStaffAudience ? row.session.recordingUrl : null,
          hasRecording:
            recordingEnabled && Boolean(row.session.recordingUrl?.trim()),
          teacherName,
          myAttendanceStatus: mine?.status ?? null,
          myAttendanceNotes: mine?.notes ?? null,
          myReview: mine ? toAttendanceReviewDto(mine) : null,
          ...staffOnlySession,
        },
        survey: null,
      };
    }

    if (row.kind === ClassTimelineItemKind.class_survey && row.classSurvey) {
      const name = row.classSurvey.survey?.name?.trim() || 'Báo cáo khảo sát';
      return {
        id: row.id,
        kind: row.kind,
        sortOrder: row.sortOrder,
        title: name,
        kindLabel: 'Khảo sát',
        occurredAt: row.classSurvey.reportDate.toISOString(),
        sessionId: null,
        classSurveyId: row.classSurvey.id,
        classContentItemId: null,
        lessonId: null,
        lessonKind: null,
        isOpen: null,
        openAt: null,
        durationMinutes: null,
        hiddenAt: row.hiddenAt?.toISOString() ?? null,
        session: null,
        survey: {
          id: row.classSurvey.id,
          reportDate: row.classSurvey.reportDate.toISOString(),
          surveyName: row.classSurvey.survey?.name ?? null,
          startDate: row.classSurvey.survey?.startDate?.toISOString() ?? null,
          endDate: row.classSurvey.survey?.endDate?.toISOString() ?? null,
          notificationContent:
            row.classSurvey.survey?.notificationContent ?? null,
          notificationInstructions:
            row.classSurvey.survey?.notificationInstructions ?? null,
          notificationNotes: row.classSurvey.survey?.notificationNotes ?? null,
          notificationTeacherNote:
            row.classSurvey.survey?.notificationTeacherNote ?? null,
          ...(isStaffAudience
            ? {
                testNumber: row.classSurvey.testNumber,
                knowledgeAssessment: row.classSurvey.knowledgeAssessment,
                teacher: { fullName: staffFullName(row.classSurvey.teacher) },
                studentCount: row.classSurvey._count.studentAssessments,
              }
            : {
                myAssessment:
                  row.classSurvey.studentAssessments[0]?.comment ?? null,
              }),
        },
      };
    }

    const content = row.classContentItem;
    const lesson = content?.lesson;
    const lessonKind =
      lesson?.kind === 'practice' ? 'practice' : lesson ? 'theory' : null;
    const isOpen =
      lessonKind === 'practice'
        ? !content?.openAt || content.openAt.getTime() <= Date.now()
        : true;
    return {
      id: row.id,
      kind: ClassTimelineItemKind.content_item,
      sortOrder: row.sortOrder,
      title: lesson?.title ?? 'Tiết học',
      kindLabel:
        lessonKind === 'practice' ? 'Tiết thực hành' : 'Tiết lý thuyết',
      occurredAt: content?.openAt?.toISOString() ?? null,
      sessionId: null,
      classSurveyId: null,
      classContentItemId: content?.id ?? null,
      lessonId: lesson?.id ?? null,
      lessonKind,
      isOpen,
      openAt: content?.openAt?.toISOString() ?? null,
      durationMinutes: content ? assignmentDurationMinutes(content) : null,
      hiddenAt:
        row.hiddenAt?.toISOString() ?? content?.hiddenAt?.toISOString() ?? null,
      session: null,
      survey: null,
    };
  }

  private async validateStaffClassAccess(
    classId: string,
    actor: ActionHistoryActor,
  ) {
    const viewer = await this.staffAccess.resolveClassViewerActor(
      actor.userId,
      actor.roleType,
    );
    return this.staffAccess.resolveClassViewAccessMode(viewer, classId);
  }

  /**
   * Link phát recording buổi học (Video bảo vệ). Buổi phải thuộc lớp và còn hiện trên
   * timeline; không bao giờ trả link YouTube.
   */
  async getRecordingPlaybackForStudent(
    classId: string,
    sessionId: string,
    studentId: string,
  ): Promise<ProtectedVideoPlaybackDto> {
    await this.validateStudentClassAccess(classId, studentId);
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, classId, timelineItem: { isNot: null } },
      select: { recordingUrl: true },
    });
    if (!session) {
      throw new NotFoundException('Buổi học không tồn tại');
    }
    // Khoá tắt ghi hình: không cấp link, và không để `issuePlayback` tự xếp hàng worker.
    if (!(await this.protectedVideos.isSessionRecordingEnabled(classId))) {
      return { state: 'none' };
    }
    return this.protectedVideos.issuePlayback(session.recordingUrl);
  }

  private async validateStudentClassAccess(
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
}

/**
 * Họ tên staff từ quan hệ `teacher.user` (StaffInfo không có cột fullName), theo thứ tự
 * Việt Nam: họ + đệm (`last_name`) rồi tên (`first_name`).
 */
function staffFullName(
  staff: {
    user?: { first_name: string | null; last_name: string | null } | null;
  } | null,
): string | null {
  return getUserFullNameFromParts(staff?.user);
}

function formatTime(value: Date | null): string | null {
  if (!value) return null;
  return value.toISOString().slice(11, 19);
}
