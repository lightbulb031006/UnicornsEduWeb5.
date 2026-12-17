import type {
  CreateSurveyDeadlineExtensionPayload,
  SurveyDeadlineExtension,
  SurveyDeadlineExtensionOutstandingSurveys,
  SurveyDeadlineExtensionReviewAccess,
  SurveyDeadlineExtensionStatus,
} from "@/dtos/survey-deadline-extension.dto";
import { api } from "../client";

const BASE = "/survey-deadline-extensions";

export async function createSurveyDeadlineExtension(
  payload: CreateSurveyDeadlineExtensionPayload,
): Promise<SurveyDeadlineExtension> {
  const response = await api.post<SurveyDeadlineExtension>(BASE, payload);
  return response.data;
}

export async function listSurveyDeadlineExtensions(params?: {
  status?: SurveyDeadlineExtensionStatus;
}): Promise<SurveyDeadlineExtension[]> {
  const response = await api.get<SurveyDeadlineExtension[]>(BASE, {
    params: params?.status ? { status: params.status } : {},
  });
  return response.data;
}

export async function listClassSurveyDeadlineExtensions(
  classId: string,
): Promise<SurveyDeadlineExtension[]> {
  const response = await api.get<SurveyDeadlineExtension[]>(
    `${BASE}/class/${encodeURIComponent(classId)}`,
  );
  return response.data;
}

export async function listClassOutstandingSurveys(
  classId: string,
): Promise<SurveyDeadlineExtensionOutstandingSurveys> {
  const response = await api.get<SurveyDeadlineExtensionOutstandingSurveys>(
    `${BASE}/class/${encodeURIComponent(classId)}/outstanding-surveys`,
  );
  return response.data;
}

export async function getSurveyDeadlineExtensionReviewAccess(): Promise<SurveyDeadlineExtensionReviewAccess> {
  const response = await api.get<SurveyDeadlineExtensionReviewAccess>(
    `${BASE}/review-access`,
  );
  return response.data;
}

export async function approveSurveyDeadlineExtension(
  id: string,
): Promise<SurveyDeadlineExtension> {
  const response = await api.post<SurveyDeadlineExtension>(
    `${BASE}/${encodeURIComponent(id)}/approve`,
  );
  return response.data;
}

export async function rejectSurveyDeadlineExtension(
  id: string,
  rejectReason: string,
): Promise<SurveyDeadlineExtension> {
  const response = await api.post<SurveyDeadlineExtension>(
    `${BASE}/${encodeURIComponent(id)}/reject`,
    { reject_reason: rejectReason },
  );
  return response.data;
}

export async function cancelSurveyDeadlineExtension(
  id: string,
): Promise<SurveyDeadlineExtension> {
  const response = await api.post<SurveyDeadlineExtension>(
    `${BASE}/${encodeURIComponent(id)}/cancel`,
  );
  return response.data;
}
