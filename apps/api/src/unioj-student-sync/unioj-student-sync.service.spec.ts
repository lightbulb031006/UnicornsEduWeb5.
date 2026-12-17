jest.mock('src/prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

import { BadRequestException, HttpException } from '@nestjs/common';
import { StudentStatus } from 'generated/enums';
import { UniojStudentSyncError } from './unioj-student-sync.client';
import {
  computeUniojAccess,
  deriveUniojRelinkExternalId,
  enqueueUniojRoleEvent,
  enqueueUniojStatusChange,
  generateUlid,
  normalizeUniojOrganizationUrls,
  parseUniojOrganizationUrl,
  resolveUniojTestOrganizationId,
  UNIOJ_EXTERNAL_ID_PATTERN,
} from './unioj-student-sync.events';
import {
  computeNextAttemptAt,
  UniojStudentSyncService,
} from './unioj-student-sync.service';

describe('unioj-student-sync events', () => {
  const tx = { uniojStudentSyncEvent: { create: jest.fn() } };
  beforeEach(() => jest.clearAllMocks());

  it('ULID 26 ký tự Crockford, giữ thứ tự thời gian', () => {
    const a = generateUlid(1_700_000_000_000);
    const b = generateUlid(1_700_000_000_001);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a.slice(0, 10) < b.slice(0, 10)).toBe(true);
  });

  it('học sinh chưa có tài khoản UNIOJ → không ghi outbox', async () => {
    await enqueueUniojRoleEvent(
      tx as never,
      { id: 'UNIST-0123456789', uniojUsername: null },
      'student_deleted',
    );
    expect(tx.uniojStudentSyncEvent.create).not.toHaveBeenCalled();
  });

  it('nghỉ học → deactivate, học lại → activate, không đổi → bỏ qua', async () => {
    const student = {
      id: 'UNIST-0123456789',
      uniojUsername: 'minh',
      status: StudentStatus.active,
    };
    await enqueueUniojStatusChange(
      tx as never,
      student,
      StudentStatus.inactive,
    );
    await enqueueUniojStatusChange(
      tx as never,
      { ...student, status: StudentStatus.inactive },
      StudentStatus.active,
    );
    await enqueueUniojStatusChange(tx as never, student, StudentStatus.active);

    const calls = tx.uniojStudentSyncEvent.create.mock.calls.map(
      ([arg]: [{ data: { action: string; reason: string } }]) => arg.data,
    );
    expect(calls).toEqual([
      expect.objectContaining({
        action: 'deactivate',
        reason: 'student_inactive',
      }),
      expect.objectContaining({
        action: 'activate',
        reason: 'student_reactivated',
      }),
    ]);
  });
});

describe('resolveUniojTestOrganizationId (mặc định lớp 25, chốt 08/12/2026)', () => {
  it('env trống + base URL production (hoặc trống) → lớp 25', () => {
    expect(resolveUniojTestOrganizationId(undefined, undefined)).toBe(25);
    expect(resolveUniojTestOrganizationId('  ', 'https://oj.uniedu.vn/')).toBe(
      25,
    );
  });

  it('env trống + base URL production qua IP nội bộ (prod IT) → vẫn lớp 25', () => {
    expect(resolveUniojTestOrganizationId('', 'http://192.168.160.51')).toBe(
      25,
    );
  });

  it('env trống + base URL staging → null, không gửi nhầm id production', () => {
    expect(
      resolveUniojTestOrganizationId('', 'https://dev.uniedu.vn'),
    ).toBeNull();
  });

  it('env có giá trị → dùng env (cả staging); sai dạng → null, không rơi về mặc định', () => {
    expect(
      resolveUniojTestOrganizationId(
        'https://dev.uniedu.vn/organization/7-testdauvao',
        'https://dev.uniedu.vn',
      ),
    ).toBe(7);
    expect(
      resolveUniojTestOrganizationId('khong-phai-link', undefined),
    ).toBeNull();
  });
});

describe('computeNextAttemptAt', () => {
  const now = new Date('2026-11-26T00:00:00Z');
  it('lũy thừa 1, 2, 4 phút và trần 60 phút', () => {
    const delay = (n: number, ra: number | null = null) =>
      computeNextAttemptAt(n, now, ra).getTime() - now.getTime();
    expect(delay(1)).toBe(60_000);
    expect(delay(3)).toBe(240_000);
    expect(delay(20)).toBe(3_600_000);
    expect(delay(1, 300)).toBe(300_000);
  });
});

describe('UniojStudentSyncService', () => {
  const prisma = {
    uniojStudentSyncEvent: { findMany: jest.fn(), update: jest.fn() },
  };
  const client = {
    isConfigured: true,
    checkUsername: jest.fn(),
    createStudent: jest.fn(),
    setRole: jest.fn(),
  };
  const profile = { isIt: true };
  const env: Record<string, string | undefined> = {
    UNIOJ_STUDENT_SYNC_ENABLED: 'true',
  };
  const config = { get: (key: string) => env[key] };
  const service = new UniojStudentSyncService(
    prisma as never,
    client as never,
    profile as never,
    config as never,
  );
  const event = (id: string) => ({
    id,
    externalId: 'UNIST-0123456789',
    action: 'deactivate',
    reason: 'student_inactive',
    occurredAt: new Date('2026-11-25T08:00:00Z'),
    attempts: 0,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    profile.isIt = true;
    env.UNIOJ_STUDENT_SYNC_ENABLED = 'true';
  });

  it('công tắc UNIOJ_STUDENT_SYNC_ENABLED tắt → không gọi UNIOJ dù là instance IT', async () => {
    for (const value of [undefined, '', 'false']) {
      env.UNIOJ_STUDENT_SYNC_ENABLED = value;
      expect(service.enabled).toBe(false);
      const res = await service.checkUsername('minh');
      expect(res.enabled).toBe(false);
      expect(await service.syncTick()).toEqual({ sent: 0, failed: 0 });
    }
    expect(client.checkUsername).not.toHaveBeenCalled();
    expect(prisma.uniojStudentSyncEvent.findMany).not.toHaveBeenCalled();
  });

  it('checkUsername: sai luật UNIOJ thì không gọi UNIOJ', async () => {
    const res = await service.checkUsername('minh nguyễn');
    expect(res).toMatchObject({ available: false, reason: 'INVALID_FORMAT' });
    expect(client.checkUsername).not.toHaveBeenCalled();
  });

  it('usernameExists: chạy cả khi công tắc tắt; sai luật / không phải IT → false, không gọi UNIOJ', async () => {
    env.UNIOJ_STUDENT_SYNC_ENABLED = 'false';
    client.checkUsername
      .mockResolvedValueOnce({ available: false, reason: 'TAKEN' })
      .mockResolvedValueOnce({ available: true, reason: null });
    expect(await service.usernameExists('AnNVHN2012')).toBe(true);
    expect(await service.usernameExists('chua.co')).toBe(false);
    expect(await service.usernameExists('an@example.com')).toBe(false);
    profile.isIt = false;
    expect(await service.usernameExists('AnNVHN2012')).toBe(false);
    expect(client.checkUsername).toHaveBeenCalledTimes(2);
  });

  it('checkUsername: instance không phải IT → enabled false', async () => {
    profile.isIt = false;
    const res = await service.checkUsername('minh');
    expect(res.enabled).toBe(false);
    expect(client.checkUsername).not.toHaveBeenCalled();
  });

  it('provisionAccount: USERNAME_TAKEN → 400, OJ sập / sai key → 503 UNIOJ_UNAVAILABLE', async () => {
    const input = {
      external_id: 'UNIST-0123456789',
      username: 'minh',
      password: 'secret',
      full_name: 'Minh',
      province: null,
      birth_year: null,
      email: null,
      role_active: false,
    };
    client.createStudent.mockRejectedValueOnce(
      new UniojStudentSyncError('taken', 409, 'USERNAME_TAKEN'),
    );
    await expect(service.provisionAccount(input)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    for (const failure of [
      new UniojStudentSyncError('down', 502, null),
      new UniojStudentSyncError('timeout', null, null),
      new UniojStudentSyncError('bad key', 401, null),
    ]) {
      client.createStudent.mockRejectedValueOnce(failure);
      const err: unknown = await service
        .provisionAccount(input)
        .catch((e: unknown) => e);
      if (!(err instanceof HttpException))
        throw new Error('expected HttpException');
      expect(err.getStatus()).toBe(503);
      expect(err.getResponse()).toMatchObject({ code: 'UNIOJ_UNAVAILABLE' });
    }
  });

  it('syncTick: 2xx → done, 5xx → retry backoff, 404 → failed', async () => {
    prisma.uniojStudentSyncEvent.findMany.mockResolvedValue([
      event('E1'),
      event('E2'),
      event('E3'),
    ]);
    client.setRole
      .mockResolvedValueOnce({
        external_id: 'x',
        role_active: false,
        ignored: true,
      })
      .mockRejectedValueOnce(new UniojStudentSyncError('down', 503, null))
      .mockRejectedValueOnce(
        new UniojStudentSyncError('nf', 404, 'STUDENT_NOT_FOUND'),
      );
    const now = new Date('2026-11-26T00:00:00Z');

    const res = await service.syncTick(now);

    expect(res).toEqual({ sent: 1, failed: 1 });
    expect(client.setRole).toHaveBeenCalledWith(
      'UNIST-0123456789',
      'deactivate',
      {
        reason: 'student_inactive',
        event_id: 'E1',
        occurred_at: '2026-11-25T08:00:00.000Z',
      },
    );
    const updates = prisma.uniojStudentSyncEvent.update.mock.calls.map(
      ([arg]: [{ where: { id: string }; data: Record<string, unknown> }]) => [
        arg.where.id,
        arg.data,
      ],
    );
    expect(updates[0]).toEqual([
      'E1',
      expect.objectContaining({ status: 'done' }),
    ]);
    expect(updates[1]).toEqual([
      'E2',
      expect.objectContaining({
        attempts: 1,
        nextAttemptAt: new Date('2026-11-26T00:01:00Z'),
      }),
    ]);
    expect(updates[1][1]).not.toHaveProperty('status');
    expect(updates[2]).toEqual([
      'E3',
      expect.objectContaining({ status: 'failed' }),
    ]);
  });
});

describe('UNIOJ access (quy trình học sinh 07/12)', () => {
  const ORG_PRE = 'https://oj.uniedu.vn/organization/31-pre-hsg';
  const linked = { uniojLinked: true };
  const roleClass = {
    uniojLinkMode: 'role' as const,
    uniojOrganizationUrls: [] as string[],
    course: linked,
  };
  const preClass = {
    uniojLinkMode: 'organization' as const,
    uniojOrganizationUrls: [ORG_PRE],
    course: linked,
  };
  /** Khoá THPTQG tắt liên kết OJ: cài đặt lớp (kể cả link lớp OJ) bị bỏ qua. */
  const thptqgClass = { ...roleClass, course: { uniojLinked: false } };
  const thptqgOrgClass = { ...preClass, course: { uniojLinked: false } };
  const base = {
    status: StudentStatus.active,
    testOrganizationId: 25,
  };

  it('parseUniojOrganizationUrl: đọc id + slug, link sai → null', () => {
    expect(
      parseUniojOrganizationUrl(
        'https://oj.uniedu.vn/organization/25-testdauvao/topics/',
      ),
    ).toEqual({ id: 25, slug: 'testdauvao' });
    expect(parseUniojOrganizationUrl('https://oj.uniedu.vn/problems')).toBe(
      null,
    );
    expect(parseUniojOrganizationUrl('')).toBe(null);
    expect(parseUniojOrganizationUrl(null)).toBe(null);
  });

  it('Học sinh test → vào lớp Test, chưa có role', () => {
    expect(
      computeUniojAccess({
        ...base,
        learningStage: 'test',
        activeClasses: [],
      }),
    ).toEqual({
      role_active: false,
      organization_ids: [25],
      leave_all_organizations: false,
    });
  });

  it('Học thử → role unistudent, rời lớp Test', () => {
    expect(
      computeUniojAccess({
        ...base,
        learningStage: 'trial',
        activeClasses: [],
      }),
    ).toEqual({
      role_active: true,
      organization_ids: [],
      leave_all_organizations: false,
    });
  });

  it('Học thử lớp PRE → không role, chỉ lớp OJ (như lúc lên chính thức, chốt 08/12)', () => {
    const trial = (activeClasses: (typeof roleClass | typeof preClass)[]) =>
      computeUniojAccess({ ...base, learningStage: 'trial', activeClasses });
    expect(trial([preClass])).toEqual({
      role_active: false,
      organization_ids: [31],
      leave_all_organizations: false,
    });
    // Lên chính thức cùng lớp → quyền không đổi.
    expect(
      computeUniojAccess({
        ...base,
        learningStage: 'official',
        activeClasses: [preClass],
      }),
    ).toEqual(trial([preClass]));
    expect(trial([roleClass])).toEqual({
      role_active: true,
      organization_ids: [],
      leave_all_organizations: false,
    });
    expect(trial([preClass, roleClass])).toEqual({
      role_active: true,
      organization_ids: [31],
      leave_all_organizations: false,
    });
    // Lớp PRE thuộc khoá tắt liên kết OJ không tính → như chưa có lớp → còn role.
    expect(trial([thptqgOrgClass])).toEqual({
      role_active: true,
      organization_ids: [],
      leave_all_organizations: false,
    });
  });

  it('Chính thức: basic/adv/1-1 → role; PRE → chỉ lớp OJ; khoá THPTQG → không gì', () => {
    const official = (activeClasses: (typeof roleClass | typeof preClass)[]) =>
      computeUniojAccess({ ...base, learningStage: 'official', activeClasses });
    // Chưa xếp lớp → vẫn có role (10/12: lên chính thức trước, xếp lớp sau không bị hụt role).
    expect(official([])).toEqual({
      role_active: true,
      organization_ids: [],
      leave_all_organizations: false,
    });
    expect(official([roleClass])).toEqual({
      role_active: true,
      organization_ids: [],
      leave_all_organizations: false,
    });
    expect(official([preClass])).toEqual({
      role_active: false,
      organization_ids: [31],
      leave_all_organizations: false,
    });
    expect(official([thptqgClass])).toEqual({
      role_active: false,
      organization_ids: [],
      leave_all_organizations: false,
    });
    expect(official([thptqgOrgClass])).toEqual({
      role_active: false,
      organization_ids: [],
      leave_all_organizations: false,
    });
    expect(official([thptqgClass, preClass])).toEqual({
      role_active: false,
      organization_ids: [31],
      leave_all_organizations: false,
    });
    expect(official([preClass, roleClass])).toEqual({
      role_active: true,
      organization_ids: [31],
      leave_all_organizations: false,
    });
  });

  it('Combo PRE: một lớp LMS nhiều lớp OJ → vào đủ các lớp, không role (09/12)', () => {
    const comboClass = {
      ...preClass,
      uniojOrganizationUrls: [
        'https://oj.uniedu.vn/organization/18-prehsg',
        'https://oj.uniedu.vn/organization/17-prevoi',
      ],
    };
    expect(
      computeUniojAccess({
        ...base,
        learningStage: 'official',
        activeClasses: [comboClass],
      }),
    ).toEqual({
      role_active: false,
      organization_ids: [17, 18],
      leave_all_organizations: false,
    });
    // Trùng lớp OJ giữa 2 lớp LMS → chỉ một id.
    expect(
      computeUniojAccess({
        ...base,
        learningStage: 'official',
        activeClasses: [
          comboClass,
          {
            ...preClass,
            uniojOrganizationUrls: ['https://oj.uniedu.vn/organization/18-x'],
          },
        ],
      }).organization_ids,
    ).toEqual([17, 18]);
  });

  it('normalizeUniojOrganizationUrls: trim, bỏ trống, gộp trùng id, tách link sai', () => {
    expect(
      normalizeUniojOrganizationUrls([
        '  https://oj.uniedu.vn/organization/18-prehsg ',
        '',
        null,
        'https://oj.uniedu.vn/organization/17-prevoi/',
        'https://oj.uniedu.vn/organization/18-prehsg-cu',
        'https://oj.uniedu.vn/problems',
      ]),
    ).toEqual({
      urls: [
        'https://oj.uniedu.vn/organization/18-prehsg',
        'https://oj.uniedu.vn/organization/17-prevoi/',
      ],
      invalid: ['https://oj.uniedu.vn/problems'],
    });
  });

  it('Nghỉ → gỡ role + rời mọi lớp OJ', () => {
    expect(
      computeUniojAccess({
        ...base,
        status: StudentStatus.inactive,
        learningStage: 'official',
        activeClasses: [roleClass, preClass],
      }),
    ).toEqual({
      role_active: false,
      organization_ids: [],
      leave_all_organizations: true,
    });
  });

  describe('service', () => {
    const env: Record<string, string | undefined> = {};
    const config = { get: (key: string) => env[key] };
    const client = { isConfigured: true, syncAccess: jest.fn() };
    const prisma = {
      uniojStudentSyncEvent: { findMany: jest.fn(), update: jest.fn() },
    };
    const service = new UniojStudentSyncService(
      prisma as never,
      client as never,
      { isIt: true } as never,
      config as never,
    );
    const tx = {
      studentInfo: { findMany: jest.fn() },
      uniojStudentSyncEvent: { updateMany: jest.fn(), create: jest.fn() },
    };

    beforeEach(() => {
      jest.clearAllMocks();
      env.UNIOJ_STUDENT_SYNC_ENABLED = 'true';
      env.UNIOJ_TEST_ORGANIZATION_URL =
        'https://oj.uniedu.vn/organization/25-testdauvao';
    });

    it('công tắc tắt → không đọc, không ghi outbox', async () => {
      env.UNIOJ_STUDENT_SYNC_ENABLED = 'false';
      await service.enqueueAccessSync(tx as never, ['UNIST-1']);
      expect(tx.studentInfo.findMany).not.toHaveBeenCalled();
      expect(tx.uniojStudentSyncEvent.create).not.toHaveBeenCalled();
    });

    it('ghi sync_access mới, thay lệnh pending cũ cùng học sinh', async () => {
      tx.studentInfo.findMany.mockResolvedValue([
        {
          id: 'UNIST-1',
          status: StudentStatus.active,
          learningStage: 'test',
          studentClasses: [],
        },
      ]);
      await service.enqueueAccessSync(tx as never, ['UNIST-1', 'UNIST-1']);

      expect(tx.studentInfo.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['UNIST-1'] }, uniojUsername: { not: null } },
        }),
      );
      expect(tx.uniojStudentSyncEvent.updateMany).toHaveBeenCalledWith({
        where: {
          externalId: 'UNIST-1',
          action: 'sync_access',
          status: 'pending',
        },
        data: { status: 'done', lastError: 'superseded' },
      });
      expect(tx.uniojStudentSyncEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          externalId: 'UNIST-1',
          action: 'sync_access',
          reason: 'access_changed',
          payload: {
            role_active: false,
            organization_ids: [25],
            leave_all_organizations: false,
          },
        }) as unknown,
      });
    });

    it('syncTick: sync_access gửi PUT access kèm ảnh chụp', async () => {
      prisma.uniojStudentSyncEvent.findMany.mockResolvedValue([
        {
          id: 'E9',
          externalId: 'UNIST-1',
          action: 'sync_access',
          reason: 'access_changed',
          occurredAt: new Date('2026-12-07T08:00:00Z'),
          attempts: 0,
          payload: {
            role_active: true,
            organization_ids: [31],
            leave_all_organizations: false,
          },
        },
      ]);
      client.syncAccess.mockResolvedValue({});

      const res = await service.syncTick(new Date('2026-12-07T08:01:00Z'));

      expect(res).toEqual({ sent: 1, failed: 0 });
      expect(client.syncAccess).toHaveBeenCalledWith('UNIST-1', {
        reason: 'access_changed',
        event_id: 'E9',
        occurred_at: '2026-12-07T08:00:00.000Z',
        role_active: true,
        organization_ids: [31],
        leave_all_organizations: false,
      });
    });

    it('hồ sơ đã đổi tài khoản UNIOJ → lệnh gửi theo uniojExternalId', async () => {
      tx.studentInfo.findMany.mockResolvedValue([
        {
          id: 'UNIST-1',
          uniojExternalId: 'UNIST-abcdef0123',
          status: StudentStatus.active,
          learningStage: 'official',
          studentClasses: [],
        },
      ]);
      await service.enqueueAccessSync(tx as never, ['UNIST-1']);

      expect(tx.uniojStudentSyncEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          externalId: 'UNIST-abcdef0123',
          payload: {
            role_active: true,
            organization_ids: [],
            leave_all_organizations: false,
          },
        }) as unknown,
      });
    });

    it('enqueueAccessRevokeForUnlinked: gỡ role + lớp LMS thêm, không leave_all; công tắc tắt → không ghi', async () => {
      await expect(
        service.enqueueAccessRevokeForUnlinked(tx as never, 'UNIST-1'),
      ).resolves.toBe(true);
      expect(tx.uniojStudentSyncEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          externalId: 'UNIST-1',
          action: 'sync_access',
          reason: 'access_changed',
          payload: {
            role_active: false,
            organization_ids: [],
            leave_all_organizations: false,
          },
        }) as unknown,
      });

      jest.clearAllMocks();
      env.UNIOJ_STUDENT_SYNC_ENABLED = 'false';
      await expect(
        service.enqueueAccessRevokeForUnlinked(tx as never, 'UNIST-1'),
      ).resolves.toBe(false);
      expect(tx.uniojStudentSyncEvent.create).not.toHaveBeenCalled();
    });
  });
  describe('deriveUniojRelinkExternalId', () => {
    it('đúng dạng mã UNIOJ, tất định, không phân biệt hoa thường username', () => {
      const a = deriveUniojRelinkExternalId(
        'UNIST-f43bcbee94',
        'phan_cao_gia_bao',
      );
      expect(a).toMatch(UNIOJ_EXTERNAL_ID_PATTERN);
      expect(
        deriveUniojRelinkExternalId('UNIST-f43bcbee94', ' Phan_Cao_Gia_Bao '),
      ).toBe(a);
      expect(deriveUniojRelinkExternalId('UNIST-f43bcbee94', 'khac')).not.toBe(
        a,
      );
      expect(
        deriveUniojRelinkExternalId('UNIST-0000000000', 'phan_cao_gia_bao'),
      ).not.toBe(a);
    });
  });
  describe('relinkAccount (đổi tài khoản UNIOJ đã ghép)', () => {
    const env: Record<string, string | undefined> = {};
    const config = { get: (key: string) => env[key] };
    const client = { isConfigured: true, linkStudent: jest.fn() };
    const service = new UniojStudentSyncService(
      {} as never,
      client as never,
      { isIt: true } as never,
      config as never,
    );
    beforeEach(() => client.linkStudent.mockReset());

    it('mã đầu đã gắn tài khoản khác → thử mã sau, trả mã đã gắn', async () => {
      client.linkStudent
        .mockRejectedValueOnce(
          new UniojStudentSyncError('x', 409, 'EXTERNAL_ID_LINKED'),
        )
        .mockResolvedValueOnce({ username: 'Bao', created: true });

      await expect(
        service.relinkAccount(
          ['UNIST-0123456789', 'UNIST-abcdef0123'],
          'bao',
          'Bảo',
        ),
      ).resolves.toEqual({
        externalId: 'UNIST-abcdef0123',
        username: 'Bao',
        created: true,
      });
      expect(client.linkStudent).toHaveBeenNthCalledWith(
        2,
        'UNIST-abcdef0123',
        {
          username: 'bao',
          full_name: 'Bảo',
        },
      );
    });

    it('USERNAME_LINKED → 409 ngay, không thử mã khác', async () => {
      client.linkStudent.mockRejectedValue(
        new UniojStudentSyncError('x', 409, 'USERNAME_LINKED'),
      );
      const error = await service
        .relinkAccount(['UNIST-0123456789', 'UNIST-abcdef0123'], 'bao', 'B')
        .catch((e: unknown) => e);
      expect((error as HttpException).getStatus()).toBe(409);
      expect(client.linkStudent).toHaveBeenCalledTimes(1);
    });

    it('mọi mã đều đã gắn → 409; không có mã hợp lệ → 400, không gọi UNIOJ', async () => {
      client.linkStudent.mockRejectedValue(
        new UniojStudentSyncError('x', 409, 'EXTERNAL_ID_LINKED'),
      );
      const error = await service
        .relinkAccount(['UNIST-abcdef0123'], 'bao', 'B')
        .catch((e: unknown) => e);
      expect((error as HttpException).getStatus()).toBe(409);

      client.linkStudent.mockReset();
      await expect(
        service.relinkAccount(['bad-id'], 'bao', 'B'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(client.linkStudent).not.toHaveBeenCalled();
    });
  });
  describe('linkExistingAccount (8.7 A, 10/12)', () => {
    const env: Record<string, string | undefined> = {};
    const config = { get: (key: string) => env[key] };
    const client = { isConfigured: true, linkStudent: jest.fn() };
    const profile = { isIt: true };
    const service = new UniojStudentSyncService(
      {} as never,
      client as never,
      profile as never,
      config as never,
    );
    beforeEach(() => {
      client.linkStudent.mockReset();
      profile.isIt = true;
    });

    it('ghép được khi công tắc đồng bộ tắt; trả username UNIOJ', async () => {
      client.linkStudent.mockResolvedValue({
        external_id: 'UNIST-0123456789',
        username: 'Minh.Nguyen',
        created: true,
      });

      expect(service.enabled).toBe(false);
      await expect(
        service.linkExistingAccount(
          'UNIST-0123456789',
          'minh.nguyen',
          'Nguyễn Văn Minh',
        ),
      ).resolves.toEqual({ username: 'Minh.Nguyen', created: true });
      expect(client.linkStudent).toHaveBeenCalledWith('UNIST-0123456789', {
        username: 'minh.nguyen',
        full_name: 'Nguyễn Văn Minh',
      });
    });

    it('200 created: false (đã gắn từ trước) → created false', async () => {
      client.linkStudent.mockResolvedValue({ created: false });
      await expect(
        service.linkExistingAccount('UNIST-0123456789', 'minh', 'A'),
      ).resolves.toEqual({ username: 'minh', created: false });
    });

    it('sai luật username → 400, không gọi UNIOJ', async () => {
      await expect(
        service.linkExistingAccount('UNIST-0123456789', 'a b', 'A'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(client.linkStudent).not.toHaveBeenCalled();
    });

    it('không phải IT → 400', async () => {
      profile.isIt = false;
      await expect(
        service.linkExistingAccount('UNIST-0123456789', 'minh', 'A'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      [404, 'USER_NOT_FOUND', 400, 'Không có tài khoản UNIOJ tên «minh»'],
      [409, 'USERNAME_LINKED', 409, 'đã gắn với một học sinh khác'],
      [409, 'EXTERNAL_ID_LINKED', 409, 'Liên hệ UNIOJ kiểm tra'],
      [409, 'ACCOUNT_NOT_ALLOWED', 400, 'nhân viên / admin'],
      [503, null, 503, 'Hệ thống OJ đang lỗi'],
    ])(
      'UNIOJ %s %s → HTTP %s',
      async (httpStatus, code, expectedStatus, message) => {
        client.linkStudent.mockRejectedValue(
          new UniojStudentSyncError('x', httpStatus, code),
        );
        const error = await service
          .linkExistingAccount('UNIST-0123456789', 'minh', 'A')
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(HttpException);
        expect((error as HttpException).getStatus()).toBe(expectedStatus);
        expect(
          JSON.stringify((error as HttpException).getResponse()),
        ).toContain(message);
      },
    );
  });
});
