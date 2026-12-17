import { ClassStatus } from 'generated/enums';
import type { PrismaService } from 'src/prisma/prisma.service';
import { ACTIVE_STANDING_TEACHER } from './standing-teacher-filter';
import {
  loadSurveyClassExtensionDates,
  resolveEffectiveSurveyEndDate,
  surveyClassKey,
} from './survey-effective-deadline';
import {
  FIRST_SESSION_SELECT,
  getVietnamToday,
  isSurveyRequiredFor,
} from './survey-requirement';

export { getVietnamToday };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `endDate` muộn nhất đã vào khung **chặn khảo sát sắp hạn** (CONTEXT.md) tại `today`:
 * khung chặn bắt đầu từ đầu ngày liền trước `endDate` và kéo dài cả sau hạn.
 */
function getLatestBlockedEndDate(today: Date): Date {
  return new Date(today.getTime() + DAY_MS);
}

/** Bài không có `endDate` không bao giờ chặn. */
export function isSurveyDeadlineBlockActive(
  endDate: Date | null,
  today: Date,
): boolean {
  return (
    endDate != null &&
    endDate.getTime() <= getLatestBlockedEndDate(today).getTime()
  );
}

/**
 * Bài khảo sát đã mở và **có thể** đang chặn tại `now`. "Đã mở" theo ngày UTC như
 * cảnh báo gia sư (`getTeacherWarnings`) để popup luôn liệt kê đúng những bài
 * đang chặn. `endDate`/`name` null bị loại. Không lọc `endDate` ở đây vì **hạn riêng**
 * (yêu cầu dời đã duyệt) đổi hạn theo từng lớp — lọc khung chặn sau khi biết hạn áp.
 */
function buildBlockingSurveyWhere(now: Date) {
  const utcToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return {
    name: { not: null },
    startDate: { lte: utcToday },
    endDate: { not: null },
  };
}

export type SurveyBlockingSessionCreation = {
  surveyId: string;
  name: string;
  /** Hạn áp cho lớp (đã tính hạn riêng). */
  endDate: Date;
};

/**
 * Bài khảo sát đang chặn gia sư `staffId` tạo buổi học cho lớp: lớp `running`, bài
 * đã mở, đã vào khung chặn, lớp không bị loại trừ, chưa nộp báo cáo và lớp/gia sư
 * thuộc diện phải báo cáo (`isSurveyRequiredFor`). Rỗng = được tạo.
 */
export async function findSurveysBlockingSessionCreation(
  prisma: Pick<PrismaService, 'class' | 'survey' | 'surveyDeadlineExtension'>,
  params: { classId: string; staffId: string },
  now = new Date(),
): Promise<SurveyBlockingSessionCreation[]> {
  const { classId, staffId } = params;
  const classRow = await prisma.class.findUnique({
    where: { id: classId },
    select: {
      status: true,
      sessions: FIRST_SESSION_SELECT,
      teachers: { where: { teacherId: staffId }, select: { createdAt: true } },
    },
  });
  if (classRow?.status !== ClassStatus.running) {
    return [];
  }

  const surveys = await prisma.survey.findMany({
    where: {
      ...buildBlockingSurveyWhere(now),
      excludedClasses: { none: { classId } },
      classSurveys: { none: { classId } },
    },
    orderBy: { endDate: 'asc' },
    select: { id: true, name: true, endDate: true, createdAt: true },
  });

  const subject = {
    sessions: classRow.sessions,
    teacherJoinedAt: classRow.teachers[0]?.createdAt,
  };
  const extensions = await loadSurveyClassExtensionDates(prisma, {
    classIds: [classId],
    surveyIds: surveys.map((survey) => survey.id),
  });
  const vietnamToday = getVietnamToday(now);
  // `where` đã loại `name`/`endDate` null.
  return surveys
    .filter((survey) => isSurveyRequiredFor(survey.createdAt, subject))
    .map((survey) => ({
      surveyId: survey.id,
      name: survey.name ?? '',
      endDate: resolveEffectiveSurveyEndDate(
        survey.endDate,
        extensions.get(surveyClassKey(classId, survey.id)),
      ) as Date,
    }))
    .filter((survey) =>
      isSurveyDeadlineBlockActive(survey.endDate, vietnamToday),
    )
    .sort((a, b) => a.endDate.getTime() - b.endDate.getTime());
}

export type TeacherSurveyDeadlineBlock = {
  surveyId: string;
  surveyName: string;
  endDate: Date;
  classNames: string[];
};

/**
 * Bài khảo sát đang trong khung chặn mà gia sư còn lớp `running` chưa nộp (và
 * thuộc diện phải báo cáo), kèm tên các lớp đó. Cùng quy tắc với `findSurveysBlockingSessionCreation`; dùng cho
 * cảnh báo kế toán chi khi trả trợ cấp.
 */
export async function findTeacherSurveyDeadlineBlocks(
  prisma: Pick<PrismaService, 'class' | 'survey' | 'surveyDeadlineExtension'>,
  staffId: string,
  now = new Date(),
): Promise<TeacherSurveyDeadlineBlock[]> {
  const runningClasses = await prisma.class.findMany({
    where: {
      status: ClassStatus.running,
      teachers: { some: { teacherId: staffId, ...ACTIVE_STANDING_TEACHER } },
    },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      sessions: FIRST_SESSION_SELECT,
      teachers: {
        where: { teacherId: staffId, ...ACTIVE_STANDING_TEACHER },
        select: { createdAt: true },
      },
    },
  });
  if (!runningClasses.length) {
    return [];
  }

  const classIds = runningClasses.map((classItem) => classItem.id);
  const surveys = await prisma.survey.findMany({
    where: buildBlockingSurveyWhere(now),
    orderBy: { endDate: 'asc' },
    select: {
      id: true,
      name: true,
      endDate: true,
      createdAt: true,
      excludedClasses: {
        where: { classId: { in: classIds } },
        select: { classId: true },
      },
      classSurveys: {
        where: { classId: { in: classIds } },
        select: { classId: true },
      },
    },
  });

  const extensions = await loadSurveyClassExtensionDates(prisma, {
    classIds,
    surveyIds: surveys.map((survey) => survey.id),
  });
  const vietnamToday = getVietnamToday(now);

  return surveys.flatMap((survey) => {
    const settledClassIds = new Set(
      [...survey.excludedClasses, ...survey.classSurveys].map(
        (row) => row.classId,
      ),
    );
    const classNames = runningClasses
      .filter((classItem) => !settledClassIds.has(classItem.id))
      .filter((classItem) =>
        isSurveyRequiredFor(survey.createdAt, {
          sessions: classItem.sessions,
          teacherJoinedAt: classItem.teachers[0]?.createdAt,
        }),
      )
      .filter((classItem) =>
        isSurveyDeadlineBlockActive(
          resolveEffectiveSurveyEndDate(
            survey.endDate,
            extensions.get(surveyClassKey(classItem.id, survey.id)),
          ),
          vietnamToday,
        ),
      )
      .map((classItem) => classItem.name);
    return classNames.length
      ? [
          {
            surveyId: survey.id,
            surveyName: survey.name ?? '',
            endDate: survey.endDate as Date,
            classNames,
          },
        ]
      : [];
  });
}
