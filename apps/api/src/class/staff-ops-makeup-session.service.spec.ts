jest.mock('uuid', () => ({
  v4: jest.fn(() => 'mock-uuid'),
}));

import { BadRequestException } from '@nestjs/common';
import { UserRole } from 'generated/enums';
import type { CreateStaffOpsMakeupSessionDto } from 'src/dtos/session.dto';
import { StaffOpsMakeupSessionService } from './staff-ops-makeup-session.service';

const CLASS_ID = 'class-1';
const TEACHER_ID = 'UNISTAFF-teacher1';
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';

function buildAlert(
  overrides: Partial<{
    status: 'pending_explanation' | 'explained_pending_makeup';
  }> = {},
) {
  return {
    id: `${CLASS_ID}:${TEACHER_ID}:${ENTRY_ID}:2026-12-01`,
    classId: CLASS_ID,
    className: 'Lớp A',
    teacherId: TEACHER_ID,
    teacherName: 'GS A',
    scheduleEntryId: ENTRY_ID,
    originalDate: '2026-12-01',
    scheduledStartTime: '19:00:00',
    scheduledEndTime: '20:30:00',
    status: overrides.status ?? 'pending_explanation',
  };
}

function buildDto(
  overrides: Partial<CreateStaffOpsMakeupSessionDto> = {},
): CreateStaffOpsMakeupSessionDto {
  return {
    date: '2026-12-05',
    startTime: '09:00',
    endTime: '10:30',
    lessonContent: 'Nội dung',
    homework: 'BTVN',
    tutorial: 'Tutorial',
    makeupBaselineScheduleEntryId: ENTRY_ID,
    makeupOriginalDate: '2026-12-01',
    makeupExplanationReason: 'Gia sư ốm',
    ...overrides,
  } as CreateStaffOpsMakeupSessionDto;
}

describe('StaffOpsMakeupSessionService', () => {
  const user = { id: 'user-1', roleType: UserRole.staff };
  const actor = { userId: 'user-1', roleType: 'staff' };

  let sessionService: {
    resolveStaffSessionTeacherIdForUser: jest.Mock;
    createSessionForStaff: jest.Mock;
  };
  let scheduleRules: { getMissedTeachingAlertsByClass: jest.Mock };
  let explanationService: { createExplanationForClass: jest.Mock };
  let calendarService: {
    createMakeupScheduleEventForClass: jest.Mock;
    deleteMakeupScheduleEvent: jest.Mock;
  };
  let prisma: { missedTeachingExplanation: { delete: jest.Mock } };
  let service: StaffOpsMakeupSessionService;

  beforeEach(() => {
    sessionService = {
      resolveStaffSessionTeacherIdForUser: jest.fn().mockResolvedValue({
        teacherId: TEACHER_ID,
        canWorkOnAllSessions: false,
      }),
      createSessionForStaff: jest.fn().mockResolvedValue({ id: 'session-1' }),
    };
    scheduleRules = {
      getMissedTeachingAlertsByClass: jest
        .fn()
        .mockResolvedValue([buildAlert()]),
    };
    explanationService = {
      createExplanationForClass: jest.fn().mockResolvedValue({ id: 'exp-1' }),
    };
    calendarService = {
      createMakeupScheduleEventForClass: jest.fn().mockResolvedValue({
        success: true,
        data: { id: 'makeup-1', warnings: [] },
      }),
      deleteMakeupScheduleEvent: jest.fn().mockResolvedValue({ success: true }),
    };
    prisma = {
      missedTeachingExplanation: { delete: jest.fn().mockResolvedValue({}) },
    };
    service = new StaffOpsMakeupSessionService(
      prisma as never,
      sessionService as never,
      scheduleRules as never,
      explanationService as never,
      calendarService as never,
    );
  });

  it('lưu giải trình, tạo buổi bù đúng ngày/giờ buổi rồi tạo buổi học', async () => {
    const result = await service.createMakeupSessionForStaff(
      user,
      CLASS_ID,
      buildDto(),
      actor,
    );

    expect(explanationService.createExplanationForClass).toHaveBeenCalledWith(
      CLASS_ID,
      {
        scheduleEntryId: ENTRY_ID,
        originalDate: '2026-12-01',
        teacherId: TEACHER_ID,
        reason: 'Gia sư ốm',
      },
      actor,
      { restrictTeacherId: TEACHER_ID },
    );
    expect(
      calendarService.createMakeupScheduleEventForClass,
    ).toHaveBeenCalledWith(
      CLASS_ID,
      {
        teacherId: TEACHER_ID,
        date: '2026-12-05',
        startTime: '09:00',
        endTime: '10:30',
        baselineScheduleEntryId: ENTRY_ID,
        originalDate: '2026-12-01',
      },
      actor,
      { syncCalendar: false },
    );
    expect(sessionService.createSessionForStaff).toHaveBeenCalledWith(
      user.id,
      user.roleType,
      CLASS_ID,
      expect.objectContaining({
        teacherId: TEACHER_ID,
        date: '2026-12-05',
      }),
      actor,
    );
    expect(result).toEqual({
      session: { id: 'session-1' },
      makeupEvent: { id: 'makeup-1', warnings: [] },
    });
  });

  it('buổi gốc đã giải trình thì không tạo giải trình mới, không cần lý do', async () => {
    scheduleRules.getMissedTeachingAlertsByClass.mockResolvedValue([
      buildAlert({ status: 'explained_pending_makeup' }),
    ]);

    await service.createMakeupSessionForStaff(
      user,
      CLASS_ID,
      buildDto({ makeupExplanationReason: undefined }),
      actor,
    );

    expect(explanationService.createExplanationForClass).not.toHaveBeenCalled();
    expect(sessionService.createSessionForStaff).toHaveBeenCalled();
  });

  it('chưa giải trình mà thiếu lý do → 400, không tạo gì', async () => {
    await expect(
      service.createMakeupSessionForStaff(
        user,
        CLASS_ID,
        buildDto({ makeupExplanationReason: '   ' }),
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(
      calendarService.createMakeupScheduleEventForClass,
    ).not.toHaveBeenCalled();
    expect(sessionService.createSessionForStaff).not.toHaveBeenCalled();
  });

  it('buổi gốc không còn trong cảnh báo chưa dạy → 400', async () => {
    scheduleRules.getMissedTeachingAlertsByClass.mockResolvedValue([]);

    await expect(
      service.createMakeupSessionForStaff(user, CLASS_ID, buildDto(), actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(explanationService.createExplanationForClass).not.toHaveBeenCalled();
  });

  it('thiếu giờ kết thúc → 400 trước khi đụng dữ liệu', async () => {
    await expect(
      service.createMakeupSessionForStaff(
        user,
        CLASS_ID,
        buildDto({ endTime: undefined }),
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(scheduleRules.getMissedTeachingAlertsByClass).not.toHaveBeenCalled();
  });

  it('Admin / Quản lý lớp không bị khoá giải trình theo gia sư', async () => {
    sessionService.resolveStaffSessionTeacherIdForUser.mockResolvedValue({
      teacherId: TEACHER_ID,
      canWorkOnAllSessions: true,
    });

    await service.createMakeupSessionForStaff(
      user,
      CLASS_ID,
      buildDto({ teacherId: TEACHER_ID }),
      actor,
    );

    const calls = explanationService.createExplanationForClass.mock
      .calls as unknown[][];
    expect(calls[0][3]).toBeUndefined();
  });

  it('tạo buổi học lỗi → xoá buổi bù và giải trình vừa tạo, ném lại lỗi gốc', async () => {
    const original = new BadRequestException('lệch 3 tiếng');
    sessionService.createSessionForStaff.mockRejectedValue(original);

    await expect(
      service.createMakeupSessionForStaff(user, CLASS_ID, buildDto(), actor),
    ).rejects.toBe(original);

    expect(calendarService.deleteMakeupScheduleEvent).toHaveBeenCalledWith(
      'makeup-1',
      actor,
    );
    expect(prisma.missedTeachingExplanation.delete).toHaveBeenCalledWith({
      where: { id: 'exp-1' },
    });
  });

  it('rollback không xoá giải trình có từ trước', async () => {
    scheduleRules.getMissedTeachingAlertsByClass.mockResolvedValue([
      buildAlert({ status: 'explained_pending_makeup' }),
    ]);
    sessionService.createSessionForStaff.mockRejectedValue(new Error('boom'));

    await expect(
      service.createMakeupSessionForStaff(
        user,
        CLASS_ID,
        buildDto({ makeupExplanationReason: undefined }),
        actor,
      ),
    ).rejects.toThrow('boom');

    expect(calendarService.deleteMakeupScheduleEvent).toHaveBeenCalled();
    expect(prisma.missedTeachingExplanation.delete).not.toHaveBeenCalled();
  });

  it('xoá buổi bù lỗi (Google) → giữ giải trình, vẫn ném lỗi gốc', async () => {
    const original = new Error('session fail');
    sessionService.createSessionForStaff.mockRejectedValue(original);
    calendarService.deleteMakeupScheduleEvent.mockRejectedValue(
      new Error('google down'),
    );

    await expect(
      service.createMakeupSessionForStaff(user, CLASS_ID, buildDto(), actor),
    ).rejects.toBe(original);
    expect(prisma.missedTeachingExplanation.delete).not.toHaveBeenCalled();
  });

  it('tạo buổi bù lỗi → chỉ xoá giải trình vừa tạo', async () => {
    calendarService.createMakeupScheduleEventForClass.mockRejectedValue(
      new BadRequestException('trùng lịch'),
    );

    await expect(
      service.createMakeupSessionForStaff(user, CLASS_ID, buildDto(), actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calendarService.deleteMakeupScheduleEvent).not.toHaveBeenCalled();
    expect(prisma.missedTeachingExplanation.delete).toHaveBeenCalledWith({
      where: { id: 'exp-1' },
    });
  });
});
