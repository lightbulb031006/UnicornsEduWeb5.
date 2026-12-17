import { UserRole } from 'generated/enums';
import { StaffOpsSessionController } from './staff-ops-session.controller';
import type { SessionService } from './session.service';

describe('StaffOpsSessionController.createSession', () => {
  it('chuyển recordingUrl (link YouTube) xuống service khi gia sư tạo buổi', async () => {
    const createSessionForStaff = jest.fn().mockResolvedValue({ id: 's1' });
    const controller = new StaffOpsSessionController({
      createSessionForStaff,
    } as unknown as SessionService);

    await controller.createSession(
      {
        id: 'u1',
        email: 'tutor@example.com',
        roleType: UserRole.staff,
      } as never,
      'class-1',
      {
        date: '2026-11-30',
        startTime: '18:00',
        endTime: '19:30',
        lessonContent: '<p>Nội dung</p>',
        homework: '',
        tutorial: '',
        recordingUrl: 'https://youtube.com/watch?v=abc123',
      } as never,
    );

    expect(createSessionForStaff).toHaveBeenCalledWith(
      'u1',
      UserRole.staff,
      'class-1',
      expect.objectContaining({
        recordingUrl: 'https://youtube.com/watch?v=abc123',
      }),
      expect.anything(),
    );
  });
});
