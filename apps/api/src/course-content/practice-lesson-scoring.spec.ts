/* eslint-disable @typescript-eslint/no-unsafe-member-access */

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

jest.mock('../../generated/client', () => ({}));

jest.mock('../action-history/action-history.service', () => ({
  ActionHistoryService: class ActionHistoryServiceMock {},
}));

import { BadRequestException } from '@nestjs/common';
import { LessonKind, UserRole } from 'generated/enums';
import { PracticeQuestionLinkService } from './practice-question-link.service';

const actor = {
  userId: 'u1',
  userEmail: 'admin@test.com',
  roleType: UserRole.admin,
};

const ROW = {
  slot: 'required',
  points: null,
  score: 500,
  question: { type: 'single_choice' },
};

function setup() {
  const prisma: Record<string, any> = {
    lesson: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'L',
        kind: LessonKind.practice,
        courseId: 'C',
        classId: null,
        totalPoints: 1000,
      }),
      update: jest.fn((arg: unknown) => arg),
    },
    questionLink: {
      findMany: jest.fn().mockResolvedValue([
        { id: '11111111-1111-4111-8111-111111111111', ...ROW },
        { id: '22222222-2222-4222-8222-222222222222', ...ROW },
      ]),
      update: jest.fn((arg: unknown) => arg),
      aggregate: jest.fn().mockResolvedValue({ _count: { id: 2 }, _sum: {} }),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
  };
  const service = new PracticeQuestionLinkService(
    prisma as never,
    {} as never,
    { assertCanManageCourse: jest.fn() } as never,
  );
  jest
    .spyOn(service as never, 'assertCanLinkPracticeQuestions')
    .mockResolvedValue(undefined as never);
  return { service, prisma };
}

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('PracticeQuestionLinkService.updateLessonScoring', () => {
  const prev = process.env.LMS_PROFILE;
  beforeAll(() => {
    process.env.LMS_PROFILE = 'jp';
  });
  afterAll(() => {
    process.env.LMS_PROFILE = prev;
  });

  it('lưu tổng + điểm từng câu khi Σ khớp tổng', async () => {
    const { service, prisma } = setup();
    await service.updateLessonScoring(
      'L',
      {
        totalPoints: 1000,
        scores: [
          { linkId: A, score: 750 },
          { linkId: B, score: 250 },
        ],
      },
      actor,
    );
    expect(prisma.lesson.update).toHaveBeenCalledWith({
      where: { id: 'L' },
      data: { totalPoints: 1000 },
    });
    expect(prisma.questionLink.update).toHaveBeenCalledWith({
      where: { id: A },
      data: { score: 750 },
    });
  });

  it('từ chối khi Σ điểm câu ≠ tổng', async () => {
    const { service, prisma } = setup();
    await expect(
      service.updateLessonScoring(
        'L',
        {
          totalPoints: 1000,
          scores: [
            { linkId: A, score: 500 },
            { linkId: B, score: 250 },
          ],
        },
        actor,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('từ chối khi thiếu câu của tiết', async () => {
    const { service } = setup();
    await expect(
      service.updateLessonScoring(
        'L',
        { totalPoints: 1000, scores: [{ linkId: A, score: 1000 }] },
        actor,
      ),
    ).rejects.toThrow(/không khớp câu hỏi/);
  });

  it('totalPoints null → tắt, không đụng điểm từng câu', async () => {
    const { service, prisma } = setup();
    await service.updateLessonScoring(
      'L',
      { totalPoints: null, scores: [] },
      actor,
    );
    expect(prisma.lesson.update).toHaveBeenCalledWith({
      where: { id: 'L' },
      data: { totalPoints: null },
    });
    expect(prisma.questionLink.update).not.toHaveBeenCalled();
  });

  it('hồ sơ không có trọng số (IT) → từ chối', async () => {
    process.env.LMS_PROFILE = 'it';
    const { service } = setup();
    await expect(
      service.updateLessonScoring(
        'L',
        { totalPoints: 1000, scores: [] },
        actor,
      ),
    ).rejects.toThrow(/không hỗ trợ/);
    process.env.LMS_PROFILE = 'jp';
  });
});
