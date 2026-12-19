jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

import { NET_TOPUP_PRISMA_WHERE } from '../common/wallet-net-topup';
import { Prisma } from '../../generated/client';
import { DashboardService } from './dashboard.service';

describe('DashboardService net topup', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    walletTransactionsHistory: { findMany: jest.fn() },
    costExtend: { findMany: jest.fn() },
  };
  const cache = {
    wrapJson: jest.fn(async <T>(options: { loader: () => Promise<T> }) =>
      options.loader(),
    ),
  };
  let service: DashboardService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.walletTransactionsHistory.findMany.mockResolvedValue([]);
    prisma.costExtend.findMany.mockResolvedValue([]);
    service = new DashboardService(
      prisma as never,
      cache as never,
      {} as never,
    );
  });

  it.each([
    { month: '12', year: '2026' },
    { dateFrom: '2026-12-01', dateTo: '2026-12-31' },
  ])(
    'returns signed withdrawals and reconciled cumulative totals: %j',
    async (query) => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'withdrawal',
          dateTime: new Date('2026-12-18T15:25:43Z'),
          studentName: 'Student',
          amount: -1_110_000,
          cumulativeAfter: -100_000,
          note: null,
        },
      ]);
      const rows = await service.getAdminTopupHistory(query);
      expect(rows[0]).toMatchObject({
        amount: -1_110_000,
        cumulativeBefore: 1_010_000,
        cumulativeAfter: -100_000,
      });
      expect(rows[0].note).toContain('Rút tiền: -');
      const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
      expect(sql.sql).toContain("type::text = 'loan'");
      expect(sql.sql).toContain("type::text = 'loan' THEN -COALESCE(");
      expect(sql.values).toContainEqual(new Date('2026-12-01T00:00:00Z'));
      expect(sql.values).toContainEqual(new Date('2027-01-01T00:00:00Z'));
    },
  );

  it('uses the same net total for KPI detail and includes withdrawals in its rows', async () => {
    prisma.$queryRaw.mockImplementation((sql: Prisma.Sql) =>
      Promise.resolve(
        sql.sql.includes('WITH topup_rows')
          ? [
              {
                id: 'loan',
                dateTime: new Date('2026-12-07'),
                studentName: 'Student',
                amount: -1_047_000,
                cumulativeAfter: 24_265_677,
              },
            ]
          : [{ totalAmount: 24_265_677 }],
      ),
    );
    const detail = await service.getAdminFinancialDetail({
      rowKey: 'topup',
      month: '12',
      year: '2026',
    });
    expect(detail.amount).toBe(24_265_677);
    expect(detail.items[0].amount).toBe(-1_047_000);
    expect(detail.description).toContain('hoàn tiền phụ huynh');
    const [cacheOptions] = cache.wrapJson.mock.calls[0] as unknown as [
      { key: string },
    ];
    expect(cacheOptions.key).toContain('net-topup-v2');
  });

  it('includes withdrawals in cashflow detail without treating tuition as cash withdrawals', async () => {
    jest
      .spyOn(service as never, 'getMonthlyTopupTotal' as never)
      .mockResolvedValue(24_265_677 as never);
    jest.spyOn(service as never, 'getMonthlyTrend' as never).mockResolvedValue([
      {
        month: '12',
        year: '2026',
        monthKey: '2026-12',
        personnelCost: 7_784_000,
        otherCost: 450_000,
      },
    ] as never);
    jest
      .spyOn(service as never, 'getPersonnelStaffCosts' as never)
      .mockResolvedValue([] as never);
    prisma.walletTransactionsHistory.findMany.mockResolvedValue([
      {
        id: 'loan',
        type: 'loan',
        amount: 1_047_000,
        date: new Date('2026-12-07'),
        note: 'Học sinh nghỉ',
        student: { fullName: 'Student' },
      },
    ]);
    const detail = await service.getAdminFinancialDetail({
      rowKey: 'total-in',
      month: '12',
      year: '2026',
    });
    expect(detail.amount).toBe(16_031_677);
    expect(detail.items[0]).toMatchObject({
      amount: -1_047_000,
      label: 'Rút tiền - Học sinh Student',
      secondaryLabel: 'Dòng tiền vào',
    });
    expect(prisma.walletTransactionsHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...NET_TOPUP_PRISMA_WHERE,
          createdAt: {
            gte: new Date('2026-12-01'),
            lt: new Date('2027-01-01'),
          },
        },
      }),
    );
  });
  it('warns when deposit detail is limited and bypasses the separate history cache', async () => {
    jest
      .spyOn(service as never, 'getMonthlyTopupTotal' as never)
      .mockResolvedValue(500_000 as never);
    prisma.$queryRaw.mockResolvedValue([
      {
        id: 'a',
        dateTime: new Date('2026-12-18'),
        studentName: 'A',
        amount: 1_000_000,
        cumulativeAfter: 1_000_000,
      },
      {
        id: 'b',
        dateTime: new Date('2026-12-17'),
        studentName: 'B',
        amount: -500_000,
        cumulativeAfter: 500_000,
      },
    ]);
    const detail = await service.getAdminFinancialDetail({
      rowKey: 'topup',
      month: '12',
      year: '2026',
      limit: 1,
    });
    expect(detail.itemsTruncated).toBe(true);
    expect(detail.items).toHaveLength(1);
    expect(detail.amount).toBe(500_000);
    expect(detail.items[0].note).toContain('Luỹ kế toàn trung tâm');
    expect(cache.wrapJson).toHaveBeenCalledTimes(1);
  });

  it('preserves the demographics cohort and date filter while using real deposits minus refunds', async () => {
    await service.getStudentDemographics({
      month: '12',
      year: '2026',
      status: 'inactive',
    });
    const sql = (prisma.$queryRaw.mock.calls[0] as [Prisma.Sql])[0].sql;
    expect(sql).toContain("WHERE si.status = 'inactive'");
    expect(sql).toContain('date >=');
    expect(sql).toContain('attendance.student_id');
    expect(sql).toContain('cash_order');
    expect(sql).toContain("type::text = 'loan'");
  });
});
