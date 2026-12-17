/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaServiceMock {},
}));

jest.mock('../../generated/client', () => ({}));

jest.mock('../action-history/action-history.service', () => ({
  ActionHistoryService: class ActionHistoryServiceMock {},
}));

import { BadRequestException } from '@nestjs/common';
import { LessonKind, UserRole } from 'generated/enums';
import { CompoundQuestionService } from './compound-question.service';

const actor = {
  userId: 'u1',
  userEmail: 'admin@test.com',
  roleType: UserRole.admin,
};

/** Tiết thực hành của khoá: câu a, b, c lẻ + bộ S (s1, s2) + câu lớn K. */
function setup(kind: LessonKind = LessonKind.practice) {
  const rows = [
    { questionId: 'a', compoundId: null, order: 0, sm: null },
    { questionId: 'b', compoundId: null, order: 1, sm: null },
    { questionId: 'c', compoundId: null, order: 2, sm: null },
    { questionId: 's1', compoundId: null, order: 3, sm: 'S' },
    { questionId: 's2', compoundId: null, order: 4, sm: 'S' },
  ].map((r) => ({ ...r, question: { sharedMaterialId: r.sm } }));
  const linkTable = {
    findMany: jest.fn().mockResolvedValue(rows),
    update: jest.fn((arg: unknown) => arg),
  };
  const prisma: Record<string, any> = {
    lesson: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'L',
        kind,
        courseId: 'C',
        classId: null,
      }),
    },
    questionLink: linkTable,
    lessonQuiz: linkTable,
    compoundQuestion: {
      findMany: jest.fn().mockResolvedValue([{ id: 'K' }]),
      update: jest.fn((arg: unknown) => arg),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
  };
  const service = new CompoundQuestionService(
    prisma as never,
    {} as never,
    { assertCanManageCourse: jest.fn() } as never,
  );
  jest
    .spyOn(service as never, 'assertCanManageOwnedAcademicContent')
    .mockResolvedValue(undefined as never);
  return { service, prisma, linkTable };
}

describe('CompoundQuestionService.setLayout', () => {
  const prev = process.env.LMS_PROFILE;
  beforeAll(() => {
    process.env.LMS_PROFILE = 'jp';
  });
  afterAll(() => {
    process.env.LMS_PROFILE = prev;
  });

  it('ghi thứ tự ngoài cùng, ý thuộc câu lớn và thứ tự ý', async () => {
    const { service, prisma, linkTable } = setup();
    await service.setLayout(
      'L',
      [
        { questionId: 'a' },
        { compoundId: 'K', questionIds: ['c', 'b'] },
        { questionId: 's1' },
        { questionId: 's2' },
      ],
      actor,
    );
    expect(prisma.compoundQuestion.update).toHaveBeenCalledWith({
      where: { id: 'K' },
      data: { order: 1 },
    });
    const data = Object.fromEntries(
      linkTable.update.mock.calls.map(([arg]: any[]) => [
        arg.where.lessonId_questionId.questionId,
        arg.data,
      ]),
    );
    expect(data).toEqual({
      a: { compoundId: null, order: 0 },
      c: { compoundId: 'K', order: 0 },
      b: { compoundId: 'K', order: 1 },
      s1: { compoundId: null, order: 2 },
      s2: { compoundId: null, order: 3 },
    });
  });

  it('dùng lesson_quizzes cho bài ôn nhẹ của tiết lý thuyết', async () => {
    const { service, prisma } = setup(LessonKind.theory);
    await service.setLayout(
      'L',
      [
        { compoundId: 'K', questionIds: ['a'] },
        { questionId: 'b' },
        { questionId: 'c' },
        { questionId: 's1' },
        { questionId: 's2' },
      ],
      actor,
    );
    expect(prisma.lessonQuiz.findMany).toHaveBeenCalled();
  });

  it.each([
    [
      'thiếu câu',
      [{ compoundId: 'K', questionIds: ['a'] }, { questionId: 'b' }],
    ],
    [
      'lặp câu',
      [
        { compoundId: 'K', questionIds: ['a', 'b'] },
        { questionId: 'b' },
        { questionId: 'c' },
        { questionId: 's1' },
        { questionId: 's2' },
      ],
    ],
    [
      'thiếu câu lớn',
      ['a', 'b', 'c', 's1', 's2'].map((questionId) => ({ questionId })),
    ],
    [
      'câu thuộc bộ trong câu lớn',
      [
        { compoundId: 'K', questionIds: ['s1'] },
        { questionId: 'a' },
        { questionId: 'b' },
        { questionId: 'c' },
        { questionId: 's2' },
      ],
    ],
    [
      'bộ không liền khối',
      [
        { compoundId: 'K', questionIds: [] },
        { questionId: 's1' },
        { questionId: 'a' },
        { questionId: 's2' },
        { questionId: 'b' },
        { questionId: 'c' },
      ],
    ],
  ])('từ chối bố cục %s', async (_name, items) => {
    const { service, prisma } = setup();
    await expect(service.setLayout('L', items, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
