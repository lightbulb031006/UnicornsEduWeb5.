import type { LessonTaskReportWarning } from "@/dtos/lesson-task-progress-report.dto";
import type { TeacherSurveyWarning } from "@/dtos/survey.dto";

const STAFF_CLASS_DETAIL_PATH = /^\/staff\/classes\/([^/]+)\/?$/;
const STAFF_LESSON_TASK_DETAIL_PATH = /^\/staff\/lesson-plans\/tasks\/([^/]+)\/?$/;

/** Lớp có ít nhất một bài khảo sát đang trong khung **chặn khảo sát sắp hạn**. */
export function getSurveyBlockedClassIds(warnings: TeacherSurveyWarning[]): Set<string> {
  return new Set(
    warnings
      .filter((warning) => warning.pendingSurveys.some((survey) => survey.blocking))
      .map((warning) => warning.classId),
  );
}

/**
 * Đang ở trang chi tiết của một lớp bị chặn: popup chặn phải nhường chỗ để gia sư
 * nộp khảo sát ngay tại trang đó.
 */
export function isOnSurveyBlockedClassPage(
  pathname: string | null,
  blockedClassIds: Set<string>,
): boolean {
  const match = pathname?.match(STAFF_CLASS_DETAIL_PATH);
  if (!match) return false;
  try {
    return blockedClassIds.has(decodeURIComponent(match[1]));
  } catch {
    return false;
  }
}

/** Task giáo án đã tới **mốc báo cáo** mà chưa có báo cáo (đang chặn). */
export function getLessonTaskBlockedIds(warnings: LessonTaskReportWarning[]): Set<string> {
  return new Set(warnings.filter((warning) => warning.blocking).map((warning) => warning.taskId));
}

/** Đang ở trang chi tiết task bị chặn: popup nhường chỗ để nộp báo cáo tiến độ. */
export function isOnBlockedLessonTaskPage(
  pathname: string | null,
  blockedTaskIds: Set<string>,
): boolean {
  const match = pathname?.match(STAFF_LESSON_TASK_DETAIL_PATH);
  if (!match) return false;
  try {
    return blockedTaskIds.has(decodeURIComponent(match[1]));
  } catch {
    return false;
  }
}
