/** Trạng thái **Yêu cầu dời báo cáo khảo sát** (CONTEXT.md «Vòng đời yêu cầu dời»). */
export const SURVEY_DEADLINE_EXTENSION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
] as const;

export type SurveyDeadlineExtensionStatus =
  (typeof SURVEY_DEADLINE_EXTENSION_STATUSES)[number];

export const SURVEY_DEADLINE_EXTENSION_STATUS_LABELS: Record<
  SurveyDeadlineExtensionStatus,
  string
> = {
  pending: "Chờ duyệt",
  approved: "Đã duyệt",
  rejected: "Từ chối",
  cancelled: "Đã huỷ",
};

export interface SurveyDeadlineExtension {
  id: string;
  surveyId: string;
  surveyName: string;
  /** `endDate` gốc của bài khảo sát. */
  surveyEndDate: string | null;
  classId: string;
  className: string;
  requestedDate: string;
  reason: string;
  status: SurveyDeadlineExtensionStatus;
  requestedByUserId: string;
  requestedByName: string;
  reviewedByUserId: string | null;
  reviewedByName: string | null;
  rejectReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Người xem duyệt / từ chối được yêu cầu này. */
  canReview: boolean;
}

export interface SurveyDeadlineExtensionReviewAccess {
  canReview: boolean;
  pendingCount: number;
}

export interface CreateSurveyDeadlineExtensionPayload {
  class_id: string;
  survey_id: string;
  /** YYYY-MM-DD */
  requested_date: string;
  reason: string;
}

/** Bài khảo sát lớp còn xin dời được (đã mở, có hạn, chưa báo cáo, không loại trừ). */
export interface SurveyDeadlineExtensionOutstandingSurveys {
  surveyIds: string[];
}
