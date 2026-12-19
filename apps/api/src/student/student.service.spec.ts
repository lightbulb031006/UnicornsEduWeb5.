jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));
jest.mock('../../generated/client', () => ({
  Prisma: {},
}));
jest.mock('src/storage/supabase-storage', () => ({
  createSignedStorageUrl: jest.fn(async (options: { path?: string | null }) =>
    options.path ? `signed:${options.path}` : null,
  ),
  createPublicStorageUrl: jest.fn(
    (options: { bucket: string; path?: string | null }) =>
      options.path ? `public:${options.bucket}:${options.path}` : null,
  ),
  getSupabaseAdminClient: jest.fn(),
  tryGetSupabaseAdminClient: jest.fn(() => null),
  validateImageFile: jest.fn(),
  uploadStorageObject: jest.fn(async () => undefined),
  removeStorageObjects: jest.fn(async () => undefined),
}));

jest.mock('src/storage/image-watermark', () => ({
  bakeDiagonalWatermark: jest.fn(async () => ({
    buffer: Buffer.from('wm'),
    contentType: 'image/jpeg',
  })),
  buildAvatarWatermarkedPath: jest.fn(
    (userId: string) => `users/${userId}/avatar.jpg`,
  ),
}));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AchievementLevel,
  ClassPricingMode,
  StaffRole,
  StudentClassStatus,
  StudentWalletDirectTopUpRequestStatus,
  StudentCustomerSource,
  StudentStatus,
  UserRole,
  WalletTransactionType,
} from '../../generated/enums';
import {
  createPublicStorageUrl,
  createSignedStorageUrl,
} from 'src/storage/supabase-storage';
import { StudentService } from './student.service';
import { deriveUniojRelinkExternalId } from 'src/unioj-student-sync/unioj-student-sync.events';

const mockCreatePublicStorageUrl =
  createPublicStorageUrl as jest.MockedFunction<typeof createPublicStorageUrl>;

const mockCreateSignedStorageUrl =
  createSignedStorageUrl as jest.MockedFunction<typeof createSignedStorageUrl>;

describe('StudentService', () => {
  const mockPrisma = {
    dashboardCache: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    uniojStudentSyncEvent: {
      create: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    studentInfo: {
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    studentAchievement: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    customerCareService: {
      findUnique: jest.fn(),
      delete: jest.fn(),
      upsert: jest.fn(),
    },
    walletTransactionsHistory: {
      findMany: jest.fn(),
      create: jest.fn(),
      groupBy: jest.fn(),
    },
    studentWalletSepayOrder: {
      create: jest.fn(),
    },
    studentWalletDirectTopUpRequest: {
      create: jest.fn(),
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    staffInfo: {
      findUnique: jest.fn(),
    },
    class: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    studentClass: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const actionHistoryService = {
    recordCreate: jest.fn(),
    recordUpdate: jest.fn(),
    recordDelete: jest.fn(),
  };
  const googleCalendarService = {
    syncStudentExamScheduleEvents: jest.fn(),
  };
  const sePayService = {
    isWalletTopUpConfigured: jest.fn(),
    isStudentWalletStaticQrConfigured: jest.fn(),
    buildStudentWalletOrderCode: jest.fn(),
    createStudentWalletTopUpPayment: jest.fn(),
    createStudentWalletStaticQr: jest.fn(),
  };
  const configService = {
    get: jest.fn(),
  };
  const mailService = {
    sendStudentWalletDirectTopUpApprovalEmail: jest.fn(),
  };
  const notificationService = {
    createNotificationDraft: jest.fn(),
    pushNotification: jest.fn(),
  };
  const authIdentityCacheService = {
    invalidateUser: jest.fn(),
  };

  let service: StudentService;

  beforeEach(() => {
    jest.resetAllMocks();
    mockCreateSignedStorageUrl.mockImplementation(
      async (options: { path?: string | null }) =>
        options.path ? `signed:${options.path}` : null,
    );
    mockCreatePublicStorageUrl.mockImplementation(
      (options: { bucket: string; path?: string | null }) =>
        options.path ? `public:${options.bucket}:${options.path}` : null,
    );
    delete process.env.SEPAY_TOPUP_MODE;
    delete process.env.SEPAY_API_ACCESS_TOKEN;
    delete process.env.SEPAY_BANK_ACCOUNT_XID;
    delete process.env.SEPAY_TRANSFER_BANK_BIN;
    delete process.env.SEPAY_TRANSFER_ACCOUNT_NUMBER;
    mockPrisma.$transaction.mockImplementation(
      (callback: (db: typeof mockPrisma) => unknown) => callback(mockPrisma),
    );
    mockPrisma.walletTransactionsHistory.groupBy.mockResolvedValue([]);
    notificationService.createNotificationDraft.mockResolvedValue({
      id: 'notification-1',
    });
    notificationService.pushNotification.mockResolvedValue({
      id: 'notification-1',
    });
    configService.get.mockImplementation((key: string) =>
      key === 'ADMIN_EMAIL' ? 'admin@unicornsedu.com' : undefined,
    );
    service = new StudentService(
      mockPrisma as never,
      actionHistoryService as never,
      googleCalendarService as never,
      sePayService as never,
      configService as never,
      mailService as never,
      notificationService as never,
      authIdentityCacheService as never,
    );
  });

  it('returns student list rows with 21-day top-up totals', async () => {
    mockPrisma.studentInfo.count.mockResolvedValue(1);
    mockPrisma.studentInfo.findMany.mockResolvedValue([
      {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        email: 'student@example.com',
        parentEmail: 'parent@example.com',
        accountBalance: 250000,
        school: 'THPT Nguyen Du',
        province: 'Hanoi',
        status: StudentStatus.active,
        gender: 'male',
        createdAt: new Date('2026-03-20T10:00:00.000Z'),
        updatedAt: new Date('2026-03-21T10:00:00.000Z'),
        studentClasses: [],
      },
    ]);
    mockPrisma.walletTransactionsHistory.groupBy.mockResolvedValue([
      {
        studentId: 'student-1',
        type: 'topup',
        _sum: { amount: 399_000 },
      },
      { studentId: 'student-1', type: 'loan', _sum: { amount: 100_000 } },
    ]);

    await expect(service.getStudents({ page: 1, limit: 20 })).resolves.toEqual({
      data: [
        expect.objectContaining({
          id: 'student-1',
          recentTopUpTotalLast21Days: 299_000,
          recentTopUpMeetsThreshold: false,
        }),
      ],
      meta: { total: 1, page: 1, limit: 20 },
    });
  });

  it('filters student list class filter to current studying classes only', async () => {
    mockPrisma.studentInfo.count.mockResolvedValue(0);
    mockPrisma.studentInfo.findMany.mockResolvedValue([]);

    await service.getStudents({ page: 1, limit: 20, className: 'BASIC 22' });

    expect(mockPrisma.studentInfo.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        studentClasses: {
          some: {
            status: 'active',
            class: {
              status: 'running',
              name: { contains: 'BASIC 22', mode: 'insensitive' },
            },
          },
        },
      }),
    });
  });

  it('records action history after creating a student', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'student@example.com',
      province: 'Hanoi',
      roleType: UserRole.guest,
      studentInfo: null,
      staffInfo: null,
    });
    mockPrisma.user.update.mockResolvedValue({
      id: 'user-1',
      roleType: UserRole.student,
    });
    mockPrisma.studentInfo.create.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      userId: 'user-1',
      accountBalance: 0,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-20T10:00:00.000Z'),
      dropOutDate: null,
      studentClasses: [],
      customerCareServices: null,
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      userId: 'user-1',
      accountBalance: 0,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-20T10:00:00.000Z'),
      dropOutDate: null,
      studentClasses: [],
      customerCareServices: null,
    });

    await service.createStudent(
      {
        full_name: 'Nguyen Van A',
        email: 'student@example.com',
        school: 'THPT Nguyen Du',
        province: 'Hanoi',
        birth_year: 2010,
        parent_name: 'Parent A',
        parent_phone: '0900000000',
        status: StudentStatus.active,
        gender: 'male',
        goal: 'Top 1',
        user_id: 'user-1',
        customer_source: StudentCustomerSource.tiktok,
      },
      {
        userId: 'admin-1',
        userEmail: 'admin@example.com',
        roleType: 'admin',
      },
    );

    expect(actionHistoryService.recordCreate).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        entityType: 'student',
        entityId: 'student-1',
      }),
    );
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: {
        id: 'user-1',
      },
      data: {
        roleType: UserRole.student,
      },
    });
  });

  it('rejects creating a student for a user that already has a staff profile', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'student@example.com',
      province: 'Hanoi',
      roleType: UserRole.guest,
      studentInfo: null,
      staffInfo: {
        id: 'staff-1',
      },
    });

    await expect(
      service.createStudent({
        full_name: 'Nguyen Van A',
        user_id: 'user-1',
        customer_source: StudentCustomerSource.tiktok,
      }),
    ).rejects.toThrow(
      'User này đang có hồ sơ nhân sự nên không thể gán làm học sinh.',
    );

    expect(mockPrisma.studentInfo.create).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it('returns self detail with read-only tuition fields', async () => {
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      parentReceiptEmailEnabled: true,
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 250000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: {
        staff: {
          id: 'staff-1',
          fullName: 'CSKH A',
          roles: ['customer_care'],
          status: 'active',
        },
        profitPercent: 0.2,
      },
      studentClasses: [
        {
          totalAttendedSession: 6,
          customStudentTuitionPerSession: 100000,
          customTuitionPackageTotal: 900000,
          customTuitionPackageSession: 9,
          class: {
            id: 'class-1',
            name: 'Toan 8A',
            status: 'running',
            tuitionPackageTotal: 1200000,
            tuitionPackageSession: 12,
            studentTuitionPerSession: 100000,
          },
        },
      ],
    });

    const result = await service.getStudentSelfDetail('student-1');

    expect(result).toEqual({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      accountBalance: 250000,
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      status: StudentStatus.active,
      gender: 'male',
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      parentReceiptEmailEnabled: true,
      goal: 'Top 1',
      studentClasses: [
        {
          class: {
            id: 'class-1',
            name: 'Toan 8A',
            status: 'running',
          },
          customTuitionPerSession: 100000,
          customTuitionPackageTotal: 900000,
          customTuitionPackageSession: 9,
          effectiveTuitionPerSession: 100000,
          effectiveTuitionPackageTotal: 900000,
          effectiveTuitionPackageSession: 9,
          tuitionPackageSource: 'custom',
          totalAttendedSession: 6,
        },
      ],
    });
    expect(result).not.toHaveProperty('customerCare');
    expect(result.parentEmail).toBe('parent@example.com');
    expect(result.studentClasses[0]).toMatchObject({
      effectiveTuitionPerSession: 100000,
      effectiveTuitionPackageTotal: 900000,
      effectiveTuitionPackageSession: 9,
      tuitionPackageSource: 'custom',
    });
  });

  it('blocks self-service negative wallet deltas so students cannot directly withdraw', async () => {
    await expect(
      service.updateMyStudentAccountBalance('student-1', {
        amount: -50000,
      }),
    ).rejects.toThrow('Use SePay');

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransactionsHistory.create).not.toHaveBeenCalled();
    expect(mockPrisma.studentInfo.update).not.toHaveBeenCalled();
  });

  it('blocks self-service positive wallet deltas so self top-ups always use SePay QR', async () => {
    await expect(
      service.updateMyStudentAccountBalance('student-1', {
        amount: 150000,
      }),
    ).rejects.toThrow('Use SePay');

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransactionsHistory.create).not.toHaveBeenCalled();
  });

  it('blocks self-service positive wallet deltas when SePay bank-transfer top-up is configured', async () => {
    process.env.SEPAY_TOPUP_MODE = 'bank_transfer';
    process.env.SEPAY_TRANSFER_BANK_BIN = '970422';
    process.env.SEPAY_TRANSFER_ACCOUNT_NUMBER = '722732006';

    await expect(
      service.updateMyStudentAccountBalance('student-1', {
        amount: 150000,
      }),
    ).rejects.toThrow('Use SePay');

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransactionsHistory.create).not.toHaveBeenCalled();
  });

  it('requires a reason for admin manual balance adjustments', async () => {
    await expect(
      service.updateStudentAccountBalance(
        {
          student_id: 'student-1',
          amount: 150000,
          reason: ' ',
        },
        {
          userId: 'admin-user-1',
          userEmail: 'admin@example.com',
          roleType: UserRole.admin,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.walletTransactionsHistory.create).not.toHaveBeenCalled();
  });

  it('adds the admin manual reason to wallet history notes', async () => {
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
      id: 'student-1',
      accountBalance: 100000,
    });
    mockPrisma.studentInfo.update.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 250000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: null,
      studentClasses: [],
      examSchedules: [],
    });

    await service.updateStudentAccountBalance({
      student_id: 'student-1',
      amount: 150000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
    });

    const walletCreateMock = mockPrisma.walletTransactionsHistory
      .create as jest.MockedFunction<
      (args: { data: { note?: string | null } }) => unknown
    >;
    const walletCreateArg = walletCreateMock.mock.calls[0]?.[0];
    expect(walletCreateArg?.data.note).toContain(
      'Lý do: Phụ huynh chuyển khoản ngoài SePay',
    );
    expect(mockPrisma.dashboardCache.deleteMany).toHaveBeenCalledWith({
      where: { cacheKey: { startsWith: 'dashboard:' } },
    });
  });

  it('creates a SePay top-up order for assistant staff and stores creator metadata', async () => {
    sePayService.isWalletTopUpConfigured.mockReturnValue(true);
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.sale_customer_care_head],
    });
    mockPrisma.studentInfo.findUnique
      .mockResolvedValueOnce({
        id: 'student-1',
        fullName: 'Nguyen Van A',
        email: 'student@example.com',
        school: 'THPT Nguyen Du',
        province: 'Hanoi',
        birthYear: 2010,
        parentName: 'Parent A',
        parentPhone: '0900000000',
        parentEmail: 'parent@example.com',
        status: StudentStatus.inactive,
        gender: 'male',
        goal: 'Top 1',
        accountBalance: 250000,
        createdAt: new Date('2026-03-20T10:00:00.000Z'),
        updatedAt: new Date('2026-03-21T10:00:00.000Z'),
        dropOutDate: null,
        customerCareServices: null,
        studentClasses: [],
        examSchedules: [],
      })
      .mockResolvedValueOnce({
        id: 'student-1',
        parentEmail: 'parent@example.com',
      });
    sePayService.buildStudentWalletOrderCode.mockReturnValue('ABC123');
    sePayService.createStudentWalletTopUpPayment.mockResolvedValue({
      orderId: 'sepay-order-1',
      sepayStatus: 'Pending',
      vaNumber: '963NQDABC123',
      vaHolderName: 'UNICORNS EDU',
      bankName: 'BIDV',
      accountNumber: '1234567890',
      accountHolderName: 'UNICORNS EDU',
      expiredAt: null,
      qrCode: 'data:image/png;base64,abc',
      qrCodeUrl: 'https://qr.sepay.vn/img?template=compact',
      transferNote: 'Phụ huynh gia hạn tiền học phí ABC123',
    });
    mockPrisma.studentWalletSepayOrder.create.mockResolvedValue({
      id: 'order-row-1',
      studentId: 'student-1',
      orderCode: 'ABC123',
      status: 'pending',
      amountRequested: 500000,
      amountReceived: null,
      transferNote: 'Phụ huynh gia hạn tiền học phí ABC123',
      parentEmail: 'parent@example.com',
      sepayOrderId: 'sepay-order-1',
      sepayOrderStatus: 'Pending',
      sepayVaNumber: '963NQDABC123',
      sepayVaHolderName: 'UNICORNS EDU',
      sepayBankName: 'BIDV',
      sepayAccountNumber: '1234567890',
      sepayAccountHolderName: 'UNICORNS EDU',
      sepayQrCode: 'data:image/png;base64,abc',
      sepayQrCodeUrl: 'https://qr.sepay.vn/img?template=compact',
      sepayExpiredAt: null,
      createdByUserId: 'staff-user-1',
      createdByUserEmail: 'assistant@example.com',
      createdByRoleType: UserRole.staff,
      createdByStaffRoles: [StaffRole.sale_customer_care_head],
      createdAt: new Date('2026-05-11T09:15:00.000Z'),
      updatedAt: new Date('2026-05-11T09:15:00.000Z'),
    });

    await expect(
      service.createStudentSePayTopUpOrder(
        'student-1',
        { amount: 500000 },
        {
          userId: 'staff-user-1',
          userEmail: 'assistant@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).resolves.toMatchObject({
      id: 'order-row-1',
      amount: 500000,
      orderCode: 'ABC123',
      qrCode: 'data:image/png;base64,abc',
    });

    const orderCreateMock = mockPrisma.studentWalletSepayOrder
      .create as jest.MockedFunction<
      (args: {
        data: {
          studentId: string;
          createdByUserId: string | null;
          createdByUserEmail: string | null;
          createdByRoleType: UserRole | null;
          createdByStaffRoles: StaffRole[];
        };
      }) => unknown
    >;
    const orderCreateArg = orderCreateMock.mock.calls[0]?.[0];
    expect(orderCreateArg?.data.studentId).toBe('student-1');
    expect(orderCreateArg?.data.createdByUserId).toBe('staff-user-1');
    expect(orderCreateArg?.data.createdByUserEmail).toBe(
      'assistant@example.com',
    );
    expect(orderCreateArg?.data.createdByRoleType).toBe(UserRole.staff);
    expect(orderCreateArg?.data.createdByStaffRoles).toEqual([
      StaffRole.sale_customer_care_head,
    ]);
  });

  it('creates a static QR with active class ids in the transfer note context', async () => {
    sePayService.isStudentWalletStaticQrConfigured.mockReturnValue(true);
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-1',
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      studentClasses: [
        {
          status: 'active',
          class: { id: 'class-active-1', name: 'Toan 8A' },
        },
        {
          status: 'inactive',
          class: { id: 'class-inactive-1', name: 'Van 8A' },
        },
      ],
    });
    sePayService.createStudentWalletStaticQr.mockReturnValue({
      studentId: 'student-1',
      classIds: ['class-active-1'],
      transferNote: 'student-1',
      accountNumber: '722732006',
      qrCodeUrl: 'https://img.vietqr.io/image/qr.png',
    });

    await expect(
      service.getStudentSePayStaticQr('student-1', {
        userId: 'staff-user-1',
        userEmail: 'care@example.com',
        roleType: UserRole.staff,
      }),
    ).resolves.toMatchObject({
      studentId: 'student-1',
      classIds: ['class-active-1'],
      transferNote: 'student-1',
    });

    expect(sePayService.createStudentWalletStaticQr).toHaveBeenCalledWith({
      studentId: 'student-1',
      classIds: ['class-active-1'],
      classNames: ['Toan 8A'],
    });
  });

  it('creates a direct top-up request with a 14-day approval token expiry', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-16T03:00:00.000Z'));
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-1',
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      accountBalance: 100000,
    });
    mockPrisma.studentWalletDirectTopUpRequest.create.mockImplementation(
      (args: {
        data: {
          studentId: string;
          amount: number;
          reason: string;
          tokenHash: string;
          expiresAt: Date;
          requestedByUserEmail: string | null;
        };
      }) =>
        Promise.resolve({
          id: 'direct-request-1',
          ...args.data,
          status: StudentWalletDirectTopUpRequestStatus.pending,
          approvedAt: null,
          walletTransactionId: null,
          requestedByUserId: 'staff-user-1',
          requestedByRoleType: UserRole.staff,
          requestedByStaffRoles: [StaffRole.customer_care],
          createdAt: new Date('2026-05-16T03:00:00.000Z'),
          updatedAt: new Date('2026-05-16T03:00:00.000Z'),
          student: {
            id: 'student-1',
            fullName: 'Nguyen Van A',
            accountBalance: 100000,
          },
        }),
    );

    await expect(
      service.createStudentWalletDirectTopUpRequest(
        'student-1',
        {
          amount: 500000,
          reason: 'Phụ huynh chuyển khoản ngoài SePay',
        },
        {
          userId: 'staff-user-1',
          userEmail: 'care@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).resolves.toMatchObject({
      id: 'direct-request-1',
      status: StudentWalletDirectTopUpRequestStatus.pending,
      expiresAt: '2026-05-30T03:00:00.000Z',
    });

    const createMock = mockPrisma.studentWalletDirectTopUpRequest
      .create as jest.MockedFunction<
      (args: {
        data: {
          tokenHash: string;
          expiresAt: Date;
        };
      }) => unknown
    >;
    const createArg = createMock.mock.calls[0]?.[0];
    expect(createArg?.data.tokenHash).toHaveLength(64);
    expect(createArg?.data).not.toHaveProperty('token');
    expect(createArg?.data.expiresAt.toISOString()).toBe(
      '2026-05-30T03:00:00.000Z',
    );
    expect(
      mailService.sendStudentWalletDirectTopUpApprovalEmail,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'admin@unicornsedu.com',
        studentId: 'student-1',
        amount: 500000,
        requestedByEmail: 'care@example.com',
        expiresAt: new Date('2026-05-30T03:00:00.000Z'),
      }),
    );
    const expectedNotificationDraft = expect.objectContaining({
      title: expect.stringContaining('Yêu cầu nạp thẳng ví mới') as unknown,
      message: expect.stringContaining('Nguyen Van A') as unknown,
      targetAll: false,
      targetRoleTypes: [UserRole.admin],
      targetStaffRoles: [StaffRole.admin],
    }) as unknown;
    expect(notificationService.createNotificationDraft).toHaveBeenCalledWith(
      expectedNotificationDraft,
      {
        userId: 'staff-user-1',
        userEmail: 'care@example.com',
        roleType: UserRole.staff,
      },
    );
    expect(notificationService.pushNotification).toHaveBeenCalledWith(
      'notification-1',
      {},
      {
        userId: 'staff-user-1',
        userEmail: 'care@example.com',
        roleType: UserRole.staff,
      },
    );
    jest.useRealTimers();
  });

  it('does not create a direct top-up request when ADMIN_EMAIL is missing', async () => {
    configService.get.mockReturnValue(undefined);
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.sale_customer_care_head],
    });

    await expect(
      service.createStudentWalletDirectTopUpRequest(
        'student-1',
        {
          amount: 500000,
          reason: 'Phụ huynh chuyển khoản ngoài SePay',
        },
        {
          userId: 'staff-user-1',
          userEmail: 'assistant@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).rejects.toThrow('ADMIN_EMAIL');

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.create,
    ).not.toHaveBeenCalled();
    expect(
      mailService.sendStudentWalletDirectTopUpApprovalEmail,
    ).not.toHaveBeenCalled();
  });

  it('does not create a direct top-up request when ADMIN_EMAIL is a placeholder address', async () => {
    configService.get.mockImplementation((key: string) =>
      key === 'ADMIN_EMAIL' ? 'admin@example.com' : undefined,
    );
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.sale_customer_care_head],
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      accountBalance: 100000,
    });
    mockPrisma.studentWalletDirectTopUpRequest.create.mockResolvedValue({
      id: 'direct-request-1',
      studentId: 'student-1',
      amount: 500000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
      status: StudentWalletDirectTopUpRequestStatus.pending,
      tokenHash: 'hashed-token',
      expiresAt: new Date('2026-05-30T03:00:00.000Z'),
      approvedAt: null,
      walletTransactionId: null,
      requestedByUserId: 'staff-user-1',
      requestedByUserEmail: 'assistant@example.com',
      requestedByRoleType: UserRole.staff,
      requestedByStaffRoles: [StaffRole.sale_customer_care_head],
      createdAt: new Date('2026-05-16T03:00:00.000Z'),
      updatedAt: new Date('2026-05-16T03:00:00.000Z'),
      student: {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        accountBalance: 100000,
      },
    });

    await expect(
      service.createStudentWalletDirectTopUpRequest(
        'student-1',
        {
          amount: 500000,
          reason: 'Phụ huynh chuyển khoản ngoài SePay',
        },
        {
          userId: 'staff-user-1',
          userEmail: 'assistant@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).rejects.toThrow('ADMIN_EMAIL');

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.create,
    ).not.toHaveBeenCalled();
    expect(
      mailService.sendStudentWalletDirectTopUpApprovalEmail,
    ).not.toHaveBeenCalled();
  });

  it('cleans up a direct top-up request when approval email sending fails', async () => {
    const loggerWarnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation();
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.sale_customer_care_head],
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      accountBalance: 100000,
    });
    mockPrisma.studentWalletDirectTopUpRequest.create.mockResolvedValue({
      id: 'direct-request-1',
      studentId: 'student-1',
      amount: 500000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
      tokenHash: 'hash',
      expiresAt: new Date('2026-05-30T03:00:00.000Z'),
      status: StudentWalletDirectTopUpRequestStatus.pending,
      approvedAt: null,
      walletTransactionId: null,
      requestedByUserId: 'staff-user-1',
      requestedByUserEmail: 'assistant@example.com',
      requestedByRoleType: UserRole.staff,
      requestedByStaffRoles: [StaffRole.sale_customer_care_head],
      createdAt: new Date('2026-05-16T03:00:00.000Z'),
      updatedAt: new Date('2026-05-16T03:00:00.000Z'),
      student: {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        accountBalance: 100000,
      },
    });
    mailService.sendStudentWalletDirectTopUpApprovalEmail.mockRejectedValue(
      new Error('smtp failed'),
    );

    await expect(
      service.createStudentWalletDirectTopUpRequest(
        'student-1',
        {
          amount: 500000,
          reason: 'Phụ huynh chuyển khoản ngoài SePay',
        },
        {
          userId: 'staff-user-1',
          userEmail: 'assistant@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).rejects.toThrow('smtp failed');

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.delete,
    ).toHaveBeenCalledWith({
      where: { id: 'direct-request-1' },
    });
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        'Direct top-up approval email failed: requestId=direct-request-1 studentId=student-1',
      ),
    );
    loggerWarnSpy.mockRestore();
  });

  it('lists pending direct top-up requests without expired pending rows', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-16T03:00:00.000Z'));
    mockPrisma.studentWalletDirectTopUpRequest.count.mockResolvedValue(1);
    mockPrisma.studentWalletDirectTopUpRequest.findMany.mockResolvedValue([
      {
        id: 'direct-request-1',
        studentId: 'student-1',
        amount: 500000,
        reason: 'Phụ huynh chuyển khoản ngoài SePay',
        status: StudentWalletDirectTopUpRequestStatus.pending,
        tokenHash: 'hash',
        expiresAt: new Date('2026-05-17T03:00:00.000Z'),
        approvedAt: null,
        walletTransactionId: null,
        requestedByUserId: 'staff-user-1',
        requestedByUserEmail: 'accountant@example.com',
        requestedByRoleType: UserRole.staff,
        requestedByStaffRoles: [StaffRole.accountant_income],
        createdAt: new Date('2026-05-16T02:00:00.000Z'),
        updatedAt: new Date('2026-05-16T02:00:00.000Z'),
        student: {
          id: 'student-1',
          fullName: 'Nguyen Van A',
          accountBalance: 100000,
        },
      },
    ]);

    await expect(
      service.listStudentWalletDirectTopUpRequests({
        status: StudentWalletDirectTopUpRequestStatus.pending,
        page: 1,
        limit: 20,
      }),
    ).resolves.toMatchObject({
      data: [
        {
          id: 'direct-request-1',
          status: StudentWalletDirectTopUpRequestStatus.pending,
        },
      ],
      meta: {
        total: 1,
        page: 1,
        limit: 20,
      },
    });

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.findMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: StudentWalletDirectTopUpRequestStatus.pending,
          expiresAt: { gt: new Date('2026-05-16T03:00:00.000Z') },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );
    jest.useRealTimers();
  });

  it('lists expired direct top-up history including pending rows past expiry', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-16T03:00:00.000Z'));
    mockPrisma.studentWalletDirectTopUpRequest.count.mockResolvedValue(1);
    mockPrisma.studentWalletDirectTopUpRequest.findMany.mockResolvedValue([
      {
        id: 'direct-request-expired',
        studentId: 'student-1',
        amount: 500000,
        reason: 'Quá hạn duyệt',
        status: StudentWalletDirectTopUpRequestStatus.pending,
        tokenHash: 'hash',
        expiresAt: new Date('2026-05-15T03:00:00.000Z'),
        approvedAt: null,
        walletTransactionId: null,
        requestedByUserId: 'staff-user-1',
        requestedByUserEmail: 'accountant@example.com',
        requestedByRoleType: UserRole.staff,
        requestedByStaffRoles: [StaffRole.accountant_income],
        createdAt: new Date('2026-05-01T03:00:00.000Z'),
        updatedAt: new Date('2026-05-01T03:00:00.000Z'),
        student: {
          id: 'student-1',
          fullName: 'Nguyen Van A',
          accountBalance: 100000,
        },
      },
    ]);

    await expect(
      service.listStudentWalletDirectTopUpRequests({
        status: StudentWalletDirectTopUpRequestStatus.expired,
        page: 2,
        limit: 10,
      }),
    ).resolves.toMatchObject({
      data: [
        {
          id: 'direct-request-expired',
          status: StudentWalletDirectTopUpRequestStatus.expired,
        },
      ],
      meta: {
        total: 1,
        page: 2,
        limit: 10,
      },
    });

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.count,
    ).toHaveBeenCalledWith({
      where: {
        OR: [
          { status: StudentWalletDirectTopUpRequestStatus.expired },
          {
            status: StudentWalletDirectTopUpRequestStatus.pending,
            expiresAt: { lte: new Date('2026-05-16T03:00:00.000Z') },
          },
        ],
      },
    });
    jest.useRealTimers();
  });

  it('gets one direct top-up request by id for the admin approval popup', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-05-16T03:00:00.000Z'));
    mockPrisma.studentWalletDirectTopUpRequest.findUnique.mockResolvedValue({
      id: 'direct-request-1',
      studentId: 'student-1',
      amount: 500000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
      status: StudentWalletDirectTopUpRequestStatus.pending,
      tokenHash: 'hash',
      expiresAt: new Date('2026-05-17T03:00:00.000Z'),
      approvedAt: null,
      walletTransactionId: null,
      requestedByUserId: 'staff-user-1',
      requestedByUserEmail: 'accountant@example.com',
      requestedByRoleType: UserRole.staff,
      requestedByStaffRoles: [StaffRole.accountant_income],
      createdAt: new Date('2026-05-16T02:00:00.000Z'),
      updatedAt: new Date('2026-05-16T02:00:00.000Z'),
      student: {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        accountBalance: 100000,
      },
    });

    await expect(
      service.getStudentWalletDirectTopUpRequestById('direct-request-1'),
    ).resolves.toMatchObject({
      id: 'direct-request-1',
      studentId: 'student-1',
      studentName: 'Nguyen Van A',
      amount: 500000,
      status: StudentWalletDirectTopUpRequestStatus.pending,
    });
    expect(
      mockPrisma.studentWalletDirectTopUpRequest.findUnique,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'direct-request-1' },
      }),
    );
    jest.useRealTimers();
  });

  it('approves a direct top-up request by request id for admin queue', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const studentSnapshot = {
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 100000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: null,
      studentClasses: [],
      examSchedules: [],
    };
    mockPrisma.studentWalletDirectTopUpRequest.findUnique.mockResolvedValue({
      id: 'direct-request-1',
      studentId: 'student-1',
      amount: 500000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
      tokenHash: 'hash',
      expiresAt,
      status: StudentWalletDirectTopUpRequestStatus.pending,
      approvedAt: null,
      walletTransactionId: null,
      requestedByUserEmail: 'accountant@example.com',
      student: {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        accountBalance: 100000,
      },
    });
    mockPrisma.studentWalletDirectTopUpRequest.updateMany.mockResolvedValue({
      count: 1,
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue(studentSnapshot);
    mockPrisma.walletTransactionsHistory.create.mockResolvedValue({
      id: 'wallet-history-1',
    });
    mockPrisma.studentInfo.update.mockResolvedValue({
      ...studentSnapshot,
      accountBalance: 600000,
    });

    await expect(
      service.approveStudentWalletDirectTopUpRequestById('direct-request-1', {
        userId: 'head-user-1',
        userEmail: 'head@example.com',
        roleType: UserRole.staff,
      }),
    ).resolves.toMatchObject({
      status: StudentWalletDirectTopUpRequestStatus.approved,
      balanceAfter: 600000,
    });

    // Ghi chú giao dịch ghi đúng người duyệt (Trưởng phòng), không mặc định "admin".
    expect(mockPrisma.walletTransactionsHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          note: expect.stringContaining(
            'Nạp thẳng đã được head@example.com xác nhận.',
          ),
        }),
      }),
    );

    expect(
      mockPrisma.studentWalletDirectTopUpRequest.findUnique,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'direct-request-1' },
      }),
    );
  });

  it('approves a direct top-up request and credits the student wallet once', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const studentSnapshot = {
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 100000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: null,
      studentClasses: [],
      examSchedules: [],
    };
    mockPrisma.studentWalletDirectTopUpRequest.findUnique.mockResolvedValue({
      id: 'direct-request-1',
      studentId: 'student-1',
      amount: 500000,
      reason: 'Phụ huynh chuyển khoản ngoài SePay',
      tokenHash: 'hash',
      expiresAt,
      status: StudentWalletDirectTopUpRequestStatus.pending,
      approvedAt: null,
      walletTransactionId: null,
      requestedByUserEmail: 'accountant@example.com',
      student: {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        accountBalance: 100000,
      },
    });
    mockPrisma.studentWalletDirectTopUpRequest.updateMany.mockResolvedValue({
      count: 1,
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue(studentSnapshot);
    mockPrisma.walletTransactionsHistory.create.mockResolvedValue({
      id: 'wallet-history-1',
    });
    mockPrisma.studentInfo.update.mockResolvedValue({
      ...studentSnapshot,
      accountBalance: 600000,
    });

    await expect(
      service.approveStudentWalletDirectTopUpRequest(
        'valid-approval-token-value',
      ),
    ).resolves.toMatchObject({
      status: StudentWalletDirectTopUpRequestStatus.approved,
      balanceAfter: 600000,
    });

    const walletCreateMock = mockPrisma.walletTransactionsHistory
      .create as jest.MockedFunction<
      (args: {
        data: {
          studentId: string;
          type: WalletTransactionType;
          amount: number;
        };
      }) => unknown
    >;
    const walletCreateArg = walletCreateMock.mock.calls[0]?.[0];
    expect(walletCreateArg?.data).toMatchObject({
      studentId: 'student-1',
      type: WalletTransactionType.topup,
      amount: 500000,
    });

    const studentUpdateMock = mockPrisma.studentInfo
      .update as jest.MockedFunction<
      (args: {
        where: { id: string };
        data: { accountBalance: { increment: number } };
      }) => unknown
    >;
    const studentUpdateArg = studentUpdateMock.mock.calls[0]?.[0];
    expect(studentUpdateArg).toMatchObject({
      where: { id: 'student-1' },
      data: { accountBalance: { increment: 500000 } },
    });
    expect(actionHistoryService.recordUpdate).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        entityType: 'student',
        entityId: 'student-1',
      }),
    );
  });

  it('blocks customer care staff from creating QR orders for unassigned students', async () => {
    sePayService.isWalletTopUpConfigured.mockReturnValue(true);
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-2',
    });

    await expect(
      service.createStudentSePayTopUpOrder(
        'student-1',
        { amount: 500000 },
        {
          userId: 'staff-user-1',
          userEmail: 'care@example.com',
          roleType: UserRole.staff,
        },
      ),
    ).rejects.toThrow('Student not found');

    expect(sePayService.buildStudentWalletOrderCode).not.toHaveBeenCalled();
    expect(mockPrisma.studentWalletSepayOrder.create).not.toHaveBeenCalled();
  });

  it('allows customer care staff to read the detail of their assigned student', async () => {
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-1',
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 250000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: null,
      studentClasses: [],
    });

    await expect(
      service.getStudentById('student-1', {
        userId: 'user-1',
        roleType: UserRole.staff,
      }),
    ).resolves.toMatchObject({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      parentEmail: 'parent@example.com',
    });
  });

  it('allows income accountant staff to read any student detail without customer care assignment', async () => {
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.accountant_income],
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      school: 'THPT Nguyen Du',
      province: 'Hanoi',
      birthYear: 2010,
      parentName: 'Parent A',
      parentPhone: '0900000000',
      parentEmail: 'parent@example.com',
      status: StudentStatus.active,
      gender: 'male',
      goal: 'Top 1',
      accountBalance: 250000,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      dropOutDate: null,
      customerCareServices: null,
      studentClasses: [],
    });

    await expect(
      service.getStudentById('student-1', {
        userId: 'user-1',
        roleType: UserRole.staff,
      }),
    ).resolves.toMatchObject({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      parentEmail: 'parent@example.com',
    });

    expect(mockPrisma.customerCareService.findUnique).not.toHaveBeenCalled();
  });

  it('rejects customer care staff when the student is not assigned to them', async () => {
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-2',
    });

    await expect(
      service.getStudentById('student-1', {
        userId: 'user-1',
        roleType: UserRole.staff,
      }),
    ).rejects.toThrow('Student not found');

    expect(mockPrisma.studentInfo.findUnique).not.toHaveBeenCalled();
  });

  it('allows customer care staff to read wallet history for their assigned student', async () => {
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-1',
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValue({
      id: 'student-1',
    });
    mockPrisma.walletTransactionsHistory.findMany.mockResolvedValue([
      {
        id: 'wallet-history-1',
        type: WalletTransactionType.topup,
        amount: 500000,
        note: 'NAPVI student-1 class-1',
        date: new Date('2026-03-21T09:00:00.000Z'),
        createdAt: new Date('2026-03-21T09:00:00.000Z'),
      },
    ]);

    await expect(
      service.getStudentWalletHistory(
        'student-1',
        { limit: 20 },
        {
          userId: 'user-1',
          roleType: UserRole.staff,
        },
      ),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'wallet-history-1',
        type: WalletTransactionType.topup,
        amount: 500000,
      }),
    ]);

    expect(mockPrisma.customerCareService.findUnique).toHaveBeenCalledWith({
      where: { studentId: 'student-1' },
      select: { staffId: true },
    });
  });

  it('rejects customer care staff wallet history access for unassigned students', async () => {
    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-1',
      roles: [StaffRole.customer_care],
    });
    mockPrisma.customerCareService.findUnique.mockResolvedValue({
      staffId: 'staff-2',
    });

    await expect(
      service.getStudentWalletHistory(
        'student-1',
        { limit: 20 },
        {
          userId: 'user-1',
          roleType: UserRole.staff,
        },
      ),
    ).rejects.toThrow('Student not found');

    expect(
      mockPrisma.walletTransactionsHistory.findMany,
    ).not.toHaveBeenCalled();
  });

  it('marks a student inactive and closes active class memberships', async () => {
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
      id: 'student-1',
      status: StudentStatus.active,
      userId: 'user-1',
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      parentEmail: 'parent@example.com',
      accountBalance: 0,
      school: null,
      province: null,
      status: StudentStatus.inactive,
      gender: 'male',
      birthYear: 2010,
      parentName: null,
      parentPhone: null,
      goal: null,
      dropOutDate: null,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      studentClasses: [],
      examSchedules: [],
      customerCareServices: null,
    });
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      parentEmail: 'parent@example.com',
      accountBalance: 0,
      school: null,
      province: null,
      status: StudentStatus.inactive,
      gender: 'male',
      birthYear: 2010,
      parentName: null,
      parentPhone: null,
      goal: null,
      dropOutDate: null,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      studentClasses: [],
      examSchedules: [],
      customerCareServices: null,
    });
    mockPrisma.studentInfo.update.mockResolvedValue({
      id: 'student-1',
      status: StudentStatus.inactive,
    });
    mockPrisma.studentClass.updateMany.mockResolvedValue({ count: 2 });

    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-assistant-1',
      roles: [StaffRole.sale_customer_care_head],
    });

    await expect(
      service.updateStudentStatus(
        'student-1',
        {
          status: StudentStatus.inactive,
          reason: 'Gia đình báo nghỉ',
        },
        {
          userId: 'assistant-1',
          roleType: UserRole.staff,
        },
      ),
    ).resolves.toMatchObject({
      id: 'student-1',
      status: StudentStatus.inactive,
    });

    expect(mockPrisma.studentClass.updateMany).toHaveBeenCalledWith({
      where: {
        studentId: 'student-1',
        status: 'active',
      },
      data: {
        status: 'inactive',
      },
    });
    expect(authIdentityCacheService.invalidateUser).toHaveBeenCalledWith(
      'user-1',
    );
    expect(actionHistoryService.recordUpdate).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({
        description: 'Chuyển học sinh sang nghỉ học - Lý do: Gia đình báo nghỉ',
      }),
    );
    expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith({
      where: { id: 'student-1', dropOutDate: null },
      data: { dropOutDate: expect.any(Date) },
    });
  });

  it('clears the drop-out date when a student is reactivated', async () => {
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
      id: 'student-1',
      status: StudentStatus.inactive,
      userId: 'user-1',
    });
    const reactivatedStudent = {
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      parentEmail: 'parent@example.com',
      accountBalance: 0,
      school: null,
      province: null,
      status: StudentStatus.active,
      gender: 'male',
      birthYear: 2010,
      parentName: null,
      parentPhone: null,
      goal: null,
      dropOutDate: null,
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
      updatedAt: new Date('2026-03-21T10:00:00.000Z'),
      studentClasses: [],
      examSchedules: [],
      customerCareServices: null,
    };
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce(reactivatedStudent);
    mockPrisma.studentInfo.findUnique.mockResolvedValueOnce(reactivatedStudent);
    mockPrisma.studentInfo.update.mockResolvedValue({
      id: 'student-1',
      status: StudentStatus.active,
    });

    mockPrisma.staffInfo.findUnique.mockResolvedValue({
      id: 'staff-assistant-1',
      roles: [StaffRole.sale_customer_care_head],
    });

    await expect(
      service.updateStudentStatus(
        'student-1',
        { status: StudentStatus.active },
        { userId: 'assistant-1', roleType: UserRole.staff },
      ),
    ).resolves.toMatchObject({ id: 'student-1', status: StudentStatus.active });

    expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith({
      where: { id: 'student-1', dropOutDate: { not: null } },
      data: { dropOutDate: null },
    });
    expect(mockPrisma.studentClass.updateMany).not.toHaveBeenCalled();
  });

  describe('drop-out reason', () => {
    const buildStudentDetail = (status: StudentStatus) => ({
      id: 'student-1',
      fullName: 'Nguyen Van A',
      email: 'student@example.com',
      parentEmail: null,
      accountBalance: 0,
      school: null,
      province: null,
      status,
      gender: 'male',
      birthYear: 2010,
      parentName: null,
      parentPhone: null,
      goal: null,
      dropOutDate: null,
      dropOutReason: 'Chuyển trường',
      createdAt: new Date('2026-10-01T10:00:00.000Z'),
      updatedAt: new Date('2026-10-02T10:00:00.000Z'),
      studentClasses: [],
      examSchedules: [],
      customerCareServices: null,
    });
    const mockCurrentStudent = (status: StudentStatus) => {
      mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
        id: 'student-1',
        status,
        userId: 'user-1',
        customerSource: 'acquaintance',
      });
      mockPrisma.studentInfo.findUnique.mockResolvedValue(
        buildStudentDetail(status),
      );
    };

    it('rejects marking a student inactive without a reason', async () => {
      mockCurrentStudent(StudentStatus.active);

      await expect(
        service.updateStudentStatus('student-1', {
          status: StudentStatus.inactive,
          reason: '   ',
        }),
      ).rejects.toThrow('Chuyển học sinh sang nghỉ học phải nhập lý do nghỉ.');
      expect(mockPrisma.studentInfo.update).not.toHaveBeenCalled();
    });

    it('stores the trimmed reason when marking a student inactive', async () => {
      mockCurrentStudent(StudentStatus.active);

      await service.updateStudentStatus('student-1', {
        status: StudentStatus.inactive,
        reason: '  Chuyển trường  ',
      });

      expect(mockPrisma.studentInfo.update).toHaveBeenCalledWith({
        where: { id: 'student-1' },
        data: {
          status: StudentStatus.inactive,
          dropOutReason: 'Chuyển trường',
        },
      });
    });

    it('keeps the previous reason when the student comes back', async () => {
      mockCurrentStudent(StudentStatus.inactive);

      const result = await service.updateStudentStatus('student-1', {
        status: StudentStatus.active,
        reason: 'Học lại kỳ mới',
      });

      expect(mockPrisma.studentInfo.update).toHaveBeenCalledWith({
        where: { id: 'student-1' },
        data: { status: StudentStatus.active },
      });
      expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith({
        where: { id: 'student-1', dropOutDate: { not: null } },
        data: { dropOutDate: null },
      });
      expect(result).toMatchObject({ dropOutReason: 'Chuyển trường' });
    });

    it('nghỉ học → ghi lệnh đồng bộ quyền đối tác qua dispatcher (UNIOJ + Moodle)', async () => {
      const studentAccessSync = { enqueueAccessSync: jest.fn() };
      const itService = new StudentService(
        mockPrisma as never,
        actionHistoryService as never,
        googleCalendarService as never,
        sePayService as never,
        configService as never,
        mailService as never,
        notificationService as never,
        authIdentityCacheService as never,
        undefined,
        studentAccessSync as never,
      );
      mockCurrentStudent(StudentStatus.active);

      await itService.updateStudentStatus('student-1', {
        status: StudentStatus.inactive,
        reason: 'Chuyển trường',
      });

      expect(studentAccessSync.enqueueAccessSync).toHaveBeenCalledTimes(1);
      expect(studentAccessSync.enqueueAccessSync).toHaveBeenCalledWith(
        expect.anything(),
        ['student-1'],
        'student_inactive',
      );
    });

    it('rejects the profile form marking a student inactive without a reason', async () => {
      mockCurrentStudent(StudentStatus.active);

      await expect(
        service.updateStudentById('student-1', {
          status: StudentStatus.inactive,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a drop-out reason on a studying student', async () => {
      mockCurrentStudent(StudentStatus.active);

      await expect(
        service.updateStudentById('student-1', {
          drop_out_reason: 'Chuyển trường',
        }),
      ).rejects.toThrow('Chỉ học sinh nghỉ học mới có lý do nghỉ.');
    });

    it('updates the reason of a student who already left', async () => {
      mockCurrentStudent(StudentStatus.inactive);

      await service.updateStudentById('student-1', {
        drop_out_reason: ' Gia đình chuyển nhà ',
      });

      expect(mockPrisma.studentInfo.update).toHaveBeenCalledWith({
        where: { id: 'student-1' },
        data: { dropOutReason: 'Gia đình chuyển nhà' },
      });
    });
  });

  it('returns sanitized student landing profiles without status filter', async () => {
    mockPrisma.studentInfo.count.mockResolvedValue(1);
    mockPrisma.studentInfo.findMany.mockResolvedValue([
      {
        id: 'student-1',
        fullName: 'Nguyen Van A',
        school: 'THPT Nguyen Du',
        province: 'Ha Noi',
        status: StudentStatus.inactive,
        achievements: [
          {
            id: 'sach-1',
            award: 'HCV',
            exam: 'Tin học trẻ',
            year: 2024,
            level: AchievementLevel.HSG_QUOC_GIA,
            courseLabel: 'KHỐI THPT',
            imageWatermarkedPath: 'student/student-1/sach-1.jpg',
            sortOrder: 0,
          },
        ],
        galleryItems: [
          {
            id: 'gal-1',
            caption: null,
            imageWatermarkedPath: 'student/student-1/gal-1.jpg',
            sortOrder: 0,
            createdAt: new Date('2026-05-01T08:00:00.000Z'),
          },
        ],
        user: {
          avatarWatermarkedPath: 'users/user-s1/avatar.jpg',
        },
      },
    ]);

    await expect(service.getLandingProfiles({})).resolves.toEqual({
      total: 1,
      data: [
        {
          id: 'student-1',
          name: 'Nguyen Van A',
          status: StudentStatus.inactive,
          school: 'THPT Nguyen Du',
          province: 'Ha Noi',
          avatarUrl: 'public:avatars-public:users/user-s1/avatar.jpg',
          avatarPath: 'users/user-s1/avatar.jpg',
          achievements: [
            {
              id: 'sach-1',
              award: 'HCV',
              exam: 'Tin học trẻ',
              year: 2024,
              level: AchievementLevel.HSG_QUOC_GIA,
              courseLabel: 'KHỐI THPT',
              title: 'HCV · Tin học trẻ',
              imagePath: 'student/student-1/sach-1.jpg',
              imageUrl:
                'public:achievements-public:student/student-1/sach-1.jpg',
              sortOrder: 0,
            },
          ],
          gallery: [
            {
              id: 'gal-1',
              caption: null,
              imagePath: 'student/student-1/gal-1.jpg',
              imageUrl:
                'public:student-gallery-public:student/student-1/gal-1.jpg',
              sortOrder: 0,
              createdAt: '2026-05-01T08:00:00.000Z',
            },
          ],
        },
      ],
    });

    expect(mockPrisma.studentInfo.count).toHaveBeenCalledWith({
      where: {},
    });
    expect(mockPrisma.studentInfo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        skip: 0,
        take: 50,
        select: expect.objectContaining({
          id: true,
          fullName: true,
          school: true,
          province: true,
          status: true,
          achievements: expect.any(Object),
          galleryItems: expect.any(Object),
        }),
      }),
    );
  });

  it('getLandingProfiles paginates ids mode instead of returning all matches unbounded', async () => {
    mockPrisma.studentInfo.count.mockResolvedValue(101);
    mockPrisma.studentInfo.findMany.mockResolvedValue([]);

    const ids = Array.from({ length: 101 }, (_, i) => `UNIST-${i}`);

    await expect(
      service.getLandingProfiles({ ids: ids.join(','), page: 2, limit: 100 }),
    ).resolves.toEqual({ data: [], total: 101 });

    expect(mockPrisma.studentInfo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ids } },
        skip: 100,
        take: 100,
      }),
    );
  });

  it('getLandingProfiles applies page skip, capped limit, and search', async () => {
    mockPrisma.studentInfo.count.mockResolvedValue(80);
    mockPrisma.studentInfo.findMany.mockResolvedValue([]);

    await expect(
      service.getLandingProfiles({
        page: 3,
        limit: 200,
        search: '  Le Van  ',
      }),
    ).resolves.toEqual({ data: [], total: 80 });

    expect(mockPrisma.studentInfo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 200,
        take: 100,
        where: {
          AND: [
            { fullName: { contains: 'Le', mode: 'insensitive' } },
            { fullName: { contains: 'Van', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('getLandingAchievements returns empty page when sourceIds missing and includeUnpublished is not set', async () => {
    await expect(service.getLandingAchievements({})).resolves.toEqual({
      data: [],
      total: 0,
    });
    expect(mockPrisma.studentAchievement.count).not.toHaveBeenCalled();
    expect(mockPrisma.studentAchievement.findMany).not.toHaveBeenCalled();
  });

  it('getLandingAchievements filters by sourceIds by default', async () => {
    mockPrisma.studentAchievement.count.mockResolvedValue(0);
    mockPrisma.studentAchievement.findMany.mockResolvedValue([]);

    await expect(
      service.getLandingAchievements({ sourceIds: 'UNIST-1,UNIST-2' }),
    ).resolves.toEqual({ data: [], total: 0 });

    expect(mockPrisma.studentAchievement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { studentId: { in: ['UNIST-1', 'UNIST-2'] } },
      }),
    );
  });

  it('getLandingAchievements ignores sourceIds and publish gate when includeUnpublished is true', async () => {
    mockPrisma.studentAchievement.count.mockResolvedValue(0);
    mockPrisma.studentAchievement.findMany.mockResolvedValue([]);

    await expect(
      service.getLandingAchievements({ includeUnpublished: true }),
    ).resolves.toEqual({ data: [], total: 0 });

    expect(mockPrisma.studentAchievement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });

  describe('setStudentEmailVerified', () => {
    const staffActor = {
      userId: 'care-user-1',
      userEmail: 'care@example.com',
      roleType: UserRole.staff,
    };

    it('lets the assigned customer care verify the student email', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });
      mockPrisma.customerCareService.findUnique.mockResolvedValue({
        staffId: 'staff-care-1',
      });
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        userId: 'student-user-1',
        user: { emailVerified: false },
      });

      await expect(
        service.setStudentEmailVerified('student-1', true, staffActor),
      ).resolves.toEqual({
        studentId: 'student-1',
        userId: 'student-user-1',
        emailVerified: true,
      });
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'student-user-1' },
        data: { emailVerified: true },
      });
      expect(actionHistoryService.recordUpdate).toHaveBeenCalledWith(
        mockPrisma,
        expect.objectContaining({
          entityType: 'user',
          entityId: 'student-user-1',
          beforeValue: { emailVerified: false },
          afterValue: { emailVerified: true },
        }),
      );
      expect(authIdentityCacheService.invalidateUser).toHaveBeenCalledWith(
        'student-user-1',
      );
    });

    it('hides students another customer care is responsible for', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });
      mockPrisma.customerCareService.findUnique.mockResolvedValue({
        staffId: 'staff-care-2',
      });

      await expect(
        service.setStudentEmailVerified('student-1', true, staffActor),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('lets the Sale & CSKH head toggle any student', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-head-1',
        roles: [StaffRole.sale_customer_care_head],
      });
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        userId: 'student-user-1',
        user: { emailVerified: true },
      });

      await service.setStudentEmailVerified('student-1', false, staffActor);

      expect(mockPrisma.customerCareService.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: 'student-user-1' },
        data: { emailVerified: false },
      });
    });

    it('rejects staff outside admin / Sale & CSKH / customer care', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-teacher-1',
        roles: [StaffRole.teacher],
      });

      await expect(
        service.setStudentEmailVerified('student-1', true, staffActor),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a student profile without a login account', async () => {
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        userId: null,
        user: null,
      });

      await expect(
        service.setStudentEmailVerified('student-1', true, {
          userId: 'admin-1',
          userEmail: 'admin@example.com',
          roleType: UserRole.admin,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('skips the write when the flag is unchanged', async () => {
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        userId: 'student-user-1',
        user: { emailVerified: true },
      });

      await service.setStudentEmailVerified('student-1', true, {
        userId: 'admin-1',
        userEmail: 'admin@example.com',
        roleType: UserRole.admin,
      });

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
      expect(authIdentityCacheService.invalidateUser).not.toHaveBeenCalled();
    });
  });

  describe('customer care transfer permission', () => {
    const customerCareActor = {
      userId: 'care-user-1',
      userEmail: 'care@example.com',
      roleType: UserRole.staff,
    };

    beforeEach(() => {
      mockPrisma.customerCareService.findUnique.mockResolvedValue({
        staffId: 'staff-care-1',
      });
      // Không tìm thấy học sinh ngay sau bước kiểm quyền: NotFound nghĩa là đã qua kiểm quyền.
      mockPrisma.studentInfo.findUnique.mockResolvedValue(null);
    });

    it('rejects a customer care staff transferring the student to someone else', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_staff_id: 'staff-care-2' },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a customer care staff removing their own assignment', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_staff_id: null },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets a customer care staff resend the same assignment', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_staff_id: 'staff-care-1' },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets a customer care staff edit the profile without touching the assignment', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { school: 'THPT A' },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets an assistant transfer the student to another customer care staff', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-assistant-1',
        roles: [StaffRole.sale_customer_care_head],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_staff_id: 'staff-care-2' },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('#271: cho Trưởng phòng giao CSKH kèm % cho học sinh', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-head-1',
        roles: [StaffRole.sale_customer_care_head],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          {
            customer_care_staff_id: 'staff-care-2',
            customer_care_profit_percent: 0.2,
          },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('#271: chặn CSKH kiêm Sale (không phải trưởng phòng) chuyển CSKH', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-care-1',
        roles: [StaffRole.sale, StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_staff_id: 'staff-care-2' },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('#271: chặn Trưởng phòng tự đổi % khi CSKH của học sinh là chính mình', async () => {
      mockPrisma.customerCareService.findUnique.mockResolvedValue({
        staffId: 'staff-head-1',
      });
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-head-1',
        roles: [StaffRole.sale_customer_care_head, StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          { customer_care_profit_percent: 0.3 },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('không chặn Trưởng phòng là CSKH của học sinh khi form gửi lại đúng % đang lưu (vd chỉ đổi trạng thái)', async () => {
      mockPrisma.customerCareService.findUnique.mockResolvedValue({
        staffId: 'staff-head-1',
        profitPercent: { toString: () => '0.30', valueOf: () => 0.3 },
      });
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-head-1',
        roles: [StaffRole.sale_customer_care_head, StaffRole.customer_care],
      });
      const guarded = service as unknown as {
        assertCanMutateStudentProfile: (
          studentId: string,
          dto: Record<string, unknown>,
          actor: unknown,
        ) => Promise<void>;
      };

      await expect(
        guarded.assertCanMutateStudentProfile(
          'student-1',
          {
            customer_care_staff_id: 'staff-head-1',
            customer_care_profit_percent: 0.3,
          },
          customerCareActor,
        ),
      ).resolves.toBeUndefined();
    });

    it('#271: chặn Trưởng phòng tự giao học sinh cho mình kèm %', async () => {
      mockPrisma.staffInfo.findUnique.mockResolvedValue({
        id: 'staff-head-1',
        roles: [StaffRole.sale_customer_care_head, StaffRole.customer_care],
      });

      await expect(
        service.updateStudentById(
          'student-1',
          {
            customer_care_staff_id: 'staff-head-1',
            customer_care_profit_percent: 0.3,
          },
          customerCareActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('customer care assignment default percent', () => {
    const buildTx = (
      existing: { staffId: string; profitPercent: unknown } | null,
    ) => ({
      customerCareService: {
        findUnique: jest.fn().mockResolvedValue(existing),
        upsert: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn(),
      },
      staffInfo: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'cc-new',
          roles: [StaffRole.customer_care],
          customerCareDefaultProfitPercent: 0.15,
        }),
      },
      attendance: { updateMany: jest.fn() },
    });
    const sync = (tx: unknown, dto: Record<string, unknown>) =>
      (
        service as unknown as {
          syncCustomerCareAssignment: (
            tx: unknown,
            studentId: string,
            dto: Record<string, unknown>,
          ) => Promise<void>;
        }
      ).syncCustomerCareAssignment(tx, 'student-1', dto);

    it('applies the staff default percent when a customer care staff is newly assigned', async () => {
      const tx = buildTx(null);

      await sync(tx, { customer_care_staff_id: 'cc-new' });

      expect(tx.customerCareService.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            studentId: 'student-1',
            staffId: 'cc-new',
            profitPercent: 0.15,
          },
        }),
      );
    });

    it('applies the new staff default percent when switching customer care staff', async () => {
      const tx = buildTx({ staffId: 'cc-old', profitPercent: 0.3 });

      await sync(tx, { customer_care_staff_id: 'cc-new' });

      expect(tx.customerCareService.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { staffId: 'cc-new', profitPercent: 0.15 },
        }),
      );
      // Buổi đã tạo giữ hệ số đã chụp: không đụng attendance.
      expect(tx.attendance.updateMany).not.toHaveBeenCalled();
    });

    it('keeps the current percent when the same customer care staff stays assigned', async () => {
      const tx = buildTx({ staffId: 'cc-new', profitPercent: 0.3 });

      await sync(tx, { customer_care_staff_id: 'cc-new' });

      expect(tx.customerCareService.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { staffId: 'cc-new', profitPercent: 0.3 },
        }),
      );
    });

    it('lets an explicit percent override the staff default', async () => {
      const tx = buildTx(null);

      await sync(tx, {
        customer_care_staff_id: 'cc-new',
        customer_care_profit_percent: null,
      });

      expect(tx.customerCareService.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            studentId: 'student-1',
            staffId: 'cc-new',
            profitPercent: null,
          },
        }),
      );
    });
  });

  describe('#273 updateStudentClasses: học phí lớp trước học sinh đầu tiên', () => {
    const classRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'class-1',
      name: 'Toán 10A',
      pricingMode: ClassPricingMode.per_session,
      studentTuitionPerSession: null,
      studentTuitionPerBlock: null,
      tuitionPackageTotal: null,
      tuitionPackageSession: null,
      ...overrides,
    });

    beforeEach(() => {
      mockPrisma.studentInfo.findUnique.mockResolvedValue({ id: 'student-1' });
      jest
        .spyOn(service as never, 'serializeStudentDetail' as never)
        .mockImplementation(((value: unknown) => value) as never);
      jest
        .spyOn(service as never, 'withStudentAvatarUrl' as never)
        .mockImplementation(((value: unknown) => value) as never);
    });

    /** `existing`: membership của học sinh; `activeClassIds`: lớp đang có học sinh. */
    const mockRoster = (
      existing: { classId: string; status: StudentClassStatus }[],
      activeClassIds: string[],
    ) => {
      mockPrisma.studentClass.findMany.mockImplementation((args: any) =>
        Promise.resolve(
          args?.where?.OR
            ? activeClassIds.map((classId) => ({ classId }))
            : existing,
        ),
      );
    };

    it('xếp vào lớp trống chưa có học phí → 400, không ghi roster', async () => {
      mockRoster([], []);
      mockPrisma.class.findMany.mockResolvedValue([classRow()]);

      await expect(
        service.updateStudentClasses('student-1', { class_ids: ['class-1'] }),
      ).rejects.toThrow(
        'Lớp chưa có học phí. Hãy điền Học phí lớp trước khi thêm học sinh đầu tiên.',
      );
      expect(mockPrisma.studentClass.createMany).not.toHaveBeenCalled();
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('kích hoạt lại vào lớp trống chưa có học phí → 400', async () => {
      mockRoster(
        [{ classId: 'class-1', status: StudentClassStatus.inactive }],
        [],
      );
      mockPrisma.class.findMany.mockResolvedValue([classRow()]);

      await expect(
        service.updateStudentClasses('student-1', { class_ids: ['class-1'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.studentClass.updateMany).not.toHaveBeenCalled();
    });

    it('lớp trống có học phí 0đ → xếp được', async () => {
      mockRoster([], []);
      mockPrisma.class.findMany.mockResolvedValue([
        classRow({ studentTuitionPerSession: 0 }),
      ]);

      await service.updateStudentClasses('student-1', {
        class_ids: ['class-1'],
      });
      expect(mockPrisma.studentClass.createMany).toHaveBeenCalledWith({
        data: [
          {
            classId: 'class-1',
            studentId: 'student-1',
            status: StudentClassStatus.active,
          },
        ],
      });
    });

    it('lớp đã có học sinh đang học → không áp quy tắc', async () => {
      mockRoster([], ['class-1']);
      mockPrisma.class.findMany.mockResolvedValue([classRow()]);

      await service.updateStudentClasses('student-1', {
        class_ids: ['class-1'],
      });
      expect(mockPrisma.studentClass.createMany).toHaveBeenCalledTimes(1);
      // Chỉ lần kiểm lớp tồn tại; không đọc học phí.
      expect(mockPrisma.class.findMany).toHaveBeenCalledTimes(1);
    });

    it('gỡ lớp không cần học phí', async () => {
      mockRoster(
        [{ classId: 'class-1', status: StudentClassStatus.active }],
        [],
      );

      await service.updateStudentClasses('student-1', { class_ids: [] });
      expect(mockPrisma.class.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.studentClass.updateMany).toHaveBeenCalledWith({
        where: { studentId: 'student-1', classId: { in: ['class-1'] } },
        data: { status: StudentClassStatus.inactive },
      });
    });
  });

  describe('13/12/2026 createPartnerAccount: chặn hai lệnh tạo song song', () => {
    it('lệnh thứ hai tới khi lệnh đầu còn chờ UNIOJ → 409, UNIOJ chỉ nhận một lệnh', async () => {
      let release!: (value: { username: string }) => void;
      const uniojStudentSync = {
        enabled: true,
        assertUsernameFormat: jest.fn(),
        provisionAccount: jest.fn(
          () =>
            new Promise<{ username: string }>((resolve) => {
              release = resolve;
            }),
        ),
        enqueueAccessSync: jest.fn(),
      };
      const itService = new StudentService(
        mockPrisma as never,
        actionHistoryService as never,
        googleCalendarService as never,
        sePayService as never,
        configService as never,
        mailService as never,
        notificationService as never,
        authIdentityCacheService as never,
        uniojStudentSync as never,
      );
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        id: 'UNIST-0123456789',
        fullName: 'Nguyễn Văn Minh',
        province: null,
        birthYear: null,
        email: null,
        uniojUsername: null,
        uniojExternalId: null,
        moodleUsername: null,
        user: { accountHandle: 'minh2012', email: 'minh@example.com' },
      });
      mockPrisma.studentInfo.findFirst.mockResolvedValue(null);
      mockPrisma.studentInfo.updateMany.mockResolvedValue({ count: 1 });

      const first = itService.createPartnerAccount(
        'UNIST-0123456789',
        'unioj',
        'tam123456',
      );
      await new Promise((resolve) => setImmediate(resolve));
      await expect(
        itService.createPartnerAccount(
          'UNIST-0123456789',
          'unioj',
          'khac123456',
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      release({ username: 'minh2012' });
      await expect(first).resolves.toEqual({
        studentId: 'UNIST-0123456789',
        uniojUsername: 'minh2012',
      });
      expect(uniojStudentSync.provisionAccount).toHaveBeenCalledTimes(1);
    });
  });

  describe('10/12/2026 linkUniojAccount: ghép tài khoản UNIOJ có sẵn (8.7 A)', () => {
    const uniojStudentSync = {
      linkAvailable: true,
      enabled: false,
      linkExistingAccount: jest.fn(),
      enqueueAccessSync: jest.fn(),
    };
    const actor = {
      userId: 'admin-1',
      userEmail: 'admin@example.com',
      roleType: UserRole.admin,
    };
    let itService: StudentService;

    beforeEach(() => {
      uniojStudentSync.linkAvailable = true;
      uniojStudentSync.enabled = false;
      uniojStudentSync.linkExistingAccount.mockReset();
      uniojStudentSync.enqueueAccessSync.mockReset();
      itService = new StudentService(
        mockPrisma as never,
        actionHistoryService as never,
        googleCalendarService as never,
        sePayService as never,
        configService as never,
        mailService as never,
        notificationService as never,
        authIdentityCacheService as never,
        uniojStudentSync as never,
      );
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        id: 'UNIST-0123456789',
        fullName: 'Nguyễn Văn Minh',
        uniojUsername: null,
      });
      mockPrisma.studentInfo.findFirst.mockResolvedValue(null);
      mockPrisma.studentInfo.updateMany.mockResolvedValue({ count: 1 });
    });

    it('gọi UNIOJ, lưu username UNIOJ trả về, ghi lệnh quyền + lịch sử', async () => {
      uniojStudentSync.enabled = true;
      uniojStudentSync.linkExistingAccount.mockResolvedValue({
        username: 'Minh.Nguyen',
        created: true,
      });

      const result = await itService.linkUniojAccount(
        'UNIST-0123456789',
        '  minh.nguyen ',
      );

      expect(uniojStudentSync.linkExistingAccount).toHaveBeenCalledWith(
        'UNIST-0123456789',
        'minh.nguyen',
        'Nguyễn Văn Minh',
      );
      expect(mockPrisma.studentInfo.findFirst).toHaveBeenCalledWith({
        where: {
          id: { not: 'UNIST-0123456789' },
          uniojUsername: { equals: 'minh.nguyen', mode: 'insensitive' },
        },
        select: { fullName: true },
      });
      expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith({
        where: { id: 'UNIST-0123456789', uniojUsername: null },
        data: { uniojUsername: 'Minh.Nguyen' },
      });
      expect(uniojStudentSync.enqueueAccessSync).toHaveBeenCalledWith(
        mockPrisma,
        ['UNIST-0123456789'],
      );
      expect(result).toEqual({
        studentId: 'UNIST-0123456789',
        uniojUsername: 'Minh.Nguyen',
        created: true,
        accessSyncQueued: true,
      });
    });

    it('ghi lịch sử thao tác khi có người thao tác', async () => {
      uniojStudentSync.linkExistingAccount.mockResolvedValue({
        username: 'minh.nguyen',
        created: false,
      });
      jest
        .spyOn(itService as never, 'assertCanMutateStudentProfile' as never)
        .mockResolvedValue(undefined as never);

      const result = await itService.linkUniojAccount(
        'UNIST-0123456789',
        'minh.nguyen',
        actor,
      );

      expect(result.accessSyncQueued).toBe(false);
      expect(actionHistoryService.recordUpdate).toHaveBeenCalledWith(
        mockPrisma,
        {
          actor,
          entityType: 'student',
          entityId: 'UNIST-0123456789',
          description: 'Ghép tài khoản UNIOJ có sẵn',
          beforeValue: { uniojUsername: null },
          afterValue: { uniojUsername: 'minh.nguyen' },
        },
      );
    });

    it('hồ sơ đã có tài khoản UNIOJ → 409, không gọi UNIOJ', async () => {
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        id: 'UNIST-0123456789',
        fullName: 'Nguyễn Văn Minh',
        uniojUsername: 'minh',
      });

      await expect(
        itService.linkUniojAccount('UNIST-0123456789', 'minh.nguyen'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(uniojStudentSync.linkExistingAccount).not.toHaveBeenCalled();
    });

    it('username đã gắn học sinh khác trên LMS → 409, không gọi UNIOJ', async () => {
      mockPrisma.studentInfo.findFirst.mockResolvedValue({
        fullName: 'Trần Thị B',
      });

      await expect(
        itService.linkUniojAccount('UNIST-0123456789', 'minh.nguyen'),
      ).rejects.toThrow('đã gắn với học sinh Trần Thị B');
      expect(uniojStudentSync.linkExistingAccount).not.toHaveBeenCalled();
    });

    it('không phải instance IT → 400', async () => {
      uniojStudentSync.linkAvailable = false;

      await expect(
        itService.linkUniojAccount('UNIST-0123456789', 'minh.nguyen'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.studentInfo.findUnique).not.toHaveBeenCalled();
    });

    it('UNIOJ từ chối → không ghi LMS', async () => {
      uniojStudentSync.linkExistingAccount.mockRejectedValue(
        new BadRequestException('Không có tài khoản UNIOJ tên «minh.nguyen».'),
      );

      await expect(
        itService.linkUniojAccount('UNIST-0123456789', 'minh.nguyen'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.studentInfo.updateMany).not.toHaveBeenCalled();
      expect(uniojStudentSync.enqueueAccessSync).not.toHaveBeenCalled();
    });

    it('hồ sơ vừa được gắn ở thao tác khác → 409, không ghi lệnh', async () => {
      uniojStudentSync.linkExistingAccount.mockResolvedValue({
        username: 'minh.nguyen',
        created: false,
      });
      mockPrisma.studentInfo.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        itService.linkUniojAccount('UNIST-0123456789', 'minh.nguyen'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(uniojStudentSync.enqueueAccessSync).not.toHaveBeenCalled();
    });
  });
  describe('10/12/2026 backfillUniojLinks: ghép hàng loạt theo account handle', () => {
    const uniojStudentSync = {
      linkAvailable: true,
      enabled: true,
      usernameExists: jest.fn(),
      previewAccessSnapshots: jest.fn(),
    };
    const actor = {
      userId: 'admin-1',
      userEmail: 'admin@example.com',
      roleType: UserRole.admin,
    };
    const candidate = (id: string, fullName: string, handle: string) => ({
      id,
      fullName,
      user: { accountHandle: handle },
    });
    let itService: StudentService;

    beforeEach(() => {
      uniojStudentSync.linkAvailable = true;
      uniojStudentSync.usernameExists.mockReset();
      uniojStudentSync.previewAccessSnapshots.mockReset();
      itService = new StudentService(
        mockPrisma as never,
        actionHistoryService as never,
        googleCalendarService as never,
        sePayService as never,
        configService as never,
        mailService as never,
        notificationService as never,
        authIdentityCacheService as never,
        uniojStudentSync as never,
      );
      itService.uniojBackfillGapMs = 0;
    });

    it('chạy thử: chỉ học sinh đang học chưa nối; phân loại link / skip, xem trước quyền OJ', async () => {
      mockPrisma.studentInfo.findMany
        .mockResolvedValueOnce([
          candidate('UNIST-a000000001', 'An', 'AnNVHN2012'),
          candidate('UNIST-a000000002', 'Bình', 'binh@example.com'),
          candidate('UNIST-a000000003', 'Chi', 'chi.oj'),
          candidate('UNIST-a000000004', 'Dũng', 'DungTT'),
        ])
        .mockResolvedValueOnce([{ uniojUsername: 'CHI.OJ' }]);
      uniojStudentSync.usernameExists.mockImplementation((u: string) =>
        Promise.resolve(u === 'AnNVHN2012'),
      );
      const access = {
        role_active: true,
        organization_ids: [17],
        leave_all_organizations: false,
      };
      uniojStudentSync.previewAccessSnapshots.mockResolvedValue(
        new Map([['UNIST-a000000001', access]]),
      );
      const linkSpy = jest.spyOn(itService, 'linkUniojAccount');

      const result = await itService.backfillUniojLinks({ dryRun: true });

      expect(mockPrisma.studentInfo.findMany).toHaveBeenNthCalledWith(1, {
        where: {
          status: StudentStatus.active,
          uniojUsername: null,
          userId: { not: null },
        },
        select: {
          id: true,
          fullName: true,
          user: { select: { accountHandle: true } },
        },
        orderBy: { fullName: 'asc' },
      });
      expect(uniojStudentSync.usernameExists).toHaveBeenCalledTimes(2);
      expect(uniojStudentSync.previewAccessSnapshots).toHaveBeenCalledWith([
        'UNIST-a000000001',
      ]);
      expect(linkSpy).not.toHaveBeenCalled();
      expect(result.dryRun).toBe(true);
      expect(result.summary).toEqual({
        link: 1,
        skip: 3,
        linked: 0,
        failed: 0,
      });
      expect(
        Object.fromEntries(
          result.rows.map((r) => [r.studentId, r.skipReason ?? r.action]),
        ),
      ).toEqual({
        'UNIST-a000000001': 'link',
        'UNIST-a000000002': 'INVALID_HANDLE',
        'UNIST-a000000003': 'HANDLE_LINKED_IN_LMS',
        'UNIST-a000000004': 'NO_OJ_ACCOUNT',
      });
      expect(result.rows[0].access).toEqual(access);
    });

    it('chạy thật: gọi linkUniojAccount tuần tự, gom lỗi từng em, đánh dấu id không đủ điều kiện', async () => {
      mockPrisma.studentInfo.findMany
        .mockResolvedValueOnce([
          candidate('UNIST-a000000001', 'An', 'AnNVHN2012'),
          candidate('UNIST-a000000004', 'Dũng', 'DungTT'),
        ])
        .mockResolvedValueOnce([]);
      const linkSpy = jest
        .spyOn(itService, 'linkUniojAccount')
        .mockResolvedValueOnce({
          studentId: 'UNIST-a000000001',
          uniojUsername: 'AnNVHN2012',
          created: true,
          accessSyncQueued: true,
        })
        .mockRejectedValueOnce(
          new BadRequestException('Không có tài khoản UNIOJ tên «DungTT».'),
        );

      const result = await itService.backfillUniojLinks(
        {
          dryRun: false,
          studentIds: [
            'UNIST-a000000001',
            'UNIST-a000000004',
            'UNIST-gone00000',
          ],
        },
        actor,
      );

      expect(linkSpy).toHaveBeenNthCalledWith(
        1,
        'UNIST-a000000001',
        'AnNVHN2012',
        actor,
      );
      expect(linkSpy).toHaveBeenNthCalledWith(
        2,
        'UNIST-a000000004',
        'DungTT',
        actor,
      );
      expect(uniojStudentSync.usernameExists).not.toHaveBeenCalled();
      expect(result.summary).toEqual({
        link: 0,
        skip: 1,
        linked: 1,
        failed: 1,
      });
      expect(result.rows).toEqual([
        {
          studentId: 'UNIST-gone00000',
          fullName: null,
          username: null,
          action: 'skip',
          skipReason: 'NOT_ELIGIBLE',
        },
        {
          studentId: 'UNIST-a000000001',
          fullName: 'An',
          username: 'AnNVHN2012',
          action: 'linked',
          created: true,
        },
        {
          studentId: 'UNIST-a000000004',
          fullName: 'Dũng',
          username: 'DungTT',
          action: 'failed',
          error: {
            status: 400,
            message: 'Không có tài khoản UNIOJ tên «DungTT».',
          },
        },
      ]);
    });

    it('chạy thật thiếu studentIds hoặc quá 30 em → 400, không đọc DB', async () => {
      await expect(
        itService.backfillUniojLinks({ dryRun: false }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        itService.backfillUniojLinks({
          dryRun: false,
          studentIds: Array.from({ length: 31 }, (_, i) => `UNIST-${i}`),
        }),
      ).rejects.toThrow('tối đa 30');
      expect(mockPrisma.studentInfo.findMany).not.toHaveBeenCalled();
    });

    it('không phải instance IT → 400', async () => {
      uniojStudentSync.linkAvailable = false;
      await expect(
        itService.backfillUniojLinks({ dryRun: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
  describe('10/12/2026 changeUniojAccount: đổi tài khoản UNIOJ đã ghép', () => {
    const uniojStudentSync = {
      linkAvailable: true,
      enabled: true,
      relinkAccount: jest.fn(),
      enqueueAccessRevokeForUnlinked: jest.fn(),
      enqueueAccessSync: jest.fn(),
    };
    let itService: StudentService;
    const derived = deriveUniojRelinkExternalId(
      'UNIST-f43bcbee94',
      'phan_cao_gia_bao',
    );

    beforeEach(() => {
      uniojStudentSync.linkAvailable = true;
      uniojStudentSync.enabled = true;
      uniojStudentSync.relinkAccount.mockReset();
      uniojStudentSync.enqueueAccessRevokeForUnlinked.mockReset();
      uniojStudentSync.enqueueAccessSync.mockReset();
      itService = new StudentService(
        mockPrisma as never,
        actionHistoryService as never,
        googleCalendarService as never,
        sePayService as never,
        configService as never,
        mailService as never,
        notificationService as never,
        authIdentityCacheService as never,
        uniojStudentSync as never,
      );
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        id: 'UNIST-f43bcbee94',
        fullName: 'Phan Cao Gia Bảo',
        uniojUsername: 'BaoPCGHT2012',
        uniojExternalId: null,
      });
      mockPrisma.studentInfo.findFirst.mockResolvedValue(null);
      mockPrisma.studentInfo.updateMany.mockResolvedValue({ count: 1 });
    });

    it('gắn tài khoản mới vào mã sinh mới, lưu mã + username, gỡ quyền tài khoản cũ, đồng bộ tài khoản mới', async () => {
      uniojStudentSync.relinkAccount.mockResolvedValue({
        externalId: derived,
        username: 'phan_cao_gia_bao',
        created: true,
      });

      const result = await itService.changeUniojAccount(
        'UNIST-f43bcbee94',
        ' phan_cao_gia_bao ',
      );

      // Mã hồ sơ đang là mã của tài khoản cũ → chỉ còn mã sinh tất định.
      expect(uniojStudentSync.relinkAccount).toHaveBeenCalledWith(
        [derived],
        'phan_cao_gia_bao',
        'Phan Cao Gia Bảo',
      );
      expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'UNIST-f43bcbee94',
          uniojUsername: 'BaoPCGHT2012',
          uniojExternalId: null,
        },
        data: { uniojUsername: 'phan_cao_gia_bao', uniojExternalId: derived },
      });
      expect(
        uniojStudentSync.enqueueAccessRevokeForUnlinked,
      ).toHaveBeenCalledWith(mockPrisma, 'UNIST-f43bcbee94');
      expect(uniojStudentSync.enqueueAccessSync).toHaveBeenCalledWith(
        mockPrisma,
        ['UNIST-f43bcbee94'],
      );
      expect(result).toEqual({
        studentId: 'UNIST-f43bcbee94',
        uniojUsername: 'phan_cao_gia_bao',
        previousUniojUsername: 'BaoPCGHT2012',
        created: true,
        accessSyncQueued: true,
      });
    });

    it('đổi về tài khoản ban đầu → thử mã hồ sơ trước, gắn lại thì xoá uniojExternalId', async () => {
      mockPrisma.studentInfo.findUnique.mockResolvedValue({
        id: 'UNIST-f43bcbee94',
        fullName: 'Phan Cao Gia Bảo',
        uniojUsername: 'phan_cao_gia_bao',
        uniojExternalId: derived,
      });
      uniojStudentSync.relinkAccount.mockResolvedValue({
        externalId: 'UNIST-f43bcbee94',
        username: 'BaoPCGHT2012',
        created: false,
      });

      await itService.changeUniojAccount('UNIST-f43bcbee94', 'BaoPCGHT2012');

      expect(uniojStudentSync.relinkAccount.mock.calls[0][0]).toEqual([
        'UNIST-f43bcbee94',
        deriveUniojRelinkExternalId('UNIST-f43bcbee94', 'BaoPCGHT2012'),
      ]);
      expect(mockPrisma.studentInfo.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { uniojUsername: 'BaoPCGHT2012', uniojExternalId: null },
        }),
      );
      expect(
        uniojStudentSync.enqueueAccessRevokeForUnlinked,
      ).toHaveBeenCalledWith(mockPrisma, derived);
    });

    it('chưa ghép / trùng tài khoản đang dùng → 400, không gọi UNIOJ', async () => {
      mockPrisma.studentInfo.findUnique.mockResolvedValueOnce({
        id: 'UNIST-f43bcbee94',
        fullName: 'A',
        uniojUsername: null,
        uniojExternalId: null,
      });
      await expect(
        itService.changeUniojAccount('UNIST-f43bcbee94', 'bao'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        itService.changeUniojAccount('UNIST-f43bcbee94', 'baopcght2012'),
      ).rejects.toThrow('đang dùng đúng tài khoản UNIOJ');
      expect(uniojStudentSync.relinkAccount).not.toHaveBeenCalled();
    });

    it('username đã gắn học sinh khác trên LMS → 409, không gọi UNIOJ', async () => {
      mockPrisma.studentInfo.findFirst.mockResolvedValueOnce({
        fullName: 'Trần Thị B',
      });
      await expect(
        itService.changeUniojAccount('UNIST-f43bcbee94', 'phan_cao_gia_bao'),
      ).rejects.toThrow('đã gắn với học sinh Trần Thị B');
      expect(uniojStudentSync.relinkAccount).not.toHaveBeenCalled();
    });

    it('UNIOJ từ chối → không ghi LMS, không gỡ quyền tài khoản cũ', async () => {
      uniojStudentSync.relinkAccount.mockRejectedValue(
        new ConflictException('đã gắn với một học sinh khác'),
      );
      await expect(
        itService.changeUniojAccount('UNIST-f43bcbee94', 'phan_cao_gia_bao'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(mockPrisma.studentInfo.updateMany).not.toHaveBeenCalled();
      expect(
        uniojStudentSync.enqueueAccessRevokeForUnlinked,
      ).not.toHaveBeenCalled();
    });

    it('hồ sơ vừa đổi ở thao tác khác → 409, không ghi lệnh', async () => {
      uniojStudentSync.relinkAccount.mockResolvedValue({
        externalId: derived,
        username: 'phan_cao_gia_bao',
        created: true,
      });
      mockPrisma.studentInfo.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        itService.changeUniojAccount('UNIST-f43bcbee94', 'phan_cao_gia_bao'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        uniojStudentSync.enqueueAccessRevokeForUnlinked,
      ).not.toHaveBeenCalled();
    });
  });
});
