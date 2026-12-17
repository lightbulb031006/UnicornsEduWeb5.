import type { LessonTaskStatus } from "@/dtos/lesson.dto";

/** **Báo cáo tiến độ giáo án** (CONTEXT.md). */
export interface LessonTaskProgressReport {
  id: string;
  lessonTaskId: string;
  lessonTaskTitle: string | null;
  /** Mốc báo cáo mà báo cáo này nộp cho. */
  milestoneDate: string;
  isDone: boolean;
  workSummary: string;
  blockers: string | null;
  delayReason: string | null;
  expectedDoneDate: string | null;
  reportedByStaffId: string;
  reportedByName: string;
  createdAt: string;
}

export interface LessonTaskProgressState {
  taskId: string;
  status: LessonTaskStatus;
  dueDate: string | null;
  /** `null` = task không bao giờ bị chặn (không dueDate / task cũ được miễn). */
  reportMilestoneDate: string | null;
  canReport: boolean;
  reports: LessonTaskProgressReport[];
}

export interface LessonTaskReportWarning {
  taskId: string;
  title: string | null;
  dueDate: string | null;
  reportMilestoneDate: string;
  /** `true` = mốc ≤ hôm nay (chặn); `false` = mốc là ngày mai (nhắc). */
  blocking: boolean;
}

export interface CreateLessonTaskProgressReportPayload {
  is_done: boolean;
  work_summary: string;
  blockers?: string;
  delay_reason?: string;
  /** YYYY-MM-DD — bắt buộc khi `is_done=false`. */
  expected_done_date?: string;
}
