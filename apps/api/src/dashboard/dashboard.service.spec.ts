jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

import {
  AttendanceStatus,
  StaffRole,
  StaffStatus,
} from '../../generated/enums';
import { Prisma } from '../../generated/client';
import {
  FIRST_WALLET_TOP_UP_SQL,
  MANUAL_FIRST_TOP_UP_MAX_DAYS,
  MANUAL_TOP_UP_NOTE_PREFIX,
} from './first-wallet-top-up.sql';
import { LEGACY_MANUAL_TOP_UP_NOTE_PREFIX } from '../common/manual-top-up-note';
import {
  COUNTED_ATTENDANCE_STATUSES,
  OLD_DROPPED_MIN_SESSIONS,
  OLD_DROPPED_STUDENT_WHERE_SQL,
} from './dropped-student.sql';
import {
  DashboardService,
  buildPersonnelCostBreakdown,
  buildStaffPendingPayrollSources,
  formatCostStaffName,
  monthKeysIntersectingDateRange,
} from './dashboard.service';

describe('DashboardService staff training dashboard', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    class: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    makeupScheduleEvent: {
      findMany: jest.fn(),
    },
    studentExamSchedule: {
      findMany: jest.fn(),
    },
    staffInfo: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    customerCareService: {
      findMany: jest.fn(),
    },
    attendance: {
      groupBy: jest.fn(),
    },
    walletTransactionsHistory: {
      groupBy: jest.fn(),
    },
  };
  const dashboardCacheService = {
    wrapJson: jest.fn(
      async <T>(options: { loader: () => Promise<T> }): Promise<T> =>
        options.loader(),
    ),
  };
  const surveyRoundService = {
    getCurrentRound: jest.fn(async () => 6),
  };

  let service: DashboardService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-29T05:30:00.000Z'));
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.staffInfo.findMany.mockResolvedValue([]);
    prisma.staffInfo.count.mockResolvedValue(0);
    prisma.customerCareService.findMany.mockResolvedValue([]);
    prisma.attendance.groupBy.mockResolvedValue([]);
    prisma.walletTransactionsHistory.groupBy.mockResolvedValue([]);
    surveyRoundService.getCurrentRound.mockResolvedValue(6);
    service = new DashboardService(
      prisma as never,
      dashboardCacheService as never,
      surveyRoundService as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns training metrics only for staff with training role', async () => {
    prisma.class.findMany.mockResolvedValue([
      {
        id: 'class-1',
        scheduleEntries: [
          { dayOfWeek: 5, from: '10:00:00', to: '11:00:00' },
          { dayOfWeek: 2, from: '10:00:00', to: '11:00:00' },
        ],
      },
      {
        id: 'class-2',
        scheduleEntries: [{ dayOfWeek: 5, from: '14:00:00', to: '15:00:00' }],
      },
      {
        id: 'class-3',
        scheduleEntries: [{ dayOfWeek: 5, from: '', to: '17:00:00' }],
      },
    ]);
    prisma.makeupScheduleEvent.findMany.mockResolvedValue([
      { id: 'makeup-1', classId: 'class-3' },
    ]);
    prisma.studentExamSchedule.findMany.mockResolvedValue([
      {
        id: 'exam-1',
        student: {
          studentClasses: [{ classId: 'class-2' }, { classId: 'class-4' }],
        },
      },
    ]);

    const dashboard = await service.getStaffDashboard({
      staffId: 'training-1',
      staffRoles: [StaffRole.training],
      query: {},
    });

    expect(dashboard.training).toEqual({
      todayClassCount: 4,
      todayEventCount: 4,
      runningClassCount: 3,
      fixedScheduleSlotCount: 3,
    });

    const withoutTraining = await service.getStaffDashboard({
      staffId: 'teacher-1',
      staffRoles: [],
      query: {},
    });

    expect(withoutTraining.training).toBeUndefined();
  });

  it('returns expense dashboard only for staff with accountant_expense role', async () => {
    const dashboard = await service.getStaffDashboard({
      staffId: 'expense-accountant-1',
      staffRoles: [StaffRole.accountant_expense],
      query: { month: '05', year: '2026' },
    });

    expect(dashboard.accountant).toBeUndefined();
    expect(dashboard.accountantExpense).toMatchObject({
      period: {
        month: '05',
        year: '2026',
        viewMode: 'month',
      },
      summary: {
        totalIncurred: 0,
        totalPaid: 0,
        totalPending: 0,
        pendingStaffCount: 0,
        pendingStaffTotal: 0,
      },
      pendingStaff: [],
      pendingOperatingCosts: {
        totalAmount: 0,
        totalCount: 0,
        items: [],
      },
    });
    expect(dashboard.accountantExpense?.breakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'teacherCost', amount: 0 }),
        expect.objectContaining({ key: 'assistantCost', amount: 0 }),
        expect.objectContaining({ key: 'operatingCost', amount: 0 }),
      ]),
    );
  });

  it('hides staff payouts from accountant_income-only dashboard (#270)', async () => {
    const dashboard = await service.getStaffDashboard({
      staffId: 'income-accountant-1',
      staffRoles: [StaffRole.accountant_income],
      query: { month: '05', year: '2026' },
    });

    expect(dashboard.accountant?.staffPayoutsVisible).toBe(false);
    expect(dashboard.accountant).not.toHaveProperty('unpaidStaff');
    expect(dashboard.accountant?.financialOverview.summary).not.toHaveProperty(
      'pendingPayrollTotal',
    );
    expect(
      dashboard.accountant?.financialOverview.breakdown.map((item) => item.key),
    ).toEqual(expect.not.arrayContaining(['teacherCost', 'fixedSalaryCost']));
  });

  it('shows staff payouts when accountant_income also holds accountant_expense (#270)', async () => {
    const dashboard = await service.getStaffDashboard({
      staffId: 'both-accountant-1',
      staffRoles: [StaffRole.accountant_income, StaffRole.accountant_expense],
      query: { month: '05', year: '2026' },
    });

    expect(dashboard.accountant?.staffPayoutsVisible).toBe(true);
    expect(dashboard.accountant?.unpaidStaff).toEqual(expect.any(Array));
    expect(dashboard.accountant?.financialOverview.summary).toHaveProperty(
      'pendingPayrollTotal',
    );
  });

  it('returns paginated expiring action alerts with meta total', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        studentId: 'student-1',
        studentName: 'An',
        classNames: 'Lớp A',
        ownerName: 'CSKH 1',
        accountBalance: 100000,
        referenceTuition: 100000,
        remainingSessions: 1,
        debtAmount: 0,
        totalCount: 3,
        totalAmount: 300000,
      },
    ]);

    const result = await service.getAdminActionAlerts({
      group: 'expiring',
      month: '05',
      year: '2026',
      page: 1,
      limit: 20,
    });

    expect(result.meta).toEqual({ total: 3, page: 1, limit: 20 });
    expect(result.data).toEqual([
      expect.objectContaining({
        type: 'Sắp hết tiền',
        targetType: 'student',
        targetId: 'student-1',
        subject: 'An · Lớp A',
      }),
    ]);
  });

  it('keeps an inactive staff with unpaid amounts in payroll alerts', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        staffId: 'staff-left',
        staffName: 'Bình',
        staffStatus: 'inactive',
        sessionAmount: 400000,
        bonusAmount: 0,
        customerCareAmount: 0,
        lessonAmount: 0,
        extraAllowanceAmount: 0,
        fixedSalaryAmount: 0,
        assistantAmount: 0,
        trainingManagerAmount: 0,
        lessonPlanHeadAmount: 0,
        totalUnpaid: 400000,
        totalCount: 1,
        totalAmount: 400000,
      },
    ]);

    const result = await service.getAdminActionAlerts({
      group: 'payroll',
      month: '05',
      year: '2026',
      page: 1,
      limit: 20,
    });

    const [query] = prisma.$queryRaw.mock.calls[0] as [{ strings: string[] }];
    expect(query.strings.join('')).not.toContain(
      "staff_info.status = 'active'",
    );
    expect(result.data).toEqual([
      expect.objectContaining({ targetId: 'staff-left', amount: 400000 }),
    ]);
    expect(result.data[0]?.subject).toMatch(/^Bình \(Đã nghỉ\) · /);
  });

  it('returns paginated missing-survey class action alerts with meta total', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        classId: 'class-1',
        name: 'Lớp chưa báo cáo',
        surveyId: 'survey-1',
        surveyName: 'Kiểm tra định kỳ lần 8',
        startDate: new Date('2026-08-17T00:00:00.000Z'),
        endDate: new Date('2026-08-24T00:00:00.000Z'),
        teacherNames: 'Thầy Tuấn',
        totalCount: 2,
      },
    ]);

    const result = await service.getAdminActionAlerts({
      group: 'class',
      month: '05',
      year: '2026',
      page: 2,
      limit: 10,
    });

    expect(result.meta).toEqual({ total: 2, page: 2, limit: 10 });
    expect(result.data).toEqual([
      expect.objectContaining({
        type: 'Lớp cảnh báo',
        targetType: 'class',
        targetId: 'class-1',
        owner: 'Gia sư: Thầy Tuấn',
        amount: 0,
        due: 'Kiểm tra định kỳ lần 8',
        detail: 'Chưa báo cáo: Kiểm tra định kỳ lần 8',
      }),
    ]);
  });
});

describe('DashboardService CSKH dashboard clarity', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    class: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    makeupScheduleEvent: {
      findMany: jest.fn(),
    },
    studentExamSchedule: {
      findMany: jest.fn(),
    },
    staffInfo: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    customerCareService: {
      findMany: jest.fn(),
    },
    attendance: {
      groupBy: jest.fn(),
    },
    walletTransactionsHistory: {
      groupBy: jest.fn(),
    },
  };
  const dashboardCacheService = {
    wrapJson: jest.fn(
      async <T>(options: { loader: () => Promise<T> }): Promise<T> =>
        options.loader(),
    ),
  };
  const surveyRoundService = {
    getCurrentRound: jest.fn(async () => 6),
  };

  let service: DashboardService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-15T05:30:00.000Z'));
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.staffInfo.findMany.mockResolvedValue([]);
    prisma.staffInfo.count.mockResolvedValue(0);
    prisma.customerCareService.findMany.mockResolvedValue([]);
    prisma.attendance.groupBy.mockResolvedValue([]);
    prisma.walletTransactionsHistory.groupBy.mockResolvedValue([]);
    surveyRoundService.getCurrentRound.mockResolvedValue(6);
    service = new DashboardService(
      prisma as never,
      dashboardCacheService as never,
      surveyRoundService as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('scopes customer-care learned tuition and wallet topups to the selected month', async () => {
    prisma.customerCareService.findMany.mockResolvedValue([
      {
        student: {
          id: 'student-1',
          status: 'active',
          createdAt: new Date('2026-05-01T00:00:00.000Z'),
          dropOutDate: null,
        },
      },
    ]);
    prisma.attendance.groupBy.mockResolvedValue([
      {
        studentId: 'student-1',
        _sum: { tuitionFee: 450000 },
      },
    ]);
    prisma.walletTransactionsHistory.groupBy.mockResolvedValue([
      {
        studentId: 'student-1',
        type: 'topup',
        _sum: { amount: 1200000 },
      },
    ]);

    const dashboard = await service.getStaffDashboard({
      staffId: 'cskh-1',
      staffRoles: [StaffRole.customer_care],
      query: { month: '05', year: '2026' },
    });

    expect(dashboard.customerCare).toMatchObject({
      learnedTuitionTotal: 450000,
      topupTotal: 1200000,
    });
    expect(prisma.attendance.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: {
            in: [AttendanceStatus.present, AttendanceStatus.excused],
          },
          session: {
            date: {
              gte: new Date(Date.UTC(2026, 4, 1)),
              lt: new Date(Date.UTC(2026, 5, 1)),
            },
          },
        }),
      }),
    );
    expect(prisma.walletTransactionsHistory.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: {
            gte: new Date(Date.UTC(2026, 4, 1)),
            lt: new Date(Date.UTC(2026, 5, 1)),
          },
        }),
      }),
    );
  });

  it('includes a self row in assistant sales breakdown when dual-role', async () => {
    prisma.staffInfo.findMany.mockImplementation(
      async (args: {
        where?: {
          id?: { in?: string[] };
          customerCareManagedByStaffId?: string;
        };
      }) => {
        if (args.where?.customerCareManagedByStaffId) {
          return [
            {
              id: 'managed-cskh-1',
              user: { first_name: 'Lan', last_name: 'CSKH' },
            },
          ];
        }

        if (args.where?.id?.in?.includes('assistant-1')) {
          return [
            {
              id: 'assistant-1',
              user: { first_name: 'Minh', last_name: 'Trợ lí' },
            },
          ];
        }

        if (args.where?.id?.in?.includes('managed-cskh-1')) {
          return [
            {
              id: 'managed-cskh-1',
              user: { first_name: 'Lan', last_name: 'CSKH' },
            },
          ];
        }

        return [];
      },
    );
    prisma.customerCareService.findMany.mockResolvedValue([
      {
        staffId: 'managed-cskh-1',
        student: { id: 'student-managed', status: 'active' },
      },
      {
        staffId: 'assistant-1',
        student: { id: 'student-self', status: 'active' },
      },
    ]);
    prisma.$queryRaw.mockImplementation(
      async (query: { strings: string[] }) => {
        const sql = query.strings.join('');

        if (sql.includes('scoped_students')) {
          return [
            {
              activeStudentsCount: 2,
              newStudentsThisMonth: 0,
              droppedStudentsThisMonth: 0,
            },
          ];
        }

        if (sql.includes('"monthlyRevenue"')) {
          return [
            {
              staffId: 'managed-cskh-1',
              monthlyRevenue: 5000000,
            },
            {
              staffId: 'assistant-1',
              monthlyRevenue: 1500000,
            },
          ];
        }

        if (sql.includes('"debtStudentCount"')) {
          return [
            {
              staffId: 'managed-cskh-1',
              debtStudentCount: 1,
              totalDebtAmount: 300000,
            },
            {
              staffId: 'assistant-1',
              debtStudentCount: 0,
              totalDebtAmount: 0,
            },
          ];
        }

        return [];
      },
    );

    const dashboard = await service.getStaffDashboard({
      staffId: 'assistant-1',
      staffRoles: [StaffRole.sale_customer_care_head, StaffRole.customer_care],
      query: { month: '05', year: '2026' },
    });

    expect(dashboard.assistant?.salesCsStaffBreakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          staffId: 'managed-cskh-1',
          staffName: 'CSKH Lan',
          monthlyRevenue: 5000000,
        }),
        expect.objectContaining({
          staffId: 'assistant-1',
          staffName: '(Tôi)',
          monthlyRevenue: 1500000,
        }),
      ]),
    );
  });
});

describe('DashboardService new students by first wallet top-up', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    class: { findMany: jest.fn(), count: jest.fn() },
    makeupScheduleEvent: { findMany: jest.fn() },
    studentExamSchedule: { findMany: jest.fn() },
    staffInfo: { findMany: jest.fn(), count: jest.fn() },
    customerCareService: { findMany: jest.fn() },
    attendance: { groupBy: jest.fn() },
    walletTransactionsHistory: { groupBy: jest.fn() },
  };
  const dashboardCacheService = {
    wrapJson: jest.fn(
      async <T>(options: { loader: () => Promise<T> }): Promise<T> =>
        options.loader(),
    ),
  };
  const surveyRoundService = {
    getCurrentRound: jest.fn(() => Promise.resolve(6)),
  };
  // Học sinh nạp QR lần đầu 10/09, nạp tiếp 05/10 và 02/11: chỉ là mới ở tháng 9.
  const firstTopUpAt = new Date('2026-09-10T03:00:00.000Z');

  let service: DashboardService;

  const isFirstTopUpCountQuery = (sql: Prisma.Sql) =>
    sql.sql.includes('"newStudentsCount"') &&
    sql.sql.includes('first_wallet_top_up');

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-15T05:30:00.000Z'));
    jest.clearAllMocks();
    prisma.$queryRaw.mockImplementation((sql: Prisma.Sql) => {
      if (!isFirstTopUpCountQuery(sql)) return Promise.resolve([]);
      const [monthStart, monthEnd] = sql.values.filter(
        (value): value is Date => value instanceof Date,
      );
      const inPeriod = firstTopUpAt >= monthStart && firstTopUpAt < monthEnd;
      return Promise.resolve([{ newStudentsCount: inPeriod ? 1 : 0 }]);
    });
    prisma.staffInfo.findMany.mockResolvedValue([]);
    prisma.staffInfo.count.mockResolvedValue(0);
    prisma.customerCareService.findMany.mockResolvedValue([
      {
        student: {
          id: 'student-1',
          status: 'active',
          dropOutDate: null,
          // Hồ sơ tạo 28/08, nạp đầu 10/09: khối CSKH đếm ở tháng 8.
          createdAt: new Date('2026-08-28T02:00:00.000Z'),
        },
      },
    ]);
    prisma.attendance.groupBy.mockResolvedValue([]);
    prisma.walletTransactionsHistory.groupBy.mockResolvedValue([]);
    service = new DashboardService(
      prisma as never,
      dashboardCacheService as never,
      surveyRoundService as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('builds monthly trend month starts without raw TO_DATE on free-text month columns', async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    await service['getMonthlyTrend']({ anchorMonthKey: '2026-11' });

    const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
    // Một dòng `2026-Nov` từng làm TO_DATE ném lỗi → cả dashboard tháng trả 500.
    expect(sql.sql).not.toMatch(/TO_DATE\(CONCAT\(/);
    for (const column of [
      'bonuses.month',
      'extra_allowances.month',
      'staff_fixed_salary_payables.month',
      'cost_extend.month',
    ]) {
      expect(sql.sql).toContain(
        `CASE WHEN BTRIM(${column}::text) ~ '^[1-9][0-9]{3}-(0?[1-9]|1[0-2])$'`,
      );
    }
    expect(sql.sql).toContain("date_trunc('month', cost_extend.date)::date");
  });

  it('counts only qualifying top-ups and keeps the earliest one', () => {
    expect(FIRST_WALLET_TOP_UP_SQL.sql).toContain(
      'MIN(wallet_transactions_history.created_at) AS first_top_up_at',
    );
    expect(FIRST_WALLET_TOP_UP_SQL.sql).toContain(
      "student_wallet_sepay_orders.status::text = 'completed'",
    );
    expect(FIRST_WALLET_TOP_UP_SQL.sql).toContain(
      "student_wallet_direct_topup_requests.status::text = 'approved'",
    );
    expect(FIRST_WALLET_TOP_UP_SQL.sql).toContain(
      'GROUP BY wallet_transactions_history.student_id',
    );
  });

  it('counts a manual top-up as the registration top-up only when it is the first wallet transaction', () => {
    const { sql, values } = FIRST_WALLET_TOP_UP_SQL;
    expect(values).toContain(`${MANUAL_TOP_UP_NOTE_PREFIX}%`);
    expect(values).toContain(MANUAL_FIRST_TOP_UP_MAX_DAYS);
    expect(sql).toContain(
      'earlier_wallet_transaction.created_at < wallet_transactions_history.created_at',
    );
    expect(sql).toContain('manual_top_up_student.created_at + make_interval');
  });

  it.each([
    ['08', 1],
    ['09', 0],
    ['10', 0],
    ['11', 0],
  ])(
    'counts a CSKH new student by profile creation month, not first top-up (%s)',
    async (month, expected) => {
      const dashboard = await service.getStaffDashboard({
        staffId: 'cskh-1',
        staffRoles: [StaffRole.customer_care],
        query: { month, year: '2026' },
      });

      expect(dashboard.customerCare?.newStudentsThisMonth).toBe(expected);
    },
  );

  it('uses the first top-up for system-wide churn counts instead of profile creation', async () => {
    prisma.$queryRaw.mockResolvedValue([
      {
        newStudentsThisMonth: 3,
        droppedStudentsThisMonth: 1,
        trialDroppedStudentsThisMonth: 2,
      },
    ]);

    await expect(
      service['getStudentChurnCounts']({
        monthStart: new Date('2026-09-01T00:00:00.000Z'),
        monthEnd: new Date('2026-10-01T00:00:00.000Z'),
      }),
    ).resolves.toEqual({
      newStudentsThisMonth: 3,
      droppedStudentsThisMonth: 1,
      trialDroppedStudentsThisMonth: 2,
    });
    const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
    expect(sql.sql).toContain(FIRST_WALLET_TOP_UP_SQL.sql);
    expect(sql.sql).not.toContain('student_info.created_at');
  });

  it('defines Học sinh cũ nghỉ as qualifying top-up + ≥2 present/excused/trial sessions', () => {
    const { sql, values } = OLD_DROPPED_STUDENT_WHERE_SQL;
    expect(OLD_DROPPED_MIN_SESSIONS).toBe(2);
    expect([...COUNTED_ATTENDANCE_STATUSES].sort()).toEqual(
      [
        AttendanceStatus.excused,
        AttendanceStatus.present,
        AttendanceStatus.trial,
      ].sort(),
    );
    expect(values).not.toContain(AttendanceStatus.absent);
    expect(values).toEqual(
      expect.arrayContaining([...COUNTED_ATTENDANCE_STATUSES, 2]),
    );
    expect(sql).toContain('wallet_transactions_history.type');
    expect(sql).toContain('counted_attendance.student_id = student_info.id');
  });

  it('counts every positive manual top-up (new and legacy notes) toward Học sinh cũ nghỉ', () => {
    const { sql, values } = OLD_DROPPED_STUDENT_WHERE_SQL;
    expect(values).toEqual(
      expect.arrayContaining([
        `${MANUAL_TOP_UP_NOTE_PREFIX}%`,
        `${LEGACY_MANUAL_TOP_UP_NOTE_PREFIX}%`,
      ]),
    );
    expect(sql).toContain('wallet_transactions_history.amount > 0');
  });

  it('returns the drop-out reason on dropped churn rows only', async () => {
    prisma.$queryRaw.mockResolvedValue([
      {
        studentId: 's1',
        studentName: 'A',
        className: 'L1',
        eventDate: new Date('2026-09-10T00:00:00.000Z'),
        dropOutReason: '  Lịch học bận ',
      },
    ]);

    const rows = await service.getAdminStudentChurnDetails({
      type: 'trial_dropped',
      month: '09',
      year: '2026',
    });

    expect(rows[0].dropOutReason).toBe('Lịch học bận');
    const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
    expect(sql.sql).toContain('student_info.drop_out_reason');
    expect(sql.sql).toContain('NOT (');
  });

  it('splits dropped students into old (paid + ≥2 counted sessions) and trial', async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    await service['getStudentChurnCounts']({
      monthStart: new Date('2026-09-01T00:00:00.000Z'),
      monthEnd: new Date('2026-10-01T00:00:00.000Z'),
    });

    const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
    expect(sql.sql).toContain(OLD_DROPPED_STUDENT_WHERE_SQL.sql);
    expect(sql.sql).toContain('WHERE NOT is_old');
  });
});

describe('DashboardService customer source stats', () => {
  const prisma = { $queryRaw: jest.fn() };

  it('always lists the four customer sources in closed-set order, Người quen last', async () => {
    prisma.$queryRaw.mockResolvedValue([
      { customerSource: 'acquaintance', studentCount: 3, revenue: 300 },
      { customerSource: 'tiktok', studentCount: 1, revenue: 100 },
    ]);
    const service = new DashboardService(
      prisma as never,
      {} as never,
      {} as never,
    );

    const rows = (await service['getCustomerSourceStats']({
      monthStart: new Date('2026-09-01T00:00:00.000Z'),
      monthEnd: new Date('2026-10-01T00:00:00.000Z'),
    })) as Array<{ key: string; label: string; studentCount: number }>;

    expect(rows.map((row) => row.key)).toEqual([
      'tiktok',
      'fanpage_hoc_tin',
      'fanpage_luyen_tin',
      'acquaintance',
    ]);
    expect(rows.find((row) => row.key === 'acquaintance')).toMatchObject({
      label: 'Người quen',
      studentCount: 3,
    });
    expect(rows.find((row) => row.key === 'fanpage_hoc_tin')).toMatchObject({
      studentCount: 0,
    });
  });

  it('counts only new students of the period, keeping those without lessons', async () => {
    prisma.$queryRaw.mockReset();
    prisma.$queryRaw.mockResolvedValue([
      { customerSource: 'tiktok', studentCount: 2, revenue: 300 },
      { customerSource: 'acquaintance', studentCount: 1, revenue: 100 },
    ]);
    const service = new DashboardService(
      prisma as never,
      {} as never,
      {} as never,
    );

    const rows = (await service['getCustomerSourceStats']({
      monthStart: new Date('2026-09-01T00:00:00.000Z'),
      monthEnd: new Date('2026-10-01T00:00:00.000Z'),
    })) as Array<{ key: string; sharePercent: number }>;

    const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
    expect(sql.sql).toContain(FIRST_WALLET_TOP_UP_SQL.sql);
    expect(sql.sql).toMatch(
      /FROM new_students[\s\S]*LEFT JOIN new_student_revenue/,
    );
    expect(rows.reduce((sum, row) => sum + row.sharePercent, 0)).toBeCloseTo(
      100,
    );
  });
});

describe('DashboardService financial export', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    costExtend: {
      findMany: jest.fn(),
    },
  };
  const dashboardCacheService = {
    wrapJson: jest.fn(
      async <T>(options: { loader: () => Promise<T> }): Promise<T> =>
        options.loader(),
    ),
  };
  const surveyRoundService = {
    getCurrentRound: jest.fn(async () => 6),
  };

  let service: DashboardService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-03T05:30:00.000Z'));
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.costExtend.findMany.mockResolvedValue([]);
    service = new DashboardService(
      prisma as never,
      dashboardCacheService as never,
      surveyRoundService as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function mockFinancialExportQueries(options?: {
    revenueRows?: Array<{
      studentId: string;
      studentName: string;
      className: string;
      totalAmount: number;
      attendanceCount: number;
    }>;
    staffRows?: Array<{
      staffId: string;
      staffName: string;
      sessionAmount: number;
      bonusAmount: number;
      customerCareAmount: number;
      lessonAmount: number;
      extraAllowanceAmount: number;
      fixedSalaryAmount: number;
      assistantAmount: number;
      trainingManagerAmount: number;
      lessonPlanHeadAmount: number;
      totalCost: number;
    }>;
    topupTotal?: number;
    revenueTotal?: number;
    personnelCost?: number;
    otherCost?: number;
  }) {
    const revenueRows = options?.revenueRows ?? [
      {
        studentId: 'st-1',
        studentName: 'Nguyen Van A',
        className: 'VIP-01',
        totalAmount: 1_200_000,
        attendanceCount: 4,
      },
    ];
    const staffRows = options?.staffRows ?? [
      {
        staffId: 'staff-1',
        staffName: 'Gia su B',
        sessionAmount: 400_000,
        bonusAmount: 0,
        customerCareAmount: 0,
        lessonAmount: 0,
        extraAllowanceAmount: 0,
        fixedSalaryAmount: 0,
        assistantAmount: 0,
        trainingManagerAmount: 0,
        lessonPlanHeadAmount: 0,
        totalCost: 400_000,
      },
    ];
    const topupTotal = options?.topupTotal ?? 2_000_000;
    const revenueTotal = options?.revenueTotal ?? 1_200_000;
    const personnelCost = options?.personnelCost ?? 400_000;
    const otherCost = options?.otherCost ?? 100_000;

    prisma.$queryRaw.mockImplementation(
      async (query: { strings: string[] }) => {
        const sql = query.strings.join('');

        if (sql.includes("wallet_transactions_history.type::text = 'topup'")) {
          return [{ totalAmount: topupTotal }];
        }

        if (sql.includes('STRING_AGG(DISTINCT classes.name')) {
          return revenueRows;
        }

        if (sql.includes('staff_base AS')) {
          return staffRows;
        }

        if (sql.includes('generate_series') || sql.includes('month_series')) {
          return [
            {
              monthStart: new Date('2026-08-01T00:00:00.000Z'),
              revenue: revenueTotal,
              teacherCost: personnelCost,
              customerCareCost: 0,
              lessonCost: 0,
              bonusCost: 0,
              extraAllowanceCost: 0,
              fixedSalaryCost: 0,
              assistantCost: 0,
              trainingManagerCost: 0,
              lessonPlanHeadCost: 0,
              operatingCost: otherCost,
            },
          ];
        }

        if (sql.includes('range_revenue')) {
          return [
            {
              revenue: revenueTotal,
              teacherCost: personnelCost,
              customerCareCost: 0,
              lessonCost: 0,
              bonusCost: 0,
              extraAllowanceCost: 0,
              fixedSalaryCost: 0,
              assistantCost: 0,
              trainingManagerCost: 0,
              lessonPlanHeadCost: 0,
              operatingCost: otherCost,
            },
          ];
        }

        return [];
      },
    );

    prisma.costExtend.findMany.mockResolvedValue([
      {
        id: 'cost-1',
        description: 'Thue van phong',
        category: 'van-hanh',
        amount: otherCost,
        date: new Date('2026-08-02T00:00:00.000Z'),
        month: '2026-08',
      },
    ]);
  }

  it('returns per-student revenue items for month mode', async () => {
    mockFinancialExportQueries();

    const result = await service.getAdminFinancialExport({
      month: '08',
      year: '2026',
    });

    expect(result.period).toEqual(
      expect.objectContaining({
        month: '08',
        year: '2026',
        viewMode: 'month',
      }),
    );
    expect(result.summary).toEqual(
      expect.objectContaining({
        topup: 2_000_000,
        revenue: 1_200_000,
        personnelCost: 400_000,
        otherCost: 100_000,
        profit: 700_000,
        totalIn: 1_500_000,
      }),
    );
    expect(result.revenueItems).toEqual([
      {
        studentId: 'st-1',
        studentName: 'Nguyen Van A',
        className: 'VIP-01',
        amount: 1_200_000,
        attendanceCount: 4,
      },
    ]);
    expect(result.personnelItems[0]).toEqual(
      expect.objectContaining({
        staffId: 'staff-1',
        staffName: 'Gia su B',
        amount: 400_000,
      }),
    );
    expect(result.otherCostItems).toEqual([
      expect.objectContaining({
        id: 'cost-1',
        label: 'Thue van phong',
        amount: 100_000,
      }),
    ]);
    expect(result.meta.revenueTruncated).toBe(false);
  });

  it('includes closed-month fixed salary in personnel cost totals', async () => {
    mockFinancialExportQueries({
      personnelCost: 400_000,
    });
    prisma.$queryRaw.mockImplementation(
      async (query: { strings: string[] }) => {
        const sql = query.strings.join('');
        if (sql.includes("wallet_transactions_history.type::text = 'topup'")) {
          return [{ totalAmount: 2_000_000 }];
        }
        if (sql.includes('STRING_AGG(DISTINCT classes.name')) {
          return [
            {
              studentId: 'st-1',
              studentName: 'Nguyen Van A',
              className: 'VIP-01',
              totalAmount: 1_200_000,
              attendanceCount: 4,
            },
          ];
        }
        if (sql.includes('staff_base AS')) {
          return [
            {
              staffId: 'staff-1',
              staffName: 'Gia su B',
              staffStatus: 'inactive',
              sessionAmount: 400_000,
              bonusAmount: 0,
              customerCareAmount: 0,
              lessonAmount: 0,
              extraAllowanceAmount: 0,
              fixedSalaryAmount: 150_000,
              assistantAmount: 0,
              trainingManagerAmount: 0,
              lessonPlanHeadAmount: 0,
              totalCost: 550_000,
            },
          ];
        }
        if (sql.includes('generate_series') || sql.includes('month_series')) {
          return [
            {
              monthStart: new Date('2026-08-01T00:00:00.000Z'),
              revenue: 1_200_000,
              teacherCost: 400_000,
              customerCareCost: 0,
              lessonCost: 0,
              bonusCost: 0,
              extraAllowanceCost: 0,
              fixedSalaryCost: 150_000,
              assistantCost: 0,
              trainingManagerCost: 0,
              lessonPlanHeadCost: 0,
              operatingCost: 100_000,
            },
          ];
        }
        return [];
      },
    );

    const result = await service.getAdminFinancialExport({
      month: '08',
      year: '2026',
    });

    expect(result.summary.personnelCost).toBe(550_000);
    expect(result.summary.profit).toBe(550_000);
    expect(result.personnelItems[0]?.note).toContain('Lương cứng');
    // Nhân sự đã nghỉ vẫn tính chi phí, tên gắn nhãn.
    expect(result.personnelItems[0]?.staffName).toBe('Gia su B (Đã nghỉ)');
  });

  it('returns per-student revenue items for date-range mode', async () => {
    mockFinancialExportQueries({
      revenueRows: [
        {
          studentId: 'st-2',
          studentName: 'Tran Thi C',
          className: 'BASIC-02',
          totalAmount: 900_000,
          attendanceCount: 3,
        },
      ],
      revenueTotal: 900_000,
      personnelCost: 200_000,
      otherCost: 50_000,
      topupTotal: 1_000_000,
    });

    const result = await service.getAdminFinancialExport({
      dateFrom: '2026-01-01',
      dateTo: '2026-08-03',
    });

    expect(result.period).toEqual(
      expect.objectContaining({
        viewMode: 'range',
        dateFrom: '2026-01-01',
        dateTo: '2026-08-03',
      }),
    );
    expect(result.revenueItems).toEqual([
      {
        studentId: 'st-2',
        studentName: 'Tran Thi C',
        className: 'BASIC-02',
        amount: 900_000,
        attendanceCount: 3,
      },
    ]);
    expect(result.summary.revenue).toBe(900_000);
    expect(result.summary.profit).toBe(650_000);
    expect(result.summary.totalIn).toBe(750_000);
  });

  it('marks revenueTruncated when more student rows than limit', async () => {
    mockFinancialExportQueries({
      revenueRows: [
        {
          studentId: 'st-1',
          studentName: 'A',
          className: 'C1',
          totalAmount: 100,
          attendanceCount: 1,
        },
        {
          studentId: 'st-2',
          studentName: 'B',
          className: 'C2',
          totalAmount: 90,
          attendanceCount: 1,
        },
      ],
    });

    const result = await service.getAdminFinancialExport({
      month: '08',
      year: '2026',
      limit: 1,
    });

    expect(result.revenueItems).toHaveLength(1);
    expect(result.meta.revenueItemCount).toBe(1);
    expect(result.meta.revenueTruncated).toBe(true);
  });
});

describe('monthKeysIntersectingDateRange', () => {
  it('takes whole bonus months touched by a partial date range', () => {
    expect(monthKeysIntersectingDateRange('2026-09-15', '2026-10-03')).toEqual({
      fromMonthKey: '2026-09',
      toMonthKeyExclusive: '2026-11',
    });
  });

  it('keeps a range inside one month to that month', () => {
    expect(monthKeysIntersectingDateRange('2026-10-01', '2026-10-31')).toEqual({
      fromMonthKey: '2026-10',
      toMonthKeyExclusive: '2026-11',
    });
  });

  it('rolls the exclusive bound over a year end', () => {
    expect(monthKeysIntersectingDateRange('2026-12-20', '2026-12-20')).toEqual({
      fromMonthKey: '2026-12',
      toMonthKeyExclusive: '2027-01',
    });
  });
});

describe('buildPersonnelCostBreakdown', () => {
  const emptyRow = {
    sessionAmount: 0,
    bonusRewardAmount: 0,
    bonusPenaltyAmount: 0,
    customerCareAmount: 0,
    lessonAmount: 0,
    extraAllowanceAmount: 0,
    fixedSalaryAmount: 0,
    assistantAmount: 0,
    trainingManagerAmount: 0,
    lessonPlanHeadAmount: 0,
  };

  it('splits reward and penalty of the same month into separate sources', () => {
    const breakdown = buildPersonnelCostBreakdown({
      ...emptyRow,
      sessionAmount: 1_000_000,
      bonusRewardAmount: '500000',
      bonusPenaltyAmount: '-200000',
    });

    expect(breakdown.sourceAmounts).toEqual({
      'teacher-cost': 1_000_000,
      'bonus-reward-cost': 500_000,
      'bonus-penalty-cost': -200_000,
    });
    expect(breakdown.note).toBe(
      [
        `Dạy ${(1_000_000).toLocaleString('vi-VN')}đ`,
        `Thưởng ${(500_000).toLocaleString('vi-VN')}đ`,
        `Phạt ${(-200_000).toLocaleString('vi-VN')}đ`,
      ].join(' • '),
    );
  });

  it('keeps the penalty negative for a penalty-only staff', () => {
    expect(
      buildPersonnelCostBreakdown({ ...emptyRow, bonusPenaltyAmount: -50_000 }),
    ).toEqual({
      note: `Phạt ${(-50_000).toLocaleString('vi-VN')}đ`,
      sourceAmounts: { 'bonus-penalty-cost': -50_000 },
    });
  });

  it('falls back to a placeholder note when nothing is recorded', () => {
    expect(buildPersonnelCostBreakdown(emptyRow)).toEqual({
      note: 'Không có chi phí chi tiết.',
      sourceAmounts: {},
    });
  });
});

describe('buildStaffPendingPayrollSources', () => {
  const emptyRow = {
    sessionAmount: 0,
    customerCareAmount: 0,
    lessonAmount: 0,
    bonusAmount: 0,
    extraAllowanceAmount: 0,
    fixedSalaryAmount: 0,
    assistantAmount: 0,
    trainingManagerAmount: 0,
    lessonPlanHeadAmount: 0,
  };

  it('keys every pending source, fixed salary included', () => {
    const breakdown = buildStaffPendingPayrollSources({
      ...emptyRow,
      sessionAmount: 300_000,
      fixedSalaryAmount: '5000000',
      assistantAmount: 100_000,
      trainingManagerAmount: 50_000,
      lessonPlanHeadAmount: '88451',
    });

    expect(breakdown.sourceAmounts).toEqual({
      'pending-session': 300_000,
      'pending-fixed-salary': 5_000_000,
      'pending-assistant': 100_000,
      'pending-training-manager': 50_000,
      'pending-lesson-plan-head': 88_451,
    });
    expect(breakdown.note).toBe(
      [
        `Buổi dạy ${(300_000).toLocaleString('vi-VN')}đ`,
        `Lương cứng ${(5_000_000).toLocaleString('vi-VN')}đ`,
        `Hoa hồng trưởng phòng ${(100_000).toLocaleString('vi-VN')}đ`,
        `QL lớp ${(50_000).toLocaleString('vi-VN')}đ`,
        `Hoa hồng TGA ${(88_451).toLocaleString('vi-VN')}đ`,
      ].join(' • '),
    );
  });

  it('skips zero and negative amounts', () => {
    expect(
      buildStaffPendingPayrollSources({ ...emptyRow, bonusAmount: -20_000 }),
    ).toEqual({
      note: 'Không có khoản pending chi tiết.',
      sourceAmounts: {},
    });
  });
});

describe('formatCostStaffName', () => {
  it('labels only inactive staff', () => {
    expect(
      formatCostStaffName({ staffName: 'An', staffStatus: StaffStatus.active }),
    ).toBe('An');
    expect(
      formatCostStaffName({
        staffName: 'An',
        staffStatus: StaffStatus.inactive,
      }),
    ).toBe('An (Đã nghỉ)');
  });
});
