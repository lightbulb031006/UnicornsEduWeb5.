import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LessonTaskStatus,
  StaffRole,
  StaffStatus,
  UserRole,
  UserStatus,
} from 'generated/enums';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from 'src/action-history/action-history.service';
import type { JwtPayload } from 'src/auth/decorators/current-user.decorator';
import { getVietnamToday } from 'src/class/survey-requirement';
import { getUserFullNameFromParts } from 'src/common/user-name.util';
import type {
  CreateLessonTaskProgressReportDto,
  LessonTaskProgressReportDto,
  LessonTaskProgressStateDto,
  LessonTaskReportWarningDto,
  ListLessonTaskProgressReportsQueryDto,
} from 'src/dtos/lesson-task-progress-report.dto';
import { LmsProfileService } from 'src/lms-profile/lms-profile.service';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';

const OPEN_TASK_STATUSES: LessonTaskStatus[] = [
  LessonTaskStatus.pending,
  LessonTaskStatus.in_progress,
];
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 200;

const REPORT_INCLUDE = {
  lessonTask: { select: { title: true } },
  reportedByStaff: {
    select: {
      user: { select: { first_name: true, last_name: true, email: true } },
    },
  },
} as const;

function toIsoDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function formatDateVi(value: Date): string {
  const day = String(value.getUTCDate()).padStart(2, '0');
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${value.getUTCFullYear()}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseDateOnly(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    throw new BadRequestException(
      'Ngày dự kiến xong không hợp lệ (YYYY-MM-DD).',
    );
  }
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
}

function trimOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * **Chặn báo cáo giáo án** (CONTEXT.md). Task mở (pending / in_progress) có mốc báo cáo:
 * mốc ≤ hôm nay (giờ VN) → chặn; mốc = ngày mai → nhắc. Một báo cáo / task / mốc gỡ chặn
 * cho mọi nhân sự thực hiện. Chỉ instance IT.
 */
@Injectable()
export class LessonTaskProgressReportService {
  private readonly logger = new Logger(LessonTaskProgressReportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly notificationService: NotificationService,
    private readonly lmsProfile: LmsProfileService,
  ) {}

  /** Task của người xem (nhân sự thực hiện) đang tới / sắp tới mốc báo cáo. */
  async getMyWarnings(
    user: JwtPayload,
    now = new Date(),
  ): Promise<LessonTaskReportWarningDto[]> {
    if (!this.lmsProfile.isIt) return [];
    const staffId = await this.findStaffId(user.id);
    if (!staffId) return [];

    const today = getVietnamToday(now);
    const tomorrow = new Date(today.getTime() + DAY_MS);
    const tasks = await this.prisma.lessonTask.findMany({
      where: {
        status: { in: OPEN_TASK_STATUSES },
        reportMilestoneDate: { not: null, lte: tomorrow },
        staffLessonTasks: { some: { staffId } },
      },
      select: {
        id: true,
        title: true,
        dueDate: true,
        reportMilestoneDate: true,
      },
      orderBy: [{ reportMilestoneDate: 'asc' }, { createdAt: 'asc' }],
    });

    return tasks.map((task) => ({
      taskId: task.id,
      title: task.title,
      dueDate: toIsoDate(task.dueDate),
      reportMilestoneDate: toIsoDate(task.reportMilestoneDate) ?? '',
      blocking: task.reportMilestoneDate!.getTime() <= today.getTime(),
    }));
  }

  /** Trạng thái + lịch sử báo cáo của một task. */
  async getTaskState(
    user: JwtPayload,
    taskId: string,
  ): Promise<LessonTaskProgressStateDto> {
    this.assertIt();
    const task = await this.prisma.lessonTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        status: true,
        dueDate: true,
        reportMilestoneDate: true,
        staffLessonTasks: { select: { staffId: true } },
      },
    });
    if (!task) throw new NotFoundException('Không tìm thấy công việc giáo án.');

    const viewer = await this.resolveViewer(user);
    const isAssignee =
      !!viewer.staffId &&
      task.staffLessonTasks.some((item) => item.staffId === viewer.staffId);
    if (!isAssignee && !viewer.canViewAll) {
      throw new ForbiddenException('Bạn không xem được báo cáo của task này.');
    }

    const reports = await this.prisma.lessonTaskProgressReport.findMany({
      where: { lessonTaskId: taskId },
      orderBy: { createdAt: 'desc' },
      include: REPORT_INCLUDE,
    });

    return {
      taskId: task.id,
      status: task.status,
      dueDate: toIsoDate(task.dueDate),
      reportMilestoneDate: toIsoDate(task.reportMilestoneDate),
      canReport:
        isAssignee &&
        OPEN_TASK_STATUSES.includes(task.status) &&
        task.reportMilestoneDate !== null,
      reports: reports.map((row) => this.mapReport(row)),
    };
  }

  /** Mọi báo cáo — Trưởng ban Chuyên môn và Admin. */
  async listAll(
    user: JwtPayload,
    query: ListLessonTaskProgressReportsQueryDto,
  ): Promise<LessonTaskProgressReportDto[]> {
    this.assertIt();
    const viewer = await this.resolveViewer(user);
    if (!viewer.canViewAll) {
      throw new ForbiddenException(
        'Chỉ Admin hoặc Trưởng ban Chuyên môn xem được mọi báo cáo.',
      );
    }
    const rows = await this.prisma.lessonTaskProgressReport.findMany({
      where: query.is_done === undefined ? {} : { isDone: query.is_done },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      include: REPORT_INCLUDE,
    });
    return rows.map((row) => this.mapReport(row));
  }

  async submit(
    user: JwtPayload,
    taskId: string,
    dto: CreateLessonTaskProgressReportDto,
    auditActor: ActionHistoryActor,
  ): Promise<LessonTaskProgressStateDto> {
    this.assertIt();
    const workSummary = trimOrNull(dto.work_summary);
    if (!workSummary) {
      throw new BadRequestException('Vui lòng nhập đã làm được gì.');
    }
    const blockers = trimOrNull(dto.blockers);
    const delayReason = trimOrNull(dto.delay_reason);
    let expectedDoneDate: Date | null = null;
    if (!dto.is_done) {
      if (!delayReason) {
        throw new BadRequestException('Chưa xong thì bắt buộc nhập lý do.');
      }
      if (!dto.expected_done_date) {
        throw new BadRequestException(
          'Chưa xong thì bắt buộc nhập ngày dự kiến xong.',
        );
      }
      expectedDoneDate = parseDateOnly(dto.expected_done_date);
      if (expectedDoneDate.getTime() <= getVietnamToday().getTime()) {
        throw new BadRequestException('Ngày dự kiến xong phải sau hôm nay.');
      }
    }

    const staffId = await this.findStaffId(user.id);
    const task = await this.prisma.lessonTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        status: true,
        reportMilestoneDate: true,
        staffLessonTasks: { select: { staffId: true } },
      },
    });
    if (!task) throw new NotFoundException('Không tìm thấy công việc giáo án.');
    if (
      !staffId ||
      !task.staffLessonTasks.some((item) => item.staffId === staffId)
    ) {
      throw new ForbiddenException(
        'Chỉ nhân sự thực hiện task mới nộp được báo cáo.',
      );
    }
    if (
      !OPEN_TASK_STATUSES.includes(task.status) ||
      !task.reportMilestoneDate
    ) {
      throw new BadRequestException('Task này không cần báo cáo tiến độ.');
    }
    const milestoneDate = task.reportMilestoneDate;

    const report = await this.prisma.$transaction(async (tx) => {
      // Khoá theo mốc: 2 người cùng nộp một mốc → người sau nhận 409.
      const moved = await tx.lessonTask.updateMany({
        where: {
          id: taskId,
          status: { in: OPEN_TASK_STATUSES },
          reportMilestoneDate: milestoneDate,
        },
        data: dto.is_done
          ? { status: LessonTaskStatus.completed }
          : { reportMilestoneDate: expectedDoneDate },
      });
      if (moved.count === 0) {
        throw new ConflictException(
          'Mốc báo cáo này vừa được nộp bởi người khác — tải lại trang.',
        );
      }
      const created = await tx.lessonTaskProgressReport.create({
        data: {
          lessonTaskId: taskId,
          milestoneDate,
          isDone: dto.is_done,
          workSummary,
          blockers,
          delayReason: dto.is_done ? null : delayReason,
          expectedDoneDate,
          reportedByStaffId: staffId,
        },
        include: REPORT_INCLUDE,
      });
      await this.actionHistoryService.recordCreate(tx, {
        actor: auditActor,
        entityType: 'lesson_task_progress_report',
        entityId: created.id,
        description: dto.is_done
          ? 'Báo cáo tiến độ giáo án: đã xong'
          : 'Báo cáo tiến độ giáo án: chưa xong',
        afterValue: created,
      });
      return created;
    });

    if (!report.isDone) {
      await this.notifyNotDone(report, user.id, auditActor);
    }

    return this.getTaskState(user, taskId);
  }

  // ---------------------------------------------------------------------------

  private assertIt() {
    if (!this.lmsProfile.isIt) {
      throw new NotFoundException(
        'Báo cáo tiến độ giáo án chỉ có trên instance IT.',
      );
    }
  }

  private async findStaffId(userId: string): Promise<string | null> {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId },
      select: { id: true },
    });
    return staff?.id ?? null;
  }

  private async resolveViewer(
    user: JwtPayload,
  ): Promise<{ staffId: string | null; canViewAll: boolean }> {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId: user.id },
      select: { id: true, roles: true },
    });
    const canViewAll =
      user.roleType === UserRole.admin ||
      !!staff?.roles.some(
        (role) =>
          role === StaffRole.admin || role === StaffRole.lesson_plan_head,
      );
    return { staffId: staff?.id ?? null, canViewAll };
  }

  private mapReport(row: {
    id: string;
    lessonTaskId: string;
    milestoneDate: Date;
    isDone: boolean;
    workSummary: string;
    blockers: string | null;
    delayReason: string | null;
    expectedDoneDate: Date | null;
    reportedByStaffId: string;
    createdAt: Date;
    lessonTask: { title: string | null };
    reportedByStaff: {
      user: {
        first_name: string | null;
        last_name: string | null;
        email: string | null;
      } | null;
    };
  }): LessonTaskProgressReportDto {
    const reporterUser = row.reportedByStaff.user;
    return {
      id: row.id,
      lessonTaskId: row.lessonTaskId,
      lessonTaskTitle: row.lessonTask.title,
      milestoneDate: toIsoDate(row.milestoneDate) ?? '',
      isDone: row.isDone,
      workSummary: row.workSummary,
      blockers: row.blockers,
      delayReason: row.delayReason,
      expectedDoneDate: toIsoDate(row.expectedDoneDate),
      reportedByStaffId: row.reportedByStaffId,
      reportedByName:
        getUserFullNameFromParts(reporterUser) ??
        reporterUser?.email ??
        row.reportedByStaffId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Báo cáo «chưa xong» → chuông cho Admin + Trưởng ban Chuyên môn (trừ người nộp). */
  private async notifyNotDone(
    report: {
      id: string;
      lessonTaskId: string;
      delayReason: string | null;
      expectedDoneDate: Date | null;
      blockers: string | null;
      lessonTask: { title: string | null };
    },
    reporterUserId: string,
    auditActor: ActionHistoryActor,
  ): Promise<void> {
    try {
      if (!auditActor.userId) return;
      const activeUser = { status: UserStatus.active };
      const [admins, heads] = await Promise.all([
        this.prisma.user.findMany({
          where: { roleType: UserRole.admin, ...activeUser },
          select: { id: true },
        }),
        this.prisma.staffInfo.findMany({
          where: {
            status: StaffStatus.active,
            user: activeUser,
            roles: { hasSome: [StaffRole.admin, StaffRole.lesson_plan_head] },
          },
          select: { userId: true },
        }),
      ]);
      const ids = new Set<string>(admins.map((item) => item.id));
      for (const head of heads) if (head.userId) ids.add(head.userId);
      ids.delete(reporterUserId);
      if (!ids.size) return;

      const title = report.lessonTask.title ?? report.lessonTaskId;
      const actor = { ...auditActor, userId: auditActor.userId };
      const draft = await this.notificationService.createNotificationDraft(
        {
          title: `Task giáo án chưa xong — ${title}`,
          message: `<p>Task <b>${escapeHtml(title)}</b> được báo cáo <b>chưa xong</b>.</p><p>Lý do: ${escapeHtml(report.delayReason ?? '')}</p>${
            report.blockers
              ? `<p>Vướng mắc: ${escapeHtml(report.blockers)}</p>`
              : ''
          }<p>Dự kiến xong: <b>${
            report.expectedDoneDate
              ? formatDateVi(report.expectedDoneDate)
              : '—'
          }</b>.</p>`,
          targetAll: false,
          targetUserIds: Array.from(ids),
        },
        actor,
      );
      await this.notificationService.pushNotification(draft.id, {}, actor);
    } catch (error) {
      this.logger.error(
        `Failed to notify lesson task progress report ${report.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
