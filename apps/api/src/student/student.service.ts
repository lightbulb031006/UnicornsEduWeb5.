import {
  NET_TOPUP_PRISMA_WHERE,
  sumNetTopupByStudentId,
} from '../common/wallet-net-topup';
import { UniojStudentSyncService } from 'src/unioj-student-sync/unioj-student-sync.service';
import { StudentAccessSyncService } from 'src/student-access-sync/student-access-sync.service';
import { MoodleStudentSyncService } from 'src/moodle-student-sync/moodle-student-sync.service';
import {
  deriveUniojRelinkExternalId,
  UNIOJ_USERNAME_PATTERN,
  uniojExternalIdOf,
} from 'src/unioj-student-sync/unioj-student-sync.events';
import { lockOneTimeStudentPackages } from 'src/common/one-time-package-lock';
import { hasSaleCsHeadAccess } from 'src/common/sale-cs-head-access';
import { assertNotEditingOwnCompensation } from 'src/common/staff-role-policy';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from '../action-history/action-history.service';
import {
  ClassStatus,
  Gender,
  StaffRole,
  StudentClassStatus,
  StudentCustomerSource,
  StudentStatus,
  StudentWalletDirectTopUpRequestStatus,
  UserRole,
  WalletTransactionType,
} from 'generated/enums';
import { Prisma } from '../../generated/client';
import {
  assertClassTuitionBeforeFirstStudent,
  findClassIdsWithoutActiveStudents,
} from 'src/common/class-first-student-tuition';
import { normalizeCustomerCareProfitPercent } from '../customer-care/customer-care-profit-percent';
import {
  STUDENT_UNIOJ_BACKFILL_MAX_EXECUTE,
  StudentUniojBackfillResult,
  StudentUniojBackfillRow,
  CreateStudentSePayTopUpOrderDto,
  CreateStudentWalletDirectTopUpRequestDto,
  CreateStudentDto,
  StudentSePayStaticQrResponseDto,
  StudentSePayTopUpOrderResponseDto,
  StudentWalletDirectTopUpApprovalResultDto,
  StudentWalletDirectTopUpRequestListQueryDto,
  StudentWalletDirectTopUpRequestListResponseDto,
  StudentWalletDirectTopUpRequestResponseDto,
  StudentWalletHistoryQueryDto,
  StudentListQueryDto,
  UpdateMyStudentAccountBalanceDto,
  UpdateStudentAccountBalanceCreateDto,
  UpdateStudentBodyDto,
  UpdateStudentClassesDto,
  UpdateStudentDto,
  UpdateStudentStatusDto,
} from 'src/dtos/student.dto';
import {
  StudentLandingAchievementsQueryDto,
  StudentLandingProfileQueryDto,
} from 'src/dtos/landing-profile.dto';
import { mapLandingStudentAchievements } from 'src/achievements/achievement-landing.mapper';
import { mapLandingStudentGallery } from 'src/student-gallery/student-gallery-landing.mapper';
import {
  AVATAR_PUBLIC_BUCKET,
  AVATAR_STORAGE_BUCKET,
} from 'src/storage/media-buckets';
import {
  createPublicStorageUrl,
  createSignedStorageUrl,
  removeStorageObjects,
  uploadStorageObject,
  type UploadableFile,
  validateImageFile,
} from 'src/storage/supabase-storage';
import {
  bakeDiagonalWatermark,
  buildAvatarWatermarkedPath,
} from 'src/storage/image-watermark';
import { PrismaService } from 'src/prisma/prisma.service';
import { getUserFullNameFromParts } from 'src/common/user-name.util';
import {
  generateStudentId,
  isEntityIdUniqueConstraintError,
} from 'src/common/entity-id';
import {
  hasCustomTuitionOverride,
  normalizeNullableMoney,
  normalizeStudentClassCustomTuitionMoney,
  resolveEffectivePackageFields,
  resolveSessionChargeTuitionFee,
} from 'src/common/student-class-tuition.util';
import { GoogleCalendarService } from 'src/google-calendar/google-calendar.service';
import {
  SePayDuplicateOrderCodeException,
  SePayService,
} from 'src/sepay/sepay.service';
import { MailService } from 'src/mail/mail.service';
import { NotificationService } from 'src/notification/notification.service';
import { AuthIdentityCacheService } from 'src/auth/auth-identity-cache.service';
import { MANUAL_TOP_UP_NOTE_PREFIX } from 'src/common/manual-top-up-note';

const RECENT_TOP_UP_DAYS = 21;
const RECENT_TOP_UP_THRESHOLD = 300_000;
const DIRECT_TOPUP_APPROVAL_TOKEN_DAYS = 14;
const DIRECT_TOPUP_APPROVAL_TOKEN_BYTES = 32;
const AVATAR_STORAGE_PATH_SEGMENT = 'avatar';
const AVATAR_SIGNED_URL_TTL_SECONDS = 60 * 60;
const ADMIN_EMAIL_PLACEHOLDER_DOMAINS = new Set([
  'example.com',
  'example.net',
  'example.org',
  'localhost',
]);
const ADMIN_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function withOptionalReason(description: string, reason?: string | null) {
  const trimmedReason = reason?.trim();
  return trimmedReason
    ? `${description} - Lý do: ${trimmedReason}`
    : description;
}

const studentClassDetailInclude = {
  include: {
    class: {
      select: {
        id: true,
        name: true,
        status: true,
        tuitionPackageTotal: true,
        tuitionPackageSession: true,
        studentTuitionPerSession: true,
        pricingMode: true,
      },
    },
  },
} satisfies Prisma.StudentClassFindManyArgs;

const studentDetailInclude = {
  studentClasses: studentClassDetailInclude,
  examSchedules: {
    orderBy: [{ examDate: 'asc' }, { createdAt: 'asc' }],
  },
  user: {
    select: {
      id: true,
      avatarPath: true,
      accountHandle: true,
      emailVerified: true,
    },
  },
  customerCareServices: {
    include: {
      staff: {
        select: {
          id: true,
          user: {
            select: {
              first_name: true,
              last_name: true,
            },
          },
          roles: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.StudentInfoInclude;

type StudentWithClasses = Prisma.StudentInfoGetPayload<{
  include: {
    studentClasses: typeof studentClassDetailInclude;
  };
}>;

type StudentDetailEntity = Prisma.StudentInfoGetPayload<{
  include: typeof studentDetailInclude;
}>;

type WalletTransactionHistoryEntity =
  Prisma.WalletTransactionsHistoryGetPayload<{
    select: {
      id: true;
      type: true;
      amount: true;
      note: true;
      date: true;
      createdAt: true;
    };
  }>;

type StudentWalletDirectTopUpRequestEntity =
  Prisma.StudentWalletDirectTopUpRequestGetPayload<{
    include: {
      student: {
        select: {
          id: true;
          fullName: true;
          accountBalance: true;
        };
      };
    };
  }>;

type StudentAccountBalanceChangeOptions = {
  allowNegativeBalance: boolean;
  topupNotePrefix: string;
  withdrawNotePrefix: string;
  auditDescription: string;
  reason?: string | null;
};

type PersistedStudentWalletSepayOrder = {
  id: string;
  orderCode: string;
  status: string;
  amountRequested: number;
  amountReceived: number | null;
  transferNote: string;
  parentEmail: string | null;
  sepayOrderId: string | null;
  sepayVaNumber: string | null;
  sepayVaHolderName: string | null;
  sepayBankName: string | null;
  sepayAccountNumber: string | null;
  sepayAccountHolderName: string | null;
  sepayQrCode: string | null;
  sepayQrCodeUrl: string | null;
  sepayExpiredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function normalizeNullableDecimal(
  value: Prisma.Decimal | number | string | null | undefined,
): number | null {
  if (value == null) {
    return null;
  }

  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeOptionalText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function startOfUtcDay(value: Date): Date {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

function toDateOrNull(
  value: string | Date | null | undefined,
): Date | null | undefined {
  if (value == null) return value;
  if (value instanceof Date) return value;

  const normalized = String(value).trim();
  if (!normalized) {
    return undefined;
  }

  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function getPreferredUserFullName(user: {
  first_name: string | null;
  last_name: string | null;
  accountHandle: string;
  email: string;
}) {
  const fullName = `${user.first_name ?? ''} ${user.last_name ?? ''}`.trim();
  if (fullName) {
    return fullName;
  }

  const handle = user.accountHandle?.trim();
  if (handle) {
    return handle;
  }

  return user.email;
}

type StudentAuditClient = Prisma.TransactionClient | PrismaService;

type StudentDetailAccess = {
  userId: string;
  roleType: UserRole;
};

@Injectable()
export class StudentService {
  private readonly logger = new Logger(StudentService.name);
  /** `target:studentId` đang gọi đối tác tạo tài khoản (xem `createPartnerAccount`). */
  private readonly partnerAccountInFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly googleCalendarService: GoogleCalendarService,
    private readonly sePayService: SePayService,
    private readonly configService: ConfigService,
    private readonly mailService: MailService,
    private readonly notificationService: NotificationService,
    private readonly authIdentityCacheService: AuthIdentityCacheService,
    @Optional()
    private readonly uniojStudentSync?: UniojStudentSyncService,
    @Optional()
    private readonly studentAccessSync?: StudentAccessSyncService,
    @Optional()
    private readonly moodleStudentSync?: MoodleStudentSyncService,
  ) {}

  private invalidateStudentAuthIdentity(userId: string | null | undefined) {
    if (userId) {
      this.authIdentityCacheService.invalidateUser(userId);
    }
  }

  private formatVND(amount: number) {
    return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
  }

  private getUserEligibilityForStudentAssignment(user: {
    roleType: UserRole;
    studentInfo: { id: string } | null;
    staffInfo: { id: string } | null;
  }) {
    if (user.studentInfo) {
      return {
        isEligible: false,
        ineligibleReason: 'User này đã có hồ sơ học sinh.',
      };
    }

    if (user.staffInfo) {
      return {
        isEligible: false,
        ineligibleReason:
          'User này đang có hồ sơ nhân sự nên không thể gán làm học sinh.',
      };
    }

    if (
      user.roleType !== UserRole.guest &&
      user.roleType !== UserRole.student
    ) {
      return {
        isEligible: false,
        ineligibleReason:
          'Chỉ có thể gán học sinh cho user đang có role guest hoặc student.',
      };
    }

    return {
      isEligible: true,
      ineligibleReason: null,
    };
  }

  private serializeStudentListItem(
    student: StudentWithClasses & {
      recentTopUpTotalLast21Days?: number;
      recentTopUpMeetsThreshold?: boolean;
    },
  ) {
    return {
      id: student.id,
      fullName: student.fullName,
      email: student.email,
      parentEmail: student.parentEmail,
      parentReceiptEmailEnabled: student.parentReceiptEmailEnabled,
      accountBalance: student.accountBalance,
      school: student.school,
      province: student.province,
      status: student.status,
      learningStage: student.learningStage,
      gender: student.gender,
      createdAt: student.createdAt,
      updatedAt: student.updatedAt,
      studentClasses: (student.studentClasses ?? []).map((studentClass) => ({
        ...(studentClass.status ? { status: studentClass.status } : {}),
        class: {
          id: studentClass.class.id,
          name: studentClass.class.name,
          status: studentClass.class.status,
        },
      })),
      recentTopUpTotalLast21Days: student.recentTopUpTotalLast21Days ?? 0,
      recentTopUpMeetsThreshold: student.recentTopUpMeetsThreshold ?? false,
    };
  }

  private serializeStudentClass(
    studentClass: StudentWithClasses['studentClasses'][number],
  ) {
    const customTuitionPerSession = normalizeStudentClassCustomTuitionMoney(
      studentClass.customStudentTuitionPerSession,
    );
    const customTuitionPackageTotal = normalizeStudentClassCustomTuitionMoney(
      studentClass.customTuitionPackageTotal,
    );
    const customTuitionPackageSession = normalizeStudentClassCustomTuitionMoney(
      studentClass.customTuitionPackageSession,
    );
    const packageFields = resolveEffectivePackageFields({
      customTuitionPackageTotal,
      customTuitionPackageSession,
      classTuitionPackageTotal: studentClass.class.tuitionPackageTotal,
      classTuitionPackageSession: studentClass.class.tuitionPackageSession,
    });
    const effectiveTuitionPackageTotal = packageFields.effectivePackageTotal;
    const effectiveTuitionPackageSession =
      packageFields.effectivePackageSession;
    const effectiveTuitionPerSession = resolveSessionChargeTuitionFee({
      pricingMode: studentClass.class.pricingMode,
      customTuitionPerSession,
      classTuitionPerSession: studentClass.class.studentTuitionPerSession,
      effectivePackageTotal: effectiveTuitionPackageTotal,
      effectivePackageSession: effectiveTuitionPackageSession,
      hasCustomPackageOverride: packageFields.hasCustomPackageOverride,
    });

    return {
      ...(studentClass.status ? { status: studentClass.status } : {}),
      class: {
        id: studentClass.class.id,
        name: studentClass.class.name,
        status: studentClass.class.status,
      },
      customTuitionPerSession,
      customTuitionPackageTotal,
      customTuitionPackageSession,
      effectiveTuitionPerSession,
      effectiveTuitionPackageTotal,
      effectiveTuitionPackageSession,
      tuitionPackageSource: hasCustomTuitionOverride({
        customTuitionPerSession,
        customTuitionPackageTotal,
        customTuitionPackageSession,
      })
        ? 'custom'
        : effectiveTuitionPackageTotal != null ||
            effectiveTuitionPackageSession != null ||
            normalizeNullableMoney(
              studentClass.class.studentTuitionPerSession,
            ) != null
          ? 'class'
          : 'unset',
      totalAttendedSession: studentClass.totalAttendedSession,
    };
  }

  private async createAvatarSignedUrl(path?: string | null) {
    return createSignedStorageUrl({
      bucket: AVATAR_STORAGE_BUCKET,
      path,
      expiresIn: AVATAR_SIGNED_URL_TTL_SECONDS,
    });
  }

  private buildAvatarStoragePath(userId: string) {
    return `users/${userId}/${AVATAR_STORAGE_PATH_SEGMENT}`;
  }

  private async withStudentAvatarUrl<T extends { avatarPath?: string | null }>(
    detail: T,
  ) {
    return {
      ...detail,
      avatarUrl: await this.createAvatarSignedUrl(detail.avatarPath),
    };
  }

  private serializeStudentDetail(student: StudentDetailEntity) {
    return {
      ...this.serializeStudentListItem(student),
      userId: student.userId,
      // 16/11: hiện + đổi tên đăng nhập trên hồ sơ học sinh.
      accountHandle: student.user?.accountHandle ?? null,
      // Instance IT: username tài khoản UNIOJ; `null` khi chưa có.
      uniojUsername: student.uniojUsername ?? null,
      // Instance IT: username Tài khoản Moodle THPTQG (chữ thường); `null` khi chưa có.
      moodleUsername: student.moodleUsername ?? null,
      // 16/11: cờ xác thực email của tài khoản; `null` khi chưa có tài khoản.
      emailVerified: student.user?.emailVerified ?? null,
      avatarPath: student.user?.avatarPath ?? null,
      birthYear: student.birthYear,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      parentEmail: student.parentEmail,
      parentReceiptEmailEnabled: student.parentReceiptEmailEnabled,
      goal: student.goal,
      dropOutDate: student.dropOutDate,
      dropOutReason: student.dropOutReason,
      customerSource: student.customerSource,
      customerCare: student.customerCareServices
        ? {
            staff: {
              id: student.customerCareServices.staff.id,
              fullName:
                getUserFullNameFromParts(
                  student.customerCareServices.staff.user,
                ) ?? '',
              roles: student.customerCareServices.staff.roles,
              status: student.customerCareServices.staff.status,
            },
            profitPercent: normalizeNullableDecimal(
              student.customerCareServices.profitPercent,
            ),
          }
        : null,
      studentClasses: (student.studentClasses ?? []).map((studentClass) =>
        this.serializeStudentClass(studentClass),
      ),
    };
  }

  private serializeStudentExamScheduleItem(
    item: StudentDetailEntity['examSchedules'][number],
  ) {
    return {
      id: item.id,
      examDate: item.examDate.toISOString().slice(0, 10),
      note: item.note,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  }

  private serializeStudentExamScheduleList(student: StudentDetailEntity) {
    // Defensive: some queries/mocks may omit examSchedules, so normalize to [].
    const schedules = student.examSchedules ?? [];
    return schedules.map((item) => this.serializeStudentExamScheduleItem(item));
  }

  private parseSePayTimestamp(value: string | null | undefined) {
    if (!value) {
      return null;
    }

    const normalized = value.includes('T') ? value : value.replace(' ', 'T');
    const withZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized)
      ? normalized
      : `${normalized}Z`;
    const parsed = new Date(withZone);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private serializeStudentWalletSepayOrder(
    order: PersistedStudentWalletSepayOrder,
  ): StudentSePayTopUpOrderResponseDto {
    return {
      id: order.id,
      status: order.status,
      amount: order.amountRequested,
      amountRequested: order.amountRequested,
      amountReceived: order.amountReceived,
      transferNote: order.transferNote,
      parentEmail: order.parentEmail,
      orderCode: order.orderCode,
      qrCode: order.sepayQrCode,
      qrCodeUrl: order.sepayQrCodeUrl,
      orderId: order.sepayOrderId,
      vaNumber: order.sepayVaNumber,
      vaHolderName: order.sepayVaHolderName,
      bankName: order.sepayBankName,
      accountNumber: order.sepayAccountNumber,
      accountHolderName: order.sepayAccountHolderName,
      expiredAt: order.sepayExpiredAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }

  private async syncStudentExamSchedulesWithCalendar(
    student: StudentDetailEntity,
  ) {
    const schedules = student.examSchedules ?? [];
    await this.googleCalendarService.syncStudentExamScheduleEvents({
      studentId: student.id,
      studentName: student.fullName,
      classNames: student.studentClasses
        .map((studentClass) => studentClass.class?.name)
        .filter((value): value is string => Boolean(value)),
      items: schedules.map((item) => ({
        id: item.id,
        examDate: item.examDate.toISOString().slice(0, 10),
        note: item.note,
      })),
    });
  }

  private serializeStudentSelfDetail(student: StudentDetailEntity) {
    return {
      id: student.id,
      fullName: student.fullName,
      email: student.email,
      accountBalance: student.accountBalance,
      school: student.school,
      province: student.province,
      status: student.status,
      gender: student.gender,
      createdAt: student.createdAt,
      updatedAt: student.updatedAt,
      birthYear: student.birthYear,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      parentEmail: student.parentEmail,
      parentReceiptEmailEnabled: student.parentReceiptEmailEnabled,
      goal: student.goal,
      studentClasses: student.studentClasses.map((studentClass) =>
        this.serializeStudentClass(studentClass),
      ),
    };
  }

  private serializeWalletTransaction(
    transaction: WalletTransactionHistoryEntity,
  ) {
    return {
      id: transaction.id,
      type: transaction.type,
      amount: transaction.amount,
      note: transaction.note,
      date: transaction.date,
      createdAt: transaction.createdAt,
    };
  }

  private hashDirectTopUpApprovalToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private generateDirectTopUpApprovalToken() {
    return randomBytes(DIRECT_TOPUP_APPROVAL_TOKEN_BYTES).toString('base64url');
  }

  private getDirectTopUpApprovalExpiry(now = new Date()) {
    const expiresAt = new Date(now);
    expiresAt.setDate(expiresAt.getDate() + DIRECT_TOPUP_APPROVAL_TOKEN_DAYS);
    return expiresAt;
  }

  private getAdminEmailForDirectTopUpApproval() {
    const adminEmail = this.configService.get<string>('ADMIN_EMAIL')?.trim();
    if (!adminEmail) {
      this.logger.warn(
        'Direct top-up approval email is not configured: ADMIN_EMAIL is missing.',
      );
      throw new ServiceUnavailableException(
        'ADMIN_EMAIL chưa được cấu hình nên không thể gửi yêu cầu duyệt nạp thẳng.',
      );
    }
    if (!this.isUsableAdminEmail(adminEmail)) {
      this.logger.warn(
        `Direct top-up approval email is not configured: ADMIN_EMAIL is invalid domain=${this.getEmailDomain(adminEmail) ?? 'unknown'}.`,
      );
      throw new ServiceUnavailableException(
        'ADMIN_EMAIL phải là email admin thật, đúng định dạng và không dùng domain placeholder như example.com hoặc localhost.',
      );
    }
    return adminEmail;
  }

  private isUsableAdminEmail(email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    if (!ADMIN_EMAIL_PATTERN.test(normalizedEmail)) {
      return false;
    }

    const domain = normalizedEmail.split('@').at(-1);
    return Boolean(domain && !ADMIN_EMAIL_PLACEHOLDER_DOMAINS.has(domain));
  }

  private getEmailDomain(email: string | null | undefined): string | null {
    const normalizedEmail = email?.trim().toLowerCase();
    const domain = normalizedEmail?.split('@').at(-1);
    return domain || null;
  }

  private formatErrorForLog(error: unknown): string {
    if (error instanceof Error) {
      return `${error.name}: ${error.message}`;
    }
    return String(error);
  }

  private escapeNotificationHtml(value: string | null | undefined): string {
    return (value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private async sendDirectTopUpRequestAdminNotification(params: {
    requestId: string;
    studentName: string;
    amount: number;
    reason: string;
    requestedByEmail: string | null;
    actor?: ActionHistoryActor;
  }): Promise<void> {
    if (!params.actor?.userId) {
      return;
    }

    const actor = {
      userId: params.actor.userId,
      userEmail: params.actor.userEmail ?? null,
      roleType: params.actor.roleType ?? null,
    };

    try {
      const notification =
        await this.notificationService.createNotificationDraft(
          {
            title: 'Yêu cầu nạp thẳng ví mới',
            message: [
              `<p><strong>${this.escapeNotificationHtml(params.studentName)}</strong> vừa có yêu cầu nạp thẳng ${this.escapeNotificationHtml(this.formatVND(params.amount))}.</p>`,
              `<p>Người yêu cầu: ${this.escapeNotificationHtml(params.requestedByEmail ?? 'không có email')}</p>`,
              `<p>Lý do: ${this.escapeNotificationHtml(params.reason)}</p>`,
              `<p>Mã yêu cầu: <code data-direct-topup-request-id="${this.escapeNotificationHtml(params.requestId)}">${this.escapeNotificationHtml(params.requestId)}</code></p>`,
              '<p>Vào Admin → Duyệt nạp ví để kiểm tra và phê duyệt.</p>',
            ].join(''),
            targetAll: false,
            targetRoleTypes: [UserRole.admin],
            targetStaffRoles: [StaffRole.admin],
            targetUserIds: [],
          },
          actor,
        );

      await this.notificationService.pushNotification(
        notification.id,
        {},
        actor,
      );
    } catch (error) {
      this.logger.warn(
        `Direct top-up admin notification failed: requestId=${params.requestId} error=${this.formatErrorForLog(error)}`,
      );
    }
  }

  private buildDirectTopUpRequestStatusWhere(
    status: StudentWalletDirectTopUpRequestStatus | 'all',
    now: Date,
  ): Prisma.StudentWalletDirectTopUpRequestWhereInput {
    if (status === 'all') {
      return {};
    }
    if (status === StudentWalletDirectTopUpRequestStatus.pending) {
      return {
        status: StudentWalletDirectTopUpRequestStatus.pending,
        expiresAt: { gt: now },
      };
    }
    if (status === StudentWalletDirectTopUpRequestStatus.expired) {
      return {
        OR: [
          { status: StudentWalletDirectTopUpRequestStatus.expired },
          {
            status: StudentWalletDirectTopUpRequestStatus.pending,
            expiresAt: { lte: now },
          },
        ],
      };
    }
    return { status };
  }

  private serializeStudentWalletDirectTopUpRequest(
    request: StudentWalletDirectTopUpRequestEntity,
    now = new Date(),
  ): StudentWalletDirectTopUpRequestResponseDto {
    const isExpired =
      request.status === StudentWalletDirectTopUpRequestStatus.pending &&
      request.expiresAt.getTime() <= now.getTime();
    const status = isExpired
      ? StudentWalletDirectTopUpRequestStatus.expired
      : request.status;

    return {
      id: request.id,
      studentId: request.studentId,
      studentName: request.student.fullName,
      amount: request.amount,
      reason: request.reason,
      status,
      requestedByUserEmail: request.requestedByUserEmail,
      requestedByRoleType: request.requestedByRoleType,
      expiresAt: request.expiresAt.toISOString(),
      createdAt: request.createdAt.toISOString(),
      approvedAt: request.approvedAt?.toISOString() ?? null,
    };
  }

  private async getStudentAuditSnapshot(
    db: StudentAuditClient,
    studentId: string,
  ) {
    const student = await db.studentInfo.findUnique({
      where: { id: studentId },
      include: studentDetailInclude,
    });

    return student
      ? {
          ...this.serializeStudentDetail(student),
          examSchedules: this.serializeStudentExamScheduleList(student),
        }
      : null;
  }

  private async assertCanAccessStudentDetail(
    studentId: string,
    access?: StudentDetailAccess,
  ) {
    if (!access) {
      return;
    }

    if (access.roleType === UserRole.admin) {
      return;
    }

    if (access.roleType !== UserRole.staff) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId: access.userId },
      select: {
        id: true,
        roles: true,
      },
    });

    if (!staff) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    if (
      hasSaleCsHeadAccess(staff.roles) ||
      staff.roles.includes(StaffRole.accountant_income)
    ) {
      return;
    }

    if (!staff.roles.includes(StaffRole.customer_care)) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    const customerCareAssignment =
      await this.prisma.customerCareService.findUnique({
        where: { studentId },
        select: {
          staffId: true,
        },
      });

    if (
      !customerCareAssignment ||
      customerCareAssignment.staffId !== staff.id
    ) {
      throw new NotFoundException('Student not found');
    }
  }

  private resolveMutationAccessRoleType(
    roleType?: string | null,
  ): UserRole | null {
    if (!roleType) {
      return null;
    }

    return Object.values(UserRole).includes(roleType as UserRole)
      ? (roleType as UserRole)
      : null;
  }

  /**
   * Ensures the actor may mutate the student profile (admin, Trưởng phòng Sale
   * & CSKH, or assigned customer_care). Chỉ Admin / Trưởng phòng được giao,
   * chuyển CSKH hoặc đổi % CSKH của học sinh (#271); Trưởng phòng không tự đổi %
   * khi CSKH của học sinh là chính mình (luật #265).
   */
  private async assertCanMutateStudentProfile(
    studentId: string,
    dto: UpdateStudentBodyDto | undefined,
    actor?: ActionHistoryActor,
  ) {
    if (!actor?.userId) {
      return;
    }

    const roleType = this.resolveMutationAccessRoleType(actor.roleType);
    if (!roleType) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    await this.assertCanAccessStudentDetail(studentId, {
      userId: actor.userId,
      roleType,
    });

    if (roleType === UserRole.admin) {
      return;
    }

    // Form sửa học sinh luôn gửi lại CSKH + % hiện tại (kể cả khi chỉ đổi trạng
    // thái / thông tin khác) → chỉ coi là "đổi" khi giá trị khác giá trị đang lưu,
    // tránh chặn nhầm Trưởng phòng Sale & CSKH đang là CSKH của chính học sinh đó.
    if (
      dto?.customer_care_staff_id === undefined &&
      dto?.customer_care_profit_percent === undefined
    ) {
      return;
    }
    const currentAssignment = await this.prisma.customerCareService.findUnique({
      where: { studentId },
      select: { staffId: true, profitPercent: true },
    });
    const currentStaffId = currentAssignment?.staffId ?? null;
    const changesCustomerCareStaff =
      dto?.customer_care_staff_id !== undefined &&
      (dto.customer_care_staff_id ?? null) !== currentStaffId;
    // So theo số nguyên phần trăm (cùng làm tròn 2 chữ số như khi ghi).
    const toPercentInt = (value: unknown): number | null =>
      value == null ? null : Math.round(Number(value) * 100);
    const changesProfitPercent =
      dto?.customer_care_profit_percent !== undefined &&
      (changesCustomerCareStaff ||
        toPercentInt(dto.customer_care_profit_percent) !==
          toPercentInt(currentAssignment?.profitPercent));
    if (!changesProfitPercent && !changesCustomerCareStaff) {
      return;
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId: actor.userId },
      select: { id: true, roles: true },
    });

    const isStaffAdmin = Boolean(staff?.roles.includes(StaffRole.admin));
    const canManageCustomerCareAssignment =
      isStaffAdmin || hasSaleCsHeadAccess(staff?.roles);

    if (!canManageCustomerCareAssignment) {
      throw new ForbiddenException(
        changesCustomerCareStaff
          ? 'Chỉ Admin hoặc Trưởng phòng Sale & CSKH được giao / chuyển CSKH của học sinh.'
          : 'Chỉ Admin hoặc Trưởng phòng Sale & CSKH được đổi % CSKH của học sinh.',
      );
    }

    if (changesProfitPercent && staff) {
      const resultingCustomerCareStaffId =
        dto?.customer_care_staff_id !== undefined
          ? (dto.customer_care_staff_id ?? null)
          : currentStaffId;
      assertNotEditingOwnCompensation(
        { isAdmin: isStaffAdmin, staffId: staff.id, roles: staff.roles },
        [resultingCustomerCareStaffId],
      );
    }
  }

  /**
   * Lý do nghỉ học cần lưu khi học sinh ở trạng thái nghỉ sau thao tác. Chuyển
   * sang nghỉ học bắt buộc có lý do; học sinh đã nghỉ thì chỉ cập nhật khi có
   * lý do mới. Học sinh học lại giữ nguyên lý do cũ (không bao giờ xoá ở đây).
   */
  private resolveDropOutReasonWrite(params: {
    currentStatus: StudentStatus;
    nextStatus: StudentStatus | undefined;
    reason: string | undefined;
  }): { dropOutReason?: string } {
    if (
      (params.nextStatus ?? params.currentStatus) !== StudentStatus.inactive
    ) {
      return {};
    }

    const normalized = params.reason?.trim() ?? '';
    if (normalized) {
      return { dropOutReason: normalized };
    }
    if (params.currentStatus !== StudentStatus.inactive) {
      throw new BadRequestException(
        'Chuyển học sinh sang nghỉ học phải nhập lý do nghỉ.',
      );
    }
    if (params.reason !== undefined) {
      throw new BadRequestException('Lý do nghỉ học không được để trống.');
    }
    return {};
  }

  /** Lý do ghi kèm lệnh đồng bộ quyền UNIOJ (chỉ để lưu vết bên UNIOJ). */
  private uniojAccessReason(
    current: StudentStatus,
    next: StudentStatus | undefined,
  ) {
    if (next === undefined || next === current) return 'access_changed';
    return next === StudentStatus.inactive
      ? 'student_inactive'
      : 'student_reactivated';
  }

  private buildUpdateData(dto: UpdateStudentBodyDto) {
    const data: Record<string, unknown> = {};

    if (dto.full_name !== undefined) data.fullName = dto.full_name;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.school !== undefined) data.school = dto.school;
    if (dto.province !== undefined) data.province = dto.province;
    if (dto.birth_year !== undefined) data.birthYear = dto.birth_year;
    if (dto.parent_name !== undefined) data.parentName = dto.parent_name;
    if (dto.parent_phone !== undefined) data.parentPhone = dto.parent_phone;
    if (dto.parent_email !== undefined) {
      data.parentEmail =
        dto.parent_email === null
          ? null
          : (normalizeOptionalText(dto.parent_email) ?? null);
    }
    if (dto.parent_receipt_email_enabled !== undefined) {
      data.parentReceiptEmailEnabled = dto.parent_receipt_email_enabled;
    }
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.learning_stage !== undefined) {
      data.learningStage = dto.learning_stage;
    }
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.goal !== undefined) data.goal = dto.goal;

    if (dto.drop_out_date !== undefined) {
      const parsed = toDateOrNull(dto.drop_out_date);
      if (parsed === null) {
        data.dropOutDate = null;
      } else if (parsed instanceof Date) {
        data.dropOutDate = startOfUtcDay(parsed);
      }
    }

    return data as Parameters<typeof this.prisma.studentInfo.update>[0]['data'];
  }

  private async applyStudentStatusSideEffects(
    tx: Prisma.TransactionClient,
    studentId: string,
    status: StudentStatus,
  ) {
    if (status === StudentStatus.active) {
      // Reactivating a student clears the drop-out marker so portfolio and
      // dashboard "left this month" metrics stay consistent with status.
      await tx.studentInfo.updateMany({
        where: { id: studentId, dropOutDate: { not: null } },
        data: { dropOutDate: null },
      });
      return;
    }

    if (status !== StudentStatus.inactive) {
      return;
    }

    await tx.studentClass.updateMany({
      where: {
        studentId,
        status: StudentClassStatus.active,
      },
      data: {
        status: StudentClassStatus.inactive,
      },
    });

    // Stamp the drop-out date from the status action itself when one was not
    // provided explicitly, so "students who left this month" is derived from
    // the authoritative status transition instead of a separate manual field.
    await tx.studentInfo.updateMany({
      where: { id: studentId, dropOutDate: null },
      data: { dropOutDate: startOfUtcDay(new Date()) },
    });
  }

  private async syncCustomerCareAssignment(
    tx: Prisma.TransactionClient,
    studentId: string,
    dto: UpdateStudentBodyDto,
  ) {
    const shouldSyncCustomerCare =
      dto.customer_care_staff_id !== undefined ||
      dto.customer_care_profit_percent !== undefined;

    if (!shouldSyncCustomerCare) {
      return;
    }

    const existingAssignment = await tx.customerCareService.findUnique({
      where: { studentId },
      select: {
        staffId: true,
        profitPercent: true,
      },
    });

    const nextStaffId =
      dto.customer_care_staff_id !== undefined
        ? (dto.customer_care_staff_id ?? null)
        : (existingAssignment?.staffId ?? null);

    if (nextStaffId == null) {
      if (dto.customer_care_profit_percent != null) {
        throw new BadRequestException(
          'Cannot set customer care profit percent without a customer care staff.',
        );
      }

      if (existingAssignment) {
        await tx.customerCareService.delete({
          where: { studentId },
        });
      }

      return;
    }

    const customerCareStaff = await tx.staffInfo.findUnique({
      where: { id: nextStaffId },
      select: {
        id: true,
        roles: true,
        customerCareDefaultProfitPercent: true,
      },
    });

    if (!customerCareStaff) {
      throw new NotFoundException('Customer care staff not found');
    }

    const isEligibleCustomerCareStaff = customerCareStaff.roles.some(
      (role) => role === StaffRole.customer_care,
    );
    if (!isEligibleCustomerCareStaff) {
      throw new BadRequestException(
        'Selected staff is not eligible for customer care assignment.',
      );
    }

    // % gửi kèm luôn thắng; không gửi thì CSKH mới gán nhận % mặc định trên hồ sơ,
    // còn giữ nguyên CSKH thì giữ % cũ. Buổi đã tạo giữ `attendance.customer_care_coef` đã chụp.
    const isNewCustomerCareStaff = existingAssignment?.staffId !== nextStaffId;
    const nextProfitPercent =
      dto.customer_care_profit_percent !== undefined
        ? normalizeCustomerCareProfitPercent(
            dto.customer_care_profit_percent ?? null,
          )
        : isNewCustomerCareStaff
          ? customerCareStaff.customerCareDefaultProfitPercent
          : (existingAssignment?.profitPercent ?? null);

    await tx.customerCareService.upsert({
      where: { studentId },
      create: {
        studentId,
        staffId: nextStaffId,
        profitPercent: nextProfitPercent,
      },
      update: {
        staffId: nextStaffId,
        profitPercent: nextProfitPercent,
      },
    });
  }

  async searchAssignableUsersByEmail(email: string) {
    const trimmedEmail = email.trim();
    if (trimmedEmail.length < 2) {
      throw new BadRequestException('Email tìm kiếm phải có ít nhất 2 ký tự.');
    }

    const users = await this.prisma.user.findMany({
      where: {
        email: {
          contains: trimmedEmail,
          mode: 'insensitive',
        },
      },
      take: 8,
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        email: true,
        accountHandle: true,
        province: true,
        roleType: true,
        status: true,
        first_name: true,
        last_name: true,
        studentInfo: {
          select: {
            id: true,
          },
        },
        staffInfo: {
          select: {
            id: true,
          },
        },
      },
    });

    return users
      .map((user) => {
        const eligibility = this.getUserEligibilityForStudentAssignment(user);

        return {
          id: user.id,
          email: user.email,
          accountHandle: user.accountHandle,
          province: user.province,
          roleType: user.roleType,
          status: user.status,
          fullName: getPreferredUserFullName(user),
          hasStudentProfile: Boolean(user.studentInfo),
          studentId: user.studentInfo?.id ?? null,
          hasStaffProfile: Boolean(user.staffInfo),
          staffId: user.staffInfo?.id ?? null,
          isEligible: eligibility.isEligible,
          ineligibleReason: eligibility.ineligibleReason,
        };
      })
      .sort((a, b) => {
        const aExact = a.email.toLowerCase() === trimmedEmail.toLowerCase();
        const bExact = b.email.toLowerCase() === trimmedEmail.toLowerCase();

        if (aExact === bExact) {
          return a.email.localeCompare(b.email);
        }

        return aExact ? -1 : 1;
      });
  }

  async getStudents(query: StudentListQueryDto) {
    const parsedPage = Number(query.page);
    const parsedLimit = Number(query.limit);
    const page =
      Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 100)
        : 20;

    const trimmedSearch = query.search?.trim();
    const trimmedSchool = query.school?.trim();
    const trimmedProvince = query.province?.trim();
    const trimmedClassName = query.className?.trim();
    const normalizedStatus = query.status?.trim();
    const normalizedGender = query.gender?.trim();

    const statusFilter: StudentStatus | undefined =
      normalizedStatus === StudentStatus.active
        ? StudentStatus.active
        : normalizedStatus === StudentStatus.inactive
          ? StudentStatus.inactive
          : undefined;

    const genderFilter: Gender | undefined =
      normalizedGender === Gender.male
        ? Gender.male
        : normalizedGender === Gender.female
          ? Gender.female
          : undefined;

    const where: Prisma.StudentInfoWhereInput = {
      ...(trimmedSearch
        ? {
            fullName: {
              contains: trimmedSearch,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(trimmedSchool
        ? {
            school: {
              contains: trimmedSchool,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(trimmedProvince
        ? {
            province: {
              contains: trimmedProvince,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(genderFilter ? { gender: genderFilter } : {}),
      ...(trimmedClassName
        ? {
            // Chỉ khớp lớp đang học: còn trên roster và lớp chưa kết thúc.
            studentClasses: {
              some: {
                status: StudentClassStatus.active,
                class: {
                  status: ClassStatus.running,
                  name: {
                    contains: trimmedClassName,
                    mode: 'insensitive' as const,
                  },
                },
              },
            },
          }
        : {}),
    };

    const total = await this.prisma.studentInfo.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const data = await this.prisma.studentInfo.findMany({
      where,
      skip,
      take: limit,
      orderBy: [
        { accountBalance: 'asc' },
        { status: 'asc' },
        { fullName: 'asc' },
        { id: 'asc' },
      ],
      include: {
        studentClasses: studentClassDetailInclude,
      },
    });

    const studentIds = data.map((student) => student.id);
    const recentTopUpTotals =
      await this.getRecentTopUpTotalsByStudentId(studentIds);

    return {
      data: data.map((student) => {
        const recentTopUpTotal = recentTopUpTotals.get(student.id) ?? 0;
        return this.serializeStudentListItem({
          ...student,
          recentTopUpTotalLast21Days: recentTopUpTotal,
          recentTopUpMeetsThreshold:
            recentTopUpTotal >= RECENT_TOP_UP_THRESHOLD,
        });
      }),
      meta: {
        total,
        page: safePage,
        limit,
      },
    };
  }

  async getLandingProfiles(query: StudentLandingProfileQueryDto) {
    // Landing sync intentionally ignores status (active + inactive).
    const limit =
      typeof query.limit === 'number' && Number.isInteger(query.limit)
        ? Math.min(Math.max(query.limit, 1), 100)
        : 50;
    const page =
      typeof query.page === 'number' && Number.isInteger(query.page)
        ? Math.max(query.page, 1)
        : 1;
    const skip = (page - 1) * limit;

    const idList = parseCommaSeparatedIds(query.ids);
    const where: Prisma.StudentInfoWhereInput = {};
    if (idList.length > 0) {
      where.id = { in: idList };
    } else {
      const nameTokens = (query.search ?? '')
        .trim()
        .split(/\s+/)
        .map((token) => token.trim())
        .filter(Boolean)
        .slice(0, 5);
      if (nameTokens.length > 0) {
        // Tokenized AND: "Le A" matches "Le Van A" (contiguous contains did not).
        where.AND = nameTokens.map((token) => ({
          fullName: {
            contains: token,
            mode: 'insensitive' as const,
          },
        }));
      }
    }

    const [total, rows] = await Promise.all([
      this.prisma.studentInfo.count({ where }),
      this.prisma.studentInfo.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          fullName: true,
          school: true,
          province: true,
          status: true,
          achievements: {
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              award: true,
              exam: true,
              year: true,
              level: true,
              courseLabel: true,
              imageWatermarkedPath: true,
              sortOrder: true,
            },
          },
          galleryItems: {
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              caption: true,
              imageWatermarkedPath: true,
              sortOrder: true,
              createdAt: true,
            },
          },
          user: {
            select: {
              avatarWatermarkedPath: true,
            },
          },
        },
      }),
    ]);

    const data = rows.map((student) => ({
      id: student.id,
      name: student.fullName,
      status: student.status,
      school: student.school,
      province: student.province,
      avatarUrl: createPublicStorageUrl({
        bucket: AVATAR_PUBLIC_BUCKET,
        path: student.user?.avatarWatermarkedPath,
      }),
      avatarPath: student.user?.avatarWatermarkedPath ?? null,
      achievements: mapLandingStudentAchievements(student.achievements),
      gallery: mapLandingStudentGallery(student.galleryItems),
    }));

    return {
      data,
      total,
    };
  }

  /**
   * Flat achievement list for landing /thanh-tich.
   * Default: filter by CMS published sourceIds; empty/missing sourceIds → empty page (no roster leak).
   * includeUnpublished=true: level-list surface, returns achievements for all students regardless of publish gate.
   */
  async getLandingAchievements(query: StudentLandingAchievementsQueryDto) {
    const includeUnpublished = query.includeUnpublished === true;
    const sourceIds = parseCommaSeparatedIds(query.sourceIds);
    if (!includeUnpublished && sourceIds.length === 0) {
      return { data: [], total: 0 };
    }

    const limit =
      typeof query.limit === 'number' && Number.isInteger(query.limit)
        ? Math.min(Math.max(query.limit, 1), 100)
        : 9;
    const page =
      typeof query.page === 'number' && Number.isInteger(query.page)
        ? Math.max(query.page, 1)
        : 1;
    const skip = (page - 1) * limit;

    const where: Prisma.StudentAchievementWhereInput = {};
    if (!includeUnpublished) {
      where.studentId = { in: sourceIds };
    }
    if (query.level) {
      where.level = query.level;
    }

    const [total, rows] = await Promise.all([
      this.prisma.studentAchievement.count({ where }),
      this.prisma.studentAchievement.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ year: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          award: true,
          exam: true,
          year: true,
          level: true,
          courseLabel: true,
          imageWatermarkedPath: true,
          sortOrder: true,
          student: {
            select: {
              id: true,
              fullName: true,
              school: true,
              province: true,
              user: {
                select: { avatarWatermarkedPath: true },
              },
            },
          },
        },
      }),
    ]);

    const mappedAchievements = mapLandingStudentAchievements(rows);
    const data = mappedAchievements.map((achievement, index) => {
      const row = rows[index];
      return {
        ...achievement,
        student: {
          id: row.student.id,
          name: row.student.fullName,
          school: row.student.school,
          province: row.student.province,
          avatarUrl: createPublicStorageUrl({
            bucket: AVATAR_PUBLIC_BUCKET,
            path: row.student.user?.avatarWatermarkedPath,
          }),
          avatarPath: row.student.user?.avatarWatermarkedPath ?? null,
        },
      };
    });

    return { data, total };
  }

  private async getRecentTopUpTotalsByStudentId(
    studentIds: string[],
  ): Promise<Map<string, number>> {
    if (studentIds.length === 0) {
      return new Map();
    }

    const since = new Date();
    since.setDate(since.getDate() - RECENT_TOP_UP_DAYS);

    const rows = await this.prisma.walletTransactionsHistory.groupBy({
      by: ['studentId', 'type'],
      where: {
        studentId: { in: studentIds },
        ...NET_TOPUP_PRISMA_WHERE,
        createdAt: { gte: since },
      },
      _sum: { amount: true },
    });

    return sumNetTopupByStudentId(rows);
  }

  async getStudentById(id: string, access?: StudentDetailAccess) {
    await this.assertCanAccessStudentDetail(id, access);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      include: studentDetailInclude,
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    // Badge «Chưa đồng bộ Moodle» / «Lỗi đồng bộ Moodle» (chỉ chi tiết, không vào audit).
    const moodleSync =
      student.moodleUsername && this.moodleStudentSync?.linkAvailable
        ? await this.moodleStudentSync.getSyncState(student.id)
        : null;
    return this.withStudentAvatarUrl({
      ...this.serializeStudentDetail(student),
      moodleSync,
    });
  }

  private async resolveLinkedUserIdForAvatar(studentId: string) {
    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            id: true,
            avatarPath: true,
            avatarWatermarkedPath: true,
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    if (!student.userId || !student.user) {
      throw new BadRequestException(
        'Học sinh chưa gắn tài khoản user nên không thể cập nhật ảnh đại diện.',
      );
    }

    return student;
  }

  async uploadStudentAvatar(
    studentId: string,
    file: UploadableFile | undefined,
    auditActor?: ActionHistoryActor,
  ) {
    if (!file) {
      throw new BadRequestException('Vui lòng chọn ảnh đại diện để tải lên.');
    }
    validateImageFile(file, 'Ảnh đại diện');

    const student = await this.resolveLinkedUserIdForAvatar(studentId);
    const userId = student.userId!;
    const avatarPath = this.buildAvatarStoragePath(userId);
    const avatarWatermarkedPath = buildAvatarWatermarkedPath(userId);
    const watermarked = await bakeDiagonalWatermark(file.buffer);

    await uploadStorageObject({
      bucket: AVATAR_STORAGE_BUCKET,
      path: avatarPath,
      body: file.buffer,
      contentType: file.mimetype,
      upsert: true,
    });

    try {
      await uploadStorageObject({
        bucket: AVATAR_PUBLIC_BUCKET,
        path: avatarWatermarkedPath,
        body: watermarked.buffer,
        contentType: watermarked.contentType,
        upsert: true,
      });
    } catch (error) {
      await removeStorageObjects({
        bucket: AVATAR_STORAGE_BUCKET,
        paths: [avatarPath],
      }).catch(() => undefined);
      throw error;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { avatarPath, avatarWatermarkedPath },
      });

      if (auditActor) {
        const afterValue = await this.getStudentAuditSnapshot(tx, studentId);
        if (afterValue) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'student',
            entityId: studentId,
            description: 'Cập nhật ảnh đại diện học sinh',
            beforeValue: {
              avatarPath: student.user?.avatarPath ?? null,
              avatarWatermarkedPath:
                student.user?.avatarWatermarkedPath ?? null,
            },
            afterValue: {
              avatarPath,
              avatarWatermarkedPath,
            },
          });
        }
      }
    });

    this.invalidateStudentAuthIdentity(userId);
    return this.getStudentById(studentId);
  }

  async deleteStudentAvatar(
    studentId: string,
    auditActor?: ActionHistoryActor,
  ) {
    const student = await this.resolveLinkedUserIdForAvatar(studentId);
    const userId = student.userId!;
    const existingPath = student.user?.avatarPath ?? null;
    const existingWatermarked = student.user?.avatarWatermarkedPath ?? null;

    if (!existingPath && !existingWatermarked) {
      return this.getStudentById(studentId);
    }

    await removeStorageObjects({
      bucket: AVATAR_STORAGE_BUCKET,
      paths: [existingPath],
    });
    await removeStorageObjects({
      bucket: AVATAR_PUBLIC_BUCKET,
      paths: [existingWatermarked],
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { avatarPath: null, avatarWatermarkedPath: null },
      });

      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description: 'Xoá ảnh đại diện học sinh',
          beforeValue: {
            avatarPath: existingPath,
            avatarWatermarkedPath: existingWatermarked,
          },
          afterValue: {
            avatarPath: null,
            avatarWatermarkedPath: null,
          },
        });
      }
    });

    this.invalidateStudentAuthIdentity(userId);
    return this.getStudentById(studentId);
  }

  async getStudentSelfDetail(id: string) {
    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      include: studentDetailInclude,
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    return this.serializeStudentSelfDetail(student);
  }

  /**
   * Nội dung chuyển khoản/hiển thị cho phụ huynh (đồng bộ cách diễn đạt gói học phí với frontend).
   */
  async getTuitionExtensionTransferNoteForSelf(
    studentId: string,
    referenceDate: Date = new Date(),
  ): Promise<string> {
    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      include: studentDetailInclude,
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const pkg = this.formatTuitionPackageSummaryForTransferNote(student);
    const dateStr = new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(referenceDate);

    return `Phụ huynh gia hạn tiền học phí gói ${pkg} ngày ${dateStr}`;
  }

  private async resolveWalletTopUpCreator(
    studentId: string,
    actor?: ActionHistoryActor,
  ) {
    if (!actor) {
      return { staffRoles: [] as StaffRole[] };
    }

    if (
      actor.roleType === UserRole.admin ||
      actor.roleType === UserRole.student
    ) {
      return { staffRoles: [] as StaffRole[] };
    }

    if (actor.roleType !== UserRole.staff) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    if (!actor.userId) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId: actor.userId },
      select: {
        id: true,
        roles: true,
      },
    });

    if (!staff) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    if (hasSaleCsHeadAccess(staff.roles)) {
      return { staffRoles: staff.roles };
    }

    if (!staff.roles.includes(StaffRole.customer_care)) {
      throw new ForbiddenException(
        'Only authorized roles can access this resource',
      );
    }

    const customerCareAssignment =
      await this.prisma.customerCareService.findUnique({
        where: { studentId },
        select: { staffId: true },
      });

    if (
      !customerCareAssignment ||
      customerCareAssignment.staffId !== staff.id
    ) {
      throw new NotFoundException('Student not found');
    }

    return { staffRoles: staff.roles };
  }

  private normalizeOrderCreatorRoleType(actor?: ActionHistoryActor) {
    return Object.values(UserRole).includes(actor?.roleType as UserRole)
      ? (actor?.roleType as UserRole)
      : null;
  }

  async createStudentSePayTopUpOrder(
    studentId: string,
    dto: CreateStudentSePayTopUpOrderDto,
    actor?: ActionHistoryActor,
  ): Promise<StudentSePayTopUpOrderResponseDto> {
    const { staffRoles } = await this.resolveWalletTopUpCreator(
      studentId,
      actor,
    );

    if (!this.sePayService.isWalletTopUpConfigured()) {
      throw new ServiceUnavailableException(
        'Thanh toán SePay chưa được bật trên hệ thống.',
      );
    }

    const amount = Math.round(dto.amount);
    const now = new Date();
    const baseTransferNote = await this.getTuitionExtensionTransferNoteForSelf(
      studentId,
      now,
    );
    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: { id: true, parentEmail: true },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    let lastDuplicateError: SePayDuplicateOrderCodeException | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const orderCode =
        this.sePayService.buildStudentWalletOrderCode(studentId);

      try {
        const sePay = await this.sePayService.createStudentWalletTopUpPayment({
          amountVnd: amount,
          orderCode,
          baseTransferNote,
        });
        const transferNote = sePay.transferNote;

        const persisted = await this.prisma.studentWalletSepayOrder.create({
          data: {
            studentId,
            orderCode,
            amountRequested: amount,
            transferNote,
            parentEmail: student.parentEmail,
            sepayOrderId: sePay.orderId ?? null,
            sepayOrderStatus: sePay.sepayStatus ?? null,
            sepayVaNumber: sePay.vaNumber ?? null,
            sepayVaHolderName: sePay.vaHolderName ?? null,
            sepayBankName: sePay.bankName ?? null,
            sepayAccountNumber: sePay.accountNumber ?? null,
            sepayAccountHolderName: sePay.accountHolderName ?? null,
            sepayQrCode: sePay.qrCode ?? null,
            sepayQrCodeUrl: sePay.qrCodeUrl ?? null,
            sepayExpiredAt: this.parseSePayTimestamp(sePay.expiredAt),
            createdByUserId: actor?.userId ?? null,
            createdByUserEmail: actor?.userEmail ?? null,
            createdByRoleType: this.normalizeOrderCreatorRoleType(actor),
            createdByStaffRoles: staffRoles,
          },
        });

        return this.serializeStudentWalletSepayOrder(persisted);
      } catch (error) {
        if (error instanceof SePayDuplicateOrderCodeException) {
          lastDuplicateError = error;
          continue;
        }
        throw error;
      }
    }

    throw (
      lastDuplicateError ??
      new BadRequestException('Không tạo được mã đơn SePay duy nhất.')
    );
  }

  async getStudentSePayStaticQr(
    studentId: string,
    actor?: ActionHistoryActor,
  ): Promise<StudentSePayStaticQrResponseDto> {
    await this.resolveWalletTopUpCreator(studentId, actor);

    if (!this.sePayService.isStudentWalletStaticQrConfigured()) {
      throw new ServiceUnavailableException(
        'Thanh toán SePay QR tĩnh chưa được bật trên hệ thống.',
      );
    }

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        studentClasses: {
          where: { status: StudentClassStatus.active },
          select: {
            status: true,
            class: {
              select: { id: true, name: true },
            },
          },
        },
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const activeStudentClasses = student.studentClasses.filter(
      (studentClass) => studentClass.status === StudentClassStatus.active,
    );

    return this.sePayService.createStudentWalletStaticQr({
      studentId: student.id,
      classIds: activeStudentClasses.map(
        (studentClass) => studentClass.class.id,
      ),
      classNames: activeStudentClasses.map(
        (studentClass) => studentClass.class.name,
      ),
    });
  }

  async createStudentWalletDirectTopUpRequest(
    studentId: string,
    dto: CreateStudentWalletDirectTopUpRequestDto,
    actor?: ActionHistoryActor,
  ): Promise<StudentWalletDirectTopUpRequestResponseDto> {
    const { staffRoles } = await this.resolveWalletTopUpCreator(
      studentId,
      actor,
    );
    const amount = Math.round(dto.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be a positive integer.');
    }

    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Reason is required.');
    }

    const adminEmail = this.getAdminEmailForDirectTopUpApproval();
    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        fullName: true,
        accountBalance: true,
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const token = this.generateDirectTopUpApprovalToken();
    const tokenHash = this.hashDirectTopUpApprovalToken(token);
    const expiresAt = this.getDirectTopUpApprovalExpiry();
    const request = await this.prisma.studentWalletDirectTopUpRequest.create({
      data: {
        studentId,
        amount,
        reason,
        tokenHash,
        expiresAt,
        requestedByUserId: actor?.userId ?? null,
        requestedByUserEmail: actor?.userEmail ?? null,
        requestedByRoleType: this.normalizeOrderCreatorRoleType(actor),
        requestedByStaffRoles: staffRoles,
      },
      include: {
        student: {
          select: {
            id: true,
            fullName: true,
            accountBalance: true,
          },
        },
      },
    });

    try {
      await this.mailService.sendStudentWalletDirectTopUpApprovalEmail({
        to: adminEmail,
        token,
        studentName: student.fullName,
        studentId: student.id,
        amount,
        reason,
        requestedByEmail: actor?.userEmail ?? null,
        expiresAt,
      });
    } catch (error) {
      this.logger.warn(
        `Direct top-up approval email failed: requestId=${request.id} studentId=${studentId} adminEmailDomain=${this.getEmailDomain(adminEmail) ?? 'unknown'} error=${this.formatErrorForLog(error)}`,
      );
      try {
        await this.prisma.studentWalletDirectTopUpRequest.delete({
          where: { id: request.id },
        });
      } catch (cleanupError) {
        this.logger.warn(
          `Failed to clean up direct top-up request ${request.id} after email failure: ${String(cleanupError)}`,
        );
      }
      throw error;
    }

    await this.sendDirectTopUpRequestAdminNotification({
      requestId: request.id,
      studentName: student.fullName,
      amount,
      reason,
      requestedByEmail: actor?.userEmail ?? null,
      actor,
    });

    return this.serializeStudentWalletDirectTopUpRequest(request);
  }

  async listStudentWalletDirectTopUpRequests(
    query: StudentWalletDirectTopUpRequestListQueryDto,
  ): Promise<StudentWalletDirectTopUpRequestListResponseDto> {
    const now = new Date();
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const status =
      query.status ?? StudentWalletDirectTopUpRequestStatus.pending;
    const where = this.buildDirectTopUpRequestStatusWhere(status, now);

    const [total, requests] = await Promise.all([
      this.prisma.studentWalletDirectTopUpRequest.count({ where }),
      this.prisma.studentWalletDirectTopUpRequest.findMany({
        where,
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              accountBalance: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      data: requests.map((request) =>
        this.serializeStudentWalletDirectTopUpRequest(request, now),
      ),
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async getStudentWalletDirectTopUpRequestById(
    requestId: string,
  ): Promise<StudentWalletDirectTopUpRequestResponseDto> {
    const request =
      await this.prisma.studentWalletDirectTopUpRequest.findUnique({
        where: { id: requestId },
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              accountBalance: true,
            },
          },
        },
      });

    if (!request) {
      throw new NotFoundException('Direct top-up request not found.');
    }

    return this.serializeStudentWalletDirectTopUpRequest(request);
  }

  async getStudentWalletDirectTopUpApprovalByToken(
    token: string,
  ): Promise<StudentWalletDirectTopUpRequestResponseDto> {
    const normalizedToken = token?.trim();
    if (!normalizedToken || normalizedToken.length < 20) {
      throw new BadRequestException('Link xác nhận không hợp lệ.');
    }

    const request =
      await this.prisma.studentWalletDirectTopUpRequest.findUnique({
        where: {
          tokenHash: this.hashDirectTopUpApprovalToken(normalizedToken),
        },
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              accountBalance: true,
            },
          },
        },
      });

    if (!request) {
      throw new BadRequestException('Link xác nhận không hợp lệ.');
    }

    return this.serializeStudentWalletDirectTopUpRequest(request);
  }

  async approveStudentWalletDirectTopUpRequest(
    token: string,
  ): Promise<StudentWalletDirectTopUpApprovalResultDto> {
    const normalizedToken = token?.trim();
    if (!normalizedToken || normalizedToken.length < 20) {
      throw new BadRequestException('Link xác nhận không hợp lệ.');
    }

    const adminEmail = this.getAdminEmailForDirectTopUpApproval();
    const tokenHash = this.hashDirectTopUpApprovalToken(normalizedToken);

    return this.approveStudentWalletDirectTopUpRequestRecord({
      where: { tokenHash },
      invalidMessage: 'Link xác nhận không hợp lệ.',
      actor: {
        userId: null,
        userEmail: adminEmail,
        roleType: UserRole.admin,
      },
    });
  }

  async approveStudentWalletDirectTopUpRequestById(
    requestId: string,
    actor?: ActionHistoryActor,
  ): Promise<StudentWalletDirectTopUpApprovalResultDto> {
    return this.approveStudentWalletDirectTopUpRequestRecord({
      where: { id: requestId },
      invalidMessage: 'Yêu cầu nạp thẳng không tồn tại.',
      actor: actor ?? null,
    });
  }

  private approveStudentWalletDirectTopUpRequestRecord(params: {
    where: Prisma.StudentWalletDirectTopUpRequestWhereUniqueInput;
    invalidMessage: string;
    actor?: ActionHistoryActor | null;
  }): Promise<StudentWalletDirectTopUpApprovalResultDto> {
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const request = await tx.studentWalletDirectTopUpRequest.findUnique({
        where: params.where,
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              accountBalance: true,
            },
          },
        },
      });

      if (!request) {
        throw new BadRequestException(params.invalidMessage);
      }

      if (request.status === StudentWalletDirectTopUpRequestStatus.approved) {
        return {
          message: 'Yêu cầu nạp thẳng này đã được duyệt trước đó.',
          status: StudentWalletDirectTopUpRequestStatus.approved,
          balanceAfter: request.student.accountBalance ?? null,
        };
      }

      if (
        request.status === StudentWalletDirectTopUpRequestStatus.expired ||
        request.expiresAt.getTime() <= now.getTime()
      ) {
        await tx.studentWalletDirectTopUpRequest.update({
          where: { id: request.id },
          data: {
            status: StudentWalletDirectTopUpRequestStatus.expired,
          },
        });
        return {
          message: 'Link xác nhận đã hết hạn.',
          status: StudentWalletDirectTopUpRequestStatus.expired,
          balanceAfter: request.student.accountBalance ?? null,
        };
      }

      const claimed = await tx.studentWalletDirectTopUpRequest.updateMany({
        where: {
          id: request.id,
          status: StudentWalletDirectTopUpRequestStatus.pending,
          walletTransactionId: null,
          expiresAt: { gt: now },
        },
        data: {
          status: StudentWalletDirectTopUpRequestStatus.approved,
          approvedAt: now,
        },
      });

      if (claimed.count !== 1) {
        throw new BadRequestException(
          'Yêu cầu này không còn ở trạng thái chờ duyệt.',
        );
      }

      const beforeValue = await this.getStudentAuditSnapshot(
        tx,
        request.studentId,
      );
      const balanceBefore = request.student.accountBalance ?? 0;
      const balanceAfter = balanceBefore + request.amount;
      // Hàng chờ cho cả Admin lẫn Trưởng phòng Sale & CSKH duyệt → ghi email
      // người duyệt thật thay vì mặc định "admin".
      const approverLabel = params.actor?.userEmail?.trim() || 'admin';
      const walletTransaction = await tx.walletTransactionsHistory.create({
        data: {
          studentId: request.studentId,
          type: WalletTransactionType.topup,
          amount: request.amount,
          note: `Nạp thẳng đã được ${approverLabel} xác nhận. Lý do: ${request.reason}. Người yêu cầu: ${request.requestedByUserEmail ?? 'không có email'} | Số dư: ${this.formatVND(balanceBefore)} + ${this.formatVND(request.amount)} = ${this.formatVND(balanceAfter)}`,
          date: now,
        },
      });

      const nextStudent = await tx.studentInfo.update({
        where: { id: request.studentId },
        data: { accountBalance: { increment: request.amount } },
        include: studentDetailInclude,
      });

      await tx.studentWalletDirectTopUpRequest.update({
        where: { id: request.id },
        data: {
          walletTransactionId: walletTransaction.id,
        },
      });

      if (beforeValue) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: params.actor ?? {
            userId: null,
            userEmail: null,
            roleType: UserRole.admin,
          },
          entityType: 'student',
          entityId: request.studentId,
          description: `Duyệt yêu cầu nạp thẳng ví học sinh từ ${request.requestedByUserEmail ?? 'nhân sự'}`,
          beforeValue,
          afterValue: this.serializeStudentDetail(nextStudent),
        });
      }

      return {
        message: 'Đã xác nhận nạp thẳng vào ví học sinh.',
        status: StudentWalletDirectTopUpRequestStatus.approved,
        balanceAfter,
      };
    });
  }

  private formatTuitionPackageSummaryForTransferNote(
    student: StudentDetailEntity,
  ): string {
    const classes = student.studentClasses;
    if (!classes.length) {
      return 'chưa gán lớp';
    }

    const running = classes.filter(
      (sc) => sc.class.status === ClassStatus.running,
    );
    const source = running.length > 0 ? running : classes;

    return source
      .map((sc) => {
        const row = this.serializeStudentClass(sc);
        const name = row.class.name?.trim() || 'Lớp';
        const sess = row.effectiveTuitionPackageSession;
        const total = row.effectiveTuitionPackageTotal;
        const perSession = row.effectiveTuitionPerSession;

        if (total != null && sess != null && sess > 0) {
          return `${name} (${this.formatVND(total)}/${sess} buổi)`;
        }
        if (sess != null && sess > 0) {
          return `${name} (${sess} buổi)`;
        }
        if (perSession != null && perSession > 0) {
          return `${name} (${this.formatVND(perSession)}/buổi)`;
        }
        return name;
      })
      .join('; ');
  }

  async getStudentWalletHistory(
    id: string,
    query: StudentWalletHistoryQueryDto,
    access?: StudentDetailAccess,
  ) {
    await this.assertCanAccessStudentDetail(id, access);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const limit =
      typeof query.limit === 'number' && Number.isInteger(query.limit)
        ? Math.min(Math.max(query.limit, 1), 200)
        : 50;

    const transactions = await this.prisma.walletTransactionsHistory.findMany({
      where: {
        studentId: id,
        ...(query.type === WalletTransactionType.topup
          ? { type: WalletTransactionType.topup }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: {
        id: true,
        type: true,
        amount: true,
        note: true,
        date: true,
        createdAt: true,
      },
    });

    return transactions.map((transaction) =>
      this.serializeWalletTransaction(transaction),
    );
  }

  async getStudentSelfWalletHistory(
    id: string,
    query: StudentWalletHistoryQueryDto,
  ) {
    return this.getStudentWalletHistory(id, query);
  }

  async getStudentExamSchedules(id: string, access?: StudentDetailAccess) {
    await this.assertCanAccessStudentDetail(id, access);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      include: studentDetailInclude,
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    return this.serializeStudentExamScheduleList(student);
  }

  async getStudentSelfExamSchedules(id: string) {
    return this.getStudentExamSchedules(id);
  }

  async updateStudentExamSchedules(
    id: string,
    items: Array<{
      id?: string;
      examDate: string;
      note?: string | null;
    }>,
    auditActor?: ActionHistoryActor,
  ) {
    await this.assertCanMutateStudentProfile(id, undefined, auditActor);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const normalizedItems = items.map((item) => {
      const examDate = toDateOrNull(item.examDate);
      if (!(examDate instanceof Date) || Number.isNaN(examDate.getTime())) {
        throw new BadRequestException('examDate không hợp lệ.');
      }

      return {
        id: item.id,
        examDate,
        note: item.note?.trim() || null,
      };
    });

    const afterStudent = await this.prisma.$transaction(async (tx) => {
      const beforeValue = auditActor
        ? await this.getStudentAuditSnapshot(tx, id)
        : null;

      await tx.studentExamSchedule.deleteMany({
        where: { studentId: id },
      });

      if (normalizedItems.length > 0) {
        await tx.studentExamSchedule.createMany({
          data: normalizedItems.map((item) => ({
            ...(item.id ? { id: item.id } : {}),
            studentId: id,
            examDate: item.examDate,
            note: item.note,
          })),
        });
      }

      const afterStudent = await tx.studentInfo.findUnique({
        where: { id },
        include: studentDetailInclude,
      });

      if (!afterStudent) {
        throw new NotFoundException('Student not found');
      }

      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: id,
          description: 'Cập nhật lịch thi học sinh',
          beforeValue,
          afterValue: {
            ...this.serializeStudentDetail(afterStudent),
            examSchedules: this.serializeStudentExamScheduleList(afterStudent),
          },
        });
      }

      return afterStudent;
    });

    try {
      await this.syncStudentExamSchedulesWithCalendar(afterStudent);
    } catch (error) {
      this.logger.warn(
        `Failed to sync student exam schedules to Google Calendar for student ${id}: ${String(error)}`,
      );
    }

    return this.serializeStudentExamScheduleList(afterStudent);
  }

  private async applyStudentAccountBalanceChange(
    studentId: string,
    amount: number,
    options: StudentAccountBalanceChangeOptions,
    auditActor?: ActionHistoryActor,
  ) {
    const normalizedAmount = Math.round(amount);

    if (!Number.isFinite(normalizedAmount) || normalizedAmount === 0) {
      throw new BadRequestException('Amount must be a non-zero number.');
    }

    const beforeValue = auditActor
      ? await this.getStudentAuditSnapshot(this.prisma, studentId)
      : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const student = await tx.studentInfo.findUnique({
        where: { id: studentId },
        select: {
          id: true,
          accountBalance: true,
        },
      });

      if (!student) {
        throw new NotFoundException('Student not found');
      }

      const balanceBefore = student.accountBalance ?? 0;
      const balanceAfter = balanceBefore + normalizedAmount;

      if (!options.allowNegativeBalance && balanceAfter < 0) {
        throw new BadRequestException(
          'Insufficient balance for this withdrawal.',
        );
      }

      const transactionType =
        normalizedAmount > 0
          ? WalletTransactionType.topup
          : WalletTransactionType.loan;
      const transactionAmount = Math.abs(normalizedAmount);
      const notePrefix =
        normalizedAmount > 0
          ? options.topupNotePrefix
          : options.withdrawNotePrefix;
      const reasonText = options.reason?.trim();
      const operator = normalizedAmount > 0 ? '+' : '-';

      await tx.walletTransactionsHistory.create({
        data: {
          studentId: student.id,
          type: transactionType,
          amount: transactionAmount,
          note: `${notePrefix}${reasonText ? ` Lý do: ${reasonText}.` : ''} | Số dư: ${this.formatVND(balanceBefore)} ${operator} ${this.formatVND(transactionAmount)} = ${this.formatVND(balanceAfter)}`,
          date: new Date(),
        },
      });

      const nextStudent = await tx.studentInfo.update({
        where: { id: studentId },
        data: { accountBalance: { increment: normalizedAmount } },
        include: studentDetailInclude,
      });

      await tx.dashboardCache.deleteMany({
        where: { cacheKey: { startsWith: 'dashboard:' } },
      });

      if (auditActor && beforeValue) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description: options.auditDescription,
          beforeValue,
          afterValue: this.serializeStudentDetail(nextStudent),
        });
      }

      return nextStudent;
    });

    return updated;
  }

  async updateStudentById(
    id: string,
    dto: UpdateStudentBodyDto,
    auditActor?: ActionHistoryActor,
  ) {
    await this.assertCanMutateStudentProfile(id, dto, auditActor);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    if (
      dto.drop_out_reason !== undefined &&
      (dto.status ?? student.status) !== StudentStatus.inactive
    ) {
      throw new BadRequestException('Chỉ học sinh nghỉ học mới có lý do nghỉ.');
    }

    const updateData = {
      ...this.buildUpdateData(dto),
      ...(dto.customer_source !== undefined
        ? { customerSource: dto.customer_source }
        : {}),
      ...this.resolveDropOutReasonWrite({
        currentStatus: student.status,
        nextStatus: dto.status,
        reason: dto.drop_out_reason,
      }),
    };
    const shouldSyncCustomerCare =
      dto.customer_care_staff_id !== undefined ||
      dto.customer_care_profit_percent !== undefined;

    if (Object.keys(updateData).length === 0 && !shouldSyncCustomerCare) {
      return this.getStudentById(id);
    }

    const beforeValue = auditActor
      ? await this.getStudentAuditSnapshot(this.prisma, id)
      : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (Object.keys(updateData).length > 0) {
        await tx.studentInfo.update({
          where: { id },
          data: updateData,
        });
      }

      if (dto.status !== undefined) {
        await this.applyStudentStatusSideEffects(tx, id, dto.status);
      }
      // Instance IT: đổi trạng thái / giai đoạn học → đồng bộ quyền UNIOJ (role + lớp OJ,
      // outbox, cron gửi). Công tắc tắt (ngắt tạm) → không ghi lệnh.
      const statusChanged =
        dto.status !== undefined && dto.status !== student.status;
      const stageChanged =
        dto.learning_stage !== undefined &&
        dto.learning_stage !== student.learningStage;
      if (statusChanged || stageChanged) {
        await this.studentAccessSync?.enqueueAccessSync(
          tx,
          [id],
          this.uniojAccessReason(student.status, dto.status),
        );
      }

      await this.syncCustomerCareAssignment(tx, id, dto);

      const nextStudent = await tx.studentInfo.findUnique({
        where: { id },
        include: studentDetailInclude,
      });

      if (!nextStudent) {
        throw new NotFoundException('Student not found');
      }

      if (auditActor && beforeValue) {
        const afterValue = this.serializeStudentDetail(nextStudent);
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: id,
          description: 'Cập nhật học sinh',
          beforeValue,
          afterValue,
        });
      }

      return nextStudent;
    });

    if (dto.status !== undefined) {
      this.invalidateStudentAuthIdentity(student.userId);
    }

    return this.withStudentAvatarUrl(this.serializeStudentDetail(updated));
  }

  async updateStudentStatus(
    id: string,
    dto: UpdateStudentStatusDto,
    auditActor?: ActionHistoryActor,
  ) {
    await this.assertCanMutateStudentProfile(id, undefined, auditActor);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      select: { id: true, status: true, userId: true, uniojUsername: true },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const beforeValue = auditActor
      ? await this.getStudentAuditSnapshot(this.prisma, id)
      : null;

    const dropOutReasonWrite = this.resolveDropOutReasonWrite({
      currentStatus: student.status,
      nextStatus: dto.status,
      reason: dto.reason,
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.studentInfo.update({
        where: { id },
        data: { status: dto.status, ...dropOutReasonWrite },
      });

      await this.applyStudentStatusSideEffects(tx, id, dto.status);
      if (dto.status !== student.status) {
        await this.studentAccessSync?.enqueueAccessSync(
          tx,
          [id],
          this.uniojAccessReason(student.status, dto.status),
        );
      }

      const nextStudent = await tx.studentInfo.findUnique({
        where: { id },
        include: studentDetailInclude,
      });

      if (!nextStudent) {
        throw new NotFoundException('Student not found');
      }

      if (auditActor && beforeValue) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: id,
          description:
            dto.status === StudentStatus.inactive
              ? withOptionalReason('Chuyển học sinh sang nghỉ học', dto.reason)
              : withOptionalReason('Chuyển học sinh sang đang học', dto.reason),
          beforeValue,
          afterValue: this.serializeStudentDetail(nextStudent),
        });
      }

      return nextStudent;
    });

    this.invalidateStudentAuthIdentity(student.userId);
    return this.withStudentAvatarUrl(this.serializeStudentDetail(updated));
  }

  /**
   * 16/11: bật/tắt «Email đã xác thực» của tài khoản học sinh từ hồ sơ học sinh.
   * Phạm vi như sửa hồ sơ: Admin / Trưởng phòng Sale & CSKH mọi học sinh, CSKH
   * chỉ học sinh mình chăm sóc (`assertCanMutateStudentProfile`).
   */
  async setStudentEmailVerified(
    studentId: string,
    emailVerified: boolean,
    auditActor?: ActionHistoryActor,
  ): Promise<{ studentId: string; userId: string; emailVerified: boolean }> {
    await this.assertCanMutateStudentProfile(studentId, undefined, auditActor);

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: { userId: true, user: { select: { emailVerified: true } } },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (!student.userId || !student.user) {
      throw new BadRequestException(
        'Học sinh chưa gắn tài khoản đăng nhập nên không thể xác thực email.',
      );
    }

    const userId = student.userId;
    const previous = student.user.emailVerified;
    if (previous !== emailVerified) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: { emailVerified },
        });
        if (auditActor) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'user',
            entityId: userId,
            description: emailVerified
              ? 'Xác thực email tài khoản học sinh'
              : 'Bỏ xác thực email tài khoản học sinh',
            beforeValue: { emailVerified: previous },
            afterValue: { emailVerified },
          });
        }
      });
      this.invalidateStudentAuthIdentity(userId);
    }

    return { studentId, userId, emailVerified };
  }

  /**
   * 8.7 hướng A (10/12): ghép tài khoản UNIOJ học sinh tự tạo từ trước vào hồ sơ (gắn
   * `external_id` = mã hồ sơ). Chỉ hồ sơ chưa có `uniojUsername`. Ghép xong ghi lệnh
   * `sync_access` (nếu công tắc đồng bộ bật) để LMS bắt đầu quản role / lớp OJ của em.
   */
  async linkUniojAccount(
    studentId: string,
    rawUsername: string,
    auditActor?: ActionHistoryActor,
  ): Promise<{
    studentId: string;
    uniojUsername: string;
    created: boolean;
    accessSyncQueued: boolean;
  }> {
    await this.assertCanMutateStudentProfile(studentId, undefined, auditActor);
    const sync = this.uniojStudentSync;
    if (!sync?.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới ghép được tài khoản UNIOJ.',
      );
    }
    const username = (rawUsername ?? '').trim();

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        fullName: true,
        uniojUsername: true,
        uniojExternalId: true,
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (student.uniojUsername) {
      throw new ConflictException(
        `Học sinh đã có tài khoản UNIOJ «${student.uniojUsername}».`,
      );
    }
    // Chặn sớm trên LMS (UNIOJ cũng trả USERNAME_LINKED), báo rõ học sinh nào đang giữ.
    const holder = await this.prisma.studentInfo.findFirst({
      where: {
        id: { not: studentId },
        uniojUsername: { equals: username, mode: 'insensitive' },
      },
      select: { fullName: true },
    });
    if (holder) {
      throw new ConflictException(
        `Tài khoản UNIOJ «${username}» đã gắn với học sinh ${holder.fullName}.`,
      );
    }

    const linked = await sync.linkExistingAccount(
      uniojExternalIdOf(student),
      username,
      student.fullName,
    );

    // UNIOJ đã gắn (idempotent) — ghi LMS; lỗi ở đây thì bấm lại an toàn.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.studentInfo.updateMany({
        where: { id: studentId, uniojUsername: null },
        data: { uniojUsername: linked.username },
      });
      if (count === 0) {
        throw new ConflictException(
          'Học sinh vừa được gắn tài khoản UNIOJ ở thao tác khác. Tải lại trang.',
        );
      }
      await sync.enqueueAccessSync(tx, [studentId]);
      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description: 'Ghép tài khoản UNIOJ có sẵn',
          beforeValue: { uniojUsername: null },
          afterValue: { uniojUsername: linked.username },
        });
      }
    });

    return {
      studentId,
      uniojUsername: linked.username,
      created: linked.created,
      accessSyncQueued: sync.enabled,
    };
  }

  /**
   * Ghép tài khoản Moodle THPTQG tạo tay từ trước vào hồ sơ (gắn `external_id` = mã hồ sơ).
   * Chỉ cần instance IT (chạy cả khi Ngắt tạm Moodle). Ghép xong ghi lệnh quyền nếu công tắc
   * bật. Moodle lưu username chữ thường → lưu đúng username Moodle trả về.
   */
  async linkMoodleAccount(
    studentId: string,
    rawUsername: string,
    auditActor?: ActionHistoryActor,
  ): Promise<{
    studentId: string;
    moodleUsername: string;
    created: boolean;
    accessSyncQueued: boolean;
  }> {
    await this.assertCanMutateStudentProfile(studentId, undefined, auditActor);
    const sync = this.moodleStudentSync;
    if (!sync?.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới ghép được tài khoản Moodle.',
      );
    }
    const username = (rawUsername ?? '').trim();

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: { id: true, fullName: true, moodleUsername: true },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (student.moodleUsername) {
      throw new ConflictException(
        `Học sinh đã có tài khoản Moodle «${student.moodleUsername}».`,
      );
    }
    await this.assertMoodleUsernameFree(studentId, username);

    const linked = await sync.linkExistingAccount(
      student.id,
      username,
      student.fullName,
    );
    await this.saveMoodleUsername(
      studentId,
      linked.username,
      'Ghép tài khoản Moodle có sẵn',
      auditActor,
    );
    return {
      studentId,
      moodleUsername: linked.username,
      created: linked.created,
      accessSyncQueued: sync.enabled,
    };
  }

  /**
   * Tạo tài khoản đối tác **sau** cho học sinh đã có tài khoản LMS: username = account handle,
   * mật khẩu tạm do người tạo gõ (≥ 6 ký tự, LMS không lưu — người tạo tự gửi học sinh).
   * Bên đối tác từ chối / không trả lời → không ghi gì trên LMS. Công tắc bên đó tắt → 400.
   */
  async createPartnerAccount(
    studentId: string,
    target: 'unioj' | 'moodle',
    password: string,
    auditActor?: ActionHistoryActor,
  ): Promise<
    | { studentId: string; uniojUsername: string }
    | { studentId: string; moodleUsername: string }
  > {
    // Đối tác upsert theo `external_id`: hai lệnh tạo song song (bấm đúp, hai người
    // cùng thao tác) đều lọt qua kiểm `existing`, lệnh sau ghi đè mật khẩu của lệnh
    // trước. Chặn trong tiến trình (prod chạy một container API); lệnh tới sau khi
    // lệnh đầu đã lưu thì bị chặn bởi kiểm `existing`.
    const claimKey = `${target}:${studentId}`;
    if (this.partnerAccountInFlight.has(claimKey)) {
      throw new ConflictException(
        'Đang tạo tài khoản cho học sinh này ở thao tác khác. Đợi vài giây rồi tải lại trang.',
      );
    }
    this.partnerAccountInFlight.add(claimKey);
    try {
      return await this.createPartnerAccountUnclaimed(
        studentId,
        target,
        password,
        auditActor,
      );
    } finally {
      this.partnerAccountInFlight.delete(claimKey);
    }
  }

  private async createPartnerAccountUnclaimed(
    studentId: string,
    target: 'unioj' | 'moodle',
    password: string,
    auditActor?: ActionHistoryActor,
  ): Promise<
    | { studentId: string; uniojUsername: string }
    | { studentId: string; moodleUsername: string }
  > {
    await this.assertCanMutateStudentProfile(studentId, undefined, auditActor);
    const label = target === 'unioj' ? 'OJ' : 'Moodle';
    const switchOn =
      target === 'unioj'
        ? this.uniojStudentSync?.enabled
        : this.moodleStudentSync?.enabled;
    if (!switchOn) {
      throw new BadRequestException(
        `Đồng bộ ${label} đang tắt, chưa tạo được tài khoản ${label}.`,
      );
    }
    if ((password ?? '').length < 6) {
      throw new BadRequestException('Mật khẩu tạm tối thiểu 6 ký tự.');
    }

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        fullName: true,
        province: true,
        birthYear: true,
        email: true,
        uniojUsername: true,
        uniojExternalId: true,
        moodleUsername: true,
        user: { select: { accountHandle: true, email: true } },
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    const handle = student.user?.accountHandle?.trim();
    if (!handle) {
      throw new BadRequestException(
        'Học sinh chưa có tài khoản LMS (tên đăng nhập). Tạo tài khoản LMS trước.',
      );
    }
    const existing =
      target === 'unioj' ? student.uniojUsername : student.moodleUsername;
    if (existing) {
      throw new ConflictException(
        `Học sinh đã có tài khoản ${label} «${existing}».`,
      );
    }
    const input = {
      username: handle,
      password,
      full_name: student.fullName || handle,
      province: student.province?.trim() || null,
      birth_year: student.birthYear ?? null,
      email: student.user?.email ?? student.email ?? null,
    };

    if (target === 'moodle') {
      const sync = this.moodleStudentSync!;
      sync.assertCanProvision(handle);
      await this.assertMoodleUsernameFree(studentId, handle);
      const created = await sync.provisionAccount({
        ...input,
        external_id: student.id,
      });
      const moodleUsername = created.username || handle.toLowerCase();
      await this.saveMoodleUsername(
        studentId,
        moodleUsername,
        'Tạo tài khoản Moodle cho học sinh có sẵn',
        auditActor,
      );
      return { studentId, moodleUsername };
    }

    const sync = this.uniojStudentSync!;
    sync.assertUsernameFormat(handle);
    const holder = await this.prisma.studentInfo.findFirst({
      where: {
        id: { not: studentId },
        uniojUsername: { equals: handle, mode: 'insensitive' },
      },
      select: { fullName: true },
    });
    if (holder) {
      throw new ConflictException(
        `Tài khoản UNIOJ «${handle}» đã gắn với học sinh ${holder.fullName}.`,
      );
    }
    const created = await sync.provisionAccount({
      ...input,
      external_id: uniojExternalIdOf(student),
      // Quyền (role + lớp OJ) do lệnh `access` cấp ngay sau khi lưu.
      role_active: false,
    });
    const uniojUsername = created.username || handle;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.studentInfo.updateMany({
        where: { id: studentId, uniojUsername: null },
        data: { uniojUsername },
      });
      if (count === 0) {
        throw new ConflictException(
          'Học sinh vừa được gắn tài khoản UNIOJ ở thao tác khác. Tải lại trang.',
        );
      }
      await sync.enqueueAccessSync(tx, [studentId]);
      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description: 'Tạo tài khoản UNIOJ cho học sinh có sẵn',
          beforeValue: { uniojUsername: null },
          afterValue: { uniojUsername },
        });
      }
    });
    return { studentId, uniojUsername };
  }

  /** Chặn sớm trên LMS (Moodle cũng trả USERNAME_LINKED), báo rõ học sinh nào đang giữ. */
  private async assertMoodleUsernameFree(
    studentId: string,
    username: string,
  ): Promise<void> {
    const holder = await this.prisma.studentInfo.findFirst({
      where: {
        id: { not: studentId },
        moodleUsername: { equals: username, mode: 'insensitive' },
      },
      select: { fullName: true },
    });
    if (holder) {
      throw new ConflictException(
        `Tài khoản Moodle «${username}» đã gắn với học sinh ${holder.fullName}.`,
      );
    }
  }

  /** Moodle đã nhận (idempotent) — ghi LMS + lệnh quyền; lỗi ở đây thì bấm lại an toàn. */
  private async saveMoodleUsername(
    studentId: string,
    moodleUsername: string,
    description: string,
    auditActor?: ActionHistoryActor,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.studentInfo.updateMany({
        where: { id: studentId, moodleUsername: null },
        data: { moodleUsername },
      });
      if (count === 0) {
        throw new ConflictException(
          'Học sinh vừa được gắn tài khoản Moodle ở thao tác khác. Tải lại trang.',
        );
      }
      await this.moodleStudentSync?.enqueueAccessSync(tx, [studentId]);
      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description,
          beforeValue: { moodleUsername: null },
          afterValue: { moodleUsername },
        });
      }
    });
  }

  /** Nghỉ giữa hai lệnh `link` khi ghép hàng loạt (tránh dồn UNIOJ). Test đặt 0. */
  uniojBackfillGapMs = 400;

  /**
   * Ghép hàng loạt học sinh **đang học**, chưa nối UNIOJ, đã có tài khoản LMS với tài khoản
   * UNIOJ có sẵn cùng tên đăng nhập (= account handle LMS — luật đặt tên của vận hành).
   *
   * - Không tạo tài khoản UNIOJ (tạo cần mật khẩu rõ, LMS chỉ giữ hash).
   * - Không đụng học sinh nghỉ học (ảnh chụp của các em là `leave_all`, sẽ xoá mọi lớp OJ).
   * - Chạy thật dùng đúng `linkUniojAccount` (audit + `sync_access` qua hàng đợi). `sync_access`
   *   chỉ thêm/bớt lớp OJ do LMS quản lý: lớp em đang ở sẵn trên OJ giữ nguyên.
   */
  async backfillUniojLinks(
    input: { dryRun: boolean; studentIds?: string[] },
    auditActor?: ActionHistoryActor,
  ): Promise<StudentUniojBackfillResult> {
    const sync = this.uniojStudentSync;
    if (!sync?.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới ghép được tài khoản UNIOJ.',
      );
    }
    const dryRun = input.dryRun !== false;
    const requestedIds = input.studentIds
      ? [...new Set(input.studentIds.map((id) => id.trim()).filter(Boolean))]
      : undefined;
    if (!dryRun) {
      if (!requestedIds?.length) {
        throw new BadRequestException(
          'Ghép thật cần danh sách studentIds (lấy từ kết quả chạy thử).',
        );
      }
      if (requestedIds.length > STUDENT_UNIOJ_BACKFILL_MAX_EXECUTE) {
        throw new BadRequestException(
          `Mỗi lượt ghép tối đa ${STUDENT_UNIOJ_BACKFILL_MAX_EXECUTE} học sinh.`,
        );
      }
    }

    const candidates = await this.prisma.studentInfo.findMany({
      where: {
        status: StudentStatus.active,
        uniojUsername: null,
        userId: { not: null },
        ...(requestedIds ? { id: { in: requestedIds } } : {}),
      },
      select: {
        id: true,
        fullName: true,
        user: { select: { accountHandle: true } },
      },
      orderBy: { fullName: 'asc' },
    });

    const rows: StudentUniojBackfillRow[] = [];
    if (requestedIds) {
      const found = new Set(candidates.map((c) => c.id));
      for (const id of requestedIds) {
        if (!found.has(id)) {
          rows.push({
            studentId: id,
            fullName: null,
            username: null,
            action: 'skip',
            skipReason: 'NOT_ELIGIBLE',
          });
        }
      }
    }

    const heldUsernames = new Set(
      (
        await this.prisma.studentInfo.findMany({
          where: { uniojUsername: { not: null } },
          select: { uniojUsername: true },
        })
      ).map((s) => (s.uniojUsername ?? '').toLowerCase()),
    );

    const toProcess: StudentUniojBackfillRow[] = [];
    for (const c of candidates) {
      const username = c.user?.accountHandle?.trim() ?? '';
      const row: StudentUniojBackfillRow = {
        studentId: c.id,
        fullName: c.fullName,
        username: username || null,
        action: 'link',
      };
      if (!UNIOJ_USERNAME_PATTERN.test(username)) {
        row.action = 'skip';
        row.skipReason = 'INVALID_HANDLE';
      } else if (heldUsernames.has(username.toLowerCase())) {
        row.action = 'skip';
        row.skipReason = 'HANDLE_LINKED_IN_LMS';
      } else {
        toProcess.push(row);
      }
      rows.push(row);
    }

    if (dryRun) {
      await this.mapWithConcurrency(toProcess, 4, async (row) => {
        if (!(await sync.usernameExists(row.username as string))) {
          row.action = 'skip';
          row.skipReason = 'NO_OJ_ACCOUNT';
        }
      });
      const access = await sync.previewAccessSnapshots(
        toProcess.filter((r) => r.action === 'link').map((r) => r.studentId),
      );
      for (const row of toProcess) {
        const snapshot = access.get(row.studentId);
        if (row.action === 'link' && snapshot) row.access = { ...snapshot };
      }
    } else {
      for (const [index, row] of toProcess.entries()) {
        if (index > 0 && this.uniojBackfillGapMs > 0) {
          await new Promise((r) => setTimeout(r, this.uniojBackfillGapMs));
        }
        try {
          const linked = await this.linkUniojAccount(
            row.studentId,
            row.username as string,
            auditActor,
          );
          row.action = 'linked';
          row.created = linked.created;
        } catch (error) {
          row.action = 'failed';
          row.error =
            error instanceof HttpException
              ? { status: error.getStatus(), message: error.message }
              : { status: 500, message: 'Lỗi không xác định khi ghép.' };
          if (!(error instanceof HttpException)) {
            this.logger.error(
              `Ghép UNIOJ hàng loạt lỗi (${row.studentId})`,
              error instanceof Error ? error.stack : String(error),
            );
          }
        }
      }
    }

    const summary: StudentUniojBackfillResult['summary'] = {
      link: 0,
      skip: 0,
      linked: 0,
      failed: 0,
    };
    for (const row of rows) summary[row.action] += 1;
    return { dryRun, accessSyncEnabled: sync.enabled, summary, rows };
  }

  private async mapWithConcurrency<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>,
  ): Promise<void> {
    let next = 0;
    const runners = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (next < items.length) {
          const item = items[next++];
          await worker(item);
        }
      },
    );
    await Promise.all(runners);
  }

  /**
   * Đổi tài khoản UNIOJ đã ghép của hồ sơ sang tài khoản `rawUsername` (vd LMS lỡ tạo tài khoản
   * trùng, tài khoản thật của em là tài khoản khác). UNIOJ không gỡ ghép được nên gắn tài khoản
   * mới vào **mã `external_id` khác** (mã hồ sơ nếu còn trống, không thì mã sinh tất định),
   * rồi: lưu username + mã mới, gỡ role / lớp OJ do LMS thêm ở tài khoản cũ, đồng bộ quyền cho
   * tài khoản mới (hai lệnh cuối chỉ ghi khi công tắc đồng bộ bật).
   */
  async changeUniojAccount(
    studentId: string,
    rawUsername: string,
    auditActor?: ActionHistoryActor,
  ): Promise<{
    studentId: string;
    uniojUsername: string;
    previousUniojUsername: string;
    created: boolean;
    accessSyncQueued: boolean;
  }> {
    await this.assertCanMutateStudentProfile(studentId, undefined, auditActor);
    const sync = this.uniojStudentSync;
    if (!sync?.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới đổi được tài khoản UNIOJ.',
      );
    }
    const username = (rawUsername ?? '').trim();

    const student = await this.prisma.studentInfo.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        fullName: true,
        uniojUsername: true,
        uniojExternalId: true,
      },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    const previousUsername = student.uniojUsername;
    if (!previousUsername) {
      throw new BadRequestException(
        'Học sinh chưa có tài khoản UNIOJ — dùng «Ghép tài khoản UNIOJ».',
      );
    }
    if (previousUsername.toLowerCase() === username.toLowerCase()) {
      throw new BadRequestException(
        `Học sinh đang dùng đúng tài khoản UNIOJ «${previousUsername}».`,
      );
    }
    const holder = await this.prisma.studentInfo.findFirst({
      where: {
        id: { not: studentId },
        uniojUsername: { equals: username, mode: 'insensitive' },
      },
      select: { fullName: true },
    });
    if (holder) {
      throw new ConflictException(
        `Tài khoản UNIOJ «${username}» đã gắn với học sinh ${holder.fullName}.`,
      );
    }

    const previousExternalId = uniojExternalIdOf(student);
    // Mã hồ sơ trước (đổi về đúng tài khoản ban đầu thì UNIOJ trả 200), rồi mã sinh tất định.
    const candidates: string[] = [];
    for (const candidate of [
      studentId,
      deriveUniojRelinkExternalId(studentId, username),
    ]) {
      if (candidate === previousExternalId || candidates.includes(candidate)) {
        continue;
      }
      if (candidate !== studentId) {
        const taken = await this.prisma.studentInfo.findFirst({
          where: { OR: [{ id: candidate }, { uniojExternalId: candidate }] },
          select: { id: true },
        });
        if (taken) continue;
      }
      candidates.push(candidate);
    }

    const linked = await sync.relinkAccount(
      candidates,
      username,
      student.fullName,
    );
    const nextExternalId =
      linked.externalId === studentId ? null : linked.externalId;

    // UNIOJ đã gắn (idempotent với cùng cặp) — ghi LMS; lỗi ở đây thì bấm lại an toàn.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.studentInfo.updateMany({
        where: {
          id: studentId,
          uniojUsername: previousUsername,
          uniojExternalId: student.uniojExternalId,
        },
        data: {
          uniojUsername: linked.username,
          uniojExternalId: nextExternalId,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'Tài khoản UNIOJ của học sinh vừa đổi ở thao tác khác. Tải lại trang.',
        );
      }
      await sync.enqueueAccessRevokeForUnlinked(tx, previousExternalId);
      await sync.enqueueAccessSync(tx, [studentId]);
      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: studentId,
          description: 'Đổi tài khoản UNIOJ đã ghép',
          beforeValue: {
            uniojUsername: previousUsername,
            uniojExternalId: previousExternalId,
          },
          afterValue: {
            uniojUsername: linked.username,
            uniojExternalId: linked.externalId,
          },
        });
      }
    });

    return {
      studentId,
      uniojUsername: linked.username,
      previousUniojUsername: previousUsername,
      created: linked.created,
      accessSyncQueued: sync.enabled,
    };
  }

  async updateStudent(data: UpdateStudentDto, auditActor?: ActionHistoryActor) {
    return this.updateStudentById(data.id, data, auditActor);
  }

  async updateStudentAccountBalance(
    data: UpdateStudentAccountBalanceCreateDto,
    auditActor?: ActionHistoryActor,
  ) {
    const reason = data.reason?.trim();
    if (!reason) {
      throw new BadRequestException(
        'Reason is required for manual balance changes.',
      );
    }

    const updated = await this.applyStudentAccountBalanceChange(
      data.student_id,
      data.amount,
      {
        allowNegativeBalance: true,
        topupNotePrefix: MANUAL_TOP_UP_NOTE_PREFIX,
        withdrawNotePrefix:
          'Điều chỉnh giảm số dư thủ công từ trang chi tiết học sinh.',
        auditDescription: 'Điều chỉnh số dư học sinh',
        reason,
      },
      auditActor,
    );

    return this.withStudentAvatarUrl(this.serializeStudentDetail(updated));
  }

  updateMyStudentAccountBalance(
    studentId: string,
    data: UpdateMyStudentAccountBalanceDto,
    _auditActor?: ActionHistoryActor,
  ): Promise<never> {
    void studentId;
    void data;
    void _auditActor;
    return Promise.reject(
      new BadRequestException(
        'Use SePay top-up order endpoint for self-service wallet top-ups.',
      ),
    );
  }

  async updateStudentClasses(
    id: string,
    dto: UpdateStudentClassesDto,
    auditActor?: ActionHistoryActor,
  ) {
    const student = await this.prisma.studentInfo.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    return this.replaceStudentClasses(
      id,
      Array.from(new Set(dto.class_ids)),
      auditActor,
      { description: 'Cập nhật danh sách lớp của học sinh' },
    );
  }

  /**
   * Thay toàn bộ lớp của học sinh bằng `classIds` (lớp vắng mặt → gỡ mềm). Luôn ghi lệnh
   * đồng bộ quyền UNIOJ.
   */
  private async replaceStudentClasses(
    id: string,
    classIds: string[],
    auditActor: ActionHistoryActor | undefined,
    options: { description: string },
  ) {
    if (classIds.length > 0) {
      const classes = await this.prisma.class.findMany({
        where: {
          id: {
            in: classIds,
          },
        },
        select: { id: true },
      });

      if (classes.length !== classIds.length) {
        throw new NotFoundException('One or more classes not found');
      }
    }

    const existingMemberships = await this.prisma.studentClass.findMany({
      where: { studentId: id },
      select: { classId: true, status: true },
    });
    const existingClassIds = new Set(
      existingMemberships.map((membership) => membership.classId),
    );
    const requestedClassIds = new Set(classIds);
    const classIdsToRemove = existingMemberships
      .map((membership) => membership.classId)
      .filter((classId) => !requestedClassIds.has(classId));
    // Chỉ kích hoạt lại membership đã gỡ mềm; membership đang active giữ nguyên
    // (không reset học phí riêng mỗi lần lưu danh sách lớp).
    const activeClassIds = new Set(
      existingMemberships
        .filter((membership) => membership.status === StudentClassStatus.active)
        .map((membership) => membership.classId),
    );
    const classIdsToActivate = classIds.filter(
      (classId) =>
        existingClassIds.has(classId) && !activeClassIds.has(classId),
    );
    const classIdsToAdd = classIds.filter(
      (classId) => !existingClassIds.has(classId),
    );
    // #273: lớp đang trống nhận học sinh đầu tiên → lớp phải có học phí.
    // Thao tác này không ghi học phí lớp nên kiểm trước transaction.
    await assertClassTuitionBeforeFirstStudent(
      this.prisma,
      await findClassIdsWithoutActiveStudents(this.prisma, [
        ...classIdsToAdd,
        ...classIdsToActivate,
      ]),
    );

    const beforeValue = auditActor
      ? await this.getStudentAuditSnapshot(this.prisma, id)
      : null;

    const updatedStudent = await this.prisma.$transaction(async (tx) => {
      if (classIdsToRemove.length > 0) {
        await tx.studentClass.updateMany({
          where: {
            studentId: id,
            classId: {
              in: classIdsToRemove,
            },
          },
          data: {
            status: StudentClassStatus.inactive,
          },
        });
      }

      if (classIdsToActivate.length > 0) {
        await tx.studentClass.updateMany({
          where: {
            studentId: id,
            classId: {
              in: classIdsToActivate,
            },
          },
          data: {
            status: StudentClassStatus.active,
            customStudentTuitionPerSession: null,
            customTuitionPerBlock: null,
            customTuitionPackageTotal: null,
            customTuitionPackageSession: null,
          },
        });
      }

      if (classIdsToAdd.length > 0) {
        await tx.studentClass.createMany({
          data: classIdsToAdd.map((classId) => ({
            classId,
            studentId: id,
            status: StudentClassStatus.active,
          })),
        });
      }
      // 16/11: lớp bán một lần chốt gói lớp lúc vào (vào lại mà đã bị thu
      // thì chốt đúng số đã thu).
      await lockOneTimeStudentPackages(
        tx,
        [...classIdsToActivate, ...classIdsToAdd].map((classId) => ({
          classId,
          studentId: id,
        })),
      );
      // Instance IT: lớp / giai đoạn đổi → quyền UNIOJ (role / lớp OJ) đổi theo
      // (kể cả khi gỡ hết lớp).
      await this.studentAccessSync?.enqueueAccessSync(tx, [id]);

      const nextStudent = await tx.studentInfo.findUnique({
        where: { id },
        include: studentDetailInclude,
      });

      if (!nextStudent) {
        throw new NotFoundException('Student not found');
      }

      if (auditActor && beforeValue) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: id,
          description: options.description,
          beforeValue,
          afterValue: this.serializeStudentDetail(nextStudent),
        });
      }

      return nextStudent;
    });

    return this.withStudentAvatarUrl(
      this.serializeStudentDetail(updatedStudent),
    );
  }

  async deleteStudent(id: string, auditActor?: ActionHistoryActor) {
    const beforeValue = await this.getStudentAuditSnapshot(this.prisma, id);

    if (!beforeValue) {
      throw new NotFoundException('Student not found');
    }

    const attendanceCount = await this.prisma.attendance.count({
      where: {
        studentId: id,
      },
    });
    if (attendanceCount > 0) {
      throw new BadRequestException(
        'Không thể xóa học sinh vì đã có điểm danh/buổi học liên kết. Vui lòng cân nhắc chuyển trạng thái hoặc lưu trữ thay vì xóa.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const deletedStudent = await tx.studentInfo.delete({
        where: {
          id,
        },
      });
      // Xoá hồ sơ chỉ gỡ role + rời mọi lớp UNIOJ, không xoá tài khoản UNIOJ.
      await this.studentAccessSync?.enqueueAccessRevokeForDeleted(
        tx,
        deletedStudent,
      );

      if (auditActor) {
        await this.actionHistoryService.recordDelete(tx, {
          actor: auditActor,
          entityType: 'student',
          entityId: id,
          description: 'Xóa học sinh',
          beforeValue,
        });
      }

      return deletedStudent;
    });
  }

  async createStudent(data: CreateStudentDto, auditActor?: ActionHistoryActor) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: data.user_id,
      },
      select: {
        id: true,
        email: true,
        province: true,
        roleType: true,
        studentInfo: {
          select: {
            id: true,
          },
        },
        staffInfo: {
          select: {
            id: true,
          },
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const eligibility = this.getUserEligibilityForStudentAssignment(user);
    if (!eligibility.isEligible) {
      throw new BadRequestException(eligibility.ineligibleReason);
    }

    const trimmedFullName = data.full_name.trim();
    if (!trimmedFullName) {
      throw new BadRequestException('Student full name is required.');
    }

    return this.withEntityIdRetry(() =>
      this.createStudentOnce(data, auditActor, user, trimmedFullName),
    );
  }

  private async createStudentOnce(
    data: CreateStudentDto,
    auditActor: ActionHistoryActor | undefined,
    user: {
      id: string;
      email: string;
      province: string | null;
      roleType: UserRole;
    },
    trimmedFullName: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const createdStudent = await tx.studentInfo.create({
        data: {
          id: generateStudentId(),
          fullName: trimmedFullName,
          customerSource: data.customer_source,
          email: normalizeOptionalText(data.email) ?? user.email,
          school: normalizeOptionalText(data.school),
          province:
            normalizeOptionalText(data.province) ??
            normalizeOptionalText(user.province),
          birthYear: data.birth_year,
          parentName: normalizeOptionalText(data.parent_name),
          parentPhone: normalizeOptionalText(data.parent_phone),
          parentEmail: normalizeOptionalText(data.parent_email),
          parentReceiptEmailEnabled: data.parent_receipt_email_enabled ?? true,
          status: data.status ?? StudentStatus.active,
          gender: data.gender ?? Gender.male,
          goal: normalizeOptionalText(data.goal),
          dropOutDate: toDateOrNull(data.drop_out_date) ?? undefined,
          userId: data.user_id,
        },
      });

      if (user.roleType !== UserRole.student) {
        await tx.user.update({
          where: {
            id: data.user_id,
          },
          data: {
            roleType: UserRole.student,
          },
        });
      }

      if (auditActor) {
        const afterValue = await this.getStudentAuditSnapshot(
          tx,
          createdStudent.id,
        );
        if (afterValue) {
          await this.actionHistoryService.recordCreate(tx, {
            actor: auditActor,
            entityType: 'student',
            entityId: createdStudent.id,
            description: 'Tạo học sinh',
            afterValue,
          });
        }
      }

      return createdStudent;
    });
  }

  private async withEntityIdRetry<T>(operation: () => Promise<T>): Promise<T> {
    const maxAttempts = 5;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        if (!isEntityIdUniqueConstraintError(error)) {
          throw error;
        }
        lastError = error;
      }
    }

    throw new BadRequestException(
      'Could not generate a unique student id. Please retry.',
      { cause: lastError },
    );
  }
}

function parseCommaSeparatedIds(raw?: string): string[] {
  if (!raw?.trim()) {
    return [];
  }
  return [
    ...new Set(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}
