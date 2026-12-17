import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { LessonTaskStatus, UserRole } from 'generated/enums';
import { LessonTaskProgressReportService } from './lesson-task-progress-report.service';

const utcDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('LessonTaskProgressReportService', () => {
  const prisma = {
    staffInfo: { findUnique: jest.fn(), findMany: jest.fn() },
    user: { findMany: jest.fn() },
    lessonTask: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    lessonTaskProgressReport: { findMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const actionHistory = { recordCreate: jest.fn() };
  const notifications = {
    createNotificationDraft: jest.fn(),
    pushNotification: jest.fn(),
  };
  const lmsProfile = { isIt: true };
  const service = new LessonTaskProgressReportService(
    prisma as never,
    actionHistory as never,
    notifications as never,
    lmsProfile as never,
  );
  const user = { id: 'user-1', roleType: UserRole.staff } as never;
  const audit = { userId: 'user-1' };

  const openTask = {
    id: 'task-1',
    title: 'Soạn đề',
    status: LessonTaskStatus.in_progress,
    reportMilestoneDate: utcDate('2026-12-01'),
    staffLessonTasks: [{ staffId: 'staff-1' }],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    lmsProfile.isIt = true;
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    prisma.staffInfo.findUnique.mockResolvedValue({ id: 'staff-1', roles: [] });
    prisma.staffInfo.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([]);
    prisma.lessonTaskProgressReport.findMany.mockResolvedValue([]);
    notifications.createNotificationDraft.mockResolvedValue({ id: 'n-1' });
  });

  describe('getMyWarnings', () => {
    it('returns [] outside the IT instance', async () => {
      lmsProfile.isIt = false;
      await expect(service.getMyWarnings(user)).resolves.toEqual([]);
      expect(prisma.lessonTask.findMany).not.toHaveBeenCalled();
    });

    it('blocks from the start of the milestone day (VN) and only reminds the day before', async () => {
      prisma.lessonTask.findMany.mockResolvedValue([
        {
          id: 't-today',
          title: 'A',
          dueDate: null,
          reportMilestoneDate: utcDate('2026-12-02'),
        },
        {
          id: 't-tomorrow',
          title: 'B',
          dueDate: null,
          reportMilestoneDate: utcDate('2026-12-03'),
        },
      ]);
      // 2026-12-01T17:00Z = 00:00 ngày 02/12 giờ VN.
      const result = await service.getMyWarnings(
        user,
        new Date('2026-12-01T17:00:00.000Z'),
      );
      expect(result.map((item) => [item.taskId, item.blocking])).toEqual([
        ['t-today', true],
        ['t-tomorrow', false],
      ]);
      expect(prisma.lessonTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: {
              in: [LessonTaskStatus.pending, LessonTaskStatus.in_progress],
            },
            reportMilestoneDate: { not: null, lte: utcDate('2026-12-03') },
            staffLessonTasks: { some: { staffId: 'staff-1' } },
          },
        }),
      );
    });
  });

  describe('submit', () => {
    const notDone = {
      is_done: false,
      work_summary: 'Xong 3/5 bài',
      delay_reason: 'Thiếu test',
      expected_done_date: '2099-01-10',
    };

    it('requires delay reason and expected date when not done', async () => {
      await expect(
        service.submit(
          user,
          'task-1',
          { is_done: false, work_summary: 'x' },
          audit,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('only lets task assignees report', async () => {
      prisma.lessonTask.findUnique.mockResolvedValue({
        ...openTask,
        staffLessonTasks: [{ staffId: 'staff-other' }],
      });
      await expect(
        service.submit(user, 'task-1', notDone, audit),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('not done → moves the milestone to the expected date and notifies', async () => {
      prisma.lessonTask.findUnique.mockResolvedValue(openTask);
      prisma.lessonTask.updateMany.mockResolvedValue({ count: 1 });
      prisma.lessonTaskProgressReport.create.mockResolvedValue({
        id: 'r-1',
        lessonTaskId: 'task-1',
        isDone: false,
        delayReason: 'Thiếu test',
        blockers: null,
        expectedDoneDate: utcDate('2099-01-10'),
        lessonTask: { title: 'Soạn đề' },
      });
      prisma.user.findMany.mockResolvedValue([{ id: 'user-admin' }]);

      await service.submit(user, 'task-1', notDone, audit);

      expect(prisma.lessonTask.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'task-1',
          status: {
            in: [LessonTaskStatus.pending, LessonTaskStatus.in_progress],
          },
          reportMilestoneDate: utcDate('2026-12-01'),
        },
        data: { reportMilestoneDate: utcDate('2099-01-10') },
      });
      expect(notifications.createNotificationDraft).toHaveBeenCalledWith(
        expect.objectContaining({ targetUserIds: ['user-admin'] }),
        expect.anything(),
      );
    });

    it('done → completes the task without notifying', async () => {
      prisma.lessonTask.findUnique.mockResolvedValue(openTask);
      prisma.lessonTask.updateMany.mockResolvedValue({ count: 1 });
      prisma.lessonTaskProgressReport.create.mockResolvedValue({
        id: 'r-1',
        isDone: true,
      });

      await service.submit(
        user,
        'task-1',
        { is_done: true, work_summary: 'Đã xong' },
        audit,
      );

      expect(prisma.lessonTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: LessonTaskStatus.completed },
        }),
      );
      expect(notifications.createNotificationDraft).not.toHaveBeenCalled();
    });

    it('returns 409 when another assignee already reported this milestone', async () => {
      prisma.lessonTask.findUnique.mockResolvedValue(openTask);
      prisma.lessonTask.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.submit(user, 'task-1', notDone, audit),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
