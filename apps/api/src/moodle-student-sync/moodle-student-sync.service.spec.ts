jest.mock('src/prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { MoodleStudentSyncError } from './moodle-student-sync.client';
import {
  MOODLE_PENDING_BADGE_AFTER_MS,
  MOODLE_UNAVAILABLE_ERROR_CODE,
  MoodleStudentSyncService,
} from './moodle-student-sync.service';

const STUDENT_ID = 'UNIST-0123456789';
const url = (id: number) =>
  `https://tinthpt.uniedu.vn/course/view.php?id=${id}`;

function setup(opts: { isIt?: boolean; switchOn?: boolean } = {}) {
  const prisma = {
    studentInfo: { findMany: jest.fn().mockResolvedValue([]) },
    moodleStudentSyncEvent: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const client = {
    isConfigured: true,
    checkUsername: jest.fn(),
    createStudent: jest.fn(),
    linkStudent: jest.fn(),
    syncAccess: jest.fn().mockResolvedValue({ ignored: false }),
  };
  const lmsProfile = { isIt: opts.isIt ?? true };
  const config = {
    get: jest.fn((key: string) =>
      key === 'MOODLE_STUDENT_SYNC_ENABLED'
        ? opts.switchOn === false
          ? 'false'
          : 'true'
        : undefined,
    ),
  };
  const service = new MoodleStudentSyncService(
    prisma as never,
    client as never,
    lmsProfile as never,
    config as never,
  );
  return { service, prisma, client };
}

describe('MoodleStudentSyncService – công tắc', () => {
  it('enabled cần instance IT và công tắc; linkAvailable chỉ cần IT', () => {
    expect(setup().service.enabled).toBe(true);
    const off = setup({ switchOn: false }).service;
    expect(off.enabled).toBe(false);
    expect(off.linkAvailable).toBe(true);
    const nonIt = setup({ isIt: false }).service;
    expect(nonIt.enabled).toBe(false);
    expect(nonIt.linkAvailable).toBe(false);
  });

  it('công tắc tắt → không ghi lệnh, provision báo 400', async () => {
    const { service, prisma } = setup({ switchOn: false });
    await service.enqueueAccessSync(prisma as never, [STUDENT_ID]);
    expect(prisma.studentInfo.findMany).not.toHaveBeenCalled();
    await expect(
      service.provisionAccount({
        username: 'minh.nguyen',
        password: 'secret1',
        external_id: STUDENT_ID,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('MoodleStudentSyncService – enqueueAccessSync', () => {
  it('thay lệnh pending cũ rồi ghi ảnh chụp quyền mới', async () => {
    const { service, prisma } = setup();
    prisma.studentInfo.findMany.mockResolvedValue([
      {
        id: STUDENT_ID,
        status: 'active',
        learningStage: 'official',
        studentClasses: [
          { class: { course: { moodleCourseUrls: [url(7), url(3)] } } },
          { class: { course: null } },
        ],
      },
    ]);
    const at = new Date('2026-12-13T10:00:00Z');
    await service.enqueueAccessSync(
      prisma as never,
      [STUDENT_ID, STUDENT_ID],
      'class_changed' as never,
      at,
    );

    expect(prisma.studentInfo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [STUDENT_ID] }, moodleUsername: { not: null } },
      }),
    );
    expect(prisma.moodleStudentSyncEvent.updateMany).toHaveBeenCalledWith({
      where: { externalId: STUDENT_ID, status: 'pending' },
      data: { status: 'done', lastError: 'superseded' },
    });
    const created = prisma.moodleStudentSyncEvent.create.mock.calls[0][0].data;
    expect(created).toMatchObject({
      externalId: STUDENT_ID,
      reason: 'class_changed',
      occurredAt: at,
      payload: { course_ids: [3, 7], leave_all_courses: false },
    });
    expect(created.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('xoá hồ sơ có tài khoản Moodle → treo mọi ghi danh; chưa có → bỏ qua', async () => {
    const { service, prisma } = setup();
    await service.enqueueAccessRevokeForDeleted(prisma as never, {
      id: STUDENT_ID,
      moodleUsername: null,
    });
    expect(prisma.moodleStudentSyncEvent.create).not.toHaveBeenCalled();

    await service.enqueueAccessRevokeForDeleted(prisma as never, {
      id: STUDENT_ID,
      moodleUsername: 'minh',
    });
    expect(
      prisma.moodleStudentSyncEvent.create.mock.calls[0][0].data,
    ).toMatchObject({
      reason: 'student_deleted',
      payload: { course_ids: [], leave_all_courses: true },
    });
  });
});

describe('MoodleStudentSyncService – backfill', () => {
  it('chỉ ghi lệnh cho học sinh đã ghép mà chưa từng có lệnh', async () => {
    const { service, prisma } = setup();
    prisma.studentInfo.findMany
      .mockResolvedValueOnce([{ id: 'UNIST-A' }, { id: 'UNIST-B' }])
      .mockResolvedValueOnce([]);
    prisma.moodleStudentSyncEvent.findMany.mockResolvedValueOnce([
      { externalId: 'UNIST-A' },
    ]);
    await expect(service.backfillAccessSync()).resolves.toBe(1);
    expect(prisma.studentInfo.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: { in: ['UNIST-B'] }, moodleUsername: { not: null } },
      }),
    );
  });

  it('công tắc tắt → không làm gì', async () => {
    const { service, prisma } = setup({ switchOn: false });
    await expect(service.backfillAccessSync()).resolves.toBe(0);
    expect(prisma.studentInfo.findMany).not.toHaveBeenCalled();
  });
});

describe('MoodleStudentSyncService – getSyncState', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it.each([
    [null, null],
    [{ status: 'done', lastError: null, createdAt: ago(1000) }, 'synced'],
    [{ status: 'pending', lastError: null, createdAt: ago(60_000) }, 'synced'],
    [
      {
        status: 'pending',
        lastError: 'timeout',
        createdAt: ago(MOODLE_PENDING_BADGE_AFTER_MS + 1),
      },
      'pending',
    ],
    [
      { status: 'failed', lastError: 'COURSE_NOT_FOUND', createdAt: ago(5) },
      'failed',
    ],
  ])('%o → %s', async (latest, expected) => {
    const { service, prisma } = setup();
    prisma.moodleStudentSyncEvent.findFirst.mockResolvedValue(latest);
    const state = await service.getSyncState(STUDENT_ID, now);
    expect(state?.state ?? null).toBe(expected);
    expect(prisma.moodleStudentSyncEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          externalId: STUDENT_ID,
          OR: [{ lastError: null }, { lastError: { not: 'superseded' } }],
        },
      }),
    );
  });
});

describe('MoodleStudentSyncService – syncTick', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const event = (id: string) => ({
    id,
    externalId: STUDENT_ID,
    reason: 'access_changed',
    occurredAt: new Date('2026-12-13T09:59:00Z'),
    attempts: 0,
    payload: { course_ids: [3], leave_all_courses: false },
  });
  const updates = (prisma: ReturnType<typeof setup>['prisma']) =>
    prisma.moodleStudentSyncEvent.update.mock.calls.map(([a]) => a);

  it('gửi thành công → done', async () => {
    const { service, prisma, client } = setup();
    prisma.moodleStudentSyncEvent.findMany.mockResolvedValue([event('E1')]);
    await expect(service.syncTick(now)).resolves.toEqual({
      sent: 1,
      failed: 0,
    });
    expect(client.syncAccess).toHaveBeenCalledWith(STUDENT_ID, {
      reason: 'access_changed',
      event_id: 'E1',
      occurred_at: '2026-12-13T09:59:00.000Z',
      course_ids: [3],
      leave_all_courses: false,
    });
    expect(updates(prisma)[0].data).toMatchObject({
      status: 'done',
      attempts: 1,
    });
  });

  it('lỗi tạm (5xx) → hẹn lại, không failed', async () => {
    const { service, prisma, client } = setup();
    prisma.moodleStudentSyncEvent.findMany.mockResolvedValue([event('E1')]);
    client.syncAccess.mockRejectedValue(
      new MoodleStudentSyncError('down', 502, null),
    );
    await expect(service.syncTick(now)).resolves.toEqual({
      sent: 0,
      failed: 0,
    });
    const data = updates(prisma)[0].data;
    expect(data.status).toBeUndefined();
    expect(data.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it('Moodle từ chối (4xx) → failed, lượt chạy tiếp', async () => {
    const { service, prisma, client } = setup();
    prisma.moodleStudentSyncEvent.findMany.mockResolvedValue([
      event('E1'),
      event('E2'),
    ]);
    client.syncAccess
      .mockRejectedValueOnce(
        new MoodleStudentSyncError('no course', 400, 'COURSE_NOT_FOUND'),
      )
      .mockResolvedValueOnce({ ignored: false });
    await expect(service.syncTick(now)).resolves.toEqual({
      sent: 1,
      failed: 1,
    });
    expect(updates(prisma)[0].data).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['401', new MoodleStudentSyncError('bad key', 401, null)],
    ['API_DISABLED', new MoodleStudentSyncError('off', 503, 'API_DISABLED')],
  ])('%s → hẹn lại (không failed) và dừng lượt', async (_label, err) => {
    const { service, prisma, client } = setup();
    prisma.moodleStudentSyncEvent.findMany.mockResolvedValue([
      event('E1'),
      event('E2'),
    ]);
    client.syncAccess.mockRejectedValue(err);
    await expect(service.syncTick(now)).resolves.toEqual({
      sent: 0,
      failed: 0,
    });
    expect(client.syncAccess).toHaveBeenCalledTimes(1);
    expect(updates(prisma)[0].data.status).toBeUndefined();
  });

  it('chưa cấu hình key → không gửi', async () => {
    const { service, prisma, client } = setup();
    client.isConfigured = false;
    await service.syncTick(now);
    expect(prisma.moodleStudentSyncEvent.findMany).not.toHaveBeenCalled();
  });
});

describe('MoodleStudentSyncService – tạo / ghép tài khoản', () => {
  const input = {
    username: 'minh.nguyen',
    password: 'secret1',
    external_id: STUDENT_ID,
    full_name: 'Nguyễn Minh',
  };

  it('mật khẩu < 6 ký tự → 400, không gọi Moodle', async () => {
    const { service, client } = setup();
    await expect(
      service.provisionAccount({ ...input, password: '12345' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.createStudent).not.toHaveBeenCalled();
  });

  it('USERNAME_TAKEN → 400', async () => {
    const { service, client } = setup();
    client.createStudent.mockRejectedValue(
      new MoodleStudentSyncError('taken', 409, 'USERNAME_TAKEN'),
    );
    await expect(service.provisionAccount(input as never)).rejects.toThrow(
      'Tên đăng nhập đã có tài khoản Moodle',
    );
  });

  it('Moodle sập → 503 MOODLE_UNAVAILABLE', async () => {
    const { service, client } = setup();
    client.createStudent.mockRejectedValue(
      new MoodleStudentSyncError('timeout', null, null),
    );
    const error = await service
      .provisionAccount(input as never)
      .catch((e: HttpException) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: MOODLE_UNAVAILABLE_ERROR_CODE,
    });
  });

  it('ghép chạy được khi công tắc tắt, trả username Moodle (chữ thường)', async () => {
    const { service, client } = setup({ switchOn: false });
    client.linkStudent.mockResolvedValue({ username: 'minh', created: true });
    await expect(
      service.linkExistingAccount(STUDENT_ID, 'Minh', 'Nguyễn Minh'),
    ).resolves.toEqual({ username: 'minh', created: true });
  });

  it.each([
    ['USERNAME_LINKED', ConflictException],
    ['EXTERNAL_ID_LINKED', ConflictException],
    ['USER_NOT_FOUND', BadRequestException],
    ['ACCOUNT_NOT_ALLOWED', BadRequestException],
  ])('ghép lỗi %s → %p', async (code, type) => {
    const { service, client } = setup();
    client.linkStudent.mockRejectedValue(
      new MoodleStudentSyncError(code, 409, code),
    );
    await expect(
      service.linkExistingAccount(STUDENT_ID, 'minh', 'Nguyễn Minh'),
    ).rejects.toBeInstanceOf(type);
  });

  it('instance không phải IT → không ghép được', async () => {
    const { service } = setup({ isIt: false });
    await expect(
      service.linkExistingAccount(STUDENT_ID, 'minh', 'Nguyễn Minh'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
