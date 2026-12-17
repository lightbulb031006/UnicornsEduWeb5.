import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CourseAccessService, type CourseActor } from './course-access.service';
import { CourseService } from './course.service';

describe('CourseService – lesson_plan_head scope', () => {
  const prisma = {
    course: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    class: { count: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
    studentClass: { findMany: jest.fn(), updateMany: jest.fn() },
    attendance: { count: jest.fn() },
    courseLessonPlanMember: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };

  const head: CourseActor = {
    userId: 'user-head',
    staffId: 'UNISTAFF-head',
    roles: ['lesson_plan_head'],
    isAdminUser: false,
  };
  const staffAdmin: CourseActor = {
    userId: 'user-staff-admin',
    staffId: 'UNISTAFF-staff-admin',
    roles: ['admin'],
    isAdminUser: false,
  };
  const course = { id: 'course-x', name: 'Khoá X' };

  let service: CourseService;

  beforeEach(() => {
    jest.clearAllMocks();
    const access = new CourseAccessService(prisma as never);
    service = new CourseService(prisma as never, access);
    prisma.course.findUnique.mockResolvedValue(course);
    prisma.course.update.mockResolvedValue(course);
    prisma.class.count.mockResolvedValue(0);
    prisma.attendance.count.mockResolvedValue(0);
    prisma.class.findMany.mockResolvedValue([]);
    prisma.studentClass.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => fn(prisma),
    );
  });

  it('auto-assigns a lesson_plan_head to the course they create', async () => {
    await service.create(head, { name: 'Khoá mới' } as never);
    expect(prisma.course.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Khoá mới',
        lessonPlanMembers: { create: { staffId: 'UNISTAFF-head' } },
      }) as unknown,
    });
  });

  it('does not add managers to the team when they create a course', async () => {
    await service.create(staffAdmin, { name: 'Khoá mới' } as never);
    expect(prisma.course.create).toHaveBeenCalledWith({
      data: {
        name: 'Khoá mới',
        defaultDurationDays: null,
        sortOrder: 0,
        isOneTime: false,
        recordSessions: false,
        uniojLinked: true,
      },
    });
  });

  it('rejects update and delete of a course the head is not assigned to', async () => {
    prisma.courseLessonPlanMember.findUnique.mockResolvedValue(null);

    await expect(
      service.update(head, course.id, { name: 'Đổi tên' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove(head, course.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.course.update).not.toHaveBeenCalled();
    expect(prisma.course.delete).not.toHaveBeenCalled();
  });

  it('lets the head update and delete an assigned course', async () => {
    prisma.courseLessonPlanMember.findUnique.mockResolvedValue({ id: 'm1' });

    await service.update(head, course.id, { name: 'Đổi tên' } as never);
    await service.remove(head, course.id);
    expect(prisma.course.update).toHaveBeenCalled();
    expect(prisma.course.delete).toHaveBeenCalledWith({
      where: { id: course.id },
    });
  });

  describe('bán một lần', () => {
    const admin: CourseActor = {
      userId: 'user-admin',
      staffId: null,
      roles: [],
      isAdminUser: true,
    };

    beforeEach(() => {
      prisma.course.findUnique.mockResolvedValue({
        ...course,
        isOneTime: false,
      });
    });

    it('bật cho khoá chưa thu học phí và đưa mọi lớp về one_time', async () => {
      await service.update(admin, course.id, { is_one_time: true } as never);
      expect(prisma.course.update).toHaveBeenCalledWith({
        where: { id: course.id },
        data: { isOneTime: true },
      });
      expect(prisma.class.updateMany).toHaveBeenCalledWith({
        where: { courseId: course.id },
        data: { pricingMode: 'one_time' },
      });
    });

    it('chặn bật khi khoá đã có dòng điểm danh mang học phí', async () => {
      prisma.attendance.count.mockResolvedValue(3);
      await expect(
        service.update(admin, course.id, { is_one_time: true } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.course.update).not.toHaveBeenCalled();
      expect(prisma.class.updateMany).not.toHaveBeenCalled();
    });

    it('chặn bật khi còn lớp đang có học sinh mà chưa có tổng gói', async () => {
      prisma.class.count.mockResolvedValue(1);
      await expect(
        service.update(admin, course.id, { is_one_time: true } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.course.update).not.toHaveBeenCalled();
    });

    it('lớp còn trống được để trống gói khi bật bán một lần (follow-up 13/11)', async () => {
      await service.update(admin, course.id, { is_one_time: true } as never);
      expect(prisma.class.count).toHaveBeenCalledWith({
        where: {
          courseId: course.id,
          OR: [
            { tuitionPackageTotal: { lte: 0 } },
            {
              tuitionPackageTotal: null,
              students: {
                some: { OR: [{ status: null }, { status: 'active' }] },
              },
            },
          ],
        },
      });
      expect(prisma.course.update).toHaveBeenCalled();
    });

    it('tắt luôn được và đưa lớp về per_session', async () => {
      prisma.course.findUnique.mockResolvedValue({
        ...course,
        isOneTime: true,
      });
      prisma.attendance.count.mockResolvedValue(10);
      await service.update(admin, course.id, { is_one_time: false } as never);
      expect(prisma.attendance.count).not.toHaveBeenCalled();
      expect(prisma.class.updateMany).toHaveBeenCalledWith({
        where: { courseId: course.id },
        data: { pricingMode: 'per_session' },
      });
    });

    it('16/11: bật thì chốt gói cho học sinh đang học của các lớp trong khoá', async () => {
      prisma.class.findMany.mockResolvedValueOnce([{ id: 'UNICL-1' }]);
      await service.update(admin, course.id, { is_one_time: true } as never);
      expect(prisma.studentClass.findMany).toHaveBeenCalledWith({
        where: {
          classId: { in: ['UNICL-1'] },
          OR: [{ status: null }, { status: 'active' }],
        },
        select: { classId: true, studentId: true },
      });
      expect(prisma.studentClass.updateMany).not.toHaveBeenCalled();
    });

    it('16/11: tắt thì xoá học phí riêng của mọi học sinh trong các lớp của khoá', async () => {
      prisma.course.findUnique.mockResolvedValue({
        ...course,
        isOneTime: true,
      });
      await service.update(admin, course.id, { is_one_time: false } as never);
      expect(prisma.studentClass.updateMany).toHaveBeenCalledWith({
        where: { class: { courseId: course.id } },
        data: {
          customStudentTuitionPerSession: null,
          customTuitionPerBlock: null,
          customTuitionPackageTotal: null,
          customTuitionPackageSession: null,
        },
      });
      expect(prisma.class.findMany).not.toHaveBeenCalled();
    });

    it('không cho trưởng ban Chuyên môn đổi cài đặt bán một lần', async () => {
      prisma.courseLessonPlanMember.findUnique.mockResolvedValue({ id: 'm1' });
      await expect(
        service.update(head, course.id, { is_one_time: true } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.create(head, { name: 'Khoá mới', is_one_time: true } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('gửi lại cùng giá trị không đụng tới lớp', async () => {
      await service.update(admin, course.id, {
        name: 'Đổi tên',
        is_one_time: false,
      } as never);
      expect(prisma.class.updateMany).not.toHaveBeenCalled();
      expect(prisma.studentClass.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe('CourseService.list – mọi người thấy mọi khoá, cờ quyền vào nội dung', () => {
  const courses = [
    { id: 'course-a', name: 'A' },
    { id: 'course-b', name: 'B' },
  ];
  const prisma = {
    course: { findMany: jest.fn() },
  };
  let service: CourseService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.course.findMany.mockResolvedValue(courses);
    service = new CourseService(
      prisma as never,
      new CourseAccessService(prisma as never),
    );
  });

  it('returns every course with canAccessContent=true for a manager (null scope)', async () => {
    await expect(service.list(false, null)).resolves.toEqual([
      { id: 'course-a', name: 'A', canAccessContent: true },
      { id: 'course-b', name: 'B', canAccessContent: true },
    ]);
  });

  it('still returns every course but flags only assigned ones for the lesson-plan team', async () => {
    await expect(service.list(false, ['course-b'])).resolves.toEqual([
      { id: 'course-a', name: 'A', canAccessContent: false },
      { id: 'course-b', name: 'B', canAccessContent: true },
    ]);
    const where = (
      prisma.course.findMany.mock.calls[0] as [{ where: object }]
    )[0].where;
    expect(where).not.toHaveProperty('id');
  });

  it('returns every course with canAccessContent=false when no content scope (training, CSKH…)', async () => {
    const result = await service.list(true, []);
    expect(result).toHaveLength(2);
    expect(result.every((c) => !c.canAccessContent)).toBe(true);
  });
});

describe('CourseService – Liên kết OJ của khoá (THPTQG)', () => {
  const tx = {
    course: { update: jest.fn() },
    studentClass: { findMany: jest.fn() },
  };
  const prisma = {
    course: { findUnique: jest.fn(), create: jest.fn() },
    courseLessonPlanMember: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const uniojStudentSync = { enabled: true, enqueueAccessSync: jest.fn() };
  const admin: CourseActor = {
    userId: 'user-admin',
    staffId: null,
    roles: [],
    isAdminUser: true,
  };
  const head: CourseActor = {
    userId: 'user-head',
    staffId: 'UNISTAFF-head',
    roles: ['lesson_plan_head'],
    isAdminUser: false,
  };
  let service: CourseService;

  beforeEach(() => {
    jest.clearAllMocks();
    uniojStudentSync.enabled = true;
    service = new CourseService(
      prisma as never,
      new CourseAccessService(prisma as never),
      uniojStudentSync as never,
    );
    prisma.course.findUnique.mockResolvedValue({
      id: 'course-thptqg',
      name: 'THPTQG',
      isOneTime: false,
      uniojLinked: true,
    });
    prisma.courseLessonPlanMember.findUnique.mockResolvedValue({ id: 'm1' });
    tx.course.update.mockResolvedValue({ id: 'course-thptqg' });
    tx.studentClass.findMany.mockResolvedValue([
      { studentId: 'UNIST-1' },
      { studentId: 'UNIST-2' },
    ]);
  });

  it('tắt liên kết → lưu cờ + đồng bộ lại học sinh đang học trong khoá', async () => {
    await service.update(admin, 'course-thptqg', { unioj_linked: false });

    expect(tx.course.update).toHaveBeenCalledWith({
      where: { id: 'course-thptqg' },
      data: { uniojLinked: false },
    });
    expect(tx.studentClass.findMany).toHaveBeenCalledWith({
      where: {
        class: { courseId: 'course-thptqg' },
        OR: [{ status: null }, { status: 'active' }],
      },
      select: { studentId: true },
    });
    expect(uniojStudentSync.enqueueAccessSync).toHaveBeenCalledWith(tx, [
      'UNIST-1',
      'UNIST-2',
    ]);
  });

  it('cờ không đổi → không ghi lệnh đồng bộ', async () => {
    await service.update(admin, 'course-thptqg', {
      name: 'THPTQG',
      unioj_linked: true,
    });
    expect(uniojStudentSync.enqueueAccessSync).not.toHaveBeenCalled();
  });

  it('trưởng ban Chuyên môn không đổi được liên kết OJ', async () => {
    await expect(
      service.update(head, 'course-thptqg', { unioj_linked: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.create(head, { name: 'THPTQG 2', unioj_linked: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.course.update).not.toHaveBeenCalled();
    expect(prisma.course.create).not.toHaveBeenCalled();
  });
});
