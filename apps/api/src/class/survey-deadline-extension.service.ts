import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/client';
import {
  ClassStatus,
  StaffRole,
  StaffStatus,
  SurveyDeadlineExtensionStatus,
  UserRole,
  UserStatus,
} from 'generated/enums';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from 'src/action-history/action-history.service';
import { hasTrainingAccess } from 'src/common/training-access';
import { getUserFullNameFromParts } from 'src/common/user-name.util';
import type {
  CreateSurveyDeadlineExtensionDto,
  ListSurveyDeadlineExtensionsQueryDto,
  RejectSurveyDeadlineExtensionDto,
  SurveyDeadlineExtensionDto,
  SurveyDeadlineExtensionOutstandingSurveysDto,
  SurveyDeadlineExtensionReviewAccessDto,
} from 'src/dtos/survey-deadline-extension.dto';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { StaffOperationsAccessService } from 'src/staff-ops/staff-operations-access.service';
import {
  loadSurveyClassExtensionDates,
  resolveEffectiveSurveyEndDate,
  surveyClassKey,
} from './survey-effective-deadline';
import { getVietnamToday } from './survey-requirement';

type Viewer = { id: string; roleType: UserRole };

/**
 * Phạm vi duyệt (CONTEXT.md «Yêu cầu dời báo cáo khảo sát»): Admin và Trưởng ban Đào tạo
 * duyệt mọi lớp; Quản lý lớp chỉ lớp mình quản lý. `managedClassIds = null` = mọi lớp.
 */
type ReviewerScope = { managedClassIds: string[] | null } | null;

const LIST_LIMIT = 200;

const EXTENSION_INCLUDE = {
  survey: { select: { name: true, endDate: true } },
  class: { select: { name: true, trainingManagerStaffId: true } },
} satisfies Prisma.SurveyDeadlineExtensionInclude;

type ExtensionRow = Prisma.SurveyDeadlineExtensionGetPayload<{
  include: typeof EXTENSION_INCLUDE;
}>;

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
    throw new BadRequestException('Ngày dời không hợp lệ (YYYY-MM-DD).');
  }
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Ngày dời không hợp lệ (YYYY-MM-DD).');
  }
  return date;
}

@Injectable()
export class SurveyDeadlineExtensionService {
  private readonly logger = new Logger(SurveyDeadlineExtensionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffOperationsAccess: StaffOperationsAccessService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly notificationService: NotificationService,
  ) {}

  /** Gia sư phụ trách hoặc Quản lý lớp gửi yêu cầu dời cho một cặp (lớp, bài). */
  async createRequest(
    viewer: Viewer,
    dto: CreateSurveyDeadlineExtensionDto,
    auditActor: ActionHistoryActor,
  ): Promise<SurveyDeadlineExtensionDto> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do xin dời.');
    }
    const requestedDate = parseDateOnly(dto.requested_date);

    const access = await this.staffOperationsAccess.resolveClassWorkAccess(
      viewer.id,
      viewer.roleType,
      dto.class_id,
    );
    if (!access.isClassTeacher && !access.isClassManager) {
      throw new ForbiddenException(
        'Chỉ gia sư phụ trách hoặc Quản lý lớp mới được xin dời báo cáo khảo sát.',
      );
    }

    const [survey, classRow, reported, excluded] = await Promise.all([
      this.prisma.survey.findUnique({
        where: { id: dto.survey_id },
        select: { id: true, name: true, endDate: true },
      }),
      this.prisma.class.findUnique({
        where: { id: dto.class_id },
        select: { id: true, name: true, status: true },
      }),
      this.prisma.classSurvey.findFirst({
        where: { classId: dto.class_id, surveyId: dto.survey_id },
        select: { id: true },
      }),
      this.prisma.surveyExcludedClass.findUnique({
        where: {
          surveyId_classId: {
            surveyId: dto.survey_id,
            classId: dto.class_id,
          },
        },
        select: { id: true },
      }),
    ]);
    if (!survey?.name) {
      throw new NotFoundException('Không tìm thấy bài khảo sát.');
    }
    if (!classRow) {
      throw new NotFoundException('Không tìm thấy lớp.');
    }
    if (classRow.status !== ClassStatus.running) {
      throw new BadRequestException('Lớp không còn running.');
    }
    if (reported) {
      throw new BadRequestException(
        'Lớp đã nộp báo cáo cho bài khảo sát này, không cần xin dời.',
      );
    }
    if (excluded) {
      throw new BadRequestException(
        'Lớp được loại trừ khỏi bài khảo sát này, không cần xin dời.',
      );
    }

    const extensionDates = await loadSurveyClassExtensionDates(this.prisma, {
      classIds: [dto.class_id],
      surveyIds: [dto.survey_id],
    });
    const currentDeadline = resolveEffectiveSurveyEndDate(
      survey.endDate,
      extensionDates.get(surveyClassKey(dto.class_id, dto.survey_id)),
    );
    const today = getVietnamToday();
    if (requestedDate.getTime() <= today.getTime()) {
      throw new BadRequestException('Ngày dời phải sau hôm nay.');
    }
    if (
      currentDeadline &&
      requestedDate.getTime() <= currentDeadline.getTime()
    ) {
      throw new BadRequestException(
        `Ngày dời phải sau hạn hiện tại của lớp (${formatDateVi(currentDeadline)}).`,
      );
    }

    let created: ExtensionRow;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.surveyDeadlineExtension.create({
          data: {
            surveyId: dto.survey_id,
            classId: dto.class_id,
            requestedDate,
            reason,
            requestedByUserId: viewer.id,
          },
          include: EXTENSION_INCLUDE,
        });
        await this.actionHistoryService.recordCreate(tx, {
          actor: auditActor,
          entityType: 'survey_deadline_extension',
          entityId: row.id,
          description: `Xin dời báo cáo khảo sát "${survey.name}" của lớp ${classRow.name}`,
          afterValue: row,
        });
        return row;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Lớp đã có một yêu cầu dời đang chờ duyệt cho bài khảo sát này.',
        );
      }
      throw error;
    }

    await this.notifyReviewers(created, viewer.id, auditActor);

    const [mapped] = await this.mapRows([created], viewer, null);
    return mapped;
  }

  /** Người gửi huỷ yêu cầu của mình khi còn đang chờ. */
  async cancelRequest(
    viewer: Viewer,
    id: string,
    auditActor: ActionHistoryActor,
  ): Promise<SurveyDeadlineExtensionDto> {
    const row = await this.getRowOrThrow(id);
    if (row.requestedByUserId !== viewer.id) {
      throw new ForbiddenException('Chỉ người gửi mới huỷ được yêu cầu này.');
    }
    const updated = await this.transition(
      row,
      { status: SurveyDeadlineExtensionStatus.cancelled },
      'Huỷ yêu cầu dời báo cáo khảo sát',
      auditActor,
    );
    const [mapped] = await this.mapRows([updated], viewer, null);
    return mapped;
  }

  async approveRequest(
    viewer: Viewer,
    id: string,
    auditActor: ActionHistoryActor,
  ): Promise<SurveyDeadlineExtensionDto> {
    const row = await this.getRowOrThrow(id);
    const scope = await this.assertCanReview(viewer, row);
    if (row.requestedDate.getTime() < getVietnamToday().getTime()) {
      throw new BadRequestException(
        'Ngày dời đã qua — hãy từ chối để người gửi xin lại ngày mới.',
      );
    }
    const updated = await this.transition(
      row,
      {
        status: SurveyDeadlineExtensionStatus.approved,
        reviewedByUserId: viewer.id,
        reviewedAt: new Date(),
      },
      'Duyệt yêu cầu dời báo cáo khảo sát',
      auditActor,
    );
    await this.notifyRequester(
      updated,
      `Đã duyệt dời báo cáo khảo sát`,
      `<p>Yêu cầu dời báo cáo khảo sát <b>${escapeHtml(updated.survey.name ?? '')}</b> của lớp <b>${escapeHtml(updated.class.name)}</b> đã được duyệt.</p><p>Hạn mới: <b>${formatDateVi(updated.requestedDate)}</b>.</p>`,
      auditActor,
    );
    const [mapped] = await this.mapRows([updated], viewer, scope);
    return mapped;
  }

  async rejectRequest(
    viewer: Viewer,
    id: string,
    dto: RejectSurveyDeadlineExtensionDto,
    auditActor: ActionHistoryActor,
  ): Promise<SurveyDeadlineExtensionDto> {
    const rejectReason = dto.reject_reason?.trim();
    if (!rejectReason) {
      throw new BadRequestException('Vui lòng nhập lý do từ chối.');
    }
    const row = await this.getRowOrThrow(id);
    const scope = await this.assertCanReview(viewer, row);
    const updated = await this.transition(
      row,
      {
        status: SurveyDeadlineExtensionStatus.rejected,
        reviewedByUserId: viewer.id,
        reviewedAt: new Date(),
        rejectReason,
      },
      'Từ chối yêu cầu dời báo cáo khảo sát',
      auditActor,
    );
    await this.notifyRequester(
      updated,
      `Yêu cầu dời báo cáo khảo sát bị từ chối`,
      `<p>Yêu cầu dời báo cáo khảo sát <b>${escapeHtml(updated.survey.name ?? '')}</b> của lớp <b>${escapeHtml(updated.class.name)}</b> (ngày xin ${formatDateVi(updated.requestedDate)}) đã bị từ chối.</p><p>Lý do: ${escapeHtml(rejectReason)}</p>`,
      auditActor,
    );
    const [mapped] = await this.mapRows([updated], viewer, scope);
    return mapped;
  }

  /** Danh sách cho người duyệt, theo phạm vi duyệt. */
  async listForReviewer(
    viewer: Viewer,
    query: ListSurveyDeadlineExtensionsQueryDto,
  ): Promise<SurveyDeadlineExtensionDto[]> {
    const scope = await this.resolveReviewerScope(viewer);
    if (!scope) {
      throw new ForbiddenException(
        'Chỉ Admin, Trưởng ban Đào tạo hoặc Quản lý lớp mới xem được yêu cầu dời.',
      );
    }
    const rows = await this.prisma.surveyDeadlineExtension.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(scope.managedClassIds
          ? { classId: { in: scope.managedClassIds } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      include: EXTENSION_INCLUDE,
    });
    return this.mapRows(rows, viewer, scope);
  }

  /** Lịch sử yêu cầu dời của một lớp (trang lớp). Ai xem được lớp thì gọi qua controller lớp. */
  async listForClass(
    viewer: Viewer,
    classId: string,
  ): Promise<SurveyDeadlineExtensionDto[]> {
    await this.assertCanViewClass(viewer, classId);
    const rows = await this.prisma.surveyDeadlineExtension.findMany({
      where: { classId },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      include: EXTENSION_INCLUDE,
    });
    const scope = await this.resolveReviewerScope(viewer);
    return this.mapRows(rows, viewer, scope);
  }

  /**
   * Bài khảo sát lớp còn xin dời được — cùng điều kiện `createRequest` kiểm tra (đã mở,
   * có hạn, chưa báo cáo, không loại trừ) để trang lớp không hiện nút bấm vào chỉ để lỗi.
   */
  async listOutstandingSurveys(
    viewer: Viewer,
    classId: string,
  ): Promise<SurveyDeadlineExtensionOutstandingSurveysDto> {
    await this.assertCanViewClass(viewer, classId);
    const today = getVietnamToday();
    const surveys = await this.prisma.survey.findMany({
      where: {
        name: { not: null },
        endDate: { not: null },
        startDate: { lte: today },
        classSurveys: { none: { classId } },
        excludedClasses: { none: { classId } },
      },
      orderBy: { endDate: 'desc' },
      select: { id: true },
    });
    return { surveyIds: surveys.map((survey) => survey.id) };
  }

  async getReviewAccess(
    viewer: Viewer,
  ): Promise<SurveyDeadlineExtensionReviewAccessDto> {
    const scope = await this.resolveReviewerScope(viewer);
    if (!scope) {
      return { canReview: false, pendingCount: 0 };
    }
    const pendingCount = await this.prisma.surveyDeadlineExtension.count({
      where: {
        status: SurveyDeadlineExtensionStatus.pending,
        requestedByUserId: { not: viewer.id },
        ...(scope.managedClassIds
          ? { classId: { in: scope.managedClassIds } }
          : {}),
      },
    });
    return { canReview: true, pendingCount };
  }

  // ---------------------------------------------------------------------------

  private async assertCanViewClass(viewer: Viewer, classId: string) {
    if (viewer.roleType === UserRole.admin) return;
    const actor = await this.staffOperationsAccess.resolveClassViewerActor(
      viewer.id,
      viewer.roleType,
    );
    await this.staffOperationsAccess.resolveClassViewAccessMode(actor, classId);
  }

  private async getRowOrThrow(id: string): Promise<ExtensionRow> {
    const row = await this.prisma.surveyDeadlineExtension.findUnique({
      where: { id },
      include: EXTENSION_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Không tìm thấy yêu cầu dời.');
    }
    return row;
  }

  /** Chỉ chuyển trạng thái khi yêu cầu còn `pending` (chống duyệt trùng / race). */
  private async transition(
    row: ExtensionRow,
    data: Prisma.SurveyDeadlineExtensionUpdateManyMutationInput,
    description: string,
    auditActor: ActionHistoryActor,
  ): Promise<ExtensionRow> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.surveyDeadlineExtension.updateMany({
        where: { id: row.id, status: SurveyDeadlineExtensionStatus.pending },
        data,
      });
      if (result.count === 0) {
        throw new ConflictException('Yêu cầu này không còn ở trạng thái chờ.');
      }
      const updated = await tx.surveyDeadlineExtension.findUniqueOrThrow({
        where: { id: row.id },
        include: EXTENSION_INCLUDE,
      });
      await this.actionHistoryService.recordUpdate(tx, {
        actor: auditActor,
        entityType: 'survey_deadline_extension',
        entityId: row.id,
        description,
        beforeValue: row,
        afterValue: updated,
      });
      return updated;
    });
  }

  private async resolveReviewerScope(viewer: Viewer): Promise<ReviewerScope> {
    if (viewer.roleType === UserRole.admin) {
      return { managedClassIds: null };
    }
    const staff = await this.prisma.staffInfo.findFirst({
      where: { userId: viewer.id },
      select: { id: true, roles: true },
    });
    if (!staff) return null;
    if (
      staff.roles.includes(StaffRole.admin) ||
      staff.roles.includes(StaffRole.training_head)
    ) {
      return { managedClassIds: null };
    }
    if (!hasTrainingAccess(staff.roles)) return null;
    const managed = await this.prisma.class.findMany({
      where: { trainingManagerStaffId: staff.id },
      select: { id: true },
    });
    return managed.length
      ? { managedClassIds: managed.map((item) => item.id) }
      : null;
  }

  private isInScope(scope: ReviewerScope, classId: string): boolean {
    if (!scope) return false;
    return (
      scope.managedClassIds === null || scope.managedClassIds.includes(classId)
    );
  }

  private async assertCanReview(
    viewer: Viewer,
    row: ExtensionRow,
  ): Promise<ReviewerScope> {
    const scope = await this.resolveReviewerScope(viewer);
    if (!this.isInScope(scope, row.classId)) {
      throw new ForbiddenException(
        'Chỉ Admin, Trưởng ban Đào tạo hoặc Quản lý lớp của lớp này mới duyệt được.',
      );
    }
    if (row.requestedByUserId === viewer.id) {
      throw new ForbiddenException(
        'Không được tự duyệt yêu cầu do chính mình gửi.',
      );
    }
    return scope;
  }

  private async mapRows(
    rows: ExtensionRow[],
    viewer: Viewer,
    scope: ReviewerScope,
  ): Promise<SurveyDeadlineExtensionDto[]> {
    const userIds = new Set<string>();
    for (const row of rows) {
      userIds.add(row.requestedByUserId);
      if (row.reviewedByUserId) userIds.add(row.reviewedByUserId);
    }
    const users = userIds.size
      ? await this.prisma.user.findMany({
          where: { id: { in: Array.from(userIds) } },
          select: { id: true, first_name: true, last_name: true, email: true },
        })
      : [];
    const nameById = new Map(
      users.map((user) => [
        user.id,
        getUserFullNameFromParts(user) ?? user.email ?? user.id,
      ]),
    );

    return rows.map((row) => ({
      id: row.id,
      surveyId: row.surveyId,
      surveyName: row.survey.name ?? '',
      surveyEndDate: toIsoDate(row.survey.endDate),
      classId: row.classId,
      className: row.class.name,
      requestedDate: toIsoDate(row.requestedDate) ?? '',
      reason: row.reason,
      status: row.status,
      requestedByUserId: row.requestedByUserId,
      requestedByName:
        nameById.get(row.requestedByUserId) ?? row.requestedByUserId,
      reviewedByUserId: row.reviewedByUserId,
      reviewedByName: row.reviewedByUserId
        ? (nameById.get(row.reviewedByUserId) ?? row.reviewedByUserId)
        : null,
      rejectReason: row.rejectReason,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      canReview:
        row.status === SurveyDeadlineExtensionStatus.pending &&
        row.requestedByUserId !== viewer.id &&
        this.isInScope(scope, row.classId),
    }));
  }

  /** userId người duyệt được: Admin, Trưởng ban Đào tạo, Quản lý lớp của lớp — trừ người gửi. */
  private async getReviewerUserIds(
    row: ExtensionRow,
    requesterUserId: string,
  ): Promise<string[]> {
    const activeUser = { status: UserStatus.active };
    const [admins, staffReviewers] = await Promise.all([
      this.prisma.user.findMany({
        where: { roleType: UserRole.admin, ...activeUser },
        select: { id: true },
      }),
      this.prisma.staffInfo.findMany({
        where: {
          status: StaffStatus.active,
          user: activeUser,
          OR: [
            { roles: { hasSome: [StaffRole.admin, StaffRole.training_head] } },
            ...(row.class.trainingManagerStaffId
              ? [{ id: row.class.trainingManagerStaffId }]
              : []),
          ],
        },
        select: { userId: true },
      }),
    ]);
    const ids = new Set<string>();
    for (const admin of admins) ids.add(admin.id);
    for (const staff of staffReviewers) {
      if (staff.userId) ids.add(staff.userId);
    }
    ids.delete(requesterUserId);
    return Array.from(ids);
  }

  private async notifyReviewers(
    row: ExtensionRow,
    requesterUserId: string,
    auditActor: ActionHistoryActor,
  ): Promise<void> {
    try {
      const targetUserIds = await this.getReviewerUserIds(row, requesterUserId);
      await this.push(
        targetUserIds,
        `Yêu cầu dời báo cáo khảo sát — ${row.class.name}`,
        `<p>Lớp <b>${escapeHtml(row.class.name)}</b> xin dời báo cáo khảo sát <b>${escapeHtml(row.survey.name ?? '')}</b> đến <b>${formatDateVi(row.requestedDate)}</b>.</p><p>Lý do: ${escapeHtml(row.reason)}</p><p>Vào mục «Yêu cầu dời báo cáo» để duyệt.</p>`,
        auditActor,
      );
    } catch (error) {
      this.logger.error(
        `Failed to notify reviewers for survey deadline extension ${row.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async notifyRequester(
    row: ExtensionRow,
    title: string,
    messageHtml: string,
    auditActor: ActionHistoryActor,
  ): Promise<void> {
    try {
      await this.push([row.requestedByUserId], title, messageHtml, auditActor);
    } catch (error) {
      this.logger.error(
        `Failed to notify requester for survey deadline extension ${row.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async push(
    targetUserIds: string[],
    title: string,
    message: string,
    auditActor: ActionHistoryActor,
  ): Promise<void> {
    if (!targetUserIds.length || !auditActor.userId) return;
    const actor = { ...auditActor, userId: auditActor.userId };
    const draft = await this.notificationService.createNotificationDraft(
      { title, message, targetAll: false, targetUserIds },
      actor,
    );
    await this.notificationService.pushNotification(draft.id, {}, actor);
  }
}
