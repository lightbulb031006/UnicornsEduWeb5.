import {
  NET_TOPUP_PRISMA_WHERE,
  signedNetTopupAmount,
  sumNetTopupByStudentId,
} from '../common/wallet-net-topup';
import { hasSaleCsHeadAccess } from 'src/common/sale-cs-head-access';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/client';
import {
  AttendanceStatus,
  PaymentStatus,
  StaffRole,
  StudentClassStatus,
  StudentStatus,
  UserRole,
} from 'generated/enums';
import type {
  CustomerCareBulkPaymentStatusUpdateResultDto,
  CustomerCareBulkProfitPercentUpdateResultDto,
  CustomerCareCommissionDto,
  CustomerCareCommissionListDto,
  CustomerCareCommissionListQueryDto,
  CustomerCareCommissionScope,
  CustomerCareMissingDropOutReasonListDto,
  CustomerCareSessionCommissionDto,
  CustomerCareStudentListDto,
  CustomerCareStudentSummaryDto,
  CustomerCareTopUpHistoryListDto,
} from 'src/dtos/customer-care.dto';
import {
  ATTENDANCE_COMMISSION_TUITION_BASIS_SQL,
  commissionTuitionBasisVnd,
} from 'src/payroll/assistant-share.util';
import { resolveTaxDeductionRate } from 'src/payroll/deduction-rates';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  assertActorNotEditingOwnCompensation,
  resolveStaffPolicyActor,
} from 'src/common/staff-role-policy';
import { computeStaffSensitiveView } from 'src/common/staff-sensitive-view';

const DEFAULT_DAYS = 30;
const RECENT_TOP_UP_DAYS = 21;
const RECENT_TOP_UP_THRESHOLD = 300_000;
/**
 * Học sinh nghỉ từ ngày này trở đi mà thiếu lý do nghỉ thì
 * CSKH phụ trách bị nhắc điền qua popup (không có cận trên).
 */
const DROP_OUT_REASON_REMINDER_SINCE = '2026-09-01';

function toNumber(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

type CustomerCareCommissionAggregateRow = {
  studentId: string;
  fullName: string | null;
  totalCommission: unknown;
  pendingCommission: unknown;
  paidCommission: unknown;
  monthCommission?: unknown;
};

/** #270: bỏ số tiền hoa hồng (thu nhập cá nhân) khi người xem không được thấy. */
function redactCommissionAmounts(
  row: CustomerCareCommissionDto,
): CustomerCareCommissionDto {
  return {
    studentId: row.studentId,
    fullName: row.fullName,
    totalCommission: null,
    pendingCommission: null,
    paidCommission: null,
    ...(row.monthCommission !== undefined ? { monthCommission: null } : {}),
  };
}

function parseMonthRange(monthKey: string): {
  start: Date;
  endExclusive: Date;
} {
  const matched = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!matched) {
    throw new BadRequestException('month must use YYYY-MM format.');
  }

  const year = Number(matched[1]);
  const month = Number(matched[2]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new BadRequestException('month must use YYYY-MM format.');
  }

  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    endExclusive: new Date(Date.UTC(year, month, 1)),
  };
}

function normalizeCommissionScope(
  query: CustomerCareCommissionListQueryDto = {},
): CustomerCareCommissionScope | 'days' {
  if (query.scope === 'month') {
    return 'month';
  }

  if (query.scope === 'pending') {
    return 'pending';
  }

  return 'days';
}

type CustomerCareStudentListQuery = {
  page?: number;
  limit?: number;
};

type CustomerCareTopUpHistoryQuery = CustomerCareStudentListQuery;

@Injectable()
export class CustomerCareService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveStaffProfile(userId: string) {
    return this.prisma.staffInfo.findFirst({
      where: { userId },
      select: {
        id: true,
        roles: true,
      },
    });
  }

  private async resolveAccessibleStaffId(
    userId: string,
    roleType: UserRole,
    requestedStaffId: string,
    options: {
      /**
       * #270: màn hoa hồng (khoản chi nhân sự) mở thêm cho Kế toán chi — người
       * được xem thu nhập cá nhân. Màn học sinh/nạp ví không mở.
       */
      allowIncomeViewers?: boolean;
    } = {},
  ) {
    if (roleType === UserRole.admin) {
      return requestedStaffId;
    }

    if (roleType !== UserRole.staff) {
      throw new ForbiddenException(
        'Chỉ admin, kế toán, hoặc staff.customer_care mới được xem dữ liệu customer-care.',
      );
    }

    const staff = await this.resolveStaffProfile(userId);

    if (!staff) {
      throw new ForbiddenException(
        'Tài khoản staff hiện tại chưa có hồ sơ nhân sự để dùng màn CSKH.',
      );
    }

    if (
      hasSaleCsHeadAccess(staff.roles) ||
      staff.roles.includes(StaffRole.accountant_income)
    ) {
      return requestedStaffId;
    }

    if (
      options.allowIncomeViewers &&
      staff.roles.includes(StaffRole.accountant_expense)
    ) {
      return requestedStaffId;
    }

    if (!staff.roles.includes(StaffRole.customer_care)) {
      throw new ForbiddenException(
        'Màn CSKH chỉ mở cho admin, Trưởng phòng Sale & CSKH, kế toán, hoặc staff có role customer_care.',
      );
    }

    if (staff.id !== requestedStaffId) {
      throw new ForbiddenException(
        'Nhân sự CSKH chỉ được xem dữ liệu của chính mình.',
      );
    }

    return staff.id;
  }

  private async canUpdateCommissionPaymentStatus(
    userId: string,
    roleType: UserRole,
  ) {
    if (roleType === UserRole.admin) {
      return true;
    }

    if (roleType !== UserRole.staff) {
      return false;
    }

    const staff = await this.resolveStaffProfile(userId);
    if (!staff) {
      return false;
    }

    // #267: thanh toán hoa hồng CSKH là việc trả lương → Trợ lí không còn quyền.
    // #270: Kế toán thu không xử lý khoản chi nhân sự.
    return (
      staff.roles.includes(StaffRole.admin) ||
      staff.roles.includes(StaffRole.accountant_expense)
    );
  }

  private async canEditProfitPercent(userId: string, roleType: UserRole) {
    if (roleType === UserRole.admin) {
      return true;
    }

    if (roleType !== UserRole.staff) {
      return false;
    }

    const staff = await this.resolveStaffProfile(userId);
    if (!staff) {
      return false;
    }

    return (
      staff.roles.includes(StaffRole.admin) || hasSaleCsHeadAccess(staff.roles)
    );
  }

  /** List students assigned to this staff in customer_care_service, sorted by accountBalance asc. */
  async getStudentsByStaffId(
    userId: string,
    roleType: UserRole,
    staffId: string,
    query: CustomerCareStudentListQuery = {},
  ): Promise<CustomerCareStudentListDto> {
    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
    );

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff not found');

    const parsedPage = Number(query.page);
    const parsedLimit = Number(query.limit);
    const page =
      Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 100)
        : 20;
    const activeStudentWhere = {
      staffId: accessibleStaffId,
      student: { status: StudentStatus.active },
    };
    const [total, assignedTotal] = await Promise.all([
      this.prisma.customerCareService.count({ where: activeStudentWhere }),
      this.prisma.customerCareService.count({
        where: { staffId: accessibleStaffId },
      }),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const list = await this.prisma.customerCareService.findMany({
      where: activeStudentWhere,
      skip,
      take: limit,
      select: {
        profitPercent: true,
        student: {
          select: {
            id: true,
            fullName: true,
            accountBalance: true,
            province: true,
            status: true,
            studentClasses: {
              where: { status: StudentClassStatus.active },
              select: {
                class: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: [
        {
          student: {
            accountBalance: 'asc',
          },
        },
        {
          student: {
            id: 'asc',
          },
        },
      ],
    });

    const studentIds = list.map((row) => row.student.id);
    const recentTopUpTotals =
      await this.getRecentTopUpTotalsByStudentId(studentIds);

    return {
      data: list.map((row) => {
        const recentTopUpTotal = recentTopUpTotals.get(row.student.id) ?? 0;
        return {
          id: row.student.id,
          fullName: row.student.fullName ?? '',
          accountBalance: row.student.accountBalance ?? 0,
          province: row.student.province ?? null,
          status: row.student.status,
          classes: row.student.studentClasses.map((studentClass) => ({
            id: studentClass.class.id,
            name: studentClass.class.name,
          })),
          recentTopUpTotalLast21Days: recentTopUpTotal,
          recentTopUpMeetsThreshold:
            recentTopUpTotal >= RECENT_TOP_UP_THRESHOLD,
          profitPercent:
            row.profitPercent == null ? null : Number(row.profitPercent),
        };
      }),
      meta: {
        total,
        page: safePage,
        limit,
        assignedTotal,
      },
    };
  }

  /** Học sinh đang học / nghỉ trong tháng / tổng học phí đã học (doanh thu) trong tháng, cho toàn bộ portfolio CSKH của staff này. */
  async getStudentSummaryByStaffId(
    userId: string,
    roleType: UserRole,
    staffId: string,
    monthKey?: string,
  ): Promise<CustomerCareStudentSummaryDto> {
    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
    );

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff not found');

    const now = new Date();
    const match = monthKey?.match(/^(\d{4})-(\d{2})$/);
    const year = match ? Number(match[1]) : now.getUTCFullYear();
    const month = match ? Number(match[2]) : now.getUTCMonth() + 1;
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));
    const resolvedMonthKey = `${year}-${String(month).padStart(2, '0')}`;

    const assignments = await this.prisma.customerCareService.findMany({
      where: { staffId: accessibleStaffId },
      select: {
        student: {
          select: { id: true, status: true, dropOutDate: true },
        },
      },
    });
    const assignedStudents = assignments.map((row) => row.student);
    const studentIds = assignedStudents.map((student) => student.id);

    const revenueRows =
      studentIds.length === 0
        ? []
        : await this.prisma.attendance.groupBy({
            by: ['studentId'],
            where: {
              studentId: { in: studentIds },
              status: {
                in: [AttendanceStatus.present, AttendanceStatus.excused],
              },
              session: { date: { gte: monthStart, lt: monthEnd } },
            },
            _sum: { tuitionFee: true },
          });
    const revenueThisMonth = revenueRows.reduce(
      (sum, row) => sum + Number(row._sum.tuitionFee ?? 0),
      0,
    );

    return {
      monthKey: resolvedMonthKey,
      activeStudentsCount: assignedStudents.filter(
        (student) => student.status === StudentStatus.active,
      ).length,
      droppedStudentsThisMonth: assignedStudents.filter(
        (student) =>
          student.dropOutDate != null &&
          student.dropOutDate >= monthStart &&
          student.dropOutDate < monthEnd,
      ).length,
      revenueThisMonth,
    };
  }

  /**
   * Học sinh CSKH đang đăng nhập phụ trách, nghỉ từ mốc nhắc trở đi mà còn
   * thiếu lý do nghỉ. Người không có role CSKH (kể cả nhân sự
   * kiêm nhiều role khác) nhận danh sách rỗng; học sinh chưa có CSKH không
   * xuất hiện ở ai.
   */
  async getMyMissingDropOutReasons(
    userId: string,
  ): Promise<CustomerCareMissingDropOutReasonListDto> {
    const since = DROP_OUT_REASON_REMINDER_SINCE;
    const staff = await this.resolveStaffProfile(userId);
    if (!staff?.roles.includes(StaffRole.customer_care)) {
      return { since, items: [] };
    }

    const assignments = await this.prisma.customerCareService.findMany({
      where: {
        staffId: staff.id,
        student: {
          status: StudentStatus.inactive,
          dropOutDate: { gte: new Date(`${since}T00:00:00.000Z`) },
          dropOutReason: null,
        },
      },
      select: {
        student: {
          select: {
            id: true,
            fullName: true,
            dropOutDate: true,
            dropOutReason: true,
          },
        },
      },
      orderBy: [
        { student: { dropOutDate: 'asc' } },
        { student: { fullName: 'asc' } },
      ],
    });

    return {
      since,
      items: assignments.map(({ student }) => ({
        studentId: student.id,
        fullName: student.fullName,
        dropOutDate: student.dropOutDate?.toISOString().slice(0, 10) ?? '',
        dropOutReason: student.dropOutReason,
      })),
    };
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

  async getTopUpHistoryByStaffId(
    userId: string,
    roleType: UserRole,
    staffId: string,
    query: CustomerCareTopUpHistoryQuery = {},
  ): Promise<CustomerCareTopUpHistoryListDto> {
    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
    );

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff not found');

    const parsedPage = Number(query.page);
    const parsedLimit = Number(query.limit);
    const page =
      Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 100)
        : 20;
    const where = {
      ...NET_TOPUP_PRISMA_WHERE,
      student: {
        customerCareServices: {
          staffId: accessibleStaffId,
        },
      },
    };
    const total = await this.prisma.walletTransactionsHistory.count({ where });
    const totals = await this.prisma.walletTransactionsHistory.groupBy({
      by: ['type'],
      where,
      _sum: { amount: true },
    });
    const totalAmount = totals.reduce(
      (sum, row) =>
        sum + signedNetTopupAmount({ type: row.type, amount: row._sum.amount }),
      0,
    );
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const transactions = await this.prisma.walletTransactionsHistory.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        studentId: true,
        type: true,
        amount: true,
        note: true,
        date: true,
        createdAt: true,
        student: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });

    return {
      data: transactions.map((transaction) => ({
        id: transaction.id,
        studentId: transaction.student.id,
        studentName: transaction.student.fullName ?? '',
        amount: signedNetTopupAmount(transaction),
        note: transaction.note ?? null,
        date: transaction.date.toISOString(),
        createdAt: transaction.createdAt.toISOString(),
      })),
      meta: {
        total,
        page: safePage,
        limit,
        totalAmount,
      },
    };
  }

  private buildCommissionScopeFilters(
    scope: CustomerCareCommissionScope | 'days',
    query: CustomerCareCommissionListQueryDto,
  ): {
    attendancePaymentFilter: Prisma.Sql;
    sessionDateFilter: Prisma.Sql;
  } {
    if (scope === 'month') {
      if (!query.month?.trim()) {
        throw new BadRequestException('month is required when scope is month.');
      }

      const { start, endExclusive } = parseMonthRange(query.month);

      return {
        attendancePaymentFilter: Prisma.empty,
        sessionDateFilter: Prisma.sql`
          AND sessions.date >= ${start}
          AND sessions.date < ${endExclusive}
        `,
      };
    }

    if (scope === 'pending') {
      return {
        attendancePaymentFilter: Prisma.sql`
          AND COALESCE(attendance.customer_care_payment_status::text, ${PaymentStatus.pending}) = ${PaymentStatus.pending}
        `,
        sessionDateFilter: Prisma.empty,
      };
    }

    const days = query.days ?? DEFAULT_DAYS;
    const since = new Date();
    since.setDate(since.getDate() - days);
    since.setHours(0, 0, 0, 0);

    return {
      attendancePaymentFilter: Prisma.empty,
      sessionDateFilter: Prisma.sql`AND sessions.date >= ${since}`,
    };
  }

  /** List students with total commission for this staff. */
  async getCommissionsByStaffId(
    userId: string,
    roleType: UserRole,
    staffId: string,
    query: CustomerCareCommissionListQueryDto = {},
  ): Promise<CustomerCareCommissionListDto | CustomerCareCommissionDto[]> {
    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
      { allowIncomeViewers: true },
    );
    const canViewAmounts = await this.canViewCommissionAmounts(
      userId,
      roleType,
      accessibleStaffId,
    );
    const result = await this.loadCommissionsByStaffId(
      accessibleStaffId,
      query,
    );
    if (canViewAmounts) {
      return Array.isArray(result)
        ? result
        : { ...result, amountsVisible: true };
    }
    if (Array.isArray(result)) {
      return result.map(redactCommissionAmounts);
    }
    return {
      data: result.data.map(redactCommissionAmounts),
      summary: {
        studentCount: result.summary.studentCount,
        totalPending: null,
        totalMonthCommission: null,
      },
      amountsVisible: false,
    };
  }

  /**
   * #270: tiền hoa hồng là thu nhập cá nhân → chỉ Admin, Kế toán chi và chính
   * CSKH đó thấy số tiền. Trưởng phòng Sale & CSKH, Kế toán thu vẫn mở màn
   * nhưng số tiền là `null` (vẫn thấy % hoa hồng, trạng thái thanh toán).
   */
  private async canViewCommissionAmounts(
    userId: string,
    roleType: UserRole,
    staffId: string,
  ): Promise<boolean> {
    const actor = await resolveStaffPolicyActor(this.prisma, {
      userId,
      roleType,
    });
    return computeStaffSensitiveView(actor, staffId).income;
  }

  private async loadCommissionsByStaffId(
    accessibleStaffId: string,
    query: CustomerCareCommissionListQueryDto,
  ): Promise<CustomerCareCommissionListDto | CustomerCareCommissionDto[]> {
    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff not found');

    if (query.month?.trim()) {
      return this.getHybridCommissionsByStaffId(accessibleStaffId, query.month);
    }

    const scope = normalizeCommissionScope(query);
    const { attendancePaymentFilter, sessionDateFilter } =
      this.buildCommissionScopeFilters(scope, query);

    const rows = await this.prisma.$queryRaw<
      CustomerCareCommissionAggregateRow[]
    >(
      Prisma.sql`
          SELECT
            student_info.id AS "studentId",
            COALESCE(student_info.full_name, '') AS "fullName",
            COALESCE(
              SUM(
                ROUND(
                  ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                  * COALESCE(attendance.customer_care_coef, 0)
                )
              ),
              0
            ) AS "totalCommission",
            COALESCE(
              SUM(
                CASE
                  WHEN COALESCE(attendance.customer_care_payment_status::text, ${PaymentStatus.pending}) = ${PaymentStatus.pending}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) AS "pendingCommission",
            COALESCE(
              SUM(
                CASE
                  WHEN attendance.customer_care_payment_status::text = ${PaymentStatus.paid}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) AS "paidCommission"
          FROM attendance
          INNER JOIN sessions
            ON sessions.id = attendance.session_id
          INNER JOIN student_info
            ON student_info.id = attendance.student_id
          WHERE attendance.customer_care_staff_id = ${accessibleStaffId}
            ${attendancePaymentFilter}
            ${sessionDateFilter}
          GROUP BY student_info.id, student_info.full_name
        `,
    );

    const mappedRows = rows.map((row) => ({
      studentId: row.studentId,
      fullName: row.fullName ?? '',
      totalCommission: toNumber(row.totalCommission),
      pendingCommission: toNumber(row.pendingCommission),
      paidCommission: toNumber(row.paidCommission),
    }));

    if (scope === 'pending') {
      return mappedRows.filter((row) => row.pendingCommission > 0);
    }

    if (scope === 'month') {
      return mappedRows.filter((row) => row.totalCommission > 0);
    }

    return mappedRows;
  }

  private async getHybridCommissionsByStaffId(
    accessibleStaffId: string,
    monthKey: string,
  ): Promise<CustomerCareCommissionListDto> {
    const { start, endExclusive } = parseMonthRange(monthKey);

    const rows = await this.prisma.$queryRaw<
      CustomerCareCommissionAggregateRow[]
    >(
      Prisma.sql`
          SELECT
            student_info.id AS "studentId",
            COALESCE(student_info.full_name, '') AS "fullName",
            COALESCE(
              SUM(
                CASE
                  WHEN sessions.date >= ${start}
                    AND sessions.date < ${endExclusive}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) AS "monthCommission",
            COALESCE(
              SUM(
                CASE
                  WHEN COALESCE(attendance.customer_care_payment_status::text, ${PaymentStatus.pending}) = ${PaymentStatus.pending}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) AS "pendingCommission",
            COALESCE(
              SUM(
                CASE
                  WHEN attendance.customer_care_payment_status::text = ${PaymentStatus.paid}
                    AND sessions.date >= ${start}
                    AND sessions.date < ${endExclusive}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) AS "paidCommission",
            0 AS "totalCommission"
          FROM attendance
          INNER JOIN sessions
            ON sessions.id = attendance.session_id
          INNER JOIN student_info
            ON student_info.id = attendance.student_id
          WHERE attendance.customer_care_staff_id = ${accessibleStaffId}
          GROUP BY student_info.id, student_info.full_name
          HAVING
            COALESCE(
              SUM(
                CASE
                  WHEN sessions.date >= ${start}
                    AND sessions.date < ${endExclusive}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) > 0
            OR COALESCE(
              SUM(
                CASE
                  WHEN COALESCE(attendance.customer_care_payment_status::text, ${PaymentStatus.pending}) = ${PaymentStatus.pending}
                  THEN ROUND(
                    ${ATTENDANCE_COMMISSION_TUITION_BASIS_SQL}::numeric
                    * COALESCE(attendance.customer_care_coef, 0)
                  )
                  ELSE 0
                END
              ),
              0
            ) > 0
        `,
    );

    const data: CustomerCareCommissionDto[] = rows.map((row) => {
      const monthCommission = toNumber(row.monthCommission);
      const pendingCommission = toNumber(row.pendingCommission);
      const paidCommission = toNumber(row.paidCommission);

      return {
        studentId: row.studentId,
        fullName: row.fullName ?? '',
        totalCommission: monthCommission,
        monthCommission,
        pendingCommission,
        paidCommission,
      };
    });

    const summary = data.reduce(
      (acc, row) => ({
        studentCount: acc.studentCount + 1,
        totalPending: acc.totalPending + (row.pendingCommission ?? 0),
        totalMonthCommission:
          acc.totalMonthCommission + (row.monthCommission ?? 0),
      }),
      {
        studentCount: 0,
        totalPending: 0,
        totalMonthCommission: 0,
      },
    );

    return { data, summary };
  }

  /** Session-level commissions for one student under this staff. */
  async getSessionCommissionsByStudent(
    userId: string,
    roleType: UserRole,
    staffId: string,
    studentId: string,
    query: CustomerCareCommissionListQueryDto = {},
  ): Promise<CustomerCareSessionCommissionDto[]> {
    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
      { allowIncomeViewers: true },
    );
    const canViewAmounts = await this.canViewCommissionAmounts(
      userId,
      roleType,
      accessibleStaffId,
    );

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff not found');

    if (query.month?.trim()) {
      const { start, endExclusive } = parseMonthRange(query.month);
      const attendances = await this.prisma.attendance.findMany({
        where: {
          customerCareStaffId: accessibleStaffId,
          studentId,
          session: {
            date: {
              gte: start,
              lt: endExclusive,
            },
          },
        },
        orderBy: [{ session: { date: 'desc' } }, { id: 'desc' }],
        select: {
          id: true,
          tuitionFee: true,
          payrollBasisTuitionFee: true,
          customerCareCoef: true,
          customerCarePaymentStatus: true,
          session: {
            select: {
              id: true,
              date: true,
              class: { select: { name: true } },
            },
          },
        },
      });

      return attendances.map((attendance) => {
        const tuition = commissionTuitionBasisVnd(attendance);
        const coef = toNumber(attendance.customerCareCoef);
        const commission = Math.round(tuition * coef);

        return {
          attendanceId: attendance.id,
          sessionId: attendance.session.id,
          date: attendance.session.date.toISOString(),
          className: attendance.session.class?.name ?? null,
          tuitionFee: tuition,
          customerCareCoef: coef,
          commission,
          paymentStatus:
            attendance.customerCarePaymentStatus ?? PaymentStatus.pending,
        };
      });
    }

    const scope = normalizeCommissionScope(query);
    const sessionDateWhere =
      scope === 'month'
        ? (() => {
            if (!query.month?.trim()) {
              throw new BadRequestException(
                'month is required when scope is month.',
              );
            }
            const { start, endExclusive } = parseMonthRange(query.month);
            return {
              gte: start,
              lt: endExclusive,
            };
          })()
        : scope === 'days'
          ? (() => {
              const days = query.days ?? DEFAULT_DAYS;
              const since = new Date();
              since.setDate(since.getDate() - days);
              since.setHours(0, 0, 0, 0);
              return { gte: since };
            })()
          : undefined;

    const attendances = await this.prisma.attendance.findMany({
      where: {
        customerCareStaffId: accessibleStaffId,
        studentId,
        ...(scope === 'pending'
          ? {
              OR: [
                { customerCarePaymentStatus: PaymentStatus.pending },
                { customerCarePaymentStatus: null },
              ],
            }
          : {}),
        ...(sessionDateWhere
          ? {
              session: { date: sessionDateWhere },
            }
          : {}),
      },
      select: {
        id: true,
        tuitionFee: true,
        payrollBasisTuitionFee: true,
        customerCareCoef: true,
        customerCarePaymentStatus: true,
        session: {
          select: {
            id: true,
            date: true,
            class: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { session: { date: 'desc' } },
    });

    return attendances.map((attendance) => {
      const tuition = toNumber(commissionTuitionBasisVnd(attendance));
      const coef = toNumber(attendance.customerCareCoef);
      const commission = Math.round(tuition * coef);
      return {
        attendanceId: attendance.id,
        sessionId: attendance.session.id,
        date: attendance.session.date.toISOString(),
        className: attendance.session.class?.name ?? null,
        tuitionFee: tuition,
        customerCareCoef: coef,
        commission: canViewAmounts ? commission : null,
        paymentStatus:
          attendance.customerCarePaymentStatus ?? PaymentStatus.pending,
      };
    });
  }

  async bulkUpdateCommissionPaymentStatus(
    userId: string,
    roleType: UserRole,
    staffId: string,
    attendanceIds: string[],
    paymentStatus: PaymentStatus,
  ): Promise<CustomerCareBulkPaymentStatusUpdateResultDto> {
    const canUpdate = await this.canUpdateCommissionPaymentStatus(
      userId,
      roleType,
    );
    if (!canUpdate) {
      throw new ForbiddenException(
        'Tài khoản hiện tại không có quyền cập nhật trạng thái thanh toán hoa hồng CSKH.',
      );
    }
    await assertActorNotEditingOwnCompensation(
      this.prisma,
      { userId, roleType },
      [staffId],
    );

    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
      { allowIncomeViewers: true },
    );

    // Body thiếu/ sai kiểu (DTO là interface, không validate runtime) → 400, không 500.
    const uniqueAttendanceIds = Array.from(
      new Set(
        (Array.isArray(attendanceIds) ? attendanceIds : []).filter(
          (attendanceId): attendanceId is string =>
            typeof attendanceId === 'string' && attendanceId.trim().length > 0,
        ),
      ),
    );

    if (uniqueAttendanceIds.length === 0) {
      throw new BadRequestException(
        'attendanceIds must contain at least one id.',
      );
    }

    if (
      paymentStatus !== PaymentStatus.pending &&
      paymentStatus !== PaymentStatus.paid
    ) {
      throw new BadRequestException(
        'paymentStatus must be either pending or paid.',
      );
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const existingAttendances = await tx.attendance.findMany({
        where: {
          id: { in: uniqueAttendanceIds },
          customerCareStaffId: accessibleStaffId,
        },
        select: {
          id: true,
          customerCarePaymentStatus: true,
        },
      });

      if (existingAttendances.length !== uniqueAttendanceIds.length) {
        const existingIds = new Set(
          existingAttendances.map((attendance) => attendance.id),
        );
        const missingAttendanceId = uniqueAttendanceIds.find(
          (attendanceId) => !existingIds.has(attendanceId),
        );

        throw new NotFoundException(
          missingAttendanceId
            ? `Attendance not found for customer-care staff: ${missingAttendanceId}`
            : 'Attendance not found for customer-care staff',
        );
      }

      const changedAttendanceIds = existingAttendances
        .filter(
          (attendance) =>
            (attendance.customerCarePaymentStatus ?? PaymentStatus.pending) !==
            paymentStatus,
        )
        .map((attendance) => attendance.id);

      if (changedAttendanceIds.length === 0) {
        return {
          staffId: accessibleStaffId,
          requestedCount: uniqueAttendanceIds.length,
          updatedCount: 0,
        };
      }

      let updatedCount = 0;

      if (paymentStatus === PaymentStatus.paid) {
        const taxRatePercent = await resolveTaxDeductionRate(tx, {
          staffId: accessibleStaffId,
          roleType: StaffRole.customer_care,
          effectiveDate: new Date(),
        });

        const updateResult = await tx.attendance.updateMany({
          where: {
            id: { in: changedAttendanceIds },
          },
          data: {
            customerCarePaymentStatus: PaymentStatus.paid,
            customerCareTaxDeductionRatePercent: taxRatePercent,
          },
        });
        updatedCount = updateResult.count;
      } else {
        const updateResult = await tx.attendance.updateMany({
          where: {
            id: { in: changedAttendanceIds },
          },
          data: {
            customerCarePaymentStatus: PaymentStatus.pending,
            customerCareTaxDeductionRatePercent: 0,
          },
        });
        updatedCount = updateResult.count;
      }

      return {
        staffId: accessibleStaffId,
        requestedCount: uniqueAttendanceIds.length,
        updatedCount,
      };
    });
  }

  /**
   * Bulk overwrite profitPercent for selected students, scoped to this staff's
   * own customer_care_service rows only. Not retroactive: only affects future
   * session snapshots, matching the single-student edit semantics.
   */
  async bulkUpdateProfitPercent(
    userId: string,
    roleType: UserRole,
    staffId: string,
    studentIds: string[],
    profitPercent: number,
  ): Promise<CustomerCareBulkProfitPercentUpdateResultDto> {
    const canEdit = await this.canEditProfitPercent(userId, roleType);
    if (!canEdit) {
      throw new ForbiddenException(
        'Tài khoản hiện tại không có quyền chỉnh % CSKH.',
      );
    }
    await assertActorNotEditingOwnCompensation(
      this.prisma,
      { userId, roleType },
      [staffId],
    );

    const accessibleStaffId = await this.resolveAccessibleStaffId(
      userId,
      roleType,
      staffId,
    );

    // Body thiếu/ sai kiểu (DTO là interface, không validate runtime) → 400, không 500.
    const uniqueStudentIds = Array.from(
      new Set(
        (Array.isArray(studentIds) ? studentIds : []).filter(
          (studentId): studentId is string =>
            typeof studentId === 'string' && studentId.trim().length > 0,
        ),
      ),
    );

    if (uniqueStudentIds.length === 0) {
      throw new BadRequestException('studentIds must contain at least one id.');
    }

    if (
      typeof profitPercent !== 'number' ||
      !Number.isFinite(profitPercent) ||
      profitPercent < 0 ||
      profitPercent > 0.99
    ) {
      throw new BadRequestException(
        'profitPercent must be between 0 and 0.99.',
      );
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { id: accessibleStaffId },
      select: { id: true },
    });
    if (!staff) {
      throw new NotFoundException('Staff not found');
    }

    const existingServices = await this.prisma.customerCareService.findMany({
      where: {
        staffId: accessibleStaffId,
        studentId: { in: uniqueStudentIds },
      },
      select: { studentId: true },
    });

    if (existingServices.length !== uniqueStudentIds.length) {
      const existingStudentIds = new Set(
        existingServices.map((service) => service.studentId),
      );
      const missingStudentId = uniqueStudentIds.find(
        (studentId) => !existingStudentIds.has(studentId),
      );

      throw new NotFoundException(
        missingStudentId
          ? `Student not found for customer-care staff: ${missingStudentId}`
          : 'Student not found for customer-care staff',
      );
    }

    const updateResult = await this.prisma.customerCareService.updateMany({
      where: {
        staffId: accessibleStaffId,
        studentId: { in: uniqueStudentIds },
      },
      data: {
        profitPercent,
      },
    });

    return {
      staffId: accessibleStaffId,
      requestedCount: uniqueStudentIds.length,
      updatedCount: updateResult.count,
    };
  }
}
