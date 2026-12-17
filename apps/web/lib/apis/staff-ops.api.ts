import type {
  ClassDetail,
  ClassListResponse,
  ClassStatusActionPayload,
  ClassStatusActionResponse,
} from "@/dtos/class.dto";
import type {
  ClassScheduleGoogleCalendarResyncSummary,
  ClassScopedMakeupScheduleEventPayload,
  ClassScopedMakeupScheduleEventUpdatePayload,
  GoogleCalendarResyncResponse,
  MakeupGoogleCalendarResyncSummary,
  MakeupScheduleEventRecord,
} from "@/dtos/class-schedule.dto";
import type {
  ClassSurveyMonthYearParams,
  ClassSurveyRecord,
  CreateClassSurveyPayload,
  UpdateClassSurveyPayload,
} from "@/dtos/class-survey.dto";
import type {
  CreateMissedTeachingExplanationPayload,
  MissedTeachingAlert,
  MissedTeachingExplanationRecord,
  SessionItem,
  SessionNextOrdinalResponse,
  TrainingHeadSessionUpdatePayload,
  UpdateMissedTeachingExplanationPayload,
} from "@/dtos/session.dto";
import type {
  StaffOpsAddClassTeacherPayload,
  StaffOpsCreateClassPayload,
  StaffOpsCreateMakeupSessionPayload,
  StaffOpsCreateMakeupSessionResponse,
  StaffOpsCreateSessionPayload,
  StaffOpsSessionScheduleMatchResponse,
  StaffOpsSessionMonthYearParams,
  StaffOpsUpdateClassSchedulePayload,
  StaffOpsUpdateClassTeacherPayPayload,
  StaffOpsUpdateSessionPayload,
} from "@/dtos/staff-ops.dto";
import {
  normalizeMakeupScheduleEvent,
  normalizeMakeupScheduleFeedResponse,
} from "./class-schedule.api";
import { normalizeClassSurvey } from "./class.api";
import { api } from "../client";

export async function getClasses(params: {
  page: number;
  limit: number;
  search?: string;
  status?: string;
  type?: string;
  /** `managed`: Ban Đào Tạo chỉ lấy lớp mình quản lý. */
  scope?: "managed";
}): Promise<ClassListResponse> {
  const response = await api.get("/staff-ops/classes", {
    params: {
      page: params.page,
      limit: params.limit,
      ...(params.search ? { search: params.search } : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(params.type ? { type: params.type } : {}),
      ...(params.scope ? { scope: params.scope } : {}),
    },
  });

  const payload = response.data as ClassListResponse;
  return {
    data: Array.isArray(payload?.data) ? payload.data : [],
    meta: {
      total: payload?.meta?.total ?? 0,
      page: payload?.meta?.page ?? params.page,
      limit: payload?.meta?.limit ?? params.limit,
    },
  };
}

export async function getClassById(id: string): Promise<ClassDetail> {
  const safeId = encodeURIComponent(id);
  const response = await api.get(`/staff-ops/classes/${safeId}`);
  return response.data as ClassDetail;
}

export async function getClassSurveys(
  classId: string,
  params: ClassSurveyMonthYearParams,
): Promise<ClassSurveyRecord[]> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get(`/staff-ops/classes/${safeId}/surveys`, {
    params,
  });
  return Array.isArray(response.data)
    ? response.data.map((item) => normalizeClassSurvey(item))
    : [];
}

export async function createClassSurvey(
  classId: string,
  data: CreateClassSurveyPayload,
): Promise<ClassSurveyRecord> {
  const safeId = encodeURIComponent(classId);
  const response = await api.post(`/staff-ops/classes/${safeId}/surveys`, data);
  return normalizeClassSurvey(response.data);
}

export async function updateClassSurvey(
  classId: string,
  surveyId: string,
  data: UpdateClassSurveyPayload,
): Promise<ClassSurveyRecord> {
  const safeClassId = encodeURIComponent(classId);
  const safeSurveyId = encodeURIComponent(surveyId);
  const response = await api.patch(
    `/staff-ops/classes/${safeClassId}/surveys/${safeSurveyId}`,
    data,
  );
  return normalizeClassSurvey(response.data);
}

export async function deleteClassSurvey(
  classId: string,
  surveyId: string,
): Promise<void> {
  const safeClassId = encodeURIComponent(classId);
  const safeSurveyId = encodeURIComponent(surveyId);
  await api.delete(`/staff-ops/classes/${safeClassId}/surveys/${safeSurveyId}`);
}

export async function createClass(
  data: StaffOpsCreateClassPayload,
): Promise<ClassDetail> {
  const response = await api.post("/staff-ops/classes", data);
  return response.data as ClassDetail;
}

export async function updateClassSchedule(
  id: string,
  data: StaffOpsUpdateClassSchedulePayload,
): Promise<{ class: ClassDetail; warnings: string[] }> {
  const safeId = encodeURIComponent(id);
  const response = await api.patch<{ class: ClassDetail; warnings: string[] }>(`/staff-ops/classes/${safeId}/schedule`, data);
  return response.data;
}

export async function updateClassTeacherPay(
  id: string,
  data: StaffOpsUpdateClassTeacherPayPayload,
): Promise<ClassDetail> {
  const safeId = encodeURIComponent(id);
  const response = await api.patch(`/staff-ops/classes/${safeId}/teacher-pay`, data);
  return response.data as ClassDetail;
}

export async function addClassTeacher(
  id: string,
  data: StaffOpsAddClassTeacherPayload,
): Promise<ClassDetail> {
  const safeId = encodeURIComponent(id);
  const response = await api.post(`/staff-ops/classes/${safeId}/teachers`, data);
  return response.data as ClassDetail;
}

export async function stopClassTeacher(
  classId: string,
  teacherId: string,
  data: ClassStatusActionPayload = {},
): Promise<ClassStatusActionResponse> {
  const safeClassId = encodeURIComponent(classId);
  const safeTeacherId = encodeURIComponent(teacherId);
  const response = await api.post(
    `/staff-ops/classes/${safeClassId}/teachers/${safeTeacherId}/stop-teaching`,
    data,
  );
  return response.data as ClassStatusActionResponse;
}

export async function resyncClassScheduleGoogleCalendar(
  id: string,
): Promise<
  GoogleCalendarResyncResponse<ClassScheduleGoogleCalendarResyncSummary>
> {
  const safeId = encodeURIComponent(id);
  const response = await api.post<
    GoogleCalendarResyncResponse<ClassScheduleGoogleCalendarResyncSummary>
  >(`/staff-ops/classes/${safeId}/schedule/google-calendar/resync`);
  return response.data;
}

export async function getSessionsByClassId(
  classId: string,
  params: StaffOpsSessionMonthYearParams,
): Promise<SessionItem[]> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get(`/staff-ops/classes/${safeId}/sessions`, {
    params,
  });
  return Array.isArray(response.data) ? (response.data as SessionItem[]) : [];
}

/** Số thứ tự buổi nếu tạo buổi mới tại ngày/giờ cho trước. */
export async function getNextSessionOrdinal(
  classId: string,
  params: { date: string; startTime?: string },
): Promise<SessionNextOrdinalResponse> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get<SessionNextOrdinalResponse>(
    `/staff-ops/classes/${safeId}/sessions/next-ordinal`,
    { params },
  );
  return response.data;
}

export async function getMissedTeachingAlertsByClassId(
  classId: string,
  params?: { days?: number },
): Promise<MissedTeachingAlert[]> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get(
    `/staff-ops/classes/${safeId}/missed-teaching-alerts`,
    { params },
  );
  return Array.isArray(response.data) ? (response.data as MissedTeachingAlert[]) : [];
}

export async function createMissedTeachingExplanation(
  classId: string,
  data: CreateMissedTeachingExplanationPayload,
): Promise<MissedTeachingExplanationRecord> {
  const safeId = encodeURIComponent(classId);
  const response = await api.post(
    `/staff-ops/classes/${safeId}/missed-teaching-explanations`,
    data,
  );
  return response.data as MissedTeachingExplanationRecord;
}

export async function updateMissedTeachingExplanation(
  explanationId: string,
  data: UpdateMissedTeachingExplanationPayload,
): Promise<MissedTeachingExplanationRecord> {
  const safeId = encodeURIComponent(explanationId);
  const response = await api.patch(
    `/staff-ops/missed-teaching-explanations/${safeId}`,
    data,
  );
  return response.data as MissedTeachingExplanationRecord;
}

export async function createSession(
  classId: string,
  data: StaffOpsCreateSessionPayload,
): Promise<SessionItem> {
  const safeId = encodeURIComponent(classId);
  const response = await api.post(`/staff-ops/classes/${safeId}/sessions`, data);
  return response.data as SessionItem;
}

/** Ngày/giờ buổi dự định tạo có khớp lịch cố định hoặc lịch bù của gia sư không. */
export async function checkSessionScheduleMatch(
  classId: string,
  params: { date: string; startTime?: string; teacherId?: string },
): Promise<StaffOpsSessionScheduleMatchResponse> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get<StaffOpsSessionScheduleMatchResponse>(
    `/staff-ops/classes/${safeId}/sessions/schedule-match`,
    { params },
  );
  return response.data;
}

/** Tạo buổi lệch lịch như buổi bù: giải trình (nếu chưa có) + buổi bù + buổi học. */
export async function createMakeupSession(
  classId: string,
  data: StaffOpsCreateMakeupSessionPayload,
): Promise<StaffOpsCreateMakeupSessionResponse> {
  const safeId = encodeURIComponent(classId);
  const response = await api.post<StaffOpsCreateMakeupSessionResponse>(
    `/staff-ops/classes/${safeId}/makeup-sessions`,
    data,
  );
  return response.data;
}

export async function updateSession(
  id: string,
  data: StaffOpsUpdateSessionPayload,
): Promise<SessionItem> {
  const safeId = encodeURIComponent(id);
  const response = await api.put(`/staff-ops/sessions/${safeId}`, data);
  return response.data as SessionItem;
}

/** 14/11: Trưởng ban Đào tạo — trợ cấp, Dạy thử, Học thử của buổi. */
export async function updateSessionAsTrainingHead(
  id: string,
  data: TrainingHeadSessionUpdatePayload,
): Promise<SessionItem> {
  const safeId = encodeURIComponent(id);
  const response = await api.patch(
    `/staff-ops/sessions/${safeId}/training-head`,
    data,
  );
  return response.data as SessionItem;
}

export async function getClassMakeupEvents(
  classId: string,
  params: { startDate: string; endDate: string; page?: number; limit?: number },
): Promise<{ data: MakeupScheduleEventRecord[]; total: number }> {
  const safeId = encodeURIComponent(classId);
  const response = await api.get<{ data?: unknown[]; total?: number }>(
    `/staff-ops/classes/${safeId}/makeup-events`,
    { params },
  );
  return normalizeMakeupScheduleFeedResponse(response.data);
}

export async function createClassMakeupEvent(
  classId: string,
  data: ClassScopedMakeupScheduleEventPayload,
): Promise<MakeupScheduleEventRecord> {
  const safeId = encodeURIComponent(classId);
  const response = await api.post<{ data?: unknown }>(
    `/staff-ops/classes/${safeId}/makeup-events`,
    data,
  );
  return normalizeMakeupScheduleEvent((response.data?.data ?? response.data) as Record<string, unknown>);
}

export async function updateClassMakeupEvent(
  classId: string,
  eventId: string,
  data: ClassScopedMakeupScheduleEventUpdatePayload,
): Promise<MakeupScheduleEventRecord> {
  const safeClassId = encodeURIComponent(classId);
  const safeEventId = encodeURIComponent(eventId);
  const response = await api.patch<{ data?: unknown }>(
    `/staff-ops/classes/${safeClassId}/makeup-events/${safeEventId}`,
    data,
  );
  return normalizeMakeupScheduleEvent((response.data?.data ?? response.data) as Record<string, unknown>);
}

export async function deleteClassMakeupEvent(
  classId: string,
  eventId: string,
): Promise<void> {
  const safeClassId = encodeURIComponent(classId);
  const safeEventId = encodeURIComponent(eventId);
  await api.delete(`/staff-ops/classes/${safeClassId}/makeup-events/${safeEventId}`);
}

export async function resyncClassMakeupGoogleCalendar(
  classId: string,
  eventId: string,
): Promise<GoogleCalendarResyncResponse<MakeupGoogleCalendarResyncSummary>> {
  const safeClassId = encodeURIComponent(classId);
  const safeEventId = encodeURIComponent(eventId);
  const response = await api.post<
    GoogleCalendarResyncResponse<MakeupGoogleCalendarResyncSummary>
  >(
    `/staff-ops/classes/${safeClassId}/makeup-events/${safeEventId}/google-calendar/resync`,
  );
  return response.data;
}
