import { SurveyDeadlineExtensionStatus } from 'generated/enums';
import type { PrismaService } from 'src/prisma/prisma.service';

/** Khoá Map hạn riêng theo cặp (lớp, bài khảo sát). */
export function surveyClassKey(classId: string, surveyId: string): string {
  return `${classId}::${surveyId}`;
}

/**
 * **Hạn riêng** (CONTEXT.md) của các cặp (lớp, bài) — `requestedDate` muộn nhất trong các
 * yêu cầu dời đã `approved`. Cặp không có hạn riêng không có mặt trong Map.
 */
export async function loadSurveyClassExtensionDates(
  prisma: Pick<PrismaService, 'surveyDeadlineExtension'>,
  params: { classIds?: string[]; surveyIds?: string[] },
): Promise<Map<string, Date>> {
  if (params.classIds?.length === 0 || params.surveyIds?.length === 0) {
    return new Map();
  }
  const rows = await prisma.surveyDeadlineExtension.findMany({
    where: {
      status: SurveyDeadlineExtensionStatus.approved,
      ...(params.classIds ? { classId: { in: params.classIds } } : {}),
      ...(params.surveyIds ? { surveyId: { in: params.surveyIds } } : {}),
    },
    select: { classId: true, surveyId: true, requestedDate: true },
  });
  const result = new Map<string, Date>();
  for (const row of rows) {
    const key = surveyClassKey(row.classId, row.surveyId);
    const current = result.get(key);
    if (!current || row.requestedDate.getTime() > current.getTime()) {
      result.set(key, row.requestedDate);
    }
  }
  return result;
}

/**
 * Hạn áp cho lớp = muộn hơn giữa `endDate` hiện tại của bài và hạn riêng. Admin kéo
 * `endDate` muộn hơn hạn riêng thì lớp theo `endDate`; rút `endDate` sớm lại thì hạn riêng
 * vẫn giữ.
 */
export function resolveEffectiveSurveyEndDate(
  surveyEndDate: Date | null,
  extensionDate: Date | null | undefined,
): Date | null {
  if (!extensionDate) return surveyEndDate;
  if (!surveyEndDate) return extensionDate;
  return extensionDate.getTime() > surveyEndDate.getTime()
    ? extensionDate
    : surveyEndDate;
}
