import { NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { AchievementLevel, UserRole } from 'generated/enums';
import type { JwtPayload } from '../auth/decorators/current-user.decorator';
import { AchievementService } from './achievement.service';
import { StudentAchievementController } from './achievement.controller';

describe('StudentAchievementController create and proof upload', () => {
  let app: INestApplication;
  const createStudentAchievement = jest.fn();
  const uploadStudentAchievementImage = jest.fn();
  const assertCanEditStudentAchievements = jest.fn();
  const achievementId = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
  const editor: JwtPayload = {
    id: 'editor-id',
    email: 'editor@example.com',
    accountHandle: 'editor',
    roleType: UserRole.staff,
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [StudentAchievementController],
      providers: [
        {
          provide: AchievementService,
          useValue: {
            createStudentAchievement,
            uploadStudentAchievementImage,
            assertCanEditStudentAchievements,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(
      (
        req: Request & { user?: JwtPayload },
        _res: Response,
        next: NextFunction,
      ) => {
        req.user = editor;
        next();
      },
    );
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    createStudentAchievement.mockReset();
    createStudentAchievement.mockResolvedValue({ id: achievementId });
    uploadStudentAchievementImage.mockReset();
    uploadStudentAchievementImage.mockResolvedValue({ id: achievementId });
    assertCanEditStudentAchievements.mockReset();
    assertCanEditStudentAchievements.mockResolvedValue(undefined);
  });

  it('creates JSON fields and uploads the proof image after checking scope', async () => {
    type MultipartRequest = {
      attach(
        name: string,
        data: Buffer,
        options: { filename: string; contentType: string },
      ): MultipartRequest;
      expect(status: number): Promise<unknown>;
    };
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    await request(server)
      .post('/student/UNIST-1234567890/achievements')
      .send({
        award: 'Giải Nhất',
        exam: 'HSG Tỉnh',
        year: '2026',
        level: AchievementLevel.HSG_TINH_THANH_PHO,
      })
      .expect(201);

    expect(createStudentAchievement).toHaveBeenCalledWith(
      'UNIST-1234567890',
      expect.objectContaining({
        award: 'Giải Nhất',
        exam: 'HSG Tỉnh',
        year: 2026,
        level: AchievementLevel.HSG_TINH_THANH_PHO,
      }),
    );
    const multipartRequest = request(server).post(
      `/student/UNIST-1234567890/achievements/${achievementId}/image`,
    ) as unknown as MultipartRequest;

    await multipartRequest
      .attach('image', Buffer.from('png-bytes'), {
        filename: 'proof.png',
        contentType: 'image/png',
      })
      .expect(200);

    expect(uploadStudentAchievementImage).toHaveBeenCalledWith(
      'UNIST-1234567890',
      achievementId,
      expect.objectContaining({
        mimetype: 'image/png',
        size: 9,
      }),
    );
    expect(assertCanEditStudentAchievements).toHaveBeenCalledTimes(2);
    expect(assertCanEditStudentAchievements).toHaveBeenCalledWith(
      'UNIST-1234567890',
      { userId: editor.id, roleType: editor.roleType },
    );
  });

  it('does not create or upload outside the editor scope', async () => {
    assertCanEditStudentAchievements.mockRejectedValue(new NotFoundException());
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    await request(server)
      .post('/student/UNIST-1234567890/achievements')
      .send({
        award: 'Giải Nhất',
        exam: 'HSG Tỉnh',
        year: 2026,
        level: AchievementLevel.HSG_TINH_THANH_PHO,
      })
      .expect(404);
    await request(server)
      .post(`/student/UNIST-1234567890/achievements/${achievementId}/image`)
      .expect(404);
    expect(createStudentAchievement).not.toHaveBeenCalled();
    expect(uploadStudentAchievementImage).not.toHaveBeenCalled();
  });
});
