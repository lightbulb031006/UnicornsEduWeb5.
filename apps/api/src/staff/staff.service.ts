import {
  SALE_CS_HEAD_ROLE,
  SALE_CS_HEAD_ROLE_LABEL,
  hasSaleCsHeadAccess,
} from 'src/common/sale-cs-head-access';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { resolveTrainingManagerIncomeRole } from 'src/common/training-access';
import { GoogleCalendarService } from 'src/google-calendar/google-calendar.service';
import { Prisma } from '../../generated/client';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from '../action-history/action-history.service';
import { AuthIdentityCacheService } from 'src/auth/auth-identity-cache.service';
import {
  ClassStatus,
  PaymentStatus,
  StaffRole,
  StaffStatus,
  UserRole,
} from 'generated/enums';
import { PaginationQueryDto } from 'src/dtos/pagination.dto';
import { StaffLandingProfileQueryDto } from 'src/dtos/landing-profile.dto';
import { mapLandingAchievements } from 'src/achievements/achievement-landing.mapper';
import { AVATAR_PUBLIC_BUCKET } from 'src/storage/media-buckets';
import {
  createPublicStorageUrl,
  createSignedStorageUrl,
  removeStorageObjects,
} from 'src/storage/supabase-storage';
import {
  CreateStaffDto,
  type StaffDepositPaymentPreviewClassDto,
  type StaffDepositPaymentPreviewDto,
  type StaffDepositPaymentPreviewSessionDto,
  type StaffDepositPaymentPreviewTotalsDto,
  type StaffPayDepositSessionsResultDto,
  type StaffPayAllPaymentsResultDto,
  type StaffPaySelectedPaymentsDto,
  type StaffPaymentPreviewDto,
  type StaffPaymentPreviewItemDto,
  type StaffPaymentPreviewSectionDto,
  type StaffPaymentPreviewSourceDto,
  type StaffPaymentPreviewTotalsDto,
  SearchCustomerCareStaffDto,
  type StaffIncomeAmountSummaryDto,
  type StaffIncomeClassSummaryDto,
  type StaffIncomeDepositClassSummaryDto,
  type StaffFixedSalaryPayableItemDto,
  type StaffFixedSalaryRoleSummaryDto,
  type StaffIncomeRoleSummaryDto,
  type StaffIncomeSummaryDto,
  type UpdateStaffFixedSalaryPayableDto,
  type StaffOverdueSurveyWarningItemDto,
  type StaffSurveyDeadlineBlockWarningItemDto,
  UpdateStaffDto,
  UpdateStaffWithFixedSalaryOverridesDto,
  UpdateStaffStatusDto,
  PatchStaffClassTeacherOperatingDeductionDto,
  UpdateStaffTrainingRolesDto,
  StaffTrainingRolesResultDto,
} from 'src/dtos/staff.dto';
import {
  isTrainingHeadSubordinate,
  pickTrainingTeamRoles,
  planTrainingHeadRoleChange,
} from './training-head-role-policy';
import { PrismaService } from 'src/prisma/prisma.service';
import { assertCanSetClassTeacherPay } from 'src/common/class-teacher-pay-access';
import {
  assertActorNotEditingOwnCompensation,
  assertNotEditingOwnCompensation,
  assertStaffCreateAllowed,
  assertStaffRoleChangeAllowed,
  resolveStaffPolicyActor,
} from 'src/common/staff-role-policy';
import {
  computeStaffSensitiveView,
  redactStaffRecordForView,
  resolveStaffSensitiveView,
} from 'src/common/staff-sensitive-view';
import { buildNameSearchWhere } from './staff-name-search';
import { FixedSalarySettingsService } from 'src/fixed-salary-settings/fixed-salary-settings.service';
import {
  generateStaffId,
  isEntityIdUniqueConstraintError,
} from 'src/common/entity-id';
import {
  getPreferredUserFullName,
  getUserFullNameFromParts,
  splitFullName,
} from 'src/common/user-name.util';
import {
  SQL_TEACHER_SESSION_CAPPED_GROSS,
  SQL_TEACHER_SESSION_CAPPED_GROSS_FROM_ALLOWANCE_CTE,
  SQL_TEACHER_SESSION_CAP_GROUP_BY,
} from 'src/common/teacher-session-allowance-sql.util';
import {
  normalizePercent,
  resolveTaxDeductionRate,
  roundMoney,
} from 'src/payroll/deduction-rates';
import {
  FIXED_SALARY_PAYMENT_SOURCE,
  FIXED_SALARY_SOURCE_LABEL,
  mapFixedSalaryPayableToPreviewRecord,
  recalcFixedSalaryPayableAmounts,
  type FixedSalaryPayableRow,
} from './staff-fixed-salary-payable.util';
import {
  ASSISTANT_SHARE_EXCLUDE_SELF_MANAGED_SQL,
  ATTENDANCE_COMMISSION_TUITION_BASIS_SQL,
  commissionTuitionBasisVnd,
  isSelfManagedCustomerCareStaff,
} from 'src/payroll/assistant-share.util';
import {
  LESSON_PLAN_HEAD_ROLE_LABEL,
  LESSON_PLAN_ROLE_LABEL,
} from '../common/lesson-plan-label';
import { findTeacherSurveyDeadlineBlocks } from '../class/survey-deadline-block';
import { loadTrialTeachingWarnings } from './trial-teaching-warnings';
import {
  FIRST_SESSION_SELECT,
  isSurveyRequiredFor,
} from '../class/survey-requirement';
import { normalizeCustomerCareProfitPercent } from '../customer-care/customer-care-profit-percent';
import { isUniqueConstraintOn } from '../common/prisma-unique-error';
import { ACTIVE_STANDING_TEACHER } from '../class/standing-teacher-filter';
import { releaseCustomerCareAssignmentsOnRoleRemovalInTx } from '../customer-care/customer-care-role-release';

/** Prisma expects DateTime; normalize date-only string (YYYY-MM-DD) to Date. */
function toDateOrNull(
  value: string | Date | null | undefined,
): Date | null | undefined {
  if (value == null) return value;
  if (value instanceof Date) return value;
  const str = String(value).trim();
  if (!str) return undefined;
  const date = new Date(str);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function toDateOnly(value = new Date()) {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

function withOptionalReason(description: string, reason?: string | null) {
  const trimmedReason = reason?.trim();
  return trimmedReason
    ? `${description} - Lý do: ${trimmedReason}`
    : description;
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

/** Người xem hồ sơ nhân sự (từ JWT) — dùng cho redact trường nhạy cảm (#270). */
type StaffSensitiveViewer = {
  userId?: string | null;
  roleType?: string | null;
};

const STAFF_NAME_USER_SELECT = {
  first_name: true,
  last_name: true,
  accountHandle: true,
  email: true,
} satisfies Prisma.UserSelect;

type StaffNameUser = Prisma.UserGetPayload<{
  select: typeof STAFF_NAME_USER_SELECT;
}>;

type StaffNameUserWithAvatar = StaffNameUser & {
  avatarPath?: string | null;
};

const STAFF_ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  teacher: 'Giáo viên',
  [SALE_CS_HEAD_ROLE]: SALE_CS_HEAD_ROLE_LABEL,
  lesson_plan: LESSON_PLAN_ROLE_LABEL,
  lesson_plan_head: LESSON_PLAN_HEAD_ROLE_LABEL,
  accountant_income: 'Kế toán thu',
  accountant_expense: 'Kế toán chi',
  communication: 'Truyền thông',
  technical: 'Kỹ thuật',
  customer_care: 'CSKH',
  training: 'Đào Tạo',
  training_head: 'Trưởng ban Đào tạo',
  sale: 'Sale',
};

const EXTRA_ALLOWANCE_BACKED_OTHER_ROLES = new Set<StaffRole>([
  SALE_CS_HEAD_ROLE,
  StaffRole.accountant_income,
  StaffRole.accountant_expense,
  StaffRole.communication,
  StaffRole.technical,
  StaffRole.training,
  StaffRole.training_head,
  StaffRole.sale,
]);

const DEPOSIT_PAYMENT_STATUSES = ['deposit', 'deposite', 'coc', 'cọc'] as const;
const NORMALIZED_DEPOSIT_PAYMENT_STATUSES = Array.from(
  new Set(
    DEPOSIT_PAYMENT_STATUSES.map((status) => status.trim().toLowerCase()),
  ),
);
const RECENT_UNPAID_SESSION_STATUSES = ['unpaid', 'pending'] as const;

/** `class_teachers.status` null/`active` = phân công hiện tại; `inactive` = nghỉ dạy theo lớp. */
function isActiveClassTeacherStatus(
  status: string | null | undefined,
): boolean {
  return status == null || status === 'active';
}

/** Lớp đang dạy: phân công hiện tại trên lớp chưa kết thúc (cột/bộ lọc Lớp của danh sách nhân sự). */
const CURRENT_TEACHING_CLASS_TEACHER_WHERE = {
  OR: [{ status: null }, { status: 'active' }],
  class: { status: ClassStatus.running },
} satisfies Prisma.ClassTeacherWhereInput;

function isDepositPaymentStatus(status: string | null | undefined) {
  const normalized = String(status ?? '')
    .trim()
    .toLowerCase();
  return DEPOSIT_PAYMENT_STATUSES.some((value) => value === normalized);
}

function normalizeMoneyAmount(value: number | string | null | undefined) {
  const amount = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
}

function makeAmountSummary(): StaffIncomeAmountSummaryDto {
  return {
    total: 0,
    paid: 0,
    unpaid: 0,
  };
}

function mergeAmountSummary(
  summary: StaffIncomeAmountSummaryDto,
  addition: StaffIncomeAmountSummaryDto,
): StaffIncomeAmountSummaryDto {
  return {
    total: summary.total + addition.total,
    paid: summary.paid + addition.paid,
    unpaid: summary.unpaid + addition.unpaid,
  };
}

function summarizeFixedSalaryPayableRows(rows: FixedSalaryPayableRow[]) {
  const grossTotals = makeAmountSummary();
  const taxTotals = makeAmountSummary();
  const operatingTotals = makeAmountSummary();
  const totalDeductionTotals = makeAmountSummary();
  const netTotals = makeAmountSummary();

  rows.forEach((row) => {
    addAmountToSummary(grossTotals, row.status, row.grossAmount);
    addAmountToSummary(taxTotals, row.status, row.taxDeductionAmount);
    addAmountToSummary(
      operatingTotals,
      row.status,
      row.operatingDeductionAmount,
    );
    addAmountToSummary(
      totalDeductionTotals,
      row.status,
      row.taxDeductionAmount + row.operatingDeductionAmount,
    );
    addAmountToSummary(netTotals, row.status, row.netAmount);
  });

  return {
    grossTotals,
    taxTotals,
    operatingTotals,
    totalDeductionTotals,
    netTotals,
  };
}

function addAmountToSummary(
  summary: StaffIncomeAmountSummaryDto,
  paymentStatus: string | null,
  amount: number,
) {
  const normalizedAmount = normalizeMoneyAmount(amount);
  const isPaid = String(paymentStatus ?? '').toLowerCase() === 'paid';

  summary.total += normalizedAmount;
  summary.paid += isPaid ? normalizedAmount : 0;
  summary.unpaid += isPaid ? 0 : normalizedAmount;
}

type SourcePaymentTaxBucketRow = {
  paymentStatus: string | null;
  grossAmount: number | string | null;
  taxRatePercent: number | string | null;
  operatingAmount?: number | string | null;
  taxableBaseAmount?: number | string | null;
};

function calculateBucketTaxAmount(row: SourcePaymentTaxBucketRow) {
  const taxableBaseAmount = normalizeMoneyAmount(
    row.taxableBaseAmount ?? row.grossAmount,
  );
  return roundMoney(
    (taxableBaseAmount * normalizePercent(row.taxRatePercent)) / 100,
  );
}

function calculateBucketNetAmount(row: SourcePaymentTaxBucketRow) {
  const grossAmount = normalizeMoneyAmount(row.grossAmount);
  const operatingAmount = normalizeMoneyAmount(row.operatingAmount);
  const taxAmount = calculateBucketTaxAmount(row);

  return grossAmount - operatingAmount - taxAmount;
}

function summarizeSourceBucketRows<T extends SourcePaymentTaxBucketRow>(
  rows: T[],
) {
  const grossTotals = makeAmountSummary();
  const taxTotals = makeAmountSummary();
  const operatingTotals = makeAmountSummary();
  const totalDeductionTotals = makeAmountSummary();
  const netTotals = makeAmountSummary();

  rows.forEach((row) => {
    const grossAmount = normalizeMoneyAmount(row.grossAmount);
    const operatingAmount = normalizeMoneyAmount(row.operatingAmount);
    const taxAmount = calculateBucketTaxAmount(row);
    const totalDeductionAmount = taxAmount + operatingAmount;
    const netAmount = grossAmount - totalDeductionAmount;

    addAmountToSummary(grossTotals, row.paymentStatus, grossAmount);
    addAmountToSummary(taxTotals, row.paymentStatus, taxAmount);
    addAmountToSummary(operatingTotals, row.paymentStatus, operatingAmount);
    addAmountToSummary(
      totalDeductionTotals,
      row.paymentStatus,
      totalDeductionAmount,
    );
    addAmountToSummary(netTotals, row.paymentStatus, netAmount);
  });

  return {
    grossTotals,
    taxTotals,
    operatingTotals,
    totalDeductionTotals,
    netTotals,
  };
}

type SourceBucketSummary = ReturnType<typeof summarizeSourceBucketRows>;

function mergeSourceBucketSummaries(
  summaries: SourceBucketSummary[],
): SourceBucketSummary {
  return summaries.reduce<SourceBucketSummary>(
    (current, summary) => ({
      grossTotals: mergeAmountSummary(current.grossTotals, summary.grossTotals),
      taxTotals: mergeAmountSummary(current.taxTotals, summary.taxTotals),
      operatingTotals: mergeAmountSummary(
        current.operatingTotals,
        summary.operatingTotals,
      ),
      totalDeductionTotals: mergeAmountSummary(
        current.totalDeductionTotals,
        summary.totalDeductionTotals,
      ),
      netTotals: mergeAmountSummary(current.netTotals, summary.netTotals),
    }),
    {
      grossTotals: makeAmountSummary(),
      taxTotals: makeAmountSummary(),
      operatingTotals: makeAmountSummary(),
      totalDeductionTotals: makeAmountSummary(),
      netTotals: makeAmountSummary(),
    },
  );
}

function isRecentUnpaidSessionStatus(status: string | null | undefined) {
  const normalized = String(status ?? '')
    .trim()
    .toLowerCase();
  return RECENT_UNPAID_SESSION_STATUSES.some((value) => value === normalized);
}

function buildMonthRange(month: string, year: string) {
  if (!/^\d{4}$/.test(year)) {
    throw new BadRequestException('year must use YYYY format.');
  }

  if (!/^(0[1-9]|1[0-2])$/.test(month)) {
    throw new BadRequestException('month must use 01-12 format.');
  }

  const parsedYear = Number(year);
  const parsedMonthIndex = Number(month) - 1;
  const start = new Date(Date.UTC(parsedYear, parsedMonthIndex, 1));
  const end = new Date(Date.UTC(parsedYear, parsedMonthIndex + 1, 1));

  return {
    monthKey: `${year}-${month}`,
    start,
    end,
    yearStart: new Date(Date.UTC(parsedYear, 0, 1)),
    yearEnd: new Date(Date.UTC(parsedYear + 1, 0, 1)),
  };
}

function buildYearRange(year: string) {
  if (!/^\d{4}$/.test(year)) {
    throw new BadRequestException('year must use YYYY format.');
  }

  const parsedYear = Number(year);

  return {
    yearKey: year,
    start: new Date(Date.UTC(parsedYear, 0, 1)),
    end: new Date(Date.UTC(parsedYear + 1, 0, 1)),
  };
}

function buildRecentWindow(days?: number) {
  const safeDays =
    Number.isInteger(days) && (days as number) > 0 ? (days as number) : 14;
  const now = new Date();
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  const start = new Date(
    Date.UTC(
      end.getUTCFullYear(),
      end.getUTCMonth(),
      end.getUTCDate() - safeDays,
    ),
  );

  return {
    days: safeDays,
    start,
    end,
  };
}

function formatMonthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Per-class buckets aligned with `SourcePaymentTaxBucketRow` / buổi dạy snapshot. */
type TeacherAllowanceByClassTaxBucketRow = {
  classId: string;
  className: string;
  teacherPaymentStatus: string | null;
  taxRatePercent: number | string | null;
  grossAllowance: number | string | null;
  operatingAmount: number | string | null;
  taxableBaseAmount: number | string | null;
};

type ExtraAllowanceRoleTaxBucketRow = SourcePaymentTaxBucketRow & {
  roleType: StaffRole;
};

type StaffUnpaidTotalRow = {
  staffId: string;
  totalUnpaid: number | string | null;
};

type DepositSessionRow = {
  id: string;
  classId: string;
  className: string | null;
  date: Date | string;
  teacherPaymentStatus: string | null;
  teacherAllowanceTotal: number | string | null;
};

type TeacherPaymentPreviewRow = {
  id: string;
  classId: string;
  className: string | null;
  date: Date | string;
  paymentStatus: string | null;
  grossAmount: number | string | null;
  operatingAmount: number | string | null;
  taxableBaseAmount: number | string | null;
};

type StaffPaymentSourceType =
  | 'teacher_session'
  | 'customer_care'
  | 'assistant_share'
  | 'training_manager'
  | 'lesson_output'
  | 'revenue_share'
  | 'extra_allowance'
  | 'bonus'
  | 'fixed_salary';

type StaffPaymentPreviewRecord = {
  id: string;
  role: StaffRole | null;
  sourceType: StaffPaymentSourceType;
  sourceLabel: string;
  label: string;
  secondaryLabel: string | null;
  classId?: string | null;
  date: string | null;
  currentStatus: string | null;
  grossAmount: number;
  operatingAmount: number;
  /** % vận hành hiện hành tại thời điểm thanh toán; 0 cho mọi role không phải teacher. */
  operatingRatePercent: number;
  taxRatePercent: number;
  taxAmount: number;
  netAmount: number;
};

type StaffPaymentPreviewDraftRecord = Omit<
  StaffPaymentPreviewRecord,
  'taxRatePercent' | 'taxAmount' | 'netAmount' | 'operatingRatePercent'
> & {
  taxableBaseAmount?: number;
  /** Chỉ set cho teacher_session; các nguồn khác để undefined (finalize sẽ default 0). */
  operatingRatePercent?: number;
};

type StaffDepositPaymentPreviewSessionRecord = {
  id: string;
  classId: string;
  className: string;
  date: string;
  currentStatus: string | null;
  preTaxAmount: number;
  taxRatePercent: number;
  taxAmount: number;
  netAmount: number;
};

type StaffPaymentPreviewSourceBucket = StaffPaymentPreviewSourceDto & {
  sortOrder: number;
};

type StaffPaymentPreviewSectionBucket = StaffPaymentPreviewSectionDto & {
  sortOrder: number;
  sourceBuckets: Map<string, StaffPaymentPreviewSourceBucket>;
};

type StaffPaymentSourceResult = {
  sourceType: StaffPaymentSourceType;
  sourceLabel: string;
  updatedCount: number;
};

type StaffAuditClient = Prisma.TransactionClient | PrismaService;
type StaffPaymentClient = Prisma.TransactionClient | PrismaService;

const AVATAR_STORAGE_BUCKET = 'avatars';
const AVATAR_SIGNED_URL_TTL_SECONDS = 60 * 60;

const STAFF_PAYMENT_SOURCE_ORDER: Record<StaffPaymentSourceType, number> = {
  teacher_session: 10,
  customer_care: 20,
  assistant_share: 30,
  training_manager: 35,
  lesson_output: 40,
  revenue_share: 45,
  extra_allowance: 50,
  bonus: 60,
  fixed_salary: 15,
};

function makeDepositPaymentPreviewTotals(): StaffDepositPaymentPreviewTotalsDto {
  return {
    preTaxTotal: 0,
    taxTotal: 0,
    netTotal: 0,
    itemCount: 0,
  };
}

function addDepositPaymentPreviewTotals(
  totals: StaffDepositPaymentPreviewTotalsDto,
  record: Pick<
    StaffDepositPaymentPreviewSessionRecord,
    'preTaxAmount' | 'taxAmount' | 'netAmount'
  >,
) {
  totals.preTaxTotal += record.preTaxAmount;
  totals.taxTotal += record.taxAmount;
  totals.netTotal += record.netAmount;
  totals.itemCount += 1;
}

function makePaymentPreviewTotals(): StaffPaymentPreviewTotalsDto {
  return {
    grossTotal: 0,
    operatingTotal: 0,
    taxTotal: 0,
    netTotal: 0,
    itemCount: 0,
  };
}

function addPaymentPreviewRecordTotals(
  totals: StaffPaymentPreviewTotalsDto,
  record: StaffPaymentPreviewRecord,
) {
  totals.grossTotal += record.grossAmount;
  totals.operatingTotal += record.operatingAmount;
  totals.taxTotal += record.taxAmount;
  totals.netTotal += record.netAmount;
  totals.itemCount += 1;
}

function toIsoDateString(value: Date | string | null | undefined) {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toISOString();
}

function calculateTaxAmount(grossAmount: number, taxRatePercent: number) {
  return roundMoney((grossAmount * normalizePercent(taxRatePercent)) / 100);
}

/** Thưởng không có KH vận hành; thuế áp trên gross theo % resolved (cùng rule `resolveBonusIncomeTaxRatePercent`). */
function buildBonusIncomeSummaries(
  bonuses: {
    amount: number | string | null | undefined;
    status: string | null | undefined;
  }[],
  taxRatePercent: number,
): {
  grossTotals: StaffIncomeAmountSummaryDto;
  netTotals: StaffIncomeAmountSummaryDto;
  taxTotals: StaffIncomeAmountSummaryDto;
} {
  const grossTotals = makeAmountSummary();
  const netTotals = makeAmountSummary();
  const taxTotals = makeAmountSummary();
  const rate = normalizePercent(taxRatePercent);

  bonuses.forEach((bonus) => {
    const gross = normalizeMoneyAmount(bonus.amount);
    const taxAmount = calculateTaxAmount(gross, rate);
    const netAmount = gross - taxAmount;
    const paymentStatus =
      bonus.status === undefined || bonus.status === null
        ? null
        : String(bonus.status);

    addAmountToSummary(grossTotals, paymentStatus, gross);
    addAmountToSummary(taxTotals, paymentStatus, taxAmount);
    addAmountToSummary(netTotals, paymentStatus, netAmount);
  });

  return { grossTotals, netTotals, taxTotals };
}

function comparePaymentPreviewItems(
  left: StaffPaymentPreviewItemDto,
  right: StaffPaymentPreviewItemDto,
) {
  const leftTime = left.date ? Date.parse(left.date) : Number.NEGATIVE_INFINITY;
  const rightTime = right.date
    ? Date.parse(right.date)
    : Number.NEGATIVE_INFINITY;

  if (rightTime !== leftTime) {
    return rightTime - leftTime;
  }

  return left.label.localeCompare(right.label, 'vi');
}

@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly googleCalendarService: GoogleCalendarService,
    private readonly authIdentityCacheService: AuthIdentityCacheService,
    private readonly fixedSalarySettingsService: FixedSalarySettingsService,
  ) {}

  /**
   * Danh sách bài khảo sát đã **quá hạn** (`endDate < hôm nay`) mà lớp
   * `running` của nhân sự (gia sư) này còn thiếu báo cáo. Dùng để cảnh báo
   * kế toán trước khi thanh toán (pay-all/pay-selected/pay-deposit) — không
   * áp dụng bộ lọc dismissal của banner kế toán chi (dismissal chỉ ẩn UI
   * thông báo, không liên quan tới cảnh báo tại thời điểm thanh toán). Bỏ lớp
   * được miễn (`isSurveyRequiredFor`). Xem thêm `SurveyService.getAccountantWarnings`
   * cho logic tương tự.
   */
  private async getOverdueSurveyWarningsForPayment(
    staffId: string,
  ): Promise<StaffOverdueSurveyWarningItemDto[]> {
    const today = toDateOnly();

    const closedSurveys = await this.prisma.survey.findMany({
      where: { name: { not: null }, endDate: { lt: today } },
      select: {
        id: true,
        name: true,
        createdAt: true,
        excludedClasses: { select: { classId: true } },
      },
    });
    if (!closedSurveys.length) return [];

    const runningClasses = await this.prisma.class.findMany({
      where: {
        status: 'running',
        teachers: { some: { teacherId: staffId, ...ACTIVE_STANDING_TEACHER } },
      },
      select: {
        id: true,
        name: true,
        sessions: FIRST_SESSION_SELECT,
        teachers: {
          where: { teacherId: staffId, ...ACTIVE_STANDING_TEACHER },
          select: { createdAt: true },
        },
      },
    });
    if (!runningClasses.length) return [];

    const classIds = runningClasses.map((item) => item.id);
    const reportedRows = await this.prisma.classSurvey.findMany({
      where: {
        classId: { in: classIds },
        surveyId: { in: closedSurveys.map((survey) => survey.id) },
      },
      select: { classId: true, surveyId: true },
    });
    const reportedKeys = new Set(
      reportedRows.map((row) => `${row.classId}::${row.surveyId}`),
    );

    const warnings: StaffOverdueSurveyWarningItemDto[] = [];
    for (const survey of closedSurveys) {
      const excludedIds = new Set(
        survey.excludedClasses.map((entry) => entry.classId),
      );
      const classNames = runningClasses
        .filter((classItem) => !excludedIds.has(classItem.id))
        .filter(
          (classItem) => !reportedKeys.has(`${classItem.id}::${survey.id}`),
        )
        .filter((classItem) =>
          isSurveyRequiredFor(survey.createdAt, {
            sessions: classItem.sessions,
            teacherJoinedAt: classItem.teachers[0]?.createdAt,
          }),
        )
        .map((classItem) => classItem.name);

      if (classNames.length) {
        warnings.push({
          surveyId: survey.id,
          surveyName: survey.name ?? '',
          classNames,
        });
      }
    }

    return warnings;
  }

  /**
   * Gia sư đang trong khung **chặn khảo sát sắp hạn** còn lớp chưa nộp: kế toán chi
   * thấy cảnh báo trên màn trả trợ cấp, không chặn thao tác trả.
   */
  async getSurveyDeadlineBlockWarnings(
    staffId: string,
  ): Promise<StaffSurveyDeadlineBlockWarningItemDto[]> {
    const blocks = await findTeacherSurveyDeadlineBlocks(this.prisma, staffId);
    return blocks.map((block) => ({
      ...block,
      endDate: block.endDate.toISOString().slice(0, 10),
    }));
  }

  /**
   * Cảnh báo (không chặn cứng) nếu nhân sự còn báo cáo khảo sát quá hạn khi
   * kế toán thanh toán. Nếu `confirmed` chưa được kế toán xác nhận (bấm "Vẫn
   * thanh toán" trên dialog cảnh báo ở FE), throw `400` với `code:
   * SURVEY_OVERDUE_WARNING` kèm chi tiết `warnings` để FE hiển thị dialog;
   * khi `confirmed = true`, bỏ qua và cho thanh toán tiếp tục.
   */
  private async guardOverdueSurveyReports(
    staffId: string,
    confirmed: boolean | undefined,
  ): Promise<void> {
    if (confirmed) return;

    const warnings = await this.getOverdueSurveyWarningsForPayment(staffId);
    if (!warnings.length) return;

    const detail = warnings
      .map((item) => `${item.surveyName} (${item.classNames.join(', ')})`)
      .join('; ');

    throw new BadRequestException({
      statusCode: 400,
      code: 'SURVEY_OVERDUE_WARNING',
      message: `Nhân sự còn báo cáo khảo sát quá hạn chưa hoàn thành: ${detail}. Xác nhận nếu vẫn muốn thanh toán.`,
      warnings,
    });
  }

  private invalidateStaffAuthIdentities(
    ...userIds: Array<string | null | undefined>
  ) {
    for (const userId of new Set(userIds.filter(Boolean) as string[])) {
      this.authIdentityCacheService.invalidateUser(userId);
    }
  }

  private async backfillMeetLinkForStaffAssignments(
    staffId: string,
    meetLink: string,
  ): Promise<void> {
    const classes = await this.prisma.class.findMany({
      where: {
        teachers: {
          some: {
            teacherId: staffId,
          },
        },
      },
      select: {
        id: true,
        teachers: {
          select: {
            teacherId: true,
          },
        },
        scheduleEntries: {
          where: { effectiveTo: null },
          select: { id: true, teacherId: true, meetLink: true },
        },
      },
    });

    const entryIdsToUpdate: string[] = [];
    for (const cls of classes) {
      const soleTeacherId =
        cls.teachers.length === 1 ? cls.teachers[0].teacherId : undefined;

      for (const entry of cls.scheduleEntries) {
        const isResponsibleEntry =
          entry.teacherId === staffId ||
          (!entry.teacherId && soleTeacherId === staffId);

        if (!isResponsibleEntry || entry.meetLink === meetLink) {
          continue;
        }

        entryIdsToUpdate.push(entry.id);
      }
    }

    if (entryIdsToUpdate.length > 0) {
      await this.prisma.classScheduleEntry.updateMany({
        where: { id: { in: entryIdsToUpdate } },
        data: { meetLink },
      });
    }

    await this.prisma.makeupScheduleEvent.updateMany({
      where: { teacherId: staffId },
      data: { googleMeetLink: meetLink },
    });
  }

  private async createAvatarSignedUrl(path?: string | null) {
    return createSignedStorageUrl({
      bucket: AVATAR_STORAGE_BUCKET,
      path,
      expiresIn: AVATAR_SIGNED_URL_TTL_SECONDS,
    });
  }

  private isCccdNumberUniqueConstraint(error: unknown) {
    return isUniqueConstraintOn(error, 'cccd_number');
  }

  private getStaffAuditSnapshot(db: StaffAuditClient, staffId: string) {
    return db.staffInfo.findUnique({
      where: { id: staffId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            first_name: true,
            last_name: true,
            accountHandle: true,
            province: true,
            roleType: true,
            status: true,
            emailVerified: true,
            phoneVerified: true,
            linkId: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        classTeachers: {
          select: {
            customAllowance: true,
            customAllowancePerSession: true,
            class: {
              select: {
                id: true,
                name: true,
                status: true,
              },
            },
          },
        },
      },
    });
  }

  private resolveStaffFullName(user?: StaffNameUser | null) {
    return getPreferredUserFullName(user) ?? '';
  }

  private resolveCustomerCareManagedByStaffIdForWrite(params: {
    staffId: string;
    existingManagedByStaffId: string | null;
    nextRoles: StaffRole[];
    requestedManagedByStaffId: string | null | undefined;
    hasExplicitManagedByField: boolean;
  }): string | null | undefined {
    const isDualRole =
      hasSaleCsHeadAccess(params.nextRoles) &&
      params.nextRoles.includes(StaffRole.customer_care);

    if (isDualRole) {
      return null;
    }

    if (params.hasExplicitManagedByField) {
      const managedBy = params.requestedManagedByStaffId ?? null;
      if (
        isSelfManagedCustomerCareStaff({
          staffId: params.staffId,
          customerCareManagedByStaffId: managedBy,
        })
      ) {
        throw new BadRequestException(
          'Trưởng phòng quản lí không được là chính nhân sự CSKH này.',
        );
      }
      return managedBy;
    }

    if (
      params.nextRoles.includes(StaffRole.customer_care) &&
      isSelfManagedCustomerCareStaff({
        staffId: params.staffId,
        customerCareManagedByStaffId: params.existingManagedByStaffId,
      })
    ) {
      return null;
    }

    return undefined;
  }

  private buildAssistantShareAttendanceWhere(
    staffId: string,
    extra?: Prisma.AttendanceWhereInput,
  ): Prisma.AttendanceWhereInput {
    return {
      ...extra,
      saleCsHeadStaffId: staffId,
      NOT: {
        customerCareStaffId: staffId,
      },
    };
  }

  private attachDerivedStaffFullName<
    T extends {
      user?: (StaffNameUser & Record<string, unknown>) | null;
    },
  >(staff: T) {
    const fullName = this.resolveStaffFullName(staff.user);

    return {
      ...staff,
      fullName,
      user: staff.user
        ? {
            ...staff.user,
            fullName,
          }
        : staff.user,
    };
  }

  private async attachStaffUserDisplayFields<
    T extends {
      user?: (StaffNameUserWithAvatar & Record<string, unknown>) | null;
    },
  >(staff: T) {
    const fullName = this.resolveStaffFullName(staff.user);

    if (!staff.user) {
      return {
        ...staff,
        fullName,
        user: staff.user,
      };
    }

    const { avatarPath, ...safeUser } = staff.user;
    const avatarUrl = await this.createAvatarSignedUrl(avatarPath);

    return {
      ...staff,
      fullName,
      user: {
        ...safeUser,
        fullName,
        avatarUrl,
      },
    };
  }

  private normalizeStaffUserNameInput(data: {
    first_name?: string;
    last_name?: string;
    full_name?: string;
  }) {
    if (data.full_name !== undefined) {
      const normalizedFullName = data.full_name.trim();
      if (!normalizedFullName) {
        throw new BadRequestException('Tên nhân sự không được để trống.');
      }

      return splitFullName(normalizedFullName);
    }

    const payload: {
      first_name?: string;
      last_name?: string | null;
    } = {};

    if (data.first_name !== undefined) {
      const firstName = data.first_name.trim();
      if (!firstName) {
        throw new BadRequestException('first_name không được để trống.');
      }
      payload.first_name = firstName;
    }

    if (data.last_name !== undefined) {
      const lastName = data.last_name.trim();
      payload.last_name = lastName || null;
    }

    return payload;
  }

  async searchCustomerCareStaff(query: SearchCustomerCareStaffDto) {
    const limit =
      Number.isInteger(query.limit) && (query.limit as number) >= 1
        ? Math.min(query.limit as number, 50)
        : 20;
    const nameSearchWhere = buildNameSearchWhere(query.search);

    const rows = await this.prisma.staffInfo.findMany({
      where: {
        roles: {
          hasSome: [StaffRole.customer_care],
        },
        status: StaffStatus.active,
        ...nameSearchWhere,
      },
      select: {
        id: true,
        status: true,
        roles: true,
        customerCareDefaultProfitPercent: true,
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
      take: limit,
    });

    return rows.map(({ user, customerCareDefaultProfitPercent, ...staff }) => ({
      ...staff,
      fullName: this.resolveStaffFullName(user),
      defaultProfitPercent: Number(customerCareDefaultProfitPercent ?? 0),
    }));
  }

  async searchAssistantStaff(query: SearchCustomerCareStaffDto) {
    const limit =
      Number.isInteger(query.limit) && (query.limit as number) >= 1
        ? Math.min(query.limit as number, 50)
        : 20;
    const nameSearchWhere = buildNameSearchWhere(query.search);

    const rows = await this.prisma.staffInfo.findMany({
      where: {
        roles: {
          hasSome: [SALE_CS_HEAD_ROLE],
        },
        status: StaffStatus.active,
        ...nameSearchWhere,
      },
      select: {
        id: true,
        status: true,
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
      take: limit,
    });

    return rows.map(({ user, ...staff }) => ({
      ...staff,
      fullName: this.resolveStaffFullName(user),
    }));
  }

  private getUserEligibilityForStaffAssignment(user: {
    roleType: UserRole;
    staffInfo: { id: string } | null;
  }) {
    if (user.staffInfo) {
      return {
        isEligible: false,
        ineligibleReason: 'User này đã có hồ sơ nhân sự.',
      };
    }

    if (
      user.roleType !== UserRole.guest &&
      user.roleType !== UserRole.staff &&
      user.roleType !== UserRole.student
    ) {
      return {
        isEligible: false,
        ineligibleReason:
          'Chỉ có thể gán gia sư cho user đang có role guest, staff hoặc student.',
      };
    }

    return {
      isEligible: true,
      ineligibleReason: null,
    };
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
        staffInfo: {
          select: {
            id: true,
          },
        },
      },
    });

    return users
      .map((user) => {
        const eligibility = this.getUserEligibilityForStaffAssignment(user);

        return {
          id: user.id,
          email: user.email,
          accountHandle: user.accountHandle,
          province: user.province,
          roleType: user.roleType,
          status: user.status,
          fullName: getPreferredUserFullName(user),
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

  async getStaff(
    query: PaginationQueryDto & {
      search?: string;
      status?: string;
      classId?: string;
      className?: string;
      province?: string;
      university?: string;
      highSchool?: string;
      role?: string;
    },
    /** #270: người xem — quyết định trường nhạy cảm nào được trả về. */
    viewer?: StaffSensitiveViewer,
  ) {
    const parsedPage = Number(query.page);
    const parsedLimit = Number(query.limit);
    const page =
      Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 100)
        : 20;
    const normalizedStatus = query.status?.trim();
    const trimmedClassId = query.classId?.trim();
    const trimmedClassName = query.className?.trim();
    const trimmedProvince = query.province?.trim();
    const trimmedUniversity = query.university?.trim();
    const trimmedHighSchool = query.highSchool?.trim();
    const trimmedRole = query.role?.trim();
    const statusFilter: StaffStatus | undefined =
      normalizedStatus === 'active'
        ? StaffStatus.active
        : normalizedStatus === 'inactive'
          ? StaffStatus.inactive
          : undefined;
    const roleFilter: StaffRole | undefined = Object.values(StaffRole).includes(
      trimmedRole as StaffRole,
    )
      ? (trimmedRole as StaffRole)
      : undefined;

    const where: Prisma.StaffInfoWhereInput = {
      ...buildNameSearchWhere(query.search),
      ...(trimmedUniversity
        ? {
            university: {
              contains: trimmedUniversity,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(trimmedHighSchool
        ? {
            highSchool: {
              contains: trimmedHighSchool,
              mode: 'insensitive' as const,
            },
          }
        : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(roleFilter
        ? {
            roles: {
              has: roleFilter,
            },
          }
        : {}),
      ...(trimmedClassId
        ? {
            classTeachers: {
              some: {
                ...CURRENT_TEACHING_CLASS_TEACHER_WHERE,
                classId: trimmedClassId,
              },
            },
          }
        : {}),
      ...(trimmedClassName
        ? {
            classTeachers: {
              some: {
                ...CURRENT_TEACHING_CLASS_TEACHER_WHERE,
                class: {
                  ...CURRENT_TEACHING_CLASS_TEACHER_WHERE.class,
                  name: {
                    contains: trimmedClassName,
                    mode: 'insensitive' as const,
                  },
                },
              },
            },
          }
        : {}),
      ...(trimmedProvince
        ? {
            user: {
              province: {
                contains: trimmedProvince,
                mode: 'insensitive' as const,
              },
            },
          }
        : {}),
    };

    const total = await this.prisma.staffInfo.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const data = await this.prisma.staffInfo.findMany({
      where,
      skip,
      take: limit,
      orderBy: [
        {
          status: 'asc',
        },
        {
          user: {
            first_name: 'asc',
          },
        },
        {
          user: {
            last_name: 'asc',
          },
        },
      ],
      include: {
        user: {
          select: {
            province: true,
            first_name: true,
            last_name: true,
            accountHandle: true,
            email: true,
            avatarPath: true,
          },
        },
        classTeachers: {
          where: CURRENT_TEACHING_CLASS_TEACHER_WHERE,
          select: {
            class: { select: { id: true, name: true } },
          },
        },
        _count: { select: { achievements: true } },
      },
    });
    const staffIds = data.map((staff) => staff.id);
    const unpaidTotalsByStaffId =
      await this.getUnpaidTotalsByStaffIds(staffIds);
    const policyActor = await resolveStaffPolicyActor(this.prisma, viewer);

    const rows = await Promise.all(
      data.map(async ({ _count, ...staff }) => {
        return redactStaffRecordForView(
          {
            ...(await this.attachStaffUserDisplayFields(staff)),
            achievementCount: _count.achievements,
            unpaidAmountTotal: unpaidTotalsByStaffId.get(staff.id) ?? 0,
          },
          computeStaffSensitiveView(policyActor, staff.id),
        );
      }),
    );

    return {
      data: rows,
      meta: {
        total,
        page: safePage,
        limit,
      },
    };
  }

  async getLandingTutorCount() {
    const total = await this.prisma.staffInfo.count({
      where: { roles: { has: StaffRole.teacher } },
    });
    return { total };
  }

  async getLandingProfiles(
    query: StaffLandingProfileQueryDto,
    tutorsOnly = false,
  ) {
    // Landing sync intentionally ignores status + role (all staff rows);
    // `roles` is returned so the landing site can show only tutors (`teacher`).
    const limit =
      typeof query.limit === 'number' && Number.isInteger(query.limit)
        ? Math.min(Math.max(query.limit, 1), 100)
        : 50;
    const page =
      typeof query.page === 'number' && Number.isInteger(query.page)
        ? Math.max(query.page, 1)
        : 1;
    const skip = (page - 1) * limit;
    const ids = parseCommaSeparatedIds(query.ids);

    const where: Prisma.StaffInfoWhereInput = {
      ...(tutorsOnly ? { roles: { has: StaffRole.teacher } } : {}),
      ...(ids.length > 0 ? { id: { in: ids } } : {}),
      ...buildNameSearchWhere(query.search),
    };

    const [total, rows] = await Promise.all([
      this.prisma.staffInfo.count({ where }),
      this.prisma.staffInfo.findMany({
        where,
        ...(tutorsOnly ? {} : { skip, take: limit }),
        orderBy: [
          { user: { first_name: 'asc' } },
          { user: { last_name: 'asc' } },
        ],
        select: {
          id: true,
          university: true,
          // Deprecated: chỉ còn đọc cho CMS landing; API ghi đã bỏ field này.
          specialization: true,
          status: true,
          roles: true,
          achievements: {
            // Thành tích nổi bật luôn đứng đầu (landing chỉ hiện thành tích này).
            orderBy: [
              { isHighlight: 'desc' },
              { sortOrder: 'asc' },
              { createdAt: 'asc' },
            ],
            select: {
              id: true,
              title: true,
              imageWatermarkedPath: true,
              sortOrder: true,
              isHighlight: true,
            },
          },
          user: {
            select: {
              first_name: true,
              last_name: true,
              accountHandle: true,
              email: true,
              avatarWatermarkedPath: true,
            },
          },
        },
      }),
    ]);

    const data = rows.map((staff) => ({
      id: staff.id,
      name: getPreferredUserFullName(staff.user) ?? '',
      status: staff.status,
      roles: staff.roles,
      avatarUrl: createPublicStorageUrl({
        bucket: AVATAR_PUBLIC_BUCKET,
        path: staff.user?.avatarWatermarkedPath,
      }),
      avatarPath: staff.user?.avatarWatermarkedPath ?? null,
      university: staff.university,
      specialization: staff.specialization,
      achievements: mapLandingAchievements(staff.achievements),
    }));

    return { data, total };
  }

  async searchStaffOptions(query: { search?: string; limit?: number }) {
    const limit =
      typeof query.limit === 'number'
        ? Math.min(Math.max(query.limit, 1), 50)
        : 20;

    const rows = await this.prisma.staffInfo.findMany({
      where: {
        status: StaffStatus.active,
        ...buildNameSearchWhere(query.search),
      },
      take: limit,
      orderBy: [
        { user: { first_name: 'asc' } },
        { user: { last_name: 'asc' } },
      ],
      select: {
        id: true,
        roles: true,
        status: true,
        user: {
          select: {
            first_name: true,
            last_name: true,
            accountHandle: true,
            email: true,
          },
        },
      },
    });

    return rows.map(({ user, ...staff }) => ({
      ...staff,
      fullName: this.resolveStaffFullName(user),
    }));
  }

  private buildTeacherSessionAllowanceCte(params: {
    teacherId: string;
    start?: Date;
    end?: Date;
    teacherPaymentStatuses?: string[];
    sessionIds?: string[];
  }) {
    const whereClauses: Prisma.Sql[] = [
      Prisma.sql`sessions.teacher_id = ${params.teacherId}`,
    ];
    if (params.start != null && params.end != null) {
      whereClauses.push(
        Prisma.sql`sessions.date >= ${params.start}`,
        Prisma.sql`sessions.date < ${params.end}`,
      );
    }

    const normalizedPaymentStatuses = (params.teacherPaymentStatuses ?? [])
      .map((status) => status.trim().toLowerCase())
      .filter((status) => status.length > 0);

    if (normalizedPaymentStatuses.length > 0) {
      whereClauses.push(
        Prisma.sql`LOWER(COALESCE(sessions.teacher_payment_status, '')) IN (${Prisma.join(normalizedPaymentStatuses)})`,
      );
    }

    const normalizedSessionIds = Array.from(
      new Set(
        (params.sessionIds ?? [])
          .map((sessionId) => sessionId.trim())
          .filter((sessionId) => sessionId.length > 0),
      ),
    );

    if (normalizedSessionIds.length > 0) {
      whereClauses.push(
        Prisma.sql`sessions.id IN (${Prisma.join(normalizedSessionIds)})`,
      );
    }

    return Prisma.sql`
      WITH session_attendance_allowances AS (
        SELECT
          sessions.id AS session_id,
          sessions.class_id,
          sessions.date AS session_date,
          sessions.teacher_payment_status,
          classes.name AS class_name,
          COALESCE(sessions.allowance_amount, 0) AS allowance_per_session,
          CASE
            WHEN LOWER(COALESCE(sessions.teacher_payment_status, '')) IN (${Prisma.join(
              NORMALIZED_DEPOSIT_PAYMENT_STATUSES,
            )}) THEN 0
            ELSE COALESCE(sessions.teacher_tax_deduction_rate_percent, 0)
          END AS teacher_tax_deduction_rate_percent,
          CASE
            WHEN LOWER(COALESCE(sessions.teacher_payment_status, '')) IN (${Prisma.join(
              NORMALIZED_DEPOSIT_PAYMENT_STATUSES,
            )}) THEN 0
            ELSE COALESCE(sessions.teacher_tax_rate_percent, 0)
          END AS teacher_operating_deduction_rate_percent,
          classes.max_allowance_per_session,
          classes.pricing_mode,
          classes.max_allowance_per_block,
          sessions.snapshot_block_count,
          COALESCE(sessions.coefficient, 1) AS coefficient,
          COUNT(*) FILTER (
            WHERE attendance.status IN ('present', 'excused')
          ) AS attended_student_count
        FROM attendance
        JOIN sessions ON attendance.session_id = sessions.id
        JOIN classes ON classes.id = sessions.class_id
        WHERE ${Prisma.join(whereClauses, ' AND ')}
        GROUP BY
          sessions.id,
          sessions.class_id,
          sessions.date,
          sessions.teacher_payment_status,
          classes.name,
          sessions.allowance_amount,
          sessions.teacher_tax_rate_percent,
          classes.max_allowance_per_session,
          classes.pricing_mode,
          classes.max_allowance_per_block,
          sessions.snapshot_block_count,
          sessions.coefficient
      ),
      teacher_session_gross AS (
        SELECT
          session_id,
          class_id,
          session_date,
          teacher_payment_status,
          class_name,
          teacher_tax_deduction_rate_percent,
          teacher_operating_deduction_rate_percent,
          max_allowance_per_session,
          pricing_mode,
          max_allowance_per_block,
          snapshot_block_count,
          CASE
            WHEN LOWER(COALESCE(teacher_payment_status, '')) IN (${Prisma.join(
              NORMALIZED_DEPOSIT_PAYMENT_STATUSES,
            )}) THEN
              allowance_per_session * coefficient
            ELSE
              ${SQL_TEACHER_SESSION_CAPPED_GROSS_FROM_ALLOWANCE_CTE}
          END AS teacher_gross_total
        FROM session_attendance_allowances
      ),
      teacher_session_allowances AS (
        SELECT
          session_id,
          class_id,
          session_date,
          teacher_payment_status,
          class_name,
          teacher_tax_deduction_rate_percent,
          teacher_gross_total,
          ROUND(
            (teacher_gross_total * teacher_operating_deduction_rate_percent) / 100.0,
            0
          ) AS teacher_operating_total,
          teacher_gross_total -
            ROUND(
              (teacher_gross_total * teacher_operating_deduction_rate_percent) / 100.0,
              0
            )
            AS teacher_after_operating_total
        FROM teacher_session_gross
      )
    `;
  }

  private async getTeacherAllowanceRowsByClassStatusAndTaxBucket(params: {
    teacherId: string;
    start?: Date;
    end?: Date;
    teacherPaymentStatuses?: string[];
  }): Promise<TeacherAllowanceByClassTaxBucketRow[]> {
    return this.prisma.$queryRaw<
      TeacherAllowanceByClassTaxBucketRow[]
    >(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte(params)}
      SELECT
        class_id AS "classId",
        class_name AS "className",
        teacher_payment_status AS "teacherPaymentStatus",
        teacher_tax_deduction_rate_percent AS "taxRatePercent",
        COALESCE(SUM(teacher_gross_total), 0) AS "grossAllowance",
        COALESCE(SUM(teacher_operating_total), 0) AS "operatingAmount",
        COALESCE(SUM(teacher_after_operating_total), 0) AS "taxableBaseAmount"
      FROM teacher_session_allowances
      GROUP BY
        class_id,
        class_name,
        teacher_payment_status,
        teacher_tax_deduction_rate_percent
    `);
  }

  private async getTeacherAllowanceSourceRowsByStatusAndTaxBucket(params: {
    teacherId: string;
    start: Date;
    end: Date;
    teacherPaymentStatuses?: string[];
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte(params)}
      SELECT
        teacher_payment_status AS "paymentStatus",
        teacher_tax_deduction_rate_percent AS "taxRatePercent",
        COALESCE(SUM(teacher_gross_total), 0) AS "grossAmount",
        COALESCE(SUM(teacher_operating_total), 0) AS "operatingAmount",
        COALESCE(SUM(teacher_after_operating_total), 0) AS "taxableBaseAmount"
      FROM teacher_session_allowances
      GROUP BY teacher_payment_status, teacher_tax_deduction_rate_percent
    `);
  }

  private async getDepositSessionRows(params: {
    teacherId: string;
    start: Date;
    end: Date;
  }): Promise<DepositSessionRow[]> {
    return this.prisma.$queryRaw<DepositSessionRow[]>(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte({
        teacherId: params.teacherId,
        start: params.start,
        end: params.end,
        teacherPaymentStatuses: [...DEPOSIT_PAYMENT_STATUSES],
      })}
      SELECT
        session_id AS id,
        class_id AS "classId",
        class_name AS "className",
        session_date AS date,
        teacher_payment_status AS "teacherPaymentStatus",
        COALESCE(teacher_after_operating_total, 0) AS "teacherAllowanceTotal"
      FROM teacher_session_allowances
      ORDER BY class_name ASC, session_date DESC, session_id ASC
    `);
  }

  private async getCustomerCareCommissionRowsByStatus(params: {
    staffId: string;
    start: Date;
    end: Date;
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      SELECT
        COALESCE(attendance.customer_care_payment_status::text, ${PaymentStatus.pending}) AS "paymentStatus",
        COALESCE(attendance.customer_care_tax_deduction_rate_percent, 0) AS "taxRatePercent",
        COALESCE(
          SUM(
            ROUND(
              (${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL} * COALESCE(attendance.customer_care_coef, 0))::numeric,
              0
            )
          ),
          0
        ) AS "grossAmount",
        0 AS "operatingAmount"
      FROM attendance
      INNER JOIN sessions ON sessions.id = attendance.session_id
      WHERE attendance.customer_care_staff_id = ${params.staffId}
        AND sessions.date >= ${params.start}
        AND sessions.date < ${params.end}
      GROUP BY
        attendance.customer_care_payment_status,
        attendance.customer_care_tax_deduction_rate_percent
    `);
  }

  private async getAssistantTuitionShareRowsByStatus(params: {
    assistantStaffId: string;
    start: Date;
    end: Date;
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      SELECT
        COALESCE(attendance.assistant_payment_status::text, ${PaymentStatus.pending}) AS "paymentStatus",
        COALESCE(attendance.assistant_tax_deduction_rate_percent, 0) AS "taxRatePercent",
        COALESCE(
          SUM(
            ROUND(
              (${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL} * 0.03)::numeric,
              0
            )
          ),
          0
        ) AS "grossAmount",
        0 AS "operatingAmount"
      FROM attendance
      INNER JOIN sessions ON sessions.id = attendance.session_id
      WHERE attendance.assistant_manager_staff_id = ${params.assistantStaffId}
        AND attendance.status IN ('present', 'excused')
        ${ASSISTANT_SHARE_EXCLUDE_SELF_MANAGED_SQL}
        AND sessions.date >= ${params.start}
        AND sessions.date < ${params.end}
      GROUP BY
        attendance.assistant_payment_status,
        attendance.assistant_tax_deduction_rate_percent
    `);
  }

  private async getLessonOutputRowsByPaymentStatus(params: {
    staffId: string;
    start: Date;
    end: Date;
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      SELECT
        payment_status::text AS "paymentStatus",
        COALESCE(tax_deduction_rate_percent, 0) AS "taxRatePercent",
        COALESCE(SUM(cost), 0) AS "grossAmount",
        0 AS "operatingAmount"
      FROM lesson_outputs
      WHERE staff_id = ${params.staffId}
        AND date >= ${params.start}
        AND date < ${params.end}
      GROUP BY payment_status, tax_deduction_rate_percent
    `);
  }

  private async getExtraAllowanceRowsByRoleAndStatus(params: {
    staffId: string;
    startMonthKey: string;
    endMonthKeyExclusive: string;
  }): Promise<ExtraAllowanceRoleTaxBucketRow[]> {
    const rows = await this.prisma.extraAllowance.findMany({
      where: {
        staffId: params.staffId,
        month: {
          gte: params.startMonthKey,
          lt: params.endMonthKeyExclusive,
        },
      },
      select: {
        roleType: true,
        status: true,
        amount: true,
        taxDeductionRatePercent: true,
      },
    });

    const groupedRows = new Map<string, ExtraAllowanceRoleTaxBucketRow>();

    rows.forEach((row) => {
      const taxRatePercent = normalizePercent(row.taxDeductionRatePercent);
      const key = `${row.roleType}:${row.status}:${taxRatePercent}`;
      const current = groupedRows.get(key) ?? {
        roleType: row.roleType,
        paymentStatus: row.status,
        taxRatePercent,
        grossAmount: 0,
        operatingAmount: 0,
      };

      current.grossAmount =
        normalizeMoneyAmount(current.grossAmount) +
        normalizeMoneyAmount(row.amount);
      groupedRows.set(key, current);
    });

    return Array.from(groupedRows.values());
  }

  private async getTeacherPaymentPreviewRows(
    db: StaffPaymentClient,
    params: {
      teacherId: string;
      start?: Date;
      end?: Date;
    },
  ): Promise<TeacherPaymentPreviewRow[]> {
    return db.$queryRaw<TeacherPaymentPreviewRow[]>(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte({
        teacherId: params.teacherId,
        start: params.start,
        end: params.end,
        teacherPaymentStatuses: ['unpaid'],
      })}
      SELECT
        session_id AS id,
        class_id AS "classId",
        class_name AS "className",
        session_date AS date,
        teacher_payment_status AS "paymentStatus",
        COALESCE(teacher_gross_total, 0) AS "grossAmount",
        COALESCE(teacher_operating_total, 0) AS "operatingAmount",
        COALESCE(teacher_after_operating_total, 0) AS "taxableBaseAmount"
      FROM teacher_session_allowances
      ORDER BY session_date DESC, class_name ASC, session_id ASC
    `);
  }

  private async getTeacherDepositPaymentPreviewRows(
    db: StaffPaymentClient,
    params: {
      teacherId: string;
      start: Date;
      end: Date;
      sessionIds?: string[];
    },
  ): Promise<TeacherPaymentPreviewRow[]> {
    return db.$queryRaw<TeacherPaymentPreviewRow[]>(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte({
        teacherId: params.teacherId,
        start: params.start,
        end: params.end,
        teacherPaymentStatuses: [...DEPOSIT_PAYMENT_STATUSES],
        sessionIds: params.sessionIds,
      })}
      SELECT
        session_id AS id,
        class_id AS "classId",
        class_name AS "className",
        session_date AS date,
        teacher_payment_status AS "paymentStatus",
        COALESCE(teacher_gross_total, 0) AS "grossAmount",
        COALESCE(teacher_operating_total, 0) AS "operatingAmount",
        COALESCE(teacher_after_operating_total, 0) AS "taxableBaseAmount"
      FROM teacher_session_allowances
      ORDER BY session_date DESC, class_name ASC, session_id ASC
    `);
  }

  private async getTeacherPaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      teacherId: string;
      start?: Date;
      end?: Date;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await this.getTeacherPaymentPreviewRows(db, params);

    const uniqueClassIds = [
      ...new Set(
        rows.map((r) => r.classId?.trim()).filter((id): id is string => !!id),
      ),
    ];
    const operatingRateByClassId = await this.resolveCurrentOperatingRates(
      db,
      params.teacherId,
      uniqueClassIds,
    );

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.grossAmount);
      const classId = row.classId?.trim() ?? '';
      const operatingRatePercent = operatingRateByClassId.get(classId) ?? 0;
      const operatingAmount = roundMoney(
        (grossAmount * operatingRatePercent) / 100,
      );
      const taxableBaseAmount = grossAmount - operatingAmount;

      return {
        id: row.id,
        role: StaffRole.teacher,
        sourceType: 'teacher_session',
        sourceLabel: 'Buổi dạy',
        label: row.className?.trim() || 'Lớp chưa đặt tên',
        secondaryLabel: row.classId?.trim() ? `Mã lớp: ${row.classId}` : null,
        classId: row.classId?.trim() || null,
        date: toIsoDateString(row.date),
        currentStatus: row.paymentStatus,
        grossAmount,
        operatingAmount,
        operatingRatePercent,
        taxableBaseAmount,
      };
    });
  }

  /** Toàn bộ unpaid/pending sessions cho snapshot hiện tại (cùng rule gross SQL với payment preview). */
  private async getTeacherSnapshotPaymentPreviewRows(
    db: StaffPaymentClient,
    params: {
      teacherId: string;
    },
  ): Promise<TeacherPaymentPreviewRow[]> {
    return db.$queryRaw<TeacherPaymentPreviewRow[]>(Prisma.sql`
      ${this.buildTeacherSessionAllowanceCte({
        teacherId: params.teacherId,
        teacherPaymentStatuses: [...RECENT_UNPAID_SESSION_STATUSES],
      })}
      SELECT
        session_id AS id,
        class_id AS "classId",
        class_name AS "className",
        session_date AS date,
        teacher_payment_status AS "paymentStatus",
        COALESCE(teacher_gross_total, 0) AS "grossAmount",
        COALESCE(teacher_operating_total, 0) AS "operatingAmount",
        COALESCE(teacher_after_operating_total, 0) AS "taxableBaseAmount"
      FROM teacher_session_allowances
      ORDER BY session_date DESC, class_name ASC, session_id ASC
    `);
  }

  /** Net “Chưa nhận” cho mọi buổi dạy unpaid/pending: %VH + %thuế hiện hành (giống popup thanh toán). */
  private async getTeacherSnapshotPaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      teacherId: string;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await this.getTeacherSnapshotPaymentPreviewRows(db, params);

    const uniqueClassIds = [
      ...new Set(
        rows.map((r) => r.classId?.trim()).filter((id): id is string => !!id),
      ),
    ];
    const operatingRateByClassId = await this.resolveCurrentOperatingRates(
      db,
      params.teacherId,
      uniqueClassIds,
    );

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.grossAmount);
      const classId = row.classId?.trim() ?? '';
      const operatingRatePercent = operatingRateByClassId.get(classId) ?? 0;
      const operatingAmount = roundMoney(
        (grossAmount * operatingRatePercent) / 100,
      );
      const taxableBaseAmount = grossAmount - operatingAmount;

      return {
        id: row.id,
        role: StaffRole.teacher,
        sourceType: 'teacher_session',
        sourceLabel: 'Buổi dạy',
        label: row.className?.trim() || 'Lớp chưa đặt tên',
        secondaryLabel: row.classId?.trim() ? `Mã lớp: ${row.classId}` : null,
        classId: row.classId?.trim() || null,
        date: toIsoDateString(row.date),
        currentStatus: row.paymentStatus,
        grossAmount,
        operatingAmount,
        operatingRatePercent,
        taxableBaseAmount,
      };
    });
  }

  private async getBonusAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.bonus.findMany({
      where: {
        staffId,
        status: PaymentStatus.pending,
      },
      select: {
        id: true,
        workType: true,
        month: true,
        amount: true,
        status: true,
        note: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.amount);

      return {
        id: row.id,
        role: null,
        sourceType: 'bonus',
        sourceLabel: 'Thưởng',
        label: row.workType.trim() || 'Thưởng',
        secondaryLabel: row.note?.trim() || row.month,
        date: null,
        currentStatus: row.status,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getTrainingManagerAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
    incomeRole: StaffRole,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.session.findMany({
      where: {
        trainingManagerStaffId: staffId,
        trainingManagerAllowanceAmount: { gt: 0 },
        OR: [
          { trainingManagerPaymentStatus: PaymentStatus.pending },
          { trainingManagerPaymentStatus: null },
        ],
      },
      select: {
        id: true,
        trainingManagerAllowanceAmount: true,
        trainingManagerPaymentStatus: true,
        date: true,
        class: {
          select: {
            name: true,
          },
        },
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    });

    return rows.map((row) => ({
      id: row.id,
      role: incomeRole,
      sourceType: 'training_manager',
      sourceLabel: 'Trợ cấp quản lý lớp',
      label: row.class?.name?.trim() || 'Lớp chưa đặt tên',
      secondaryLabel: 'Quản lý lớp',
      date: row.date.toISOString(),
      currentStatus: row.trainingManagerPaymentStatus ?? PaymentStatus.pending,
      grossAmount: normalizeMoneyAmount(row.trainingManagerAllowanceAmount),
      operatingAmount: 0,
    }));
  }

  private async getTrainingManagerRowsByPaymentStatus(params: {
    staffId: string;
    start: Date;
    end: Date;
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      SELECT
        COALESCE(sessions.training_manager_payment_status::text, ${PaymentStatus.pending}) AS "paymentStatus",
        COALESCE(sessions.training_manager_tax_deduction_rate_percent, 0) AS "taxRatePercent",
        COALESCE(SUM(COALESCE(sessions.training_manager_allowance_amount, 0)), 0) AS "grossAmount",
        0 AS "operatingAmount"
      FROM sessions
      WHERE sessions.training_manager_staff_id = ${params.staffId}
        AND sessions.date >= ${params.start}
        AND sessions.date < ${params.end}
        AND COALESCE(sessions.training_manager_allowance_amount, 0) > 0
      GROUP BY
        sessions.training_manager_payment_status,
        sessions.training_manager_tax_deduction_rate_percent
    `);
  }

  /**
   * Hoa hồng doanh thu Trưởng ban Chuyên môn (snapshot `lesson_plan_head_commission`) theo
   * trạng thái thanh toán, lọc theo ngày buổi học. Không khấu trừ thuế (khớp payment
   * preview: revenue_share có taxRatePercent = 0).
   */
  private async getRevenueShareRowsByPaymentStatus(params: {
    staffId: string;
    start: Date;
    end: Date;
  }): Promise<SourcePaymentTaxBucketRow[]> {
    return this.prisma.$queryRaw<SourcePaymentTaxBucketRow[]>(Prisma.sql`
      SELECT
        lesson_plan_head_commission.payment_status::text AS "paymentStatus",
        0 AS "taxRatePercent",
        COALESCE(SUM(COALESCE(lesson_plan_head_commission.amount, 0)), 0) AS "grossAmount",
        0 AS "operatingAmount"
      FROM lesson_plan_head_commission
      INNER JOIN attendance ON attendance.id = lesson_plan_head_commission.attendance_id
      INNER JOIN sessions ON sessions.id = attendance.session_id
      WHERE lesson_plan_head_commission.staff_id = ${params.staffId}
        AND sessions.date >= ${params.start}
        AND sessions.date < ${params.end}
      GROUP BY lesson_plan_head_commission.payment_status
    `);
  }

  private async getCustomerCareAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.attendance.findMany({
      where: {
        customerCareStaffId: staffId,
        OR: [
          { customerCarePaymentStatus: PaymentStatus.pending },
          { customerCarePaymentStatus: null },
        ],
      },
      select: {
        id: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        customerCareCoef: true,
        customerCarePaymentStatus: true,
        student: {
          select: {
            fullName: true,
          },
        },
        session: {
          select: {
            date: true,
            class: {
              select: {
                name: true,
              },
            },
          },
        },
      },
      orderBy: {
        session: {
          date: 'desc',
        },
      },
    });

    return rows.map((row) => {
      const grossAmount = roundMoney(
        normalizeMoneyAmount(commissionTuitionBasisVnd(row)) *
          normalizePercent(row.customerCareCoef),
      );

      return {
        id: row.id,
        role: StaffRole.customer_care,
        sourceType: 'customer_care',
        sourceLabel: 'Hoa hồng CSKH',
        label: row.student.fullName?.trim() || 'Học sinh chưa đặt tên',
        secondaryLabel: row.session.class?.name?.trim() || 'Lớp chưa đặt tên',
        date: row.session.date.toISOString(),
        currentStatus: row.customerCarePaymentStatus ?? PaymentStatus.pending,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getAssistantAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.attendance.findMany({
      where: this.buildAssistantShareAttendanceWhere(staffId, {
        status: {
          in: ['present', 'excused'],
        },
        OR: [
          { saleCsHeadPaymentStatus: PaymentStatus.pending },
          { saleCsHeadPaymentStatus: null },
        ],
      }),
      select: {
        id: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        saleCsHeadPaymentStatus: true,
        student: {
          select: {
            fullName: true,
          },
        },
        session: {
          select: {
            date: true,
            class: {
              select: {
                name: true,
              },
            },
          },
        },
      },
      orderBy: {
        session: {
          date: 'desc',
        },
      },
    });

    return rows.map((row) => {
      const grossAmount = roundMoney(
        normalizeMoneyAmount(commissionTuitionBasisVnd(row)) * 0.03,
      );

      return {
        id: row.id,
        role: SALE_CS_HEAD_ROLE,
        sourceType: 'assistant_share',
        sourceLabel: 'Hoa hồng trưởng phòng 3%',
        label: row.student.fullName?.trim() || 'Học sinh chưa đặt tên',
        secondaryLabel: row.session.class?.name?.trim() || 'Lớp chưa đặt tên',
        date: row.session.date.toISOString(),
        currentStatus: row.saleCsHeadPaymentStatus ?? PaymentStatus.pending,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getLessonOutputAllPendingPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      role: StaffRole;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.lessonOutput.findMany({
      where: {
        staffId: params.staffId,
        paymentStatus: PaymentStatus.pending,
      },
      select: {
        id: true,
        lessonName: true,
        contestUploaded: true,
        date: true,
        paymentStatus: true,
        cost: true,
      },
      orderBy: {
        date: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.cost);

      return {
        id: row.id,
        role: params.role,
        sourceType: 'lesson_output',
        sourceLabel: 'Lesson output',
        label: row.lessonName.trim() || 'Bài chưa đặt tên',
        secondaryLabel: row.contestUploaded?.trim() || null,
        date: row.date.toISOString(),
        currentStatus: row.paymentStatus,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getExtraAllowanceAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.extraAllowance.findMany({
      where: {
        staffId,
        status: PaymentStatus.pending,
      },
      select: {
        id: true,
        roleType: true,
        month: true,
        amount: true,
        status: true,
        note: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.amount);
      const roleLabel = STAFF_ROLE_LABELS[row.roleType] ?? row.roleType;

      return {
        id: row.id,
        role: row.roleType,
        sourceType: 'extra_allowance',
        sourceLabel: 'Trợ cấp thêm',
        label: row.note?.trim() || `Trợ cấp ${roleLabel}`,
        secondaryLabel: row.month,
        date: null,
        currentStatus: row.status,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private toFixedSalaryPayableRow(row: {
    id: string;
    roleType: StaffRole;
    month: string;
    status: PaymentStatus;
    note: string | null;
    grossAmount: number;
    operatingRatePercent: Prisma.Decimal | number | string;
    taxRatePercent: Prisma.Decimal | number | string;
    operatingDeductionAmount: number;
    taxDeductionAmount: number;
    netAmount: number;
  }): FixedSalaryPayableRow {
    return {
      id: row.id,
      roleType: row.roleType,
      month: row.month,
      status: row.status,
      note: row.note,
      grossAmount: normalizeMoneyAmount(row.grossAmount),
      operatingRatePercent: normalizePercent(row.operatingRatePercent),
      taxRatePercent: normalizePercent(row.taxRatePercent),
      operatingDeductionAmount: normalizeMoneyAmount(
        row.operatingDeductionAmount,
      ),
      taxDeductionAmount: normalizeMoneyAmount(row.taxDeductionAmount),
      netAmount: normalizeMoneyAmount(row.netAmount),
    };
  }

  private async getPendingFixedSalaryPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewRecord[]> {
    const rows = await db.staffFixedSalaryPayable.findMany({
      where: {
        staffId,
        status: PaymentStatus.pending,
      },
      orderBy: [{ month: 'desc' }, { roleType: 'asc' }],
    });

    return rows.map((row) => {
      const payable = this.toFixedSalaryPayableRow(row);
      const roleLabel = STAFF_ROLE_LABELS[payable.roleType] ?? payable.roleType;
      return mapFixedSalaryPayableToPreviewRecord(payable, roleLabel);
    });
  }

  private async getFixedSalaryPayableSnapshots(
    db: StaffPaymentClient,
    payableIds: string[],
  ) {
    if (payableIds.length === 0) {
      return new Map<string, unknown>();
    }

    const payables = await db.staffFixedSalaryPayable.findMany({
      where: {
        id: {
          in: payableIds,
        },
      },
    });

    return new Map(payables.map((payable) => [payable.id, payable]));
  }

  async updateStaffFixedSalaryPayable(
    staffId: string,
    payableId: string,
    data: UpdateStaffFixedSalaryPayableDto,
    auditActor?: ActionHistoryActor,
  ) {
    if (data.amount === undefined && data.note === undefined) {
      throw new BadRequestException(
        'Cần gửi số tiền hoặc ghi chú để cập nhật lương cứng.',
      );
    }
    await assertActorNotEditingOwnCompensation(this.prisma, auditActor, [
      staffId,
    ]);

    return this.prisma.$transaction(async (tx) => {
      const payable = await tx.staffFixedSalaryPayable.findFirst({
        where: {
          id: payableId,
          staffId,
        },
      });

      if (!payable) {
        throw new NotFoundException('Không tìm thấy khoản lương cứng.');
      }

      if (payable.status === PaymentStatus.paid) {
        throw new BadRequestException(
          'Khoản lương cứng đã thanh toán không thể sửa số tiền hoặc ghi chú.',
        );
      }

      const nextAmounts =
        data.amount === undefined
          ? this.toFixedSalaryPayableRow(payable)
          : recalcFixedSalaryPayableAmounts({
              grossAmount: data.amount,
              operatingRatePercent: Number(payable.operatingRatePercent),
              taxRatePercent: Number(payable.taxRatePercent),
            });

      const updated = await tx.staffFixedSalaryPayable.update({
        where: { id: payable.id },
        data: {
          grossAmount: nextAmounts.grossAmount,
          operatingDeductionAmount: nextAmounts.operatingDeductionAmount,
          taxDeductionAmount: nextAmounts.taxDeductionAmount,
          netAmount: nextAmounts.netAmount,
          ...(data.note !== undefined ? { note: data.note } : {}),
        },
      });

      if (auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'staff_fixed_salary_payable',
          entityId: payable.id,
          description: 'Cập nhật khoản lương cứng chờ thanh toán',
          beforeValue: payable,
          afterValue: updated,
        });
      }

      return this.toFixedSalaryPayableRow({
        ...updated,
        note: updated.note ?? null,
      });
    });
  }

  private async getRevenueShareAllPendingPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.lessonPlanHeadCommission.findMany({
      where: {
        staffId,
        paymentStatus: PaymentStatus.pending,
      },
      select: {
        id: true,
        amount: true,
        coefPercent: true,
        paymentStatus: true,
        attendance: {
          select: {
            session: {
              select: {
                date: true,
                class: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.amount);
      const className = row.attendance.session.class.name?.trim() || 'Lớp';

      return {
        id: row.id,
        role: StaffRole.lesson_plan_head,
        sourceType: 'revenue_share',
        sourceLabel: 'Hoa hồng doanh thu',
        label: `Hoa hồng buổi học · ${className}`,
        secondaryLabel: `${normalizePercent(row.coefPercent)}%`,
        date: row.attendance.session.date.toISOString(),
        currentStatus: row.paymentStatus,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getCustomerCarePaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      start: Date;
      end: Date;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.attendance.findMany({
      where: {
        customerCareStaffId: params.staffId,
        session: {
          date: {
            gte: params.start,
            lt: params.end,
          },
        },
        OR: [
          { customerCarePaymentStatus: PaymentStatus.pending },
          { customerCarePaymentStatus: null },
        ],
      },
      select: {
        id: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        customerCareCoef: true,
        customerCarePaymentStatus: true,
        student: {
          select: {
            fullName: true,
          },
        },
        session: {
          select: {
            date: true,
            class: {
              select: {
                name: true,
              },
            },
          },
        },
      },
      orderBy: {
        session: {
          date: 'desc',
        },
      },
    });

    return rows.map((row) => {
      const grossAmount = roundMoney(
        normalizeMoneyAmount(commissionTuitionBasisVnd(row)) *
          normalizePercent(row.customerCareCoef),
      );

      return {
        id: row.id,
        role: StaffRole.customer_care,
        sourceType: 'customer_care',
        sourceLabel: 'Hoa hồng CSKH',
        label: row.student.fullName?.trim() || 'Học sinh chưa đặt tên',
        secondaryLabel: row.session.class?.name?.trim() || 'Lớp chưa đặt tên',
        date: row.session.date.toISOString(),
        currentStatus: row.customerCarePaymentStatus ?? PaymentStatus.pending,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getAssistantSharePaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      start: Date;
      end: Date;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.attendance.findMany({
      where: this.buildAssistantShareAttendanceWhere(params.staffId, {
        status: {
          in: ['present', 'excused'],
        },
        session: {
          date: {
            gte: params.start,
            lt: params.end,
          },
        },
        OR: [
          { saleCsHeadPaymentStatus: PaymentStatus.pending },
          { saleCsHeadPaymentStatus: null },
        ],
      }),
      select: {
        id: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        saleCsHeadPaymentStatus: true,
        student: {
          select: {
            fullName: true,
          },
        },
        session: {
          select: {
            date: true,
            class: {
              select: {
                name: true,
              },
            },
          },
        },
      },
      orderBy: {
        session: {
          date: 'desc',
        },
      },
    });

    return rows.map((row) => {
      const grossAmount = roundMoney(
        normalizeMoneyAmount(commissionTuitionBasisVnd(row)) * 0.03,
      );

      return {
        id: row.id,
        role: SALE_CS_HEAD_ROLE,
        sourceType: 'assistant_share',
        sourceLabel: 'Hoa hồng trưởng phòng 3%',
        label: row.student.fullName?.trim() || 'Học sinh chưa đặt tên',
        secondaryLabel: row.session.class?.name?.trim() || 'Lớp chưa đặt tên',
        date: row.session.date.toISOString(),
        currentStatus: row.saleCsHeadPaymentStatus ?? PaymentStatus.pending,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getLessonOutputPaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      start: Date;
      end: Date;
      role: StaffRole;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.lessonOutput.findMany({
      where: {
        staffId: params.staffId,
        date: {
          gte: params.start,
          lt: params.end,
        },
        paymentStatus: PaymentStatus.pending,
      },
      select: {
        id: true,
        lessonName: true,
        contestUploaded: true,
        date: true,
        paymentStatus: true,
        cost: true,
      },
      orderBy: {
        date: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.cost);

      return {
        id: row.id,
        role: params.role,
        sourceType: 'lesson_output',
        sourceLabel: 'Lesson output',
        label: row.lessonName.trim() || 'Bài chưa đặt tên',
        secondaryLabel: row.contestUploaded?.trim() || null,
        date: row.date.toISOString(),
        currentStatus: row.paymentStatus,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getExtraAllowancePaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      monthKey: string;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.extraAllowance.findMany({
      where: {
        staffId: params.staffId,
        month: params.monthKey,
        status: PaymentStatus.pending,
      },
      select: {
        id: true,
        roleType: true,
        month: true,
        amount: true,
        status: true,
        note: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.amount);
      const roleLabel = STAFF_ROLE_LABELS[row.roleType] ?? row.roleType;

      return {
        id: row.id,
        role: row.roleType,
        sourceType: 'extra_allowance',
        sourceLabel: 'Trợ cấp thêm',
        label: row.note?.trim() || `Trợ cấp ${roleLabel}`,
        secondaryLabel: row.month,
        date: null,
        currentStatus: row.status,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async getBonusPaymentPreviewRecords(
    db: StaffPaymentClient,
    params: {
      staffId: string;
      monthKey: string;
    },
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const rows = await db.bonus.findMany({
      where: {
        staffId: params.staffId,
        month: params.monthKey,
        status: PaymentStatus.pending,
      },
      select: {
        id: true,
        workType: true,
        month: true,
        amount: true,
        status: true,
        note: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return rows.map((row) => {
      const grossAmount = normalizeMoneyAmount(row.amount);

      return {
        id: row.id,
        role: null,
        sourceType: 'bonus',
        sourceLabel: 'Thưởng',
        label: row.workType.trim() || 'Thưởng',
        secondaryLabel: row.note?.trim() || row.month,
        date: null,
        currentStatus: row.status,
        grossAmount,
        operatingAmount: 0,
      };
    });
  }

  private async resolveCurrentPaymentTaxRates(
    db: StaffPaymentClient,
    staffId: string,
    records: StaffPaymentPreviewDraftRecord[],
  ) {
    const effectiveDate = new Date();
    const uniqueRoles = Array.from(
      new Set(
        records
          .map((record) => record.role)
          .filter((role): role is StaffRole => role != null),
      ),
    );

    const taxRateEntries = await Promise.all(
      uniqueRoles.map(async (role) => {
        const ratePercent = await resolveTaxDeductionRate(db, {
          staffId,
          roleType: role,
          effectiveDate,
        });

        return [role, ratePercent] as const;
      }),
    );

    return {
      taxAsOfDate: effectiveDate.toISOString().slice(0, 10),
      taxRateByRole: new Map<StaffRole, number>(taxRateEntries),
    };
  }

  /**
   * Thuế áp cho khoản **thưởng** trong income-summary / payment preview snapshot:
   * lấy mức khấu trừ hiện hành theo role đầu tiên trong thứ tự ưu tiên nghiệp vụ
   * (trùng hướng “một nhân sự — một mức thuế thưởng” khi DB không gắn role từng dòng bonus).
   */
  private async resolveBonusIncomeTaxRatePercent(
    staffId: string,
    roles: StaffRole[],
  ): Promise<number> {
    const effectiveDate = new Date();
    const priority: StaffRole[] = [
      StaffRole.teacher,
      StaffRole.customer_care,
      StaffRole.lesson_plan_head,
      StaffRole.lesson_plan,
      SALE_CS_HEAD_ROLE,
      StaffRole.accountant_income,
      StaffRole.accountant_expense,
      StaffRole.communication,
      StaffRole.technical,
      StaffRole.training,
      StaffRole.training_head,
      StaffRole.sale,
    ];

    for (const role of priority) {
      if (roles.includes(role)) {
        return resolveTaxDeductionRate(this.prisma, {
          staffId,
          roleType: role,
          effectiveDate,
        });
      }
    }

    return 0;
  }

  private async summarizeTeacherMonthlyUnpaidAtCurrentRates(
    teacherId: string,
    rows: TeacherAllowanceByClassTaxBucketRow[],
  ): Promise<SourceBucketSummary> {
    const unpaidRows = rows.filter((row) =>
      isRecentUnpaidSessionStatus(row.teacherPaymentStatus),
    );

    if (unpaidRows.length === 0) {
      return mergeSourceBucketSummaries([]);
    }

    const classIds = [
      ...new Set(
        unpaidRows
          .map((row) => row.classId?.trim())
          .filter((classId): classId is string => !!classId),
      ),
    ];
    const [operatingRateByClassId, teacherTaxRatePercent] = await Promise.all([
      this.resolveCurrentOperatingRates(this.prisma, teacherId, classIds),
      resolveTaxDeductionRate(this.prisma, {
        staffId: teacherId,
        roleType: StaffRole.teacher,
        effectiveDate: new Date(),
      }),
    ]);

    const currentRateRows: SourcePaymentTaxBucketRow[] = unpaidRows.map(
      (row) => {
        const grossAmount = normalizeMoneyAmount(row.grossAllowance);
        const classId = row.classId?.trim() ?? '';
        const operatingRatePercent = operatingRateByClassId.get(classId) ?? 0;
        const operatingAmount = roundMoney(
          (grossAmount * operatingRatePercent) / 100,
        );

        return {
          paymentStatus: row.teacherPaymentStatus,
          grossAmount,
          operatingAmount,
          taxableBaseAmount: grossAmount - operatingAmount,
          taxRatePercent: teacherTaxRatePercent,
        };
      },
    );

    return summarizeSourceBucketRows(currentRateRows);
  }

  /**
   * Resolve % vận hành hiện hành (server now) cho từng classId của giáo viên.
   * Source of truth: `class_teachers.tax_rate_percent`
   * (Prisma `operatingDeductionRatePercent`).
   */
  private async resolveCurrentOperatingRates(
    db: StaffPaymentClient,
    teacherId: string,
    classIds: string[],
  ): Promise<Map<string, number>> {
    if (classIds.length === 0) {
      return new Map();
    }
    const classTeachers = await db.classTeacher.findMany({
      where: {
        teacherId,
        classId: { in: classIds },
      },
      select: {
        classId: true,
        operatingDeductionRatePercent: true,
      },
    });

    return new Map(
      classTeachers.map((classTeacher) => [
        classTeacher.classId,
        normalizePercent(classTeacher.operatingDeductionRatePercent),
      ]),
    );
  }

  private finalizePaymentPreviewRecords(
    records: StaffPaymentPreviewDraftRecord[],
    taxRateByRole: Map<StaffRole, number>,
    bonusIncomeTaxRatePercent: number,
  ): StaffPaymentPreviewRecord[] {
    return records.map((record) => {
      const {
        taxableBaseAmount,
        operatingRatePercent: draftOpRate,
        ...baseRecord
      } = record;
      const operatingRatePercent = draftOpRate ?? 0;
      const taxRatePercent =
        record.sourceType === 'bonus'
          ? bonusIncomeTaxRatePercent
          : record.sourceType === 'revenue_share'
            ? 0
            : record.role == null
              ? 0
              : (taxRateByRole.get(record.role) ?? 0);
      const normalizedTaxableBaseAmount = normalizeMoneyAmount(
        taxableBaseAmount ?? record.grossAmount,
      );
      const taxAmount = calculateTaxAmount(
        normalizedTaxableBaseAmount,
        taxRatePercent,
      );

      return {
        ...baseRecord,
        operatingRatePercent,
        taxRatePercent,
        taxAmount,
        netAmount: record.grossAmount - record.operatingAmount - taxAmount,
      };
    });
  }

  private resolveLessonRoleForOutputs(roles: StaffRole[]) {
    if (roles.includes(StaffRole.lesson_plan_head)) {
      return StaffRole.lesson_plan_head;
    }

    if (roles.includes(StaffRole.lesson_plan)) {
      return StaffRole.lesson_plan;
    }

    return null;
  }

  private async loadAllPendingPaymentPreviewDraftRecords(
    db: StaffPaymentClient,
    staffId: string,
    roles: StaffRole[],
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const isAssistant = hasSaleCsHeadAccess(roles);
    const lessonRoleForOutputs = this.resolveLessonRoleForOutputs(roles);
    const trainingManagerIncomeRole = resolveTrainingManagerIncomeRole(roles);

    const draftRecordGroups = await Promise.all([
      this.getTeacherSnapshotPaymentPreviewRecords(db, {
        teacherId: staffId,
      }),
      this.getBonusAllPendingPreviewRecords(db, staffId),
      roles.includes(StaffRole.customer_care)
        ? this.getCustomerCareAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      lessonRoleForOutputs
        ? this.getLessonOutputAllPendingPreviewRecords(db, {
            staffId,
            role: lessonRoleForOutputs,
          })
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      isAssistant
        ? this.getAssistantAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      trainingManagerIncomeRole
        ? this.getTrainingManagerAllPendingPreviewRecords(
            db,
            staffId,
            trainingManagerIncomeRole,
          )
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      this.getExtraAllowanceAllPendingPreviewRecords(db, staffId),
      roles.includes(StaffRole.lesson_plan_head)
        ? this.getRevenueShareAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
    ]);

    return draftRecordGroups.flat();
  }

  private async loadNonTeacherNonBonusPendingPreviewDraftRecords(
    db: StaffPaymentClient,
    staffId: string,
    roles: StaffRole[],
    isAssistant: boolean,
  ): Promise<StaffPaymentPreviewDraftRecord[]> {
    const lessonRoleForOutputs = this.resolveLessonRoleForOutputs(roles);
    const trainingManagerIncomeRole = resolveTrainingManagerIncomeRole(roles);

    const draftRecordGroups = await Promise.all([
      roles.includes(StaffRole.customer_care)
        ? this.getCustomerCareAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      lessonRoleForOutputs
        ? this.getLessonOutputAllPendingPreviewRecords(db, {
            staffId,
            role: lessonRoleForOutputs,
          })
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      isAssistant
        ? this.getAssistantAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      trainingManagerIncomeRole
        ? this.getTrainingManagerAllPendingPreviewRecords(
            db,
            staffId,
            trainingManagerIncomeRole,
          )
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
      this.getExtraAllowanceAllPendingPreviewRecords(db, staffId),
      roles.includes(StaffRole.lesson_plan_head)
        ? this.getRevenueShareAllPendingPreviewRecords(db, staffId)
        : Promise.resolve<StaffPaymentPreviewDraftRecord[]>([]),
    ]);

    return draftRecordGroups.flat();
  }

  private async finalizePendingPaymentPreviewRecords(
    db: StaffPaymentClient,
    staffId: string,
    roles: StaffRole[],
    draftRecords: StaffPaymentPreviewDraftRecord[],
  ): Promise<{
    records: StaffPaymentPreviewRecord[];
    taxAsOfDate: string;
  }> {
    const taxAsOfDate = new Date().toISOString().slice(0, 10);

    if (draftRecords.length === 0) {
      return {
        records: [],
        taxAsOfDate,
      };
    }

    const { taxAsOfDate: resolvedTaxAsOfDate, taxRateByRole } =
      await this.resolveCurrentPaymentTaxRates(db, staffId, draftRecords);
    const bonusIncomeTaxRatePercent =
      await this.resolveBonusIncomeTaxRatePercent(staffId, roles);

    return {
      records: this.finalizePaymentPreviewRecords(
        draftRecords,
        taxRateByRole,
        bonusIncomeTaxRatePercent,
      ),
      taxAsOfDate: resolvedTaxAsOfDate,
    };
  }

  private async computeOtherRoleUnpaidNetByRole(
    staffId: string,
    roles: StaffRole[],
    isAssistant: boolean,
  ): Promise<Map<StaffRole, number>> {
    const db = this.prisma;
    const draftRecords =
      await this.loadNonTeacherNonBonusPendingPreviewDraftRecords(
        db,
        staffId,
        roles,
        isAssistant,
      );

    if (draftRecords.length === 0) {
      return new Map();
    }

    const finalized = await this.finalizePendingPaymentPreviewRecords(
      db,
      staffId,
      roles,
      draftRecords,
    );

    const unpaidByRole = new Map<StaffRole, number>();
    finalized.records.forEach((record) => {
      if (record.role == null) {
        return;
      }

      unpaidByRole.set(
        record.role,
        (unpaidByRole.get(record.role) ?? 0) +
          normalizeMoneyAmount(record.netAmount),
      );
    });

    return unpaidByRole;
  }

  private async loadStaffPaymentPreviewRecords(
    db: StaffPaymentClient,
    id: string,
    query: {
      month: string;
      year: string;
    },
  ) {
    const range = buildMonthRange(query.month, query.year);
    const staff = await db.staffInfo.findUnique({
      where: { id },
      select: {
        id: true,
        roles: true,
      },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const draftRecords = await this.loadAllPendingPaymentPreviewDraftRecords(
      db,
      id,
      staff.roles,
    );
    const [{ records, taxAsOfDate }, frozenFixedSalaryRecords] =
      await Promise.all([
        this.finalizePendingPaymentPreviewRecords(
          db,
          id,
          staff.roles,
          draftRecords,
        ),
        this.getPendingFixedSalaryPreviewRecords(db, id),
      ]);

    return {
      staff,
      monthKey: range.monthKey,
      taxAsOfDate,
      records: [...records, ...frozenFixedSalaryRecords],
    };
  }

  private buildStaffPaymentPreviewResponse(params: {
    staffId: string;
    monthKey: string;
    taxAsOfDate: string;
    staffRoles: StaffRole[];
    records: StaffPaymentPreviewRecord[];
  }): Omit<StaffPaymentPreviewDto, 'trialTeachingWarnings'> {
    const summary = makePaymentPreviewTotals();
    const sectionBuckets = new Map<string, StaffPaymentPreviewSectionBucket>();
    const roleOrder = new Map<string, number>();

    params.staffRoles
      .filter((role) => role !== StaffRole.admin)
      .forEach((role, index) => {
        roleOrder.set(role, index);
      });

    params.records.forEach((record) => {
      if (record.role && !roleOrder.has(record.role)) {
        roleOrder.set(record.role, roleOrder.size);
      }
    });

    params.records.forEach((record) => {
      const sectionKey = record.role ?? 'bonus';
      const sectionSortOrder =
        record.role == null
          ? 10_000
          : (roleOrder.get(record.role) ??
            9_000 + STAFF_PAYMENT_SOURCE_ORDER[record.sourceType]);
      const sectionLabel =
        record.role == null
          ? 'Thưởng'
          : (STAFF_ROLE_LABELS[record.role] ?? record.role);
      const sectionBucket = sectionBuckets.get(sectionKey) ?? {
        role: record.role,
        label: sectionLabel,
        ...makePaymentPreviewTotals(),
        sources: [],
        sortOrder: sectionSortOrder,
        sourceBuckets: new Map<string, StaffPaymentPreviewSourceBucket>(),
      };

      addPaymentPreviewRecordTotals(sectionBucket, record);
      addPaymentPreviewRecordTotals(summary, record);

      const sourceBucket = sectionBucket.sourceBuckets.get(
        record.sourceType,
      ) ?? {
        sourceType: record.sourceType,
        sourceLabel: record.sourceLabel,
        ...makePaymentPreviewTotals(),
        items: [],
        sortOrder: STAFF_PAYMENT_SOURCE_ORDER[record.sourceType],
      };

      addPaymentPreviewRecordTotals(sourceBucket, record);
      sourceBucket.items.push({
        id: record.id,
        label: record.label,
        secondaryLabel: record.secondaryLabel,
        classId: record.classId ?? null,
        date: record.date,
        currentStatus: record.currentStatus,
        taxRatePercent: record.taxRatePercent,
        grossAmount: record.grossAmount,
        operatingAmount: record.operatingAmount,
        taxAmount: record.taxAmount,
        netAmount: record.netAmount,
      });

      sectionBucket.sourceBuckets.set(record.sourceType, sourceBucket);
      sectionBuckets.set(sectionKey, sectionBucket);
    });

    const sections = Array.from(sectionBuckets.values())
      .sort((left, right) => {
        if (left.sortOrder !== right.sortOrder) {
          return left.sortOrder - right.sortOrder;
        }

        return left.label.localeCompare(right.label, 'vi');
      })
      .map((section) => {
        const sources = Array.from(section.sourceBuckets.values())
          .sort((left, right) => {
            if (left.sortOrder !== right.sortOrder) {
              return left.sortOrder - right.sortOrder;
            }

            return left.sourceLabel.localeCompare(right.sourceLabel, 'vi');
          })
          .map((source) => ({
            ...source,
            items: source.items.toSorted(comparePaymentPreviewItems),
          }));

        return {
          role: section.role,
          label: section.label,
          grossTotal: section.grossTotal,
          operatingTotal: section.operatingTotal,
          taxTotal: section.taxTotal,
          netTotal: section.netTotal,
          itemCount: section.itemCount,
          sources,
        };
      });

    return {
      staffId: params.staffId,
      month: params.monthKey,
      taxAsOfDate: params.taxAsOfDate,
      summary,
      sections,
    };
  }

  private async getSessionPaymentSnapshots(
    db: StaffPaymentClient,
    sessionIds: string[],
  ) {
    if (sessionIds.length === 0) {
      return new Map<string, unknown>();
    }

    const sessions = await db.session.findMany({
      where: {
        id: {
          in: sessionIds,
        },
      },
      select: {
        id: true,
        date: true,
        teacherPaymentStatus: true,
        teacherOperatingDeductionRatePercent: true,
        teacherTaxDeductionRatePercent: true,
        class: {
          select: {
            id: true,
            name: true,
          },
        },
        teacher: {
          select: {
            id: true,
            user: {
              select: STAFF_NAME_USER_SELECT,
            },
          },
        },
      },
    });

    return new Map(
      sessions.map((session) => [
        session.id,
        {
          ...session,
          teacher: session.teacher
            ? {
                ...session.teacher,
                fullName: this.resolveStaffFullName(session.teacher.user),
              }
            : session.teacher,
        },
      ]),
    );
  }

  private async getBonusSnapshots(db: StaffPaymentClient, bonusIds: string[]) {
    if (bonusIds.length === 0) {
      return new Map<string, unknown>();
    }

    const bonuses = await db.bonus.findMany({
      where: {
        id: {
          in: bonusIds,
        },
      },
      include: {
        staff: true,
      },
    });

    return new Map(bonuses.map((bonus) => [bonus.id, bonus]));
  }

  private async getRevenueShareSnapshots(
    db: StaffPaymentClient,
    revenueShareIds: string[],
  ) {
    if (revenueShareIds.length === 0) {
      return new Map<string, unknown>();
    }

    const commissions = await db.lessonPlanHeadCommission.findMany({
      where: {
        id: {
          in: revenueShareIds,
        },
      },
    });

    return new Map(
      commissions.map((commission) => [commission.id, commission]),
    );
  }

  private async getExtraAllowanceSnapshots(
    db: StaffPaymentClient,
    allowanceIds: string[],
  ) {
    if (allowanceIds.length === 0) {
      return new Map<string, unknown>();
    }

    const allowances = await db.extraAllowance.findMany({
      where: {
        id: {
          in: allowanceIds,
        },
      },
      include: {
        staff: {
          select: {
            id: true,
            roles: true,
            status: true,
            user: {
              select: STAFF_NAME_USER_SELECT,
            },
          },
        },
      },
    });

    return new Map(
      allowances.map((allowance) => [
        allowance.id,
        {
          ...allowance,
          staff: allowance.staff
            ? {
                ...allowance.staff,
                fullName: this.resolveStaffFullName(allowance.staff.user),
              }
            : allowance.staff,
        },
      ]),
    );
  }

  private async getLessonOutputSnapshots(
    db: StaffPaymentClient,
    outputIds: string[],
  ) {
    if (outputIds.length === 0) {
      return new Map<string, unknown>();
    }

    const outputs = await db.lessonOutput.findMany({
      where: {
        id: {
          in: outputIds,
        },
      },
      select: {
        id: true,
        lessonName: true,
        date: true,
        contestUploaded: true,
        cost: true,
        paymentStatus: true,
        taxDeductionRatePercent: true,
        staff: {
          select: {
            id: true,
            user: {
              select: STAFF_NAME_USER_SELECT,
            },
          },
        },
      },
    });

    return new Map(
      outputs.map((output) => [
        output.id,
        {
          ...output,
          staff: output.staff
            ? {
                ...output.staff,
                fullName: this.resolveStaffFullName(output.staff.user),
              }
            : output.staff,
        },
      ]),
    );
  }

  private async getAttendancePaymentSnapshots(
    db: StaffPaymentClient,
    attendanceIds: string[],
  ) {
    if (attendanceIds.length === 0) {
      return new Map<string, unknown>();
    }

    const attendances = await db.attendance.findMany({
      where: {
        id: {
          in: attendanceIds,
        },
      },
      select: {
        id: true,
        status: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        customerCareCoef: true,
        customerCarePaymentStatus: true,
        customerCareTaxDeductionRatePercent: true,
        saleCsHeadPaymentStatus: true,
        saleCsHeadTaxDeductionRatePercent: true,
        student: {
          select: {
            id: true,
            fullName: true,
          },
        },
        session: {
          select: {
            id: true,
            date: true,
            class: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    return new Map(
      attendances.map((attendance) => [attendance.id, attendance]),
    );
  }

  async getPaymentPreview(
    id: string,
    query: {
      month: string;
      year: string;
    },
  ): Promise<StaffPaymentPreviewDto> {
    const { staff, monthKey, taxAsOfDate, records } =
      await this.loadStaffPaymentPreviewRecords(this.prisma, id, query);

    const trialTeachingWarnings = await loadTrialTeachingWarnings(
      this.prisma,
      id,
      records
        .filter((record) => record.sourceType === 'teacher_session')
        .map((record) => ({
          classId: record.classId ?? '',
          className: record.label,
        })),
    );

    return {
      ...this.buildStaffPaymentPreviewResponse({
        staffId: id,
        monthKey,
        taxAsOfDate,
        staffRoles: staff.roles,
        records,
      }),
      trialTeachingWarnings,
    };
  }

  /**
   * Bỏ qua Cảnh báo chưa dạy thử của gia sư ở một lớp — dùng chung cho mọi người xem, không
   * hoàn tác trên UI. Kế toán chi không bỏ qua cảnh báo của chính mình (#265).
   */
  async dismissTrialTeachingWarning(
    staffId: string,
    classId: string,
    actor: { userId: string; roleType?: string | null },
  ): Promise<{ staffId: string; classId: string; dismissedAt: string }> {
    await assertActorNotEditingOwnCompensation(this.prisma, actor, [staffId]);

    const [staff, cls] = await Promise.all([
      this.prisma.staffInfo.findUnique({
        where: { id: staffId },
        select: { id: true },
      }),
      this.prisma.class.findUnique({
        where: { id: classId },
        select: { id: true },
      }),
    ]);
    if (!staff) throw new NotFoundException('Staff not found');
    if (!cls) throw new NotFoundException('Không tìm thấy lớp.');

    const row = await this.prisma.trialTeachingWarningDismissal.upsert({
      where: { staffId_classId: { staffId, classId } },
      create: { staffId, classId, dismissedByUserId: actor.userId },
      update: {},
    });
    return {
      staffId: row.staffId,
      classId: row.classId,
      dismissedAt: row.dismissedAt.toISOString(),
    };
  }

  private buildDepositPaymentPreviewResponse(params: {
    staffId: string;
    year: string;
    taxAsOfDate: string;
    records: StaffDepositPaymentPreviewSessionRecord[];
  }): StaffDepositPaymentPreviewDto {
    const summary = makeDepositPaymentPreviewTotals();
    const classBuckets = new Map<string, StaffDepositPaymentPreviewClassDto>();

    params.records.forEach((record) => {
      addDepositPaymentPreviewTotals(summary, record);

      const classBucket = classBuckets.get(record.classId) ?? {
        classId: record.classId,
        className: record.className,
        ...makeDepositPaymentPreviewTotals(),
        sessions: [],
      };

      addDepositPaymentPreviewTotals(classBucket, record);
      classBucket.sessions.push({
        id: record.id,
        date: record.date,
        currentStatus: record.currentStatus,
        preTaxAmount: record.preTaxAmount,
        taxRatePercent: record.taxRatePercent,
        taxAmount: record.taxAmount,
        netAmount: record.netAmount,
      } satisfies StaffDepositPaymentPreviewSessionDto);

      classBuckets.set(record.classId, classBucket);
    });

    const classes = Array.from(classBuckets.values())
      .sort((left, right) =>
        left.className.localeCompare(right.className, 'vi'),
      )
      .map((bucket) => ({
        ...bucket,
        sessions: bucket.sessions.toSorted((left, right) => {
          const leftTime = Date.parse(left.date);
          const rightTime = Date.parse(right.date);

          if (rightTime !== leftTime) {
            return rightTime - leftTime;
          }

          return left.id.localeCompare(right.id, 'vi');
        }),
      }));

    return {
      staffId: params.staffId,
      year: params.year,
      taxAsOfDate: params.taxAsOfDate,
      summary,
      classes,
    };
  }

  async getDepositPaymentPreview(
    id: string,
    query: {
      year: string;
    },
  ): Promise<StaffDepositPaymentPreviewDto> {
    const range = buildYearRange(query.year);
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id },
      select: {
        id: true,
      },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const rows = await this.getTeacherDepositPaymentPreviewRows(this.prisma, {
      teacherId: id,
      start: range.start,
      end: range.end,
    });

    const effectiveDate = new Date();
    const taxRatePercent = 0;

    const records = rows.map((row) => {
      const preTaxAmount = normalizeMoneyAmount(row.taxableBaseAmount);
      const taxAmount = calculateTaxAmount(preTaxAmount, taxRatePercent);

      return {
        id: row.id,
        classId: row.classId?.trim() || row.id,
        className: row.className?.trim() || 'Lớp chưa đặt tên',
        date: toIsoDateString(row.date) ?? '',
        currentStatus: row.paymentStatus,
        preTaxAmount,
        taxRatePercent,
        taxAmount,
        netAmount: preTaxAmount,
      } satisfies StaffDepositPaymentPreviewSessionRecord;
    });

    return this.buildDepositPaymentPreviewResponse({
      staffId: id,
      year: range.yearKey,
      taxAsOfDate: effectiveDate.toISOString().slice(0, 10),
      records,
    });
  }

  async payDepositSessions(
    id: string,
    data: {
      sessionIds: string[];
      confirmOverdueSurveyReports?: boolean;
    },
    auditActor?: ActionHistoryActor,
  ): Promise<StaffPayDepositSessionsResultDto> {
    await assertActorNotEditingOwnCompensation(this.prisma, auditActor, [id]);
    await this.guardOverdueSurveyReports(id, data.confirmOverdueSurveyReports);
    return this.prisma.$transaction(async (tx) => {
      const sessionIds = Array.from(
        new Set(
          (data.sessionIds ?? [])
            .map((sessionId) => sessionId.trim())
            .filter((sessionId) => sessionId.length > 0),
        ),
      );

      if (sessionIds.length === 0) {
        throw new BadRequestException('Vui lòng chọn ít nhất một buổi cọc.');
      }

      const staff = await tx.staffInfo.findUnique({
        where: { id },
        select: {
          id: true,
        },
      });

      if (!staff) {
        throw new NotFoundException('Staff not found');
      }

      const matchingSessions = await tx.session.findMany({
        where: {
          id: {
            in: sessionIds,
          },
          teacherId: id,
        },
        select: {
          id: true,
          teacherPaymentStatus: true,
        },
      });

      if (matchingSessions.length !== sessionIds.length) {
        throw new BadRequestException(
          'Có buổi cọc không thuộc nhân sự này hoặc không còn tồn tại.',
        );
      }

      const invalidSession = matchingSessions.find(
        (session) => !isDepositPaymentStatus(session.teacherPaymentStatus),
      );

      if (invalidSession) {
        throw new BadRequestException(
          'Có buổi cọc đã đổi trạng thái. Vui lòng tải lại danh sách rồi thử lại.',
        );
      }

      const effectiveDate = new Date();
      const teacherTaxRatePercent = 0;

      const beforeSnapshots = await this.getSessionPaymentSnapshots(
        tx,
        sessionIds,
      );
      const updateResult = await tx.session.updateMany({
        where: {
          id: {
            in: sessionIds,
          },
        },
        data: {
          teacherTaxDeductionRatePercent: teacherTaxRatePercent,
          teacherOperatingDeductionRatePercent: 0,
          teacherPaymentStatus: 'paid',
        },
      });
      const updatedSessionIds = updateResult.count > 0 ? sessionIds : [];

      if (auditActor && updatedSessionIds.length > 0) {
        const afterSnapshots = await this.getSessionPaymentSnapshots(
          tx,
          updatedSessionIds,
        );

        for (const sessionId of updatedSessionIds) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'session',
            entityId: sessionId,
            description: 'Thanh toán cọc buổi dạy',
            beforeValue: beforeSnapshots.get(sessionId) ?? null,
            afterValue: afterSnapshots.get(sessionId) ?? null,
          });
        }
      }

      return {
        staffId: id,
        taxAsOfDate: effectiveDate.toISOString().slice(0, 10),
        teacherTaxRatePercent,
        requestedItemCount: sessionIds.length,
        updatedCount: updateResult.count,
        updatedSessionIds,
      };
    });
  }

  async payAllPayments(
    id: string,
    query: {
      month: string;
      year: string;
      confirmOverdueSurveyReports?: boolean;
    },
    auditActor?: ActionHistoryActor,
  ): Promise<StaffPayAllPaymentsResultDto> {
    await assertActorNotEditingOwnCompensation(this.prisma, auditActor, [id]);
    await this.guardOverdueSurveyReports(id, query.confirmOverdueSurveyReports);
    return this.prisma.$transaction(async (tx) => {
      const { monthKey, records } = await this.loadStaffPaymentPreviewRecords(
        tx,
        id,
        query,
      );

      return this.applyStaffPaymentPreviewRecords(
        tx,
        id,
        monthKey,
        records,
        records.length,
        auditActor,
        'all',
      );
    });
  }

  async paySelectedPayments(
    id: string,
    data: StaffPaySelectedPaymentsDto,
    auditActor?: ActionHistoryActor,
  ): Promise<StaffPayAllPaymentsResultDto> {
    await assertActorNotEditingOwnCompensation(this.prisma, auditActor, [id]);
    await this.guardOverdueSurveyReports(id, data.confirmOverdueSurveyReports);
    return this.prisma.$transaction(async (tx) => {
      const { monthKey, records: previewRecords } =
        await this.loadStaffPaymentPreviewRecords(tx, id, data);

      const recordMap = new Map(
        previewRecords.map((record) => [
          `${record.sourceType}:${record.id}`,
          record,
        ]),
      );
      const seenKeys = new Set<string>();
      const selectedRecords: StaffPaymentPreviewRecord[] = [];

      for (const item of data.items) {
        const key = `${item.sourceType}:${item.id}`;
        if (seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);

        const record = recordMap.get(key);
        if (!record) {
          throw new BadRequestException(
            'Có khoản không còn trong danh sách cần thanh toán. Vui lòng tải lại popup rồi thử lại.',
          );
        }

        selectedRecords.push(record);
      }

      return this.applyStaffPaymentPreviewRecords(
        tx,
        id,
        monthKey,
        selectedRecords,
        data.items.length,
        auditActor,
        'selected',
      );
    });
  }

  private async applyStaffPaymentPreviewRecords(
    tx: Prisma.TransactionClient,
    id: string,
    monthKey: string,
    records: StaffPaymentPreviewRecord[],
    requestedItemCount: number,
    auditActor: ActionHistoryActor | undefined,
    auditScope: 'all' | 'selected',
  ): Promise<StaffPayAllPaymentsResultDto> {
    const teacherSessionIds = records
      .filter((record) => record.sourceType === 'teacher_session')
      .map((record) => record.id);
    const customerCareAttendanceIds = records
      .filter((record) => record.sourceType === 'customer_care')
      .map((record) => record.id);
    const assistantAttendanceIds = records
      .filter((record) => record.sourceType === 'assistant_share')
      .map((record) => record.id);
    const trainingManagerSessionIds = records
      .filter((record) => record.sourceType === 'training_manager')
      .map((record) => record.id);
    const lessonOutputIds = records
      .filter((record) => record.sourceType === 'lesson_output')
      .map((record) => record.id);
    const extraAllowanceIds = records
      .filter((record) => record.sourceType === 'extra_allowance')
      .map((record) => record.id);
    const bonusIds = records
      .filter((record) => record.sourceType === 'bonus')
      .map((record) => record.id);
    const revenueShareIds = records
      .filter((record) => record.sourceType === 'revenue_share')
      .map((record) => record.id);
    const fixedSalaryIds = records
      .filter((record) => record.sourceType === FIXED_SALARY_PAYMENT_SOURCE)
      .map((record) => record.id);
    const teacherTaxRatePercent =
      records.find((record) => record.sourceType === 'teacher_session')
        ?.taxRatePercent ?? 0;
    const customerCareTaxRatePercent =
      records.find((record) => record.sourceType === 'customer_care')
        ?.taxRatePercent ?? 0;
    const assistantTaxRatePercent =
      records.find((record) => record.sourceType === 'assistant_share')
        ?.taxRatePercent ?? 0;
    const trainingManagerTaxRatePercent =
      records.find((record) => record.sourceType === 'training_manager')
        ?.taxRatePercent ?? 0;
    const lessonOutputTaxRatePercent =
      records.find((record) => record.sourceType === 'lesson_output')
        ?.taxRatePercent ?? 0;
    const extraAllowanceIdsByRole = records
      .filter(
        (record): record is StaffPaymentPreviewRecord & { role: StaffRole } =>
          record.sourceType === 'extra_allowance' && record.role != null,
      )
      .reduce<Map<StaffRole, { ids: string[]; taxRatePercent: number }>>(
        (grouped, record) => {
          const current = grouped.get(record.role) ?? {
            ids: [],
            taxRatePercent: record.taxRatePercent,
          };
          current.ids.push(record.id);
          grouped.set(record.role, current);
          return grouped;
        },
        new Map(),
      );

    if (records.length === 0) {
      return {
        staffId: id,
        month: monthKey,
        requestedItemCount: 0,
        updatedCount: 0,
        updatedBySource: [],
      };
    }

    const auditDescriptions = {
      teacher_session:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ khoản dạy học'
          : 'Thanh toán khoản dạy học đã chọn',
      customer_care:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ hoa hồng CSKH'
          : 'Thanh toán hoa hồng CSKH đã chọn',
      assistant_share:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ hoa hồng trưởng phòng'
          : 'Thanh toán hoa hồng trưởng phòng đã chọn',
      training_manager:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ trợ cấp quản lý lớp'
          : 'Thanh toán trợ cấp quản lý lớp đã chọn',
      lesson_output:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ lesson output'
          : 'Thanh toán lesson output đã chọn',
      extra_allowance:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ trợ cấp thêm'
          : 'Thanh toán trợ cấp thêm đã chọn',
      bonus:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ khoản thưởng'
          : 'Thanh toán khoản thưởng đã chọn',
      revenue_share:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ hoa hồng doanh thu Trưởng ban Chuyên môn'
          : 'Thanh toán hoa hồng doanh thu Trưởng ban Chuyên môn đã chọn',
      fixed_salary:
        auditScope === 'all'
          ? 'Thanh toán toàn bộ lương cứng'
          : 'Thanh toán lương cứng đã chọn',
    } as const;

    const [
      sessionBeforeSnapshots,
      customerCareBeforeSnapshots,
      assistantBeforeSnapshots,
      lessonOutputBeforeSnapshots,
      extraAllowanceBeforeSnapshots,
      bonusBeforeSnapshots,
      revenueShareBeforeSnapshots,
      fixedSalaryBeforeSnapshots,
    ] = await Promise.all([
      this.getSessionPaymentSnapshots(tx, teacherSessionIds),
      this.getAttendancePaymentSnapshots(tx, customerCareAttendanceIds),
      this.getAttendancePaymentSnapshots(tx, assistantAttendanceIds),
      this.getLessonOutputSnapshots(tx, lessonOutputIds),
      this.getExtraAllowanceSnapshots(tx, extraAllowanceIds),
      this.getBonusSnapshots(tx, bonusIds),
      this.getRevenueShareSnapshots(tx, revenueShareIds),
      this.getFixedSalaryPayableSnapshots(tx, fixedSalaryIds),
    ]);

    const sourceResults: StaffPaymentSourceResult[] = [];

    if (teacherSessionIds.length > 0) {
      // Group by operatingRatePercent (per-class; teacher tax rate is the same across all sessions)
      const teacherSessionRecords = records.filter(
        (record) => record.sourceType === 'teacher_session',
      );
      const byOperatingRate = new Map<number, string[]>();
      teacherSessionRecords.forEach((record) => {
        const rate = record.operatingRatePercent;
        const ids = byOperatingRate.get(rate) ?? [];
        ids.push(record.id);
        byOperatingRate.set(rate, ids);
      });

      let updatedSessionCount = 0;
      for (const [operatingRatePercent, ids] of byOperatingRate) {
        const result = await tx.session.updateMany({
          where: { id: { in: ids } },
          data: {
            teacherTaxDeductionRatePercent: teacherTaxRatePercent,
            teacherOperatingDeductionRatePercent: operatingRatePercent,
            teacherPaymentStatus: 'paid',
          },
        });
        updatedSessionCount += result.count;
      }
      sourceResults.push({
        sourceType: 'teacher_session',
        sourceLabel: 'Buổi dạy',
        updatedCount: updatedSessionCount,
      });
    }

    if (customerCareAttendanceIds.length > 0) {
      const updateResult = await tx.attendance.updateMany({
        where: {
          id: {
            in: customerCareAttendanceIds,
          },
        },
        data: {
          customerCareTaxDeductionRatePercent: customerCareTaxRatePercent,
          customerCarePaymentStatus: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'customer_care',
        sourceLabel: 'Hoa hồng CSKH',
        updatedCount: updateResult.count,
      });
    }

    if (assistantAttendanceIds.length > 0) {
      const updateResult = await tx.attendance.updateMany({
        where: {
          id: {
            in: assistantAttendanceIds,
          },
        },
        data: {
          saleCsHeadTaxDeductionRatePercent: assistantTaxRatePercent,
          saleCsHeadPaymentStatus: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'assistant_share',
        sourceLabel: 'Hoa hồng trưởng phòng 3%',
        updatedCount: updateResult.count,
      });
    }

    if (trainingManagerSessionIds.length > 0) {
      const updateResult = await tx.session.updateMany({
        where: {
          id: {
            in: trainingManagerSessionIds,
          },
        },
        data: {
          trainingManagerTaxDeductionRatePercent: trainingManagerTaxRatePercent,
          trainingManagerPaymentStatus: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'training_manager',
        sourceLabel: 'Trợ cấp quản lý lớp',
        updatedCount: updateResult.count,
      });
    }

    if (lessonOutputIds.length > 0) {
      const updateResult = await tx.lessonOutput.updateMany({
        where: {
          id: {
            in: lessonOutputIds,
          },
        },
        data: {
          taxDeductionRatePercent: lessonOutputTaxRatePercent,
          paymentStatus: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'lesson_output',
        sourceLabel: 'Lesson output',
        updatedCount: updateResult.count,
      });
    }

    if (extraAllowanceIds.length > 0) {
      let updatedCount = 0;

      for (const { ids, taxRatePercent } of extraAllowanceIdsByRole.values()) {
        const updateResult = await tx.extraAllowance.updateMany({
          where: {
            id: {
              in: ids,
            },
          },
          data: {
            taxDeductionRatePercent: taxRatePercent,
            status: PaymentStatus.paid,
          },
        });
        updatedCount += updateResult.count;
      }

      sourceResults.push({
        sourceType: 'extra_allowance',
        sourceLabel: 'Trợ cấp thêm',
        updatedCount,
      });
    }

    if (bonusIds.length > 0) {
      const updateResult = await tx.bonus.updateMany({
        where: {
          id: {
            in: bonusIds,
          },
        },
        data: {
          status: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'bonus',
        sourceLabel: 'Thưởng',
        updatedCount: updateResult.count,
      });
    }

    if (revenueShareIds.length > 0) {
      const updateResult = await tx.lessonPlanHeadCommission.updateMany({
        where: {
          id: {
            in: revenueShareIds,
          },
        },
        data: {
          paymentStatus: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: 'revenue_share',
        sourceLabel: 'Hoa hồng doanh thu',
        updatedCount: updateResult.count,
      });
    }

    if (fixedSalaryIds.length > 0) {
      const updateResult = await tx.staffFixedSalaryPayable.updateMany({
        where: {
          id: {
            in: fixedSalaryIds,
          },
          staffId: id,
          status: PaymentStatus.pending,
        },
        data: {
          status: PaymentStatus.paid,
        },
      });
      sourceResults.push({
        sourceType: FIXED_SALARY_PAYMENT_SOURCE,
        sourceLabel: FIXED_SALARY_SOURCE_LABEL,
        updatedCount: updateResult.count,
      });
    }

    if (auditActor) {
      const [
        sessionAfterSnapshots,
        customerCareAfterSnapshots,
        assistantAfterSnapshots,
        lessonOutputAfterSnapshots,
        extraAllowanceAfterSnapshots,
        bonusAfterSnapshots,
        revenueShareAfterSnapshots,
        fixedSalaryAfterSnapshots,
      ] = await Promise.all([
        this.getSessionPaymentSnapshots(tx, teacherSessionIds),
        this.getAttendancePaymentSnapshots(tx, customerCareAttendanceIds),
        this.getAttendancePaymentSnapshots(tx, assistantAttendanceIds),
        this.getLessonOutputSnapshots(tx, lessonOutputIds),
        this.getExtraAllowanceSnapshots(tx, extraAllowanceIds),
        this.getBonusSnapshots(tx, bonusIds),
        this.getRevenueShareSnapshots(tx, revenueShareIds),
        this.getFixedSalaryPayableSnapshots(tx, fixedSalaryIds),
      ]);

      await Promise.all([
        teacherSessionIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'session',
              description: auditDescriptions.teacher_session,
              updates: teacherSessionIds.map((sessionId) => ({
                entityId: sessionId,
                beforeValue: sessionBeforeSnapshots.get(sessionId) ?? null,
                afterValue: sessionAfterSnapshots.get(sessionId) ?? null,
              })),
            })
          : Promise.resolve(),

        customerCareAttendanceIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'attendance',
              description: auditDescriptions.customer_care,
              updates: customerCareAttendanceIds.map((attendanceId) => ({
                entityId: attendanceId,
                beforeValue:
                  customerCareBeforeSnapshots.get(attendanceId) ?? null,
                afterValue:
                  customerCareAfterSnapshots.get(attendanceId) ?? null,
              })),
            })
          : Promise.resolve(),

        assistantAttendanceIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'attendance',
              description: auditDescriptions.assistant_share,
              updates: assistantAttendanceIds.map((attendanceId) => ({
                entityId: attendanceId,
                beforeValue: assistantBeforeSnapshots.get(attendanceId) ?? null,
                afterValue: assistantAfterSnapshots.get(attendanceId) ?? null,
              })),
            })
          : Promise.resolve(),

        lessonOutputIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'lesson_output',
              description: auditDescriptions.lesson_output,
              updates: lessonOutputIds.map((outputId) => ({
                entityId: outputId,
                beforeValue: lessonOutputBeforeSnapshots.get(outputId) ?? null,
                afterValue: lessonOutputAfterSnapshots.get(outputId) ?? null,
              })),
            })
          : Promise.resolve(),

        extraAllowanceIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'extra_allowance',
              description: auditDescriptions.extra_allowance,
              updates: extraAllowanceIds.map((allowanceId) => ({
                entityId: allowanceId,
                beforeValue:
                  extraAllowanceBeforeSnapshots.get(allowanceId) ?? null,
                afterValue:
                  extraAllowanceAfterSnapshots.get(allowanceId) ?? null,
              })),
            })
          : Promise.resolve(),

        bonusIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'bonus',
              description: auditDescriptions.bonus,
              updates: bonusIds.map((bonusId) => ({
                entityId: bonusId,
                beforeValue: bonusBeforeSnapshots.get(bonusId) ?? null,
                afterValue: bonusAfterSnapshots.get(bonusId) ?? null,
              })),
            })
          : Promise.resolve(),

        revenueShareIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'lesson_plan_head_commission',
              description: auditDescriptions.revenue_share,
              updates: revenueShareIds.map((revenueShareId) => ({
                entityId: revenueShareId,
                beforeValue:
                  revenueShareBeforeSnapshots.get(revenueShareId) ?? null,
                afterValue:
                  revenueShareAfterSnapshots.get(revenueShareId) ?? null,
              })),
            })
          : Promise.resolve(),

        fixedSalaryIds.length > 0
          ? this.actionHistoryService.recordUpdates(tx, {
              actor: auditActor,
              entityType: 'staff_fixed_salary_payable',
              description: auditDescriptions.fixed_salary,
              updates: fixedSalaryIds.map((payableId) => ({
                entityId: payableId,
                beforeValue: fixedSalaryBeforeSnapshots.get(payableId) ?? null,
                afterValue: fixedSalaryAfterSnapshots.get(payableId) ?? null,
              })),
            })
          : Promise.resolve(),
      ]);
    }

    return {
      staffId: id,
      month: monthKey,
      requestedItemCount,
      updatedCount: sourceResults.reduce(
        (sum, sourceResult) => sum + sourceResult.updatedCount,
        0,
      ),
      updatedBySource: sourceResults.filter(
        (sourceResult) => sourceResult.updatedCount > 0,
      ),
    };
  }

  /**
   * Tổng net “Chưa nhận” theo snapshot nghiệp vụ: mọi khoản pending/unpaid hiện tại,
   * không giới hạn tháng hoặc cửa sổ `days`, và loại trừ cọc. % vận hành (GV theo lớp)
   * và % thuế theo role lấy **hiện hành** như popup thanh toán
   * (`resolveCurrentOperatingRates`, `resolveTaxDeductionRate`).
   */
  private async computeSnapshotUnpaidNetTotal(
    staffId: string,
    roles: StaffRole[],
    isAssistant: boolean,
  ): Promise<number> {
    const db = this.prisma;
    const [draftRecords, frozenFixedSalaryRecords] = await Promise.all([
      this.loadAllPendingPaymentPreviewDraftRecords(db, staffId, roles),
      this.getPendingFixedSalaryPreviewRecords(db, staffId),
    ]);

    let liveNetTotal = 0;
    if (draftRecords.length > 0) {
      const finalized = await this.finalizePendingPaymentPreviewRecords(
        db,
        staffId,
        roles,
        draftRecords,
      );
      liveNetTotal = finalized.records.reduce(
        (sum, record) => sum + normalizeMoneyAmount(record.netAmount),
        0,
      );
    }

    const frozenNetTotal = frozenFixedSalaryRecords.reduce(
      (sum, record) => sum + normalizeMoneyAmount(record.netAmount),
      0,
    );

    return liveNetTotal + frozenNetTotal;
  }

  private async getUnpaidTotalsByStaffIds(staffIds: string[]) {
    const normalizedStaffIds = Array.from(
      new Set(
        staffIds
          .map((staffId) => staffId.trim())
          .filter((staffId) => staffId.length > 0),
      ),
    );

    if (normalizedStaffIds.length === 0) {
      return new Map<string, number>();
    }

    const rows = await this.prisma.$queryRaw<StaffUnpaidTotalRow[]>(Prisma.sql`
      WITH target_staff AS (
        SELECT id
        FROM staff_info
        WHERE id IN (${Prisma.join(normalizedStaffIds)})
      ),
      teacher_session_rows AS (
        SELECT
          sessions.teacher_id AS staff_id,
          ${SQL_TEACHER_SESSION_CAPPED_GROSS} AS gross_amount
        FROM attendance
        INNER JOIN sessions ON attendance.session_id = sessions.id
        INNER JOIN classes ON classes.id = sessions.class_id
        INNER JOIN target_staff ON target_staff.id = sessions.teacher_id
        WHERE LOWER(COALESCE(sessions.teacher_payment_status, '')) IN (${Prisma.join(
          Array.from(RECENT_UNPAID_SESSION_STATUSES),
        )})
        GROUP BY
          sessions.teacher_id,
          sessions.id,
          sessions.allowance_amount,
          ${SQL_TEACHER_SESSION_CAP_GROUP_BY},
          sessions.coefficient
      ),
      session_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM teacher_session_rows
        GROUP BY staff_id
      ),
      bonus_unpaid AS (
        SELECT
          bonuses.staff_id AS staff_id,
          COALESCE(SUM(bonuses.amount), 0) AS amount
        FROM bonuses
        INNER JOIN target_staff ON target_staff.id = bonuses.staff_id
        WHERE bonuses.status::text = 'pending'
        GROUP BY bonuses.staff_id
      ),
      customer_care_unpaid_rows AS (
        SELECT
          attendance.customer_care_staff_id AS staff_id,
          ROUND(
            (${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL} * COALESCE(attendance.customer_care_coef, 0))::numeric,
            0
          ) AS gross_amount
        FROM attendance
        INNER JOIN target_staff ON target_staff.id = attendance.customer_care_staff_id
        WHERE COALESCE(attendance.customer_care_payment_status::text, 'pending') = 'pending'
      ),
      customer_care_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM customer_care_unpaid_rows
        GROUP BY staff_id
      ),
      lesson_output_unpaid_rows AS (
        SELECT
          lesson_outputs.staff_id AS staff_id,
          COALESCE(lesson_outputs.cost, 0) AS gross_amount
        FROM lesson_outputs
        INNER JOIN target_staff ON target_staff.id = lesson_outputs.staff_id
        WHERE lesson_outputs.payment_status::text = 'pending'
      ),
      lesson_output_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM lesson_output_unpaid_rows
        GROUP BY staff_id
      ),
      assistant_unpaid_rows AS (
        SELECT
          attendance.assistant_manager_staff_id AS staff_id,
          ROUND((${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL} * 0.03)::numeric, 0) AS gross_amount
        FROM attendance
        INNER JOIN target_staff ON target_staff.id = attendance.assistant_manager_staff_id
        WHERE attendance.status IN ('present', 'excused')
          AND COALESCE(attendance.assistant_payment_status::text, 'pending') = 'pending'
          ${ASSISTANT_SHARE_EXCLUDE_SELF_MANAGED_SQL}
      ),
      assistant_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM assistant_unpaid_rows
        GROUP BY staff_id
      ),
      extra_allowance_unpaid_rows AS (
        SELECT
          extra_allowances.staff_id AS staff_id,
          COALESCE(extra_allowances.amount, 0) AS gross_amount
        FROM extra_allowances
        INNER JOIN target_staff ON target_staff.id = extra_allowances.staff_id
        WHERE extra_allowances.status::text = 'pending'
      ),
      extra_allowance_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM extra_allowance_unpaid_rows
        GROUP BY staff_id
      ),
      training_manager_unpaid_rows AS (
        SELECT
          sessions.training_manager_staff_id AS staff_id,
          COALESCE(sessions.training_manager_allowance_amount, 0) AS gross_amount
        FROM sessions
        INNER JOIN target_staff ON target_staff.id = sessions.training_manager_staff_id
        WHERE COALESCE(sessions.training_manager_payment_status::text, 'pending') = 'pending'
          AND COALESCE(sessions.training_manager_allowance_amount, 0) > 0
      ),
      training_manager_unpaid AS (
        SELECT
          staff_id,
          COALESCE(SUM(gross_amount), 0) AS amount
        FROM training_manager_unpaid_rows
        GROUP BY staff_id
      ),
      fixed_salary_unpaid AS (
        SELECT
          staff_fixed_salary_payables.staff_id AS staff_id,
          COALESCE(SUM(staff_fixed_salary_payables.gross_amount), 0) AS amount
        FROM staff_fixed_salary_payables
        INNER JOIN target_staff ON target_staff.id = staff_fixed_salary_payables.staff_id
        WHERE staff_fixed_salary_payables.status::text = 'pending'
        GROUP BY staff_fixed_salary_payables.staff_id
      ),
      -- Hoa hồng Trưởng ban Chuyên môn: cùng điều kiện với payment preview
      -- (getRevenueShareAllPendingPreviewRecords, chỉ khi còn role lesson_plan_head).
      revenue_share_unpaid AS (
        SELECT
          lesson_plan_head_commission.staff_id AS staff_id,
          COALESCE(SUM(lesson_plan_head_commission.amount), 0) AS amount
        FROM lesson_plan_head_commission
        INNER JOIN staff_info ON staff_info.id = lesson_plan_head_commission.staff_id
        INNER JOIN target_staff ON target_staff.id = lesson_plan_head_commission.staff_id
        WHERE lesson_plan_head_commission.payment_status::text = 'pending'
          AND 'lesson_plan_head' = ANY(staff_info.roles::text[])
        GROUP BY lesson_plan_head_commission.staff_id
      ),
      all_unpaid AS (
        SELECT staff_id, amount FROM session_unpaid
        UNION ALL
        SELECT staff_id, amount FROM bonus_unpaid
        UNION ALL
        SELECT staff_id, amount FROM customer_care_unpaid
        UNION ALL
        SELECT staff_id, amount FROM lesson_output_unpaid
        UNION ALL
        SELECT staff_id, amount FROM assistant_unpaid
        UNION ALL
        SELECT staff_id, amount FROM extra_allowance_unpaid
        UNION ALL
        SELECT staff_id, amount FROM training_manager_unpaid
        UNION ALL
        SELECT staff_id, amount FROM fixed_salary_unpaid
        UNION ALL
        SELECT staff_id, amount FROM revenue_share_unpaid
      )
      SELECT
        target_staff.id AS "staffId",
        COALESCE(SUM(all_unpaid.amount), 0) AS "totalUnpaid"
      FROM target_staff
      LEFT JOIN all_unpaid ON all_unpaid.staff_id = target_staff.id
      GROUP BY target_staff.id
    `);

    return new Map(
      rows.map((row) => [row.staffId, normalizeMoneyAmount(row.totalUnpaid)]),
    );
  }

  async getIncomeSummary(
    id: string,
    query: {
      month: string;
      year: string;
      days?: number;
    },
  ): Promise<StaffIncomeSummaryDto> {
    const range = buildMonthRange(query.month, query.year);
    const recentWindow = buildRecentWindow(query.days);
    const nextMonthKey = formatMonthKey(range.end);
    const yearStartMonthKey = `${query.year}-01`;
    const yearEndMonthKeyExclusive = `${range.yearEnd.getFullYear()}-01`;

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id },
      select: {
        id: true,
        roles: true,
        classTeachers: {
          select: {
            status: true,
            class: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const isAssistant = hasSaleCsHeadAccess(staff.roles);
    const isLessonPlanHead = staff.roles.includes(StaffRole.lesson_plan_head);
    const trainingManagerIncomeRole = resolveTrainingManagerIncomeRole(
      staff.roles,
    );

    const [
      monthlySessionSummaryRows,
      sessionYearSummaryRows,
      monthlyClassTaxBucketRows,
      depositSessionRows,
      unpaidClassTaxBucketRows,
      monthlyBonuses,
      yearBonuses,
      monthlyExtraAllowanceRows,
      yearExtraAllowanceRows,
      customerCareMonthlyRows,
      customerCareYearRows,
      lessonOutputMonthlyRows,
      lessonOutputYearRows,
      assistantShareMonthlyRows,
      assistantShareYearRows,
      trainingManagerMonthlyRows,
      trainingManagerYearRows,
      revenueShareMonthlyRows,
      revenueShareYearRows,
      unpaidSnapshotTotalsByStaffId,
      bonusIncomeTaxRatePercent,
      allFixedSalaryPayables,
    ] = await Promise.all([
      this.getTeacherAllowanceSourceRowsByStatusAndTaxBucket({
        teacherId: id,
        start: range.start,
        end: range.end,
      }),
      this.getTeacherAllowanceSourceRowsByStatusAndTaxBucket({
        teacherId: id,
        start: range.yearStart,
        end: range.yearEnd,
      }),
      this.getTeacherAllowanceRowsByClassStatusAndTaxBucket({
        teacherId: id,
        start: range.start,
        end: range.end,
      }),
      this.getDepositSessionRows({
        teacherId: id,
        start: range.yearStart,
        end: range.yearEnd,
      }),
      this.getTeacherAllowanceRowsByClassStatusAndTaxBucket({
        teacherId: id,
        teacherPaymentStatuses: [...RECENT_UNPAID_SESSION_STATUSES],
      }),
      this.prisma.bonus.findMany({
        where: {
          staffId: id,
          month: range.monthKey,
        },
        select: {
          workType: true,
          amount: true,
          status: true,
        },
      }),
      this.prisma.bonus.findMany({
        where: {
          staffId: id,
          month: {
            startsWith: `${query.year}-`,
          },
        },
        select: {
          amount: true,
          status: true,
        },
      }),
      this.getExtraAllowanceRowsByRoleAndStatus({
        staffId: id,
        startMonthKey: range.monthKey,
        endMonthKeyExclusive: nextMonthKey,
      }),
      this.getExtraAllowanceRowsByRoleAndStatus({
        staffId: id,
        startMonthKey: yearStartMonthKey,
        endMonthKeyExclusive: yearEndMonthKeyExclusive,
      }),
      staff.roles.includes(StaffRole.customer_care)
        ? this.getCustomerCareCommissionRowsByStatus({
            staffId: id,
            start: range.start,
            end: range.end,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      staff.roles.includes(StaffRole.customer_care)
        ? this.getCustomerCareCommissionRowsByStatus({
            staffId: id,
            start: range.yearStart,
            end: range.yearEnd,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      staff.roles.some(
        (role) =>
          role === StaffRole.lesson_plan || role === StaffRole.lesson_plan_head,
      )
        ? this.getLessonOutputRowsByPaymentStatus({
            staffId: id,
            start: range.start,
            end: range.end,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      staff.roles.some(
        (role) =>
          role === StaffRole.lesson_plan || role === StaffRole.lesson_plan_head,
      )
        ? this.getLessonOutputRowsByPaymentStatus({
            staffId: id,
            start: range.yearStart,
            end: range.yearEnd,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      isAssistant
        ? this.getAssistantTuitionShareRowsByStatus({
            assistantStaffId: id,
            start: range.start,
            end: range.end,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      isAssistant
        ? this.getAssistantTuitionShareRowsByStatus({
            assistantStaffId: id,
            start: range.yearStart,
            end: range.yearEnd,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      trainingManagerIncomeRole
        ? this.getTrainingManagerRowsByPaymentStatus({
            staffId: id,
            start: range.start,
            end: range.end,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      trainingManagerIncomeRole
        ? this.getTrainingManagerRowsByPaymentStatus({
            staffId: id,
            start: range.yearStart,
            end: range.yearEnd,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      isLessonPlanHead
        ? this.getRevenueShareRowsByPaymentStatus({
            staffId: id,
            start: range.start,
            end: range.end,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      isLessonPlanHead
        ? this.getRevenueShareRowsByPaymentStatus({
            staffId: id,
            start: range.yearStart,
            end: range.yearEnd,
          })
        : Promise.resolve<SourcePaymentTaxBucketRow[]>([]),
      this.getUnpaidTotalsByStaffIds([id]),
      this.resolveBonusIncomeTaxRatePercent(id, staff.roles),
      this.prisma.staffFixedSalaryPayable.findMany({
        where: { staffId: id },
        orderBy: [{ month: 'desc' }, { roleType: 'asc' }],
      }),
    ]);

    const snapshotUnpaidNetTotal = await this.computeSnapshotUnpaidNetTotal(
      id,
      staff.roles,
      isAssistant,
    );

    const sessionMonthlySettledSummary = summarizeSourceBucketRows(
      monthlySessionSummaryRows.filter(
        (row) => !isRecentUnpaidSessionStatus(row.paymentStatus),
      ),
    );
    const sessionMonthlyUnpaidSummary =
      await this.summarizeTeacherMonthlyUnpaidAtCurrentRates(
        id,
        monthlyClassTaxBucketRows,
      );
    const sessionMonthlySummary = mergeSourceBucketSummaries([
      sessionMonthlySettledSummary,
      sessionMonthlyUnpaidSummary,
    ]);
    const sessionYearSummary = summarizeSourceBucketRows(
      sessionYearSummaryRows,
    );
    const extraAllowanceMonthlySummary = summarizeSourceBucketRows(
      monthlyExtraAllowanceRows,
    );
    const extraAllowanceYearSummary = summarizeSourceBucketRows(
      yearExtraAllowanceRows,
    );
    const customerCareMonthlySummary = summarizeSourceBucketRows(
      customerCareMonthlyRows,
    );
    const customerCareYearSummary =
      summarizeSourceBucketRows(customerCareYearRows);
    const lessonOutputMonthlySummary = summarizeSourceBucketRows(
      lessonOutputMonthlyRows,
    );
    const lessonOutputYearSummary =
      summarizeSourceBucketRows(lessonOutputYearRows);
    const assistantShareMonthlySummary = summarizeSourceBucketRows(
      assistantShareMonthlyRows,
    );
    const assistantShareYearSummary = summarizeSourceBucketRows(
      assistantShareYearRows,
    );
    const trainingManagerMonthlySummary = summarizeSourceBucketRows(
      trainingManagerMonthlyRows,
    );
    const trainingManagerYearSummary = summarizeSourceBucketRows(
      trainingManagerYearRows,
    );
    const revenueShareMonthlySummary = summarizeSourceBucketRows(
      revenueShareMonthlyRows,
    );
    const revenueShareYearSummary =
      summarizeSourceBucketRows(revenueShareYearRows);

    const sessionMonthlyTotals = sessionMonthlySummary.netTotals;
    const sessionMonthlyGrossTotals = sessionMonthlySummary.grossTotals;
    const sessionMonthlyTaxTotals = sessionMonthlySummary.taxTotals;
    const sessionMonthlyOperatingDeductionTotals =
      sessionMonthlySummary.operatingTotals;
    const sessionMonthlyTotalDeductionTotals =
      sessionMonthlySummary.totalDeductionTotals;

    // Chỉ seed lớp đang phân công (null/active). Row inactive = nghỉ dạy: chỉ hiện
    // khi còn trợ cấp tháng đang chọn hoặc còn Chưa nhận (seed từ session rows bên dưới).
    const currentAssignments = staff.classTeachers.filter((assignment) =>
      isActiveClassTeacherStatus(assignment.status),
    );
    const currentAssignmentClassIds = new Set(
      currentAssignments.map((assignment) => assignment.class.id),
    );
    const classSummaryById = new Map<string, StaffIncomeClassSummaryDto>();
    currentAssignments.forEach((assignment) => {
      classSummaryById.set(assignment.class.id, {
        classId: assignment.class.id,
        className: assignment.class.name,
        isCurrentTeacherAssignment: true,
        ...makeAmountSummary(),
      });
    });

    monthlyClassTaxBucketRows.forEach((row) => {
      const classId = row.classId?.trim();
      if (!classId) return;

      const current = classSummaryById.get(classId) ?? {
        classId,
        className: row.className?.trim() || 'Lớp chưa đặt tên',
        isCurrentTeacherAssignment: currentAssignmentClassIds.has(classId),
        ...makeAmountSummary(),
      };
      const grossAmount = normalizeMoneyAmount(row.grossAllowance);
      const isPaid =
        String(row.teacherPaymentStatus ?? '').toLowerCase() === 'paid';

      classSummaryById.set(classId, {
        ...current,
        total: current.total + grossAmount,
        paid: current.paid + (isPaid ? grossAmount : 0),
      });
    });

    unpaidClassTaxBucketRows.forEach((row) => {
      const classId = row.classId?.trim();
      if (!classId) return;

      const current = classSummaryById.get(classId) ?? {
        classId,
        className: row.className?.trim() || 'Lớp chưa đặt tên',
        isCurrentTeacherAssignment: currentAssignmentClassIds.has(classId),
        ...makeAmountSummary(),
      };
      const grossAmount = normalizeMoneyAmount(row.grossAllowance);

      classSummaryById.set(classId, {
        ...current,
        unpaid: current.unpaid + grossAmount,
      });
    });

    const bonusMonthBreakdown = buildBonusIncomeSummaries(
      monthlyBonuses,
      bonusIncomeTaxRatePercent,
    );
    const bonusYearBreakdown = buildBonusIncomeSummaries(
      yearBonuses,
      bonusIncomeTaxRatePercent,
    );
    const bonusMonthlyTotals = bonusMonthBreakdown.netTotals;

    const extraAllowanceMonthlyTotals = extraAllowanceMonthlySummary.netTotals;
    const extraAllowanceMonthlyGrossTotals =
      extraAllowanceMonthlySummary.grossTotals;
    const extraAllowanceMonthlyTaxTotals =
      extraAllowanceMonthlySummary.taxTotals;

    const customerCareMonthlyTotals = customerCareMonthlySummary.netTotals;
    const customerCareMonthlyGrossTotals =
      customerCareMonthlySummary.grossTotals;
    const customerCareMonthlyTaxTotals = customerCareMonthlySummary.taxTotals;

    const lessonOutputMonthlyTotals = lessonOutputMonthlySummary.netTotals;
    const lessonOutputMonthlyGrossTotals =
      lessonOutputMonthlySummary.grossTotals;
    const lessonOutputMonthlyTaxTotals = lessonOutputMonthlySummary.taxTotals;

    const assistantShareMonthlyTotals = assistantShareMonthlySummary.netTotals;
    const assistantShareMonthlyGrossTotals =
      assistantShareMonthlySummary.grossTotals;
    const assistantShareMonthlyTaxTotals =
      assistantShareMonthlySummary.taxTotals;

    const trainingManagerMonthlyTotals =
      trainingManagerMonthlySummary.netTotals;
    const trainingManagerMonthlyGrossTotals =
      trainingManagerMonthlySummary.grossTotals;
    const trainingManagerMonthlyTaxTotals =
      trainingManagerMonthlySummary.taxTotals;

    const fixedSalaryPayableRows = allFixedSalaryPayables.map((row) =>
      this.toFixedSalaryPayableRow(row),
    );
    const monthlyFixedSalaryRows = fixedSalaryPayableRows.filter(
      (row) => row.month === range.monthKey,
    );
    const yearFixedSalaryRows = fixedSalaryPayableRows.filter((row) =>
      row.month.startsWith(`${query.year}-`),
    );
    const pendingFixedSalaryRows = fixedSalaryPayableRows.filter(
      (row) => row.status === PaymentStatus.pending,
    );
    const fixedSalaryMonthlySummary = summarizeFixedSalaryPayableRows(
      monthlyFixedSalaryRows,
    );
    const fixedSalaryYearSummary =
      summarizeFixedSalaryPayableRows(yearFixedSalaryRows);
    const fixedSalaryMonthlyTotals = fixedSalaryMonthlySummary.netTotals;
    const fixedSalaryMonthlyGrossTotals = fixedSalaryMonthlySummary.grossTotals;
    const fixedSalaryMonthlyTaxTotals = fixedSalaryMonthlySummary.taxTotals;
    const fixedSalaryMonthlyOperatingTotals =
      fixedSalaryMonthlySummary.operatingTotals;

    const monthlyIncomeTotals = [
      sessionMonthlyTotals,
      bonusMonthlyTotals,
      extraAllowanceMonthlyTotals,
      customerCareMonthlyTotals,
      lessonOutputMonthlyTotals,
      assistantShareMonthlyTotals,
      trainingManagerMonthlyTotals,
      revenueShareMonthlySummary.netTotals,
      fixedSalaryMonthlyTotals,
    ].reduce(mergeAmountSummary, makeAmountSummary());
    const snapshotUnpaidTotal = unpaidSnapshotTotalsByStaffId.get(id) ?? 0;

    const monthlyGrossTotals = [
      sessionMonthlyGrossTotals,
      bonusMonthBreakdown.grossTotals,
      extraAllowanceMonthlyGrossTotals,
      customerCareMonthlyGrossTotals,
      lessonOutputMonthlyGrossTotals,
      assistantShareMonthlyGrossTotals,
      trainingManagerMonthlyGrossTotals,
      revenueShareMonthlySummary.grossTotals,
      fixedSalaryMonthlyGrossTotals,
    ].reduce(mergeAmountSummary, makeAmountSummary());

    const monthlyTaxTotals = [
      sessionMonthlyTaxTotals,
      bonusMonthBreakdown.taxTotals,
      extraAllowanceMonthlyTaxTotals,
      customerCareMonthlyTaxTotals,
      lessonOutputMonthlyTaxTotals,
      assistantShareMonthlyTaxTotals,
      trainingManagerMonthlyTaxTotals,
      revenueShareMonthlySummary.taxTotals,
      fixedSalaryMonthlyTaxTotals,
    ].reduce(mergeAmountSummary, makeAmountSummary());

    const monthlyOperatingDeductionTotals = [
      sessionMonthlyOperatingDeductionTotals,
      fixedSalaryMonthlyOperatingTotals,
    ].reduce(mergeAmountSummary, makeAmountSummary());

    const monthlyTotalDeductionTotals = [
      monthlyTaxTotals,
      monthlyOperatingDeductionTotals,
    ].reduce(mergeAmountSummary, makeAmountSummary());

    const bonusYearTotal = bonusYearBreakdown.netTotals.total;
    const bonusYearPaidTotal = bonusYearBreakdown.netTotals.paid;
    const extraAllowanceYearTotal = extraAllowanceYearSummary.netTotals.total;
    const extraAllowanceYearGrossTotal =
      extraAllowanceYearSummary.grossTotals.total;
    const extraAllowanceYearTaxTotal =
      extraAllowanceYearSummary.taxTotals.total;
    const customerCareYearTotal = customerCareYearSummary.netTotals.total;
    const customerCareYearGrossTotal =
      customerCareYearSummary.grossTotals.total;
    const customerCareYearTaxTotal = customerCareYearSummary.taxTotals.total;
    const lessonOutputYearTotal = lessonOutputYearSummary.netTotals.total;
    const lessonOutputYearGrossTotal =
      lessonOutputYearSummary.grossTotals.total;
    const lessonOutputYearTaxTotal = lessonOutputYearSummary.taxTotals.total;
    const assistantShareYearTotal = assistantShareYearSummary.netTotals.total;
    const assistantShareYearGrossTotal =
      assistantShareYearSummary.grossTotals.total;
    const assistantShareYearTaxTotal =
      assistantShareYearSummary.taxTotals.total;
    const trainingManagerYearTotal = trainingManagerYearSummary.netTotals.total;
    const trainingManagerYearGrossTotal =
      trainingManagerYearSummary.grossTotals.total;
    const trainingManagerYearTaxTotal =
      trainingManagerYearSummary.taxTotals.total;
    const sessionYearTotal = sessionYearSummary.netTotals.total;
    const sessionYearGrossTotal = sessionYearSummary.grossTotals.total;
    const sessionYearTaxTotal = sessionYearSummary.taxTotals.total;
    const yearOperatingDeductionTotal =
      sessionYearSummary.operatingTotals.total +
      fixedSalaryYearSummary.operatingTotals.total;
    const yearIncomeTotal =
      sessionYearTotal +
      bonusYearTotal +
      extraAllowanceYearTotal +
      customerCareYearTotal +
      lessonOutputYearTotal +
      assistantShareYearTotal +
      trainingManagerYearTotal +
      revenueShareYearSummary.netTotals.total +
      fixedSalaryYearSummary.netTotals.total;
    const yearGrossIncomeTotal =
      sessionYearGrossTotal +
      bonusYearBreakdown.grossTotals.total +
      extraAllowanceYearGrossTotal +
      customerCareYearGrossTotal +
      lessonOutputYearGrossTotal +
      assistantShareYearGrossTotal +
      trainingManagerYearGrossTotal +
      revenueShareYearSummary.grossTotals.total +
      fixedSalaryYearSummary.grossTotals.total;
    const yearTaxTotal =
      sessionYearTaxTotal +
      bonusYearBreakdown.taxTotals.total +
      extraAllowanceYearTaxTotal +
      customerCareYearTaxTotal +
      lessonOutputYearTaxTotal +
      assistantShareYearTaxTotal +
      trainingManagerYearTaxTotal +
      revenueShareYearSummary.taxTotals.total +
      fixedSalaryYearSummary.taxTotals.total;
    const yearTotalDeductionTotal = yearTaxTotal + yearOperatingDeductionTotal;

    const yearPaidNetTotal =
      sessionYearSummary.netTotals.paid +
      bonusYearPaidTotal +
      extraAllowanceYearSummary.netTotals.paid +
      customerCareYearSummary.netTotals.paid +
      lessonOutputYearSummary.netTotals.paid +
      assistantShareYearSummary.netTotals.paid +
      trainingManagerYearSummary.netTotals.paid +
      revenueShareYearSummary.netTotals.paid +
      fixedSalaryYearSummary.netTotals.paid;

    const totalReceivedNet = yearPaidNetTotal + snapshotUnpaidNetTotal;

    const lessonRoleForOutputs = staff.roles.includes(
      StaffRole.lesson_plan_head,
    )
      ? StaffRole.lesson_plan_head
      : staff.roles.includes(StaffRole.lesson_plan)
        ? StaffRole.lesson_plan
        : null;

    const otherRoleSummaryMap = new Map<string, StaffIncomeRoleSummaryDto>();
    staff.roles
      .filter((role) => role !== StaffRole.teacher)
      .forEach((role) => {
        otherRoleSummaryMap.set(role, {
          role,
          label: STAFF_ROLE_LABELS[role] ?? role,
          ...makeAmountSummary(),
        });
      });

    monthlyExtraAllowanceRows.forEach((row) => {
      if (!EXTRA_ALLOWANCE_BACKED_OTHER_ROLES.has(row.roleType)) {
        return;
      }

      const summary = otherRoleSummaryMap.get(row.roleType);
      if (!summary) {
        return;
      }

      addAmountToSummary(
        summary,
        row.paymentStatus,
        calculateBucketNetAmount(row),
      );
    });

    const customerCareSummary = otherRoleSummaryMap.get(
      StaffRole.customer_care,
    );
    if (customerCareSummary) {
      customerCareSummary.total += customerCareMonthlyTotals.total;
      customerCareSummary.paid += customerCareMonthlyTotals.paid;
      customerCareSummary.unpaid += customerCareMonthlyTotals.unpaid;
    }

    if (lessonRoleForOutputs) {
      const lessonSummary = otherRoleSummaryMap.get(lessonRoleForOutputs);
      if (lessonSummary) {
        lessonSummary.total += lessonOutputMonthlyTotals.total;
        lessonSummary.paid += lessonOutputMonthlyTotals.paid;
        lessonSummary.unpaid += lessonOutputMonthlyTotals.unpaid;
      }
    }

    if (isAssistant) {
      const assistantSummary = otherRoleSummaryMap.get(SALE_CS_HEAD_ROLE);
      if (assistantSummary) {
        assistantSummary.total += assistantShareMonthlyTotals.total;
        assistantSummary.paid += assistantShareMonthlyTotals.paid;
        assistantSummary.unpaid += assistantShareMonthlyTotals.unpaid;
      }
    }

    if (trainingManagerIncomeRole) {
      const trainingSummary = otherRoleSummaryMap.get(
        trainingManagerIncomeRole,
      );
      if (trainingSummary) {
        trainingSummary.total += trainingManagerMonthlyTotals.total;
        trainingSummary.paid += trainingManagerMonthlyTotals.paid;
        trainingSummary.unpaid += trainingManagerMonthlyTotals.unpaid;
      }
    }

    if (isLessonPlanHead) {
      const lessonPlanHeadSummary = otherRoleSummaryMap.get(
        StaffRole.lesson_plan_head,
      );
      if (lessonPlanHeadSummary) {
        lessonPlanHeadSummary.total +=
          revenueShareMonthlySummary.netTotals.total;
        lessonPlanHeadSummary.paid += revenueShareMonthlySummary.netTotals.paid;
      }
    }

    const otherRoleUnpaidNetByRole = await this.computeOtherRoleUnpaidNetByRole(
      id,
      staff.roles,
      isAssistant,
    );
    otherRoleSummaryMap.forEach((summary, role) => {
      summary.unpaid = otherRoleUnpaidNetByRole.get(role as StaffRole) ?? 0;
    });

    const otherRoleSummaries: StaffIncomeRoleSummaryDto[] = staff.roles
      .filter((role) => role !== StaffRole.teacher)
      .map((role) => {
        return (
          otherRoleSummaryMap.get(role) ?? {
            role,
            label: STAFF_ROLE_LABELS[role] ?? role,
            ...makeAmountSummary(),
          }
        );
      });

    const fixedSalaryUnpaidNetByRole = new Map<StaffRole, number>();
    pendingFixedSalaryRows.forEach((row) => {
      fixedSalaryUnpaidNetByRole.set(
        row.roleType,
        (fixedSalaryUnpaidNetByRole.get(row.roleType) ?? 0) + row.netAmount,
      );
    });

    const fixedSalaryRoleSummaryMap = new Map<
      StaffRole,
      StaffFixedSalaryRoleSummaryDto
    >();
    const seedFixedSalaryRoles = new Set<StaffRole>([
      ...monthlyFixedSalaryRows.map((row) => row.roleType),
      ...pendingFixedSalaryRows.map((row) => row.roleType),
    ]);
    seedFixedSalaryRoles.forEach((role) => {
      const monthlyRows = monthlyFixedSalaryRows.filter(
        (row) => row.roleType === role,
      );
      const monthly = summarizeFixedSalaryPayableRows(monthlyRows);
      fixedSalaryRoleSummaryMap.set(role, {
        role,
        label: `Lương cứng · ${STAFF_ROLE_LABELS[role] ?? role}`,
        total: monthly.netTotals.total,
        paid: monthly.netTotals.paid,
        unpaid: fixedSalaryUnpaidNetByRole.get(role) ?? 0,
        grossTotal: monthly.grossTotals.total,
        operatingDeductionTotal: monthly.operatingTotals.total,
        taxDeductionTotal: monthly.taxTotals.total,
      });
    });

    const roleOrder = staff.roles.filter((role) => role !== StaffRole.admin);
    const fixedSalaryRoleSummaries = Array.from(
      fixedSalaryRoleSummaryMap.values(),
    ).sort((left, right) => {
      const leftIndex = roleOrder.findIndex((role) => role === left.role);
      const rightIndex = roleOrder.findIndex((role) => role === right.role);
      return (
        (leftIndex === -1 ? 999 : leftIndex) -
        (rightIndex === -1 ? 999 : rightIndex)
      );
    });

    const visibleFixedSalaryPayables = fixedSalaryPayableRows.filter(
      (row) =>
        row.month === range.monthKey || row.status === PaymentStatus.pending,
    );
    const fixedSalaryPayables: StaffFixedSalaryPayableItemDto[] =
      visibleFixedSalaryPayables.map((row) => ({
        id: row.id,
        roleType: row.roleType,
        roleLabel: STAFF_ROLE_LABELS[row.roleType] ?? row.roleType,
        month: row.month,
        status: row.status,
        note: row.note,
        grossAmount: row.grossAmount,
        operatingRatePercent: row.operatingRatePercent,
        taxRatePercent: row.taxRatePercent,
        operatingDeductionAmount: row.operatingDeductionAmount,
        taxDeductionAmount: row.taxDeductionAmount,
        netAmount: row.netAmount,
      }));

    const depositByClass = new Map<string, StaffIncomeDepositClassSummaryDto>();
    depositSessionRows.forEach((row) => {
      const classId = row.classId?.trim();
      if (!classId) return;

      const amount = normalizeMoneyAmount(row.teacherAllowanceTotal);
      const current = depositByClass.get(classId) ?? {
        classId,
        className: row.className?.trim() || 'Lớp chưa đặt tên',
        total: 0,
        sessions: [],
      };

      current.total += amount;
      current.sessions.push({
        id: row.id,
        date:
          row.date instanceof Date ? row.date.toISOString() : String(row.date),
        teacherPaymentStatus: row.teacherPaymentStatus,
        teacherAllowanceTotal: amount,
      });

      depositByClass.set(classId, current);
    });

    const depositYearByClass = Array.from(depositByClass.values()).sort(
      (a, b) => a.className.localeCompare(b.className, 'vi'),
    );
    const depositYearTotal = depositYearByClass.reduce(
      (sum, item) => sum + item.total,
      0,
    );

    return {
      recentUnpaidDays: recentWindow.days,
      snapshotUnpaidTotal,
      snapshotUnpaidNetTotal,
      yearPaidNetTotal,
      incomeStatsTotalNet: monthlyIncomeTotals.total,
      totalReceivedNet,
      monthlyIncomeTotals,
      monthlyGrossTotals,
      monthlyTaxTotals,
      monthlyOperatingDeductionTotals,
      monthlyTotalDeductionTotals,
      sessionMonthlyTotals,
      sessionMonthlyGrossTotals,
      sessionMonthlyTaxTotals,
      sessionMonthlyOperatingDeductionTotals,
      sessionMonthlyTotalDeductionTotals,
      sessionYearTotal,
      yearIncomeTotal,
      yearGrossIncomeTotal,
      yearTaxTotal,
      yearOperatingDeductionTotal,
      yearTotalDeductionTotal,
      depositYearTotal,
      depositYearByClass,
      classMonthlySummaries: Array.from(classSummaryById.values()).sort(
        (a, b) => a.className.localeCompare(b.className, 'vi'),
      ),
      bonusMonthlyTotals,
      otherRoleSummaries,
      fixedSalaryRoleSummaries,
      fixedSalaryPayables,
    };
  }

  /**
   * Hồ sơ nhân sự. `viewer` vắng (luồng nội bộ / route chỉ Admin) → đủ trường;
   * có `viewer` → bỏ trường nhạy cảm theo `resolveStaffSensitiveView` (#270).
   */
  async getStaffById(id: string, viewer?: StaffSensitiveViewer) {
    const view = await resolveStaffSensitiveView(this.prisma, viewer, id);
    const tx = await this.prisma.$transaction(async (tx) => {
      const staff = await tx.staffInfo.findUnique({
        where: {
          id,
        },
        include: {
          user: {
            select: {
              // Web dùng `user.id` cho đổi tên đăng nhập + link hồ sơ liên kết.
              id: true,
              ...STAFF_NAME_USER_SELECT,
              province: true,
              phone: true,
              avatarPath: true,
            },
          },
          classTeachers: {
            select: {
              operatingDeductionRatePercent: true,
              // Quản lý lớp từng dòng: web mở ô % vận hành cho người kiêm Quản lý lớp đó.
              class: {
                select: { id: true, name: true, trainingManagerStaffId: true },
              },
            },
          },
          monthlyStats: {
            orderBy: { month: 'desc' },
            take: 1,
            select: { totalUnpaidAll: true },
          },
          customerCareManagedBy: {
            select: {
              id: true,
              user: {
                select: STAFF_NAME_USER_SELECT,
              },
            },
          },
        },
      });

      if (!staff) {
        throw new NotFoundException('Staff not found');
      }

      const classAllowance = await tx.$queryRaw`
      SELECT class_id, teacher_payment_status, SUM(teacher_after_operating_total) as total_allowance, classes.name
      from
        (SELECT
          attendance.session_id,
          sessions.class_id,
          COALESCE(sessions.allowance_amount, 0) AS allowance_amount,
          sessions.teacher_payment_status,
          ${SQL_TEACHER_SESSION_CAPPED_GROSS} -
          CASE
            WHEN LOWER(COALESCE(sessions.teacher_payment_status, '')) IN (${Prisma.join(
              NORMALIZED_DEPOSIT_PAYMENT_STATUSES,
            )}) THEN 0
            ELSE ROUND(
              (
                ${SQL_TEACHER_SESSION_CAPPED_GROSS} * COALESCE(sessions.teacher_tax_rate_percent, 0)
              ) / 100.0,
              0
            )
          END AS teacher_after_operating_total
        from attendance
        join sessions on attendance.session_id = sessions.id
        join classes on classes.id = sessions.class_id
        where sessions.teacher_id=${id}
        group by sessions.class_id, attendance.session_id, sessions.allowance_amount, sessions.teacher_payment_status, ${SQL_TEACHER_SESSION_CAP_GROUP_BY}, sessions.coefficient, sessions.teacher_tax_rate_percent) as tab
      join classes on classes.id = class_id
      group by tab.class_id, teacher_payment_status , classes.name
      `;

      const staffWithDisplayFields =
        await this.attachStaffUserDisplayFields(staff);

      const sanitizedManagedByStaffId = isSelfManagedCustomerCareStaff({
        staffId: staff.id,
        customerCareManagedByStaffId: staff.customerCareManagedByStaffId,
      })
        ? null
        : staff.customerCareManagedByStaffId;

      return {
        ...staffWithDisplayFields,
        customerCareManagedByStaffId: sanitizedManagedByStaffId,
        customerCareManagedBy:
          sanitizedManagedByStaffId && staff.customerCareManagedBy
            ? {
                id: staff.customerCareManagedBy.id,
                fullName: this.resolveStaffFullName(
                  staff.customerCareManagedBy.user,
                ),
              }
            : null,
        revenueSharePercent:
          staff.revenueSharePercent == null
            ? null
            : normalizePercent(staff.revenueSharePercent),
        customerCareDefaultProfitPercent: Number(
          staff.customerCareDefaultProfitPercent ?? 0,
        ),
        classAllowance,
      };
    });

    return redactStaffRecordForView(tx, view);
  }

  async getStaffRevenueShare(staffId: string, month: string, year: string) {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: staffId },
      select: { id: true, revenueSharePercent: true, roles: true },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const { monthKey, start, end } = buildMonthRange(month, year);

    const [row] = await this.prisma.$queryRaw<{ revenue: bigint | number }[]>(
      Prisma.sql`
        SELECT COALESCE(SUM(COALESCE(attendance.tuition_fee, 0)), 0) AS revenue
        FROM attendance
        INNER JOIN sessions ON sessions.id = attendance.session_id
        WHERE attendance.status IN ('present', 'excused')
          AND sessions.date >= ${start}
          AND sessions.date < ${end}
      `,
    );

    const revenue = Number(row?.revenue ?? 0);
    const percent =
      staff.revenueSharePercent == null
        ? 0
        : normalizePercent(staff.revenueSharePercent);

    const [commissionRow] = await this.prisma.$queryRaw<
      { amount: bigint | number }[]
    >(
      Prisma.sql`
        SELECT COALESCE(SUM(lesson_plan_head_commission.amount), 0) AS amount
        FROM lesson_plan_head_commission
        INNER JOIN attendance ON attendance.id = lesson_plan_head_commission.attendance_id
        INNER JOIN sessions ON sessions.id = attendance.session_id
        WHERE lesson_plan_head_commission.staff_id = ${staffId}
          AND sessions.date >= ${start}
          AND sessions.date < ${end}
      `,
    );

    const amount = Number(commissionRow?.amount ?? 0);

    return {
      staffId: staff.id,
      month: monthKey,
      revenueSharePercent: staff.revenueSharePercent == null ? null : percent,
      revenue,
      amount,
    };
  }

  async patchStaffClassTeacherOperatingDeduction(
    staffId: string,
    classId: string,
    dto: PatchStaffClassTeacherOperatingDeductionDto,
    actor: {
      roleType: UserRole;
      staffRoles?: StaffRole[];
      auditActor?: ActionHistoryActor;
    },
  ) {
    // Follow-up grill 13/11: Kế toán chi chỉ xem lương gia sư theo lớp — sửa
    // cần Admin / Trưởng ban Đào tạo / Quản lý lớp của lớp (hợp quyền).
    await assertCanSetClassTeacherPay(
      this.prisma,
      { userId: actor.auditActor?.userId, roleType: actor.roleType },
      classId,
    );
    await assertActorNotEditingOwnCompensation(this.prisma, actor.auditActor, [
      staffId,
    ]);

    const ratePercent = normalizePercent(dto.operating_deduction_rate_percent);

    const assignment = await this.prisma.classTeacher.findUnique({
      where: {
        classId_teacherId: {
          classId,
          teacherId: staffId,
        },
      },
      select: { id: true, operatingDeductionRatePercent: true },
    });

    if (!assignment) {
      throw new NotFoundException(
        'Không tìm thấy phân công gia sư cho lớp này.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const beforeValue = {
        staffId,
        classId,
        operatingDeductionRatePercent: normalizePercent(
          assignment.operatingDeductionRatePercent,
        ),
      };

      await tx.classTeacher.update({
        where: {
          classId_teacherId: {
            classId,
            teacherId: staffId,
          },
        },
        data: {
          operatingDeductionRatePercent: ratePercent,
        },
      });

      if (actor.auditActor) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: actor.auditActor,
          entityType: 'class_teacher',
          entityId: assignment.id,
          description: 'Cập nhật % khấu trừ vận hành gia sư-lớp',
          beforeValue,
          afterValue: {
            classId,
            staffId,
            operatingDeductionRatePercent: ratePercent,
          },
        });
      }
    });

    return this.getStaffById(staffId, actor.auditActor);
  }

  private async applyInactiveStaffOperationalSideEffects(
    tx: Prisma.TransactionClient,
    staffId: string,
  ) {
    const today = toDateOnly();
    const activeEntries = await tx.classScheduleEntry.findMany({
      where: {
        teacherId: staffId,
        effectiveTo: null,
        class: {
          teachers: {
            some: {
              teacherId: staffId,
              OR: [{ status: null }, { status: 'active' }],
            },
          },
        },
      },
      select: { id: true, googleCalendarEventId: true },
    });

    const googleCalendarEventIds: string[] = [];
    for (const entry of activeEntries) {
      if (entry.googleCalendarEventId) {
        googleCalendarEventIds.push(entry.googleCalendarEventId);
      }
    }

    if (activeEntries.length > 0) {
      await tx.classScheduleEntry.updateMany({
        where: { id: { in: activeEntries.map((entry) => entry.id) } },
        data: { effectiveTo: today },
      });
    }

    const futureMakeupEvents = await tx.makeupScheduleEvent.findMany({
      where: { teacherId: staffId, date: { gte: today } },
      select: { id: true, googleCalendarEventId: true },
    });
    for (const event of futureMakeupEvents) {
      if (event.googleCalendarEventId) {
        googleCalendarEventIds.push(event.googleCalendarEventId);
      }
    }

    await tx.classTeacher.updateMany({
      where: {
        teacherId: staffId,
        OR: [{ status: null }, { status: 'active' }],
      },
      data: { status: 'inactive' },
    });
    await tx.customerCareService.deleteMany({
      where: { staffId },
    });
    if (futureMakeupEvents.length > 0) {
      await tx.makeupScheduleEvent.deleteMany({
        where: { id: { in: futureMakeupEvents.map((event) => event.id) } },
      });
    }

    return Array.from(new Set(googleCalendarEventIds));
  }

  async updateStaffStatus(
    id: string,
    dto: UpdateStaffStatusDto,
    auditActor?: ActionHistoryActor,
  ) {
    const existingStaff = await this.getStaffAuditSnapshot(this.prisma, id);

    if (!existingStaff) {
      throw new NotFoundException('Staff not found');
    }

    const googleCalendarEventIds = await this.prisma.$transaction(
      async (tx) => {
        await tx.staffInfo.update({
          where: { id },
          data: { status: dto.status },
        });

        const removedGoogleCalendarEventIds =
          dto.status === StaffStatus.inactive
            ? await this.applyInactiveStaffOperationalSideEffects(tx, id)
            : [];

        if (auditActor) {
          const afterValue = await this.getStaffAuditSnapshot(tx, id);
          if (afterValue) {
            await this.actionHistoryService.recordUpdate(tx, {
              actor: auditActor,
              entityType: 'staff',
              entityId: id,
              description:
                dto.status === StaffStatus.inactive
                  ? withOptionalReason(
                      'Chuyển nhân sự sang ngừng hoạt động',
                      dto.reason,
                    )
                  : withOptionalReason(
                      'Chuyển nhân sự sang hoạt động',
                      dto.reason,
                    ),
              beforeValue: existingStaff,
              afterValue,
            });
          }
        }

        return removedGoogleCalendarEventIds;
      },
    );

    for (const eventId of googleCalendarEventIds) {
      try {
        await this.googleCalendarService.deleteCalendarEvent(eventId);
      } catch (error) {
        this.logger.warn(
          `Failed to delete Google Calendar event ${eventId} while deactivating staff ${id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    this.invalidateStaffAuthIdentities(existingStaff.userId);
    return this.getStaffById(id);
  }

  /** Admin xoá ảnh đại diện (bản gốc + bản watermark) của user gắn với nhân sự. */
  async deleteStaffAvatar(id: string, auditActor?: ActionHistoryActor) {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        user: {
          select: { avatarPath: true, avatarWatermarkedPath: true },
        },
      },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }
    if (!staff.userId || !staff.user) {
      throw new BadRequestException(
        'Nhân sự chưa gắn tài khoản user nên không có ảnh đại diện để xoá.',
      );
    }

    const userId = staff.userId;
    const existingPath = staff.user.avatarPath ?? null;
    const existingWatermarked = staff.user.avatarWatermarkedPath ?? null;

    if (!existingPath && !existingWatermarked) {
      return this.getStaffById(id);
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
          entityType: 'staff',
          entityId: id,
          description: 'Xoá ảnh đại diện nhân sự',
          beforeValue: {
            avatarPath: existingPath,
            avatarWatermarkedPath: existingWatermarked,
          },
          afterValue: { avatarPath: null, avatarWatermarkedPath: null },
        });
      }
    });

    this.invalidateStaffAuthIdentities(userId);
    return this.getStaffById(id);
  }

  async updateStaff(
    data: UpdateStaffDto,
    auditActor?: ActionHistoryActor,
    options?: {
      roleFixedSalaryOverrides?: UpdateStaffWithFixedSalaryOverridesDto['roleFixedSalaryOverrides'];
    },
  ) {
    const existingStaff = await this.getStaffAuditSnapshot(
      this.prisma,
      data.id,
    );

    if (!existingStaff) {
      throw new NotFoundException('Staff not found');
    }

    const policyActor = await resolveStaffPolicyActor(this.prisma, auditActor);
    const relinksUser =
      data.user_id != null && data.user_id !== existingStaff.userId;
    if (data.roles != null || relinksUser) {
      // Gắn hồ sơ sang user khác = user đó nhận toàn bộ role của hồ sơ.
      assertStaffRoleChangeAllowed(policyActor, {
        targetStaffId: data.id,
        previousRoles: relinksUser ? [] : (existingStaff.roles ?? []),
        nextRoles: data.roles ?? existingStaff.roles ?? [],
      });
    }
    if (options?.roleFixedSalaryOverrides) {
      assertNotEditingOwnCompensation(policyActor, [data.id]);
    }

    if (options?.roleFixedSalaryOverrides) {
      if (data.roles == null) {
        throw new BadRequestException(
          'Cần gửi danh sách vai trò khi lưu mức đè lương cứng.',
        );
      }
      this.fixedSalarySettingsService.assertStaffOverrideItems(
        data.roles,
        options.roleFixedSalaryOverrides,
      );
    }

    const userNamePayload = this.normalizeStaffUserNameInput(data);
    const payload: Record<string, unknown> = {};
    if (data.cccd_number != null) payload.cccdNumber = data.cccd_number;
    if (data.ethnicity != null) payload.ethnicity = data.ethnicity;
    if (data.gender != null) payload.gender = data.gender;
    if (data.current_address != null)
      payload.currentAddress = data.current_address;
    const cccdIssuedDateNorm = toDateOrNull(data.cccd_issued_date);
    if (cccdIssuedDateNorm !== undefined)
      payload.cccdIssuedDate = cccdIssuedDateNorm;
    if (data.cccd_issued_place != null)
      payload.cccdIssuedPlace = data.cccd_issued_place;
    const birthDateNorm = toDateOrNull(data.birth_date);
    if (birthDateNorm !== undefined) payload.birthDate = birthDateNorm;
    if (data.university != null) payload.university = data.university;
    if (data.high_school != null) payload.highSchool = data.high_school;
    if (data.bank_account != null) payload.bankAccount = data.bank_account;
    if (data.bank_qr_link != null) payload.bankQrLink = data.bank_qr_link;
    if (data.google_meet_link !== undefined)
      payload.googleMeetLink = data.google_meet_link ?? null;
    if (data.revenue_share_percent !== undefined)
      payload.revenueSharePercent = data.revenue_share_percent ?? null;
    if (data.customer_care_default_profit_percent != null)
      payload.customerCareDefaultProfitPercent =
        normalizeCustomerCareProfitPercent(
          data.customer_care_default_profit_percent,
        );
    if (data.roles != null) payload.roles = data.roles;
    if (data.user_id != null) payload.userId = data.user_id;
    if (data.status != null) payload.status = data.status;

    const nextRoles = data.roles ?? existingStaff.roles ?? [];
    const resolvedManagedByStaffId =
      this.resolveCustomerCareManagedByStaffIdForWrite({
        staffId: data.id,
        existingManagedByStaffId: existingStaff.customerCareManagedByStaffId,
        nextRoles,
        requestedManagedByStaffId: data.customer_care_managed_by_staff_id,
        hasExplicitManagedByField:
          data.customer_care_managed_by_staff_id !== undefined,
      });
    if (resolvedManagedByStaffId !== undefined) {
      payload.customerCareManagedByStaffId = resolvedManagedByStaffId;
    }

    const targetUserId = data.user_id ?? existingStaff.userId;

    try {
      const updatedStaffId = await this.prisma.$transaction(async (tx) => {
        if (data.user_id != null) {
          const targetUser = await tx.user.findUnique({
            where: { id: data.user_id },
            select: {
              id: true,
              roleType: true,
              staffInfo: {
                select: {
                  id: true,
                },
              },
            },
          });
          if (!targetUser) {
            throw new NotFoundException('User not found');
          }
          if (targetUser.staffInfo && targetUser.staffInfo.id !== data.id) {
            throw new BadRequestException('User này đã có hồ sơ nhân sự.');
          }
          if (
            targetUser.roleType !== UserRole.guest &&
            targetUser.roleType !== UserRole.staff &&
            targetUser.roleType !== UserRole.student
          ) {
            throw new BadRequestException(
              'Chỉ có thể gán gia sư cho user đang có role guest, staff hoặc student.',
            );
          }

          if (targetUser.roleType !== UserRole.staff) {
            await tx.user.update({
              where: { id: data.user_id },
              data: { roleType: UserRole.staff },
            });
          }

          if (existingStaff.userId && existingStaff.userId !== data.user_id) {
            const previousUser = await tx.user.findUnique({
              where: { id: existingStaff.userId },
              select: {
                roleType: true,
                studentInfo: { select: { id: true } },
              },
            });

            if (previousUser?.roleType === UserRole.staff) {
              await tx.user.update({
                where: { id: existingStaff.userId },
                data: {
                  roleType: previousUser.studentInfo
                    ? UserRole.student
                    : UserRole.guest,
                },
              });
            }
          }
        }

        if (
          payload.customerCareManagedByStaffId !== undefined &&
          payload.customerCareManagedByStaffId !== null
        ) {
          const manager = await tx.staffInfo.findUnique({
            where: { id: payload.customerCareManagedByStaffId as string },
            select: { roles: true, status: true },
          });
          if (!manager) {
            throw new BadRequestException(
              'Trưởng phòng Sale & CSKH được chỉ định không tồn tại.',
            );
          }
          if (!hasSaleCsHeadAccess(manager.roles)) {
            throw new BadRequestException(
              'Nhân sự được chỉ định phải có role Trưởng phòng Sale & CSKH.',
            );
          }
          if (manager.status !== StaffStatus.active) {
            throw new BadRequestException(
              'Nhân sự đang ở trạng thái ngừng hoạt động.',
            );
          }
        }

        if (Object.keys(userNamePayload).length > 0) {
          if (!targetUserId) {
            throw new BadRequestException(
              'Không thể cập nhật tên cho nhân sự chưa liên kết user.',
            );
          }

          await tx.user.update({
            where: { id: targetUserId },
            data: userNamePayload,
          });
        }

        await tx.staffInfo.update({
          where: { id: data.id },
          data: payload as Prisma.StaffInfoUpdateArgs['data'],
        });

        // Follow-up 13/11 mục 2.1: tắt CSKH → học sinh mất Người chăm sóc ngay.
        await releaseCustomerCareAssignmentsOnRoleRemovalInTx(tx, {
          staffId: data.id,
          previousRoles: existingStaff.roles,
          nextRoles: data.roles ?? existingStaff.roles,
        });

        const afterValue =
          auditActor || options?.roleFixedSalaryOverrides
            ? await this.getStaffAuditSnapshot(tx, data.id)
            : null;

        if (auditActor && afterValue) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'staff',
            entityId: data.id,
            description: 'Cập nhật nhân sự',
            beforeValue: existingStaff,
            afterValue,
          });
        }

        if (options?.roleFixedSalaryOverrides && data.roles) {
          await this.fixedSalarySettingsService.syncStaffRoleOverridesInTx(tx, {
            staffId: data.id,
            nextRoles: data.roles,
            items: options.roleFixedSalaryOverrides,
            staff: afterValue ?? existingStaff,
            actor: auditActor,
          });
        }

        return data.id;
      });

      const updatedStaff = await this.getStaffById(updatedStaffId);
      this.invalidateStaffAuthIdentities(existingStaff.userId, targetUserId);
      return updatedStaff;
    } catch (error) {
      if (this.isCccdNumberUniqueConstraint(error)) {
        throw new BadRequestException('Số CCCD đã tồn tại trong hệ thống.');
      }
      throw error;
    }
  }

  /**
   * Trưởng ban Đào tạo bật/tắt role gia sư / Ban Chuyên môn / Đào Tạo của nhân sự
   * khác (CONTEXT.md «Chỉnh role nhân sự (Trưởng ban Đào tạo)»). Role bị tắt
   * mất mức đè lương cứng / % vận hành (xoá im lặng, ghi action_history); khoản
   * đã chốt/đã trả giữ nguyên; không cascade lớp / quản lý lớp / đội khoá.
   */
  async updateStaffTrainingRoles(
    targetStaffId: string,
    data: UpdateStaffTrainingRolesDto,
    auditActor: ActionHistoryActor & { userId: string },
  ): Promise<StaffTrainingRolesResultDto> {
    const actor = await this.prisma.staffInfo.findFirst({
      where: { userId: auditActor.userId },
      select: { id: true, roles: true, status: true },
    });
    if (
      !actor ||
      actor.status !== StaffStatus.active ||
      !actor.roles.includes(StaffRole.training_head)
    ) {
      throw new ForbiddenException(
        'Chỉ Trưởng ban Đào tạo được dùng chức năng này.',
      );
    }

    const target = await this.prisma.staffInfo.findUnique({
      where: { id: targetStaffId },
      select: {
        id: true,
        roles: true,
        userId: true,
        user: {
          select: {
            first_name: true,
            last_name: true,
            accountHandle: true,
            email: true,
            roleType: true,
          },
        },
      },
    });
    if (!target) {
      throw new NotFoundException('Staff not found');
    }

    const plan = planTrainingHeadRoleChange({
      actorStaffId: actor.id,
      targetStaffId: target.id,
      targetRoles: target.roles,
      targetIsAdminAccount: target.user?.roleType === UserRole.admin,
      requestedRoles: data.roles,
    });
    if (plan.added.length === 0 && plan.removed.length === 0) {
      // #278: Trưởng ban chỉ thấy phần role thuộc ba nhóm.
      return { id: target.id, roles: pickTrainingTeamRoles(target.roles) };
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.staffInfo.update({
        where: { id: target.id },
        data: { roles: plan.nextRoles },
        select: { id: true },
      });

      // Trưởng ban Đào tạo không chạm customer_care (plan chỉ đổi 3 role), gọi
      // để mọi đường ghi role đi chung một luật (follow-up 13/11 mục 2.1).
      await releaseCustomerCareAssignmentsOnRoleRemovalInTx(tx, {
        staffId: target.id,
        previousRoles: target.roles,
        nextRoles: plan.nextRoles,
      });

      await this.actionHistoryService.recordUpdate(tx, {
        actor: auditActor,
        entityType: 'staff',
        entityId: target.id,
        description: 'Trưởng ban Đào tạo chỉnh role nhân sự',
        beforeValue: { roles: target.roles },
        afterValue: { roles: plan.nextRoles },
      });

      if (plan.removed.length > 0) {
        await this.fixedSalarySettingsService.syncStaffRoleOverridesInTx(tx, {
          staffId: target.id,
          nextRoles: plan.nextRoles,
          items: [],
          staff: target,
          actor: auditActor,
        });
      }
    });

    this.invalidateStaffAuthIdentities(target.userId);
    return { id: target.id, roles: pickTrainingTeamRoles(plan.nextRoles) };
  }

  async updateStaffWithFixedSalaryOverrides(
    id: string,
    data: UpdateStaffWithFixedSalaryOverridesDto,
    auditActor?: ActionHistoryActor,
  ) {
    return this.updateStaff(
      {
        ...data,
        id,
      },
      auditActor,
      { roleFixedSalaryOverrides: data.roleFixedSalaryOverrides },
    );
  }

  async deleteStaff(id: string, auditActor?: ActionHistoryActor) {
    const existingStaff = await this.getStaffAuditSnapshot(this.prisma, id);

    if (!existingStaff) {
      throw new NotFoundException('Staff not found');
    }

    const sessionsCount = await this.prisma.session.count({
      where: {
        teacherId: id,
      },
    });
    if (sessionsCount > 0) {
      throw new BadRequestException(
        'Không thể xóa nhân sự vì đang có buổi học liên kết. Vui lòng gỡ phân công hoặc chuyển gia sư cho các buổi học trước.',
      );
    }

    const deletedStaff = await this.prisma.$transaction(async (tx) => {
      const deletedStaff = await tx.staffInfo.delete({
        where: {
          id,
        },
      });

      if (auditActor) {
        await this.actionHistoryService.recordDelete(tx, {
          actor: auditActor,
          entityType: 'staff',
          entityId: id,
          description: 'Xóa nhân sự',
          beforeValue: existingStaff,
        });
      }

      return deletedStaff;
    });
    this.invalidateStaffAuthIdentities(existingStaff.userId);
    return deletedStaff;
  }
  async createStaff(data: CreateStaffDto, auditActor?: ActionHistoryActor) {
    const user = await this.prisma.user.findUnique({
      where: {
        id: data.user_id,
      },
      select: {
        id: true,
        roleType: true,
        first_name: true,
        last_name: true,
        accountHandle: true,
        email: true,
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

    const policyActor = await resolveStaffPolicyActor(this.prisma, auditActor);
    assertStaffCreateAllowed(policyActor, {
      revenueSharePercent: data.revenue_share_percent,
      customerCareDefaultProfitPercent:
        data.customer_care_default_profit_percent,
    });
    assertStaffRoleChangeAllowed(policyActor, {
      targetStaffId: null,
      previousRoles: [],
      nextRoles: data.roles ?? [],
    });

    const eligibility = this.getUserEligibilityForStaffAssignment(user);
    if (!eligibility.isEligible) {
      throw new BadRequestException(eligibility.ineligibleReason);
    }

    const userNamePayload = this.normalizeStaffUserNameInput(data);
    if (
      Object.keys(userNamePayload).length === 0 &&
      !getPreferredUserFullName(user)
    ) {
      throw new BadRequestException(
        'Thiếu tên nhân sự. Hãy gửi first_name/last_name hoặc full_name.',
      );
    }

    try {
      const createdStaffId = await this.withEntityIdRetry(() =>
        this.prisma.$transaction(async (tx) => {
          const isDualRole =
            hasSaleCsHeadAccess(data.roles) &&
            data.roles.includes(StaffRole.customer_care);
          const managedByStaffId = isDualRole
            ? null
            : (data.customer_care_managed_by_staff_id ?? null);

          if (managedByStaffId != null && managedByStaffId.trim() !== '') {
            const manager = await tx.staffInfo.findUnique({
              where: { id: managedByStaffId },
              select: { roles: true, status: true },
            });
            if (!manager || !hasSaleCsHeadAccess(manager.roles)) {
              throw new BadRequestException(
                'Nhân sự được chỉ định phải có role Trưởng phòng Sale & CSKH.',
              );
            }
            if (manager.status !== StaffStatus.active) {
              throw new BadRequestException(
                'Nhân sự đang ở trạng thái ngừng hoạt động.',
              );
            }
          }

          const createPayload: Record<string, unknown> = {
            id: generateStaffId(),
            cccdNumber: data.cccd_number,
            ethnicity: data.ethnicity,
            gender: data.gender,
            currentAddress: data.current_address,
            cccdIssuedDate: toDateOrNull(data.cccd_issued_date) ?? undefined,
            cccdIssuedPlace: data.cccd_issued_place,
            birthDate: toDateOrNull(data.birth_date) ?? undefined,
            university: data.university,
            highSchool: data.high_school,
            bankAccount: data.bank_account,
            bankQrLink: data.bank_qr_link,
            revenueSharePercent: data.revenue_share_percent ?? null,
            customerCareDefaultProfitPercent:
              normalizeCustomerCareProfitPercent(
                data.customer_care_default_profit_percent,
              ) ?? undefined,
            roles: data.roles,
            userId: data.user_id,
            customerCareManagedByStaffId: managedByStaffId,
          };

          if (
            Object.keys(userNamePayload).length > 0 ||
            user.roleType !== UserRole.staff
          ) {
            await tx.user.update({
              where: {
                id: data.user_id,
              },
              data: {
                ...(Object.keys(userNamePayload).length > 0
                  ? userNamePayload
                  : {}),
                ...(user.roleType !== UserRole.staff
                  ? { roleType: UserRole.staff }
                  : {}),
              },
            });
          }

          const createdStaff = await tx.staffInfo.create({
            data: createPayload as Prisma.StaffInfoCreateArgs['data'],
          });

          if (auditActor) {
            const afterValue = await this.getStaffAuditSnapshot(
              tx,
              createdStaff.id,
            );
            if (afterValue) {
              await this.actionHistoryService.recordCreate(tx, {
                actor: auditActor,
                entityType: 'staff',
                entityId: createdStaff.id,
                description: 'Tạo nhân sự',
                afterValue,
              });
            }
          }

          return createdStaff.id;
        }),
      );

      const createdStaff = await this.getStaffById(createdStaffId);
      this.invalidateStaffAuthIdentities(data.user_id);
      return createdStaff;
    } catch (error) {
      if (this.isCccdNumberUniqueConstraint(error)) {
        throw new BadRequestException('Số CCCD đã tồn tại trong hệ thống.');
      }
      throw error;
    }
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
      'Could not generate a unique staff id. Please retry.',
      { cause: lastError },
    );
  }

  /**
   * #278: tạo lại link Meet chỉ dành cho Admin, chính nhân sự, hoặc Trưởng ban
   * Đào tạo đang hoạt động trên cấp dưới (`isTrainingHeadSubordinate`).
   */
  async assertCanRegenerateMeetLink(
    staffId: string,
    actor: { userId: string; roleType?: string | null },
  ): Promise<void> {
    if (actor.roleType === UserRole.admin) return;
    const viewer = await this.prisma.staffInfo.findFirst({
      where: { userId: actor.userId },
      select: { id: true, roles: true, status: true },
    });
    if (viewer?.roles.includes(StaffRole.admin) || viewer?.id === staffId) {
      return;
    }
    if (
      viewer &&
      viewer.status === StaffStatus.active &&
      viewer.roles.includes(StaffRole.training_head)
    ) {
      const target = await this.prisma.staffInfo.findUnique({
        where: { id: staffId },
        select: { id: true, roles: true, user: { select: { roleType: true } } },
      });
      if (!target) {
        throw new NotFoundException('Staff not found');
      }
      if (
        isTrainingHeadSubordinate({
          actorStaffId: viewer.id,
          targetStaffId: target.id,
          targetRoles: target.roles,
          targetIsAdminAccount: target.user?.roleType === UserRole.admin,
        })
      ) {
        return;
      }
    }
    throw new ForbiddenException(
      'Chỉ Admin, chính nhân sự hoặc Trưởng ban Đào tạo (với cấp dưới) được tạo lại link Meet.',
    );
  }

  /**
   * Regenerates the Google Meet link for a tutor and saves it to `staff_info`.
   * Quyền do `assertCanRegenerateMeetLink` kiểm (#278).
   */
  async regenerateMeetLink(
    staffId: string,
  ): Promise<{ googleMeetLink: string }> {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: staffId },
      select: {
        id: true,
        user: {
          select: { first_name: true, last_name: true, email: true },
        },
      },
    });

    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const staffName = getUserFullNameFromParts(staff.user) || staffId;
    const staffEmail = staff.user?.email ?? undefined;

    const meetLink = await this.googleCalendarService.generateTutorMeetLink({
      staffId,
      staffName,
      staffEmail,
    });

    await this.prisma.staffInfo.update({
      where: { id: staffId },
      data: { googleMeetLink: meetLink },
    });
    await this.backfillMeetLinkForStaffAssignments(staffId, meetLink);

    this.logger.log(
      `[StaffService] Regenerated Meet link for staff ${staffId}`,
    );

    return { googleMeetLink: meetLink };
  }

  /**
   * Returns the existing `google_meet_link` for a tutor, or auto-creates one
   * if absent. Used by calendar sync flows when assigning a tutor to a slot.
   */
  async ensureTutorMeetLink(staffId: string): Promise<string | null> {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: staffId },
      select: {
        id: true,
        googleMeetLink: true,
        user: {
          select: { first_name: true, last_name: true, email: true },
        },
      },
    });

    if (!staff) {
      return null;
    }

    if (staff.googleMeetLink) {
      return staff.googleMeetLink;
    }

    try {
      const staffName = getUserFullNameFromParts(staff.user) || staffId;
      const staffEmail = staff.user?.email ?? undefined;

      const meetLink = await this.googleCalendarService.generateTutorMeetLink({
        staffId,
        staffName,
        staffEmail,
      });

      await this.prisma.staffInfo.update({
        where: { id: staffId },
        data: { googleMeetLink: meetLink },
      });
      await this.backfillMeetLinkForStaffAssignments(staffId, meetLink);

      this.logger.log(
        `[StaffService] Auto-created Meet link for staff ${staffId}: ${meetLink}`,
      );

      return meetLink;
    } catch (err) {
      this.logger.error(
        `[StaffService] Failed to auto-create Meet link for staff ${staffId}: ${String(err)}`,
      );
      return null;
    }
  }
}
