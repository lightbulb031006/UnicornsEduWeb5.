import type {
  CreateLessonTaskProgressReportPayload,
  LessonTaskProgressReport,
  LessonTaskProgressState,
  LessonTaskReportWarning,
} from "@/dtos/lesson-task-progress-report.dto";
import { api } from "../client";

const BASE = "/lesson-task-progress-reports";

export const LESSON_TASK_REPORT_WARNINGS_QUERY_KEY = [
  "lesson-task-progress-reports",
  "my-warnings",
] as const;

export async function getMyLessonTaskReportWarnings(): Promise<
  LessonTaskReportWarning[]
> {
  const response = await api.get<LessonTaskReportWarning[]>(
    `${BASE}/my-warnings`,
  );
  return response.data;
}

export async function getLessonTaskProgressState(
  taskId: string,
): Promise<LessonTaskProgressState> {
  const response = await api.get<LessonTaskProgressState>(
    `${BASE}/tasks/${encodeURIComponent(taskId)}`,
  );
  return response.data;
}

export async function submitLessonTaskProgressReport(
  taskId: string,
  payload: CreateLessonTaskProgressReportPayload,
): Promise<LessonTaskProgressState> {
  const response = await api.post<LessonTaskProgressState>(
    `${BASE}/tasks/${encodeURIComponent(taskId)}`,
    payload,
  );
  return response.data;
}

export async function listLessonTaskProgressReports(params?: {
  isDone?: boolean;
}): Promise<LessonTaskProgressReport[]> {
  const response = await api.get<LessonTaskProgressReport[]>(BASE, {
    params:
      typeof params?.isDone === "boolean" ? { is_done: params.isDone } : {},
  });
  return response.data;
}
