import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  ClassStatus,
  StaffRole,
  SurveyDeadlineExtensionStatus,
  UserRole,
} from 'generated/enums';
import { Prisma } from 'generated/client';
import { SurveyDeadlineExtensionService } from './survey-deadline-extension.service';

const utcDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('SurveyDeadlineExtensionService', () => {
  const prisma = {
    survey: { findUnique: jest.fn(), findMany: jest.fn() },
    class: { findUnique: jest.fn(), findMany: jest.fn() },
    classSurvey: { findFirst: jest.fn() },
    surveyExcludedClass: { findUnique: jest.fn() },
    surveyDeadlineExtension: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    staffInfo: { findFirst: jest.fn(), findMany: jest.fn() },
    user: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const access = {
    resolveClassWorkAccess: jest.fn(),
    resolveClassViewerActor: jest.fn(),
    resolveClassViewAccessMode: jest.fn(),
  };
  const actionHistory = { recordCreate: jest.fn(), recordUpdate: jest.fn() };
  const notifications = {
    createNotificationDraft: jest.fn(),
    pushNotification: jest.fn(),
  };
  const service = new SurveyDeadlineExtensionService(
    prisma as never,
    access as never,
    actionHistory as never,
    notifications as never,
  );
  const teacher = { id: 'user-teacher', roleType: UserRole.staff };
  const audit = { userId: 'user-teacher' };

  const row = (overrides: Record<string, unknown> = {}) => ({
    id: 'ext-1',
    surveyId: 'survey-1',
    classId: 'class-1',
    requestedDate: utcDate('2099-01-10'),
    reason: 'Lớp nghỉ lễ',
    status: SurveyDeadlineExtensionStatus.pending,
    requestedByUserId: 'user-teacher',
    reviewedByUserId: null,
    rejectReason: null,
    reviewedAt: null,
    createdAt: new Date('2026-12-01T03:00:00.000Z'),
    survey: { name: 'Khảo sát 10', endDate: utcDate('2026-12-05') },
    class: { name: 'Lớp A', trainingManagerStaffId: 'staff-manager' },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    prisma.user.findMany.mockResolvedValue([]);
    prisma.staffInfo.findMany.mockResolvedValue([]);
    prisma.surveyDeadlineExtension.findMany.mockResolvedValue([]);
    notifications.createNotificationDraft.mockResolvedValue({ id: 'n-1' });
  });

  describe('createRequest', () => {
    const dto = {
      class_id: 'class-1',
      survey_id: 'survey-1',
      requested_date: '2099-01-10',
      reason: '  Lớp nghỉ lễ ',
    };

    const arrangeValidSurvey = () => {
      prisma.survey.findUnique.mockResolvedValue({
        id: 'survey-1',
        name: 'Khảo sát 10',
        endDate: utcDate('2099-01-05'),
      });
      prisma.class.findUnique.mockResolvedValue({
        id: 'class-1',
        name: 'Lớp A',
        status: ClassStatus.running,
      });
      prisma.classSurvey.findFirst.mockResolvedValue(null);
      prisma.surveyExcludedClass.findUnique.mockResolvedValue(null);
    };

    it('rejects a sender who is neither class teacher nor class manager', async () => {
      access.resolveClassWorkAccess.mockResolvedValue({
        isAdmin: true,
        isClassTeacher: false,
        isClassManager: false,
      });
      await expect(
        service.createRequest(teacher, dto, audit),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('requires the new date to be after the current class deadline (incl. hạn riêng)', async () => {
      access.resolveClassWorkAccess.mockResolvedValue({ isClassTeacher: true });
      arrangeValidSurvey();
      prisma.surveyDeadlineExtension.findMany.mockResolvedValueOnce([
        {
          classId: 'class-1',
          surveyId: 'survey-1',
          requestedDate: utcDate('2099-01-20'),
        },
      ]);
      await expect(service.createRequest(teacher, dto, audit)).rejects.toThrow(
        'Ngày dời phải sau hạn hiện tại của lớp (20/01/2099).',
      );
    });

    it('maps the one-pending unique violation to 409', async () => {
      access.resolveClassWorkAccess.mockResolvedValue({ isClassTeacher: true });
      arrangeValidSurvey();
      prisma.surveyDeadlineExtension.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.createRequest(teacher, dto, audit),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('creates the request with trimmed reason and notifies reviewers except the sender', async () => {
      access.resolveClassWorkAccess.mockResolvedValue({ isClassTeacher: true });
      arrangeValidSurvey();
      prisma.surveyDeadlineExtension.create.mockResolvedValue(row());
      prisma.user.findMany
        .mockResolvedValueOnce([{ id: 'user-admin' }]) // admins
        .mockResolvedValueOnce([]); // names
      prisma.staffInfo.findMany.mockResolvedValue([
        { userId: 'user-manager' },
        { userId: 'user-teacher' },
      ]);

      await service.createRequest(teacher, dto, audit);

      const [createArgs] = prisma.surveyDeadlineExtension.create.mock
        .calls[0] as [{ data: Record<string, unknown> }];
      expect(createArgs.data).toMatchObject({
        reason: 'Lớp nghỉ lễ',
        requestedDate: utcDate('2099-01-10'),
        requestedByUserId: 'user-teacher',
      });
      expect(notifications.createNotificationDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          targetUserIds: ['user-admin', 'user-manager'],
        }),
        expect.anything(),
      );
    });
  });

  describe('approveRequest', () => {
    it('forbids approving your own request even with full scope', async () => {
      prisma.surveyDeadlineExtension.findUnique.mockResolvedValue(row());
      prisma.staffInfo.findFirst.mockResolvedValue({
        id: 'staff-teacher',
        roles: [StaffRole.training_head],
      });
      await expect(
        service.approveRequest(teacher, 'ext-1', audit),
      ).rejects.toThrow('Không được tự duyệt yêu cầu do chính mình gửi.');
    });

    it('limits a class manager to their own classes', async () => {
      prisma.surveyDeadlineExtension.findUnique.mockResolvedValue(row());
      prisma.staffInfo.findFirst.mockResolvedValue({
        id: 'staff-other',
        roles: [StaffRole.training],
      });
      prisma.class.findMany.mockResolvedValue([{ id: 'class-other' }]);
      await expect(
        service.approveRequest(
          { id: 'user-other', roleType: UserRole.staff },
          'ext-1',
          { userId: 'user-other' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses to approve a date that has already passed', async () => {
      prisma.surveyDeadlineExtension.findUnique.mockResolvedValue(
        row({ requestedDate: utcDate('2020-01-01') }),
      );
      await expect(
        service.approveRequest(
          { id: 'user-admin', roleType: UserRole.admin },
          'ext-1',
          { userId: 'user-admin' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('returns 409 when the request is no longer pending', async () => {
      prisma.surveyDeadlineExtension.findUnique.mockResolvedValue(row());
      prisma.surveyDeadlineExtension.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.approveRequest(
          { id: 'user-admin', roleType: UserRole.admin },
          'ext-1',
          { userId: 'user-admin' },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('listOutstandingSurveys', () => {
    it('checks class view access and keeps only open, unreported, non-excluded surveys', async () => {
      prisma.survey.findMany.mockResolvedValue([
        { id: 'survey-2' },
        { id: 'survey-1' },
      ]);

      const result = await service.listOutstandingSurveys(teacher, 'class-1');

      expect(access.resolveClassViewAccessMode).toHaveBeenCalled();
      expect(prisma.survey.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            endDate: { not: null },
            classSurveys: { none: { classId: 'class-1' } },
            excludedClasses: { none: { classId: 'class-1' } },
          }) as unknown,
        }),
      );
      expect(result).toEqual({ surveyIds: ['survey-2', 'survey-1'] });
    });
  });
});
