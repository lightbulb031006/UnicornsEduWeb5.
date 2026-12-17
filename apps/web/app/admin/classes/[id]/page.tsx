"use client";

import { ClassSurveyDeadlineExtensionsSection } from "@/components/survey/ClassSurveyDeadlineExtensionsSection";
import {
  ArrowPathIcon,
  PencilSquareIcon,
  PlusIcon,
  UserMinusIcon,
} from "@heroicons/react/24/outline";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useState, useMemo, useCallback } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { getFullProfile } from "@/lib/apis/auth.api";
import * as classApi from "@/lib/apis/class.api";
import * as sessionApi from "@/lib/apis/session.api";
import * as staffOpsApi from "@/lib/apis/staff-ops.api";
import * as surveysApi from "@/lib/apis/surveys.api";
import { buildEndClassConfirmMessage, formatCurrency } from "@/lib/class.helpers";
import {
  ClassCard,
  ClassStudentCaretakerCell,
  ClassStudentWalletBalance,
  ClassSurveyPanel,
  EditClassBasicInfoPopup,
  EditClassSchedulePopup,
  EditClassTuitionPopup,
  EditClassStudentsPopup,
  EditClassTeacherCompensationPopup,
  EditClassTeachersPopup,
  MakeupScheduleCard,
  MissedTeachingAlertsCard,
  ScheduleTimeCard,
  SessionHistoryTableSkeleton,
  TutorCard,
} from "@/components/admin/class";
import AddSessionPopup from "@/components/admin/class/AddSessionPopup";
import SessionHistoryTable from "@/components/admin/session/SessionHistoryTable";
import { ClassSessionStatisticsButton } from "@/components/admin/session/SessionStatisticsPopup";
import StudentClassTuitionPopup from "@/components/admin/student/StudentClassTuitionPopup";
import QueryRefreshStrip from "@/components/ui/query-refresh-strip";
import MonthNav from "@/components/admin/MonthNav";
import ClassModulesTab from "@/components/admin/class/ClassModulesTab";
import ClassUniojLinkCard from "@/components/admin/class/ClassUniojLinkCard";
import ClassTabList from "@/components/class-timeline/ClassTabList";
import {
  ClassDetailHero,
  ClassStatusBadge,
  classHeroChipClassName,
} from "@/components/shared/class/ClassDetailHero";
import {
  ClassStatus,
  ClassDetail,
  ClassStudent,
  UpdateClassStudentsPayload,
} from "@/dtos/class.dto";
import type {
  CreateClassSurveyPayload,
  UpdateClassSurveyPayload,
} from "@/dtos/class-survey.dto";
import {
  MissedTeachingAlert,
  SessionItem,
  SessionUpdatePayload,
} from "@/dtos/session.dto";
import { toTrainingHeadSessionUpdatePayload } from "@/lib/training-head-session-policy";
import {
  buildAdminLikePath,
  resolveAdminLikeRouteBase,
} from "@/lib/admin-shell-paths";
import { canSetClassTeacherPay } from "@/lib/class-teacher-pay-access";
import { resolveAdminShellAccess } from "@/lib/admin-shell-access";
import {
  resolveClassWriteAccess,
  TRAINING_HEAD_ROLE,
} from "@/lib/class-write-access";
import {
  resolveClassStudentCaretakerHref,
  resolveClassTeacherHref,
} from "@/lib/class-student-caretaker";
import { standardBlockCountFromClassSchedule } from "@/lib/class-pricing-mode";
import { toastWarnings } from "@/lib/mutation-feedback";
import { invalidateCalendarScopedQueries } from "@/lib/query-invalidation";
import { classKeys } from "@/lib/query-keys";
import {
  CLASS_DETAIL_TAB_LABELS,
  CLASS_DETAIL_TABS,
} from "@/lib/class-detail-tabs";
import { useClassDetailTab } from "@/hooks/use-class-detail-tab";
import { cn } from "@/lib/utils";
import {
  CLASS_TUITION_REQUIRED_MESSAGE,
  needsClassTuitionBeforeFirstStudent,
} from "@/lib/class-first-student-tuition";
import ClassRosterCard from "@/components/shared/class/ClassRosterCard";
import type { ClassScheduleGoogleCalendarResyncSummary } from "@/dtos/class-schedule.dto";
import {
  canDeleteSessionsAsHead,
  canHeadDeleteSession,
} from "@/lib/session-delete-access";

const STATUS_LABELS: Record<ClassStatus, string> = {
  running: "Đang chạy",
  ended: "Đã kết thúc",
};


function getStudentPackageSummary(
  student: ClassStudent,
): string | null {
  const effectivePackageTotal = student.effectiveTuitionPackageTotal;
  const effectivePackageSession = student.effectiveTuitionPackageSession;

  if (effectivePackageTotal == null && effectivePackageSession == null) {
    return null;
  }

  return `${formatCurrency(effectivePackageTotal)} / ${effectivePackageSession ?? "—"} buổi`;
}

function getStudentEffectiveTuitionPerSession(student: ClassStudent): number {
  return typeof student.effectiveTuitionPerSession === "number" &&
    Number.isFinite(student.effectiveTuitionPerSession)
    ? student.effectiveTuitionPerSession
    : 0;
}

function toClassStudentRosterPayload(
  student: ClassStudent,
): UpdateClassStudentsPayload["students"][number] {
  return {
    id: student.id,
    ...(student.customTuitionPerSession != null
      ? { custom_tuition_per_session: student.customTuitionPerSession }
      : {}),
    ...(student.customTuitionPackageTotal != null
      ? { custom_tuition_package_total: student.customTuitionPackageTotal }
      : {}),
    ...(student.customTuitionPackageSession != null
      ? { custom_tuition_package_session: student.customTuitionPackageSession }
      : {}),
  };
}

function isClassStudentActive(student: ClassStudent): boolean {
  return (student.status ?? "").toLowerCase() === "active";
}

function getScheduleResyncToastMessage(
  summary: ClassScheduleGoogleCalendarResyncSummary,
): string {
  if (summary.quotaLimited) {
    return "Google Calendar đang giới hạn lượt ghi; đã dừng đồng bộ phần còn lại.";
  }

  const syncedCount =
    summary.createdRecurringEvents + summary.updatedRecurringEvents;

  if (summary.failedRecurringEvents > 0) {
    return `Đã đồng bộ một phần: ${syncedCount} sự kiện, ${summary.failedRecurringEvents} lỗi.`;
  }

  if (summary.warnings.length > 0) {
    return `Đã đồng bộ Google Calendar, có ${summary.warnings.length} cảnh báo.`;
  }

  return "Đã đồng bộ Google Calendar.";
}

export default function AdminClassDetailPage() {
  const params = useParams();
  const id = typeof params?.id === "string" ? params.id : "";
  const { back, push } = useRouter();
  const pathname = usePathname();
  const routeBase = resolveAdminLikeRouteBase(pathname);
  const [basicInfoPopupOpen, setBasicInfoPopupOpen] = useState(false);
  const [tuitionPopupOpen, setTuitionPopupOpen] = useState(false);
  const [teachersPopupOpen, setTeachersPopupOpen] = useState(false);
  const [schedulePopupOpen, setSchedulePopupOpen] = useState(false);
  const [studentsPopupOpen, setStudentsPopupOpen] = useState(false);
  /** #273: popup Học phí lớp mở trước khi thêm học sinh đầu tiên. */
  const [tuitionRequiredForFirstStudent, setTuitionRequiredForFirstStudent] =
    useState(false);
  const [selectedTuitionStudent, setSelectedTuitionStudent] =
    useState<ClassStudent | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [monthPopupOpen, setMonthPopupOpen] = useState(false);
  const [addSessionPopupOpen, setAddSessionPopupOpen] = useState(false);
  const [addSurveyPopupOpen, setAddSurveyPopupOpen] = useState(false);
  const [activeTab, selectTab] = useClassDetailTab();
  const [stopTeachingPendingTeacherId, setStopTeachingPendingTeacherId] = useState<string | null>(null);
  const [stopTeachingTarget, setStopTeachingTarget] = useState<{
    teacherId: string;
    teacherName: string;
  } | null>(null);
  const [stopLearningTarget, setStopLearningTarget] =
    useState<ClassStudent | null>(null);
  const [stopTeachingReason, setStopTeachingReason] = useState("");
  const [endClassConfirmOpen, setEndClassConfirmOpen] = useState(false);
  const [endClassReason, setEndClassReason] = useState("");
  const [stopLearningPendingStudentId, setStopLearningPendingStudentId] = useState<string | null>(null);
  const { data: fullProfile } = useQuery({
    queryKey: ["auth", "full-profile"],
    queryFn: getFullProfile,
    retry: false,
    staleTime: 60_000,
  });
  const adminAccess = resolveAdminShellAccess(fullProfile);
  const { isAdmin, isAccountant } = adminAccess;
  /** Trưởng phòng Sale & CSKH (`isAssistant` trong admin shell). */
  const isSaleCsHead = adminAccess.isAssistant;
  /**
   * Trưởng ban Đào tạo (#277) — `/staff/classes/:id` mở trang này cho lớp
   * Trưởng ban không dạy / không quản lý (lớp mình dạy / quản lý vẫn dùng
   * workspace staff để làm buổi, lịch).
   */
  const isTrainingHead =
    !isAdmin && adminAccess.staffRoles.includes(TRAINING_HEAD_ROLE);
  const showClassOperationalMeta =
    adminAccess.isAdmin ||
    isSaleCsHead ||
    isTrainingHead ||
    adminAccess.isAccountant ||
    adminAccess.isCustomerCare;
  /**
   * #272: Trưởng phòng chỉ xem Thông tin lớp, Học phí lớp, gia sư (không lương),
   * lịch, học sinh và lịch bù. Khảo sát / cảnh báo thiếu buổi vẫn là route của
   * Admin + kế toán nên không gọi để tránh 403. 15/11: lịch sử buổi mở riêng
   * (`usesSaleCsHeadSessionView`).
   */
  const canViewClassOperations = isAdmin || isAccountant;
  /**
   * #277: Trưởng ban Đào tạo xem lịch sử buổi / khảo sát / cảnh báo thiếu buổi
   * mọi lớp qua route staff-ops (backend đã che tiền buổi), chỉ đọc.
   */
  const usesStaffOpsClassOperations = !canViewClassOperations && isTrainingHead;
  /** Khảo sát lớp + cảnh báo thiếu buổi: Admin, kế toán, Trưởng ban Đào tạo. */
  const canViewClassSurveysAndAlerts =
    canViewClassOperations || usesStaffOpsClassOperations;
  /**
   * 15/11: Trưởng phòng Sale & CSKH xem lịch sử buổi (route admin, backend che
   * lương gia sư) để xoá buổi. Không có khảo sát / cảnh báo thiếu buổi.
   */
  const usesSaleCsHeadSessionView =
    !canViewClassSurveysAndAlerts && isSaleCsHead;
  const canViewSessionHistory =
    canViewClassSurveysAndAlerts || usesSaleCsHeadSessionView;
  /** 15/11: role trưởng xoá buổi chưa thanh toán / ghi cọc (Admin xoá mọi buổi). */
  const canDeleteSessionsAsHeadRole =
    !isAdmin && canDeleteSessionsAsHead(adminAccess.staffRoles);
  /**
   * Học phí lớp / học sinh: khớp `resolveAdminClassFinanceView` backend —
   * Admin, Trưởng phòng, Kế toán thu. Kế toán chi và Trưởng ban Đào tạo không
   * thấy (backend đã bỏ trường).
   */
  const showClassTuitionMeta =
    isAdmin || isSaleCsHead || adminAccess.isAccountantIncome;
  const showStudentTuitionColumn = showClassTuitionMeta;
  /** Admin / TP Sale & CSKH / kế toán thấy số dư ví; gia sư không dùng trang này. */
  const showStudentBalanceColumn = isAdmin || isSaleCsHead || isAccountant;
  /**
   * Lương gia sư: Admin, Kế toán chi, Trưởng ban Đào tạo (#274). Trưởng phòng
   * không thấy (#272).
   */
  const showTeacherCompensation =
    isAdmin || adminAccess.isAccountantExpense || isTrainingHead;
  /**
   * Thông tin lớp (PATCH /class/:id/basic-info): Admin mọi trường; Trưởng
   * phòng chỉ tên, khoá học, sĩ số (#274).
   */
  const classWriteAccess = resolveClassWriteAccess({
    isAdmin,
    staffRoles: adminAccess.staffRoles,
    staffId: adminAccess.staffId,
  });
  const canEditClassInfo = isAdmin || isSaleCsHead || isTrainingHead;
  /**
   * Học phí lớp (PATCH /class/:id/tuition): Admin + Trưởng phòng. Sửa trong
   * dialog Thông tin lớp; trang không còn card Học phí lớp (13/11).
   */
  const canEditClassTuition = isAdmin || isSaleCsHead;
  const canEditTeacherRoster = isAdmin;
  /** POST /sessions chỉ Admin trên route admin; giữ CTA khớp backend. */
  const canCreateSession = isAdmin;
  const canManageSurveys = isAdmin;
  /** Thêm/bớt học sinh (PATCH /class/:id/students): Admin + Trưởng phòng (#273). */
  const canManageClassStudents = isAdmin || isSaleCsHead;
  /** Học phí riêng của học sinh: Admin, Trưởng phòng, Kế toán thu (#272). */
  const canManageStudentTuition =
    showStudentTuitionColumn &&
    (isAdmin || isSaleCsHead || adminAccess.isAccountantIncome);
  const showStudentActionColumn =
    canManageStudentTuition || canManageClassStudents;
  const canOpenClassStudentsPopup =
    canManageClassStudents || canManageStudentTuition;
  /**
   * Hồ sơ học sinh `/staff/students/:id` bị gate chặn với Trưởng ban Đào tạo
   * (chỉ kiêm Trưởng phòng / Kế toán thu / CSKH mới vào được).
   */
  const canOpenStudentDetails =
    !isTrainingHead ||
    isSaleCsHead ||
    adminAccess.isAccountantIncome ||
    adminAccess.isCustomerCare;
  const viewerStaffId = fullProfile?.staffInfo?.id ?? null;
  const resolveCaretakerHref = useCallback(
    (student: ClassStudent) =>
      resolveClassStudentCaretakerHref({
        routeBase,
        caretaker: student.customerCareStaff,
        access: adminAccess,
        viewerStaffId,
      }),
    [adminAccess, routeBase, viewerStaffId],
  );
  /**
   * Hồ sơ gia sư: Admin / Kế toán chi (trang đầy đủ), Trưởng ban Đào tạo (hồ
   * sơ giới hạn); role khác card không bấm.
   */
  const resolveTeacherHref = (teacherId: string) =>
    resolveClassTeacherHref({
      routeBase,
      teacherId,
      access: adminAccess,
      viewerIsTrainingHead: isTrainingHead,
    });
  /**
   * Lịch lớp (lịch cố định, lịch bù, đồng bộ Google) và Kết thúc / Mở lại lớp:
   * Admin + Trưởng ban Đào tạo + Trưởng phòng Sale & CSKH, mọi lớp.
   */
  const canManageClassLifecycle = isAdmin || isSaleCsHead || isTrainingHead;
  const canManageMakeupSchedule = canManageClassLifecycle;
  // #275: `PUT /sessions/:id` + `payment-status/bulk` chỉ Admin + Kế toán chi.
  const canEditSessionPaymentStatus = isAdmin || adminAccess.isAccountantExpense;
  const canEditSessions = isAdmin;
  // Khớp quyền `PUT /sessions/:id`: được lưu khi Nhận xét buổi học còn trống field bắt buộc.
  const canSkipRequiredSessionReview = isAdmin || adminAccess.isAccountantExpense;
  /**
   * 16/11: Kế toán chi tick Dạy thử (hệ số 0/1) của buổi qua `PUT /sessions/:id`
   * như Admin. Trưởng ban Đào tạo đi route staff-ops riêng.
   */
  const canToggleTrialTeaching =
    canEditSessions || usesStaffOpsClassOperations || adminAccess.isAccountantExpense;
  /** #265: Kế toán chi không đổi hệ số buổi do chính mình dạy (backend `403`). */
  const canToggleTrialForSession = useCallback(
    (session: { teacherId: string }) =>
      isAdmin ||
      !adminAccess.isAccountantExpense ||
      !viewerStaffId ||
      session.teacherId !== viewerStaffId,
    [isAdmin, adminAccess.isAccountantExpense, viewerStaffId],
  );
  const canManageClassStatus = canManageClassLifecycle;
  // `POST /class/:id/teachers/:teacherId/stop-teaching` vẫn chỉ Admin.
  const canStopClassTeacher = isAdmin;

  const [selectedYear, selectedMonthValue] = selectedMonth.split("-");
  const classDetailQueryKey = useMemo(() => classKeys.detail(id), [id]);

  const {
    data: classDetail,
    isLoading,
    isFetching: isClassDetailFetching,
    isError,
  } = useQuery<ClassDetail>({
    queryKey: classDetailQueryKey,
    queryFn: () => classApi.getClassById(id),
    enabled: !!id,
  });

  /**
   * Follow-up grill 13/11: Kế toán chi chỉ xem lương gia sư theo lớp; sửa khi
   * kiêm Trưởng ban Đào tạo / Quản lý lớp của lớp này (hợp quyền, khớp backend).
   */
  const canEditTeacherCompensation =
    canEditTeacherRoster ||
    ((adminAccess.isAccountantExpense || isTrainingHead) &&
      canSetClassTeacherPay({
        isAdmin,
        staffRoles: adminAccess.staffRoles,
        viewerStaffId: fullProfile?.staffInfo?.id ?? null,
        classTrainingManagerStaffId:
          classDetail?.trainingManager?.id ?? classDetail?.trainingManagerStaffId ?? null,
      }));

  const queryClient = useQueryClient();
  const missedAlertsQueryKey = useMemo(
    () => ["sessions", "class", id, "missed-teaching-alerts"] as const,
    [id],
  );
  const { data: missedTeachingAlerts = [] } = useQuery<MissedTeachingAlert[]>({
    queryKey: missedAlertsQueryKey,
    queryFn: () =>
      (usesStaffOpsClassOperations
        ? staffOpsApi.getMissedTeachingAlertsByClassId
        : sessionApi.getMissedTeachingAlertsByClassId)(id, { days: 31 }),
    enabled: !!id && canViewClassSurveysAndAlerts,
    placeholderData: keepPreviousData,
  });

  const isSessionsTab = activeTab === "buoi-hoc";
  const {
    data: sessionsInMonth = [],
    isLoading: isSessionsLoading,
    isFetching: isSessionsFetching,
    isError: isSessionsError,
  } = useQuery<SessionItem[]>({
    queryKey: ["sessions", "class", id, selectedYear, selectedMonthValue],
    queryFn: () =>
      (usesStaffOpsClassOperations
        ? staffOpsApi.getSessionsByClassId
        : sessionApi.getSessionsByClassId)(id, {
        month: selectedMonthValue,
        year: selectedYear,
      }),
    enabled: !!id && isSessionsTab && canViewSessionHistory,
    placeholderData: keepPreviousData,
  });
  const {
    data: surveysInMonth = [],
    isLoading: isSurveysLoading,
    isFetching: isSurveysFetching,
    isError: isSurveysError,
  } = useQuery({
    queryKey: ["class", "surveys", id, selectedYear, selectedMonthValue],
    queryFn: () =>
      (usesStaffOpsClassOperations
        ? staffOpsApi.getClassSurveys
        : classApi.getClassSurveys)(id, {
        month: selectedMonthValue,
        year: selectedYear,
      }),
    enabled: !!id && isSessionsTab && canViewClassSurveysAndAlerts,
    placeholderData: keepPreviousData,
  });

  // `/survey-warnings/open-surveys` mở cho mọi staff; `/surveys` chỉ cho admin/đội giáo án
  // nên trợ lí/kế toán (cũng dùng trang này) sẽ bị 403.
  const { data: availableSurveys = [], status: availableSurveysStatus } = useQuery({
    queryKey: ["surveys", "open-picker"],
    queryFn: () => surveysApi.getOpenSurveys(),
    enabled: !!id && isSessionsTab && canViewClassSurveysAndAlerts,
    staleTime: 60_000,
  });

  const handleSessionUpdated = useCallback(
    (createdSession?: SessionItem) => {
      if (createdSession?.date) {
        const sessionMonth = createdSession.date.slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(sessionMonth) && sessionMonth !== selectedMonth) {
          setSelectedMonth(sessionMonth);
        }
      }

      queryClient.invalidateQueries({ queryKey: ["sessions", "class", id] });
      queryClient.invalidateQueries({ queryKey: missedAlertsQueryKey });
    },
    [queryClient, id, selectedMonth, missedAlertsQueryKey],
  );

  const handleMakeupScheduleChanged = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: classDetailQueryKey }),
      queryClient.invalidateQueries({ queryKey: missedAlertsQueryKey }),
      queryClient.invalidateQueries({
        queryKey: ["sessions", "class", id, selectedYear, selectedMonthValue],
      }),
      invalidateCalendarScopedQueries(queryClient),
    ]);
  }, [
    queryClient,
    classDetailQueryKey,
    missedAlertsQueryKey,
    id,
    selectedYear,
    selectedMonthValue,
  ]);

  const handleCreateSurvey = useCallback(
    async (payload: CreateClassSurveyPayload) => {
      await classApi.createClassSurvey(id, payload);
      await queryClient.invalidateQueries({ queryKey: ["class", "surveys", id] });
    },
    [id, queryClient],
  );

  // Refresh cả khi lỗi: request có thể fail sau khi DB đã đổi trạng thái.
  const invalidateClassStatusQueries = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: classDetailQueryKey }),
      queryClient.invalidateQueries({ queryKey: ["class", "list"] }),
      invalidateCalendarScopedQueries(queryClient),
    ]);

  const endClassMutation = useMutation({
    mutationFn: (reason?: string) => classApi.endClass(id, { reason }),
    onSuccess: (result) => {
      toast.success("Đã kết thúc lớp.");
      toastWarnings(result.calendarSyncWarnings);
    },
    onError: (err: unknown) => {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        (err as Error)?.message ??
        "Không thể kết thúc lớp.";
      toast.error(msg);
    },
    onSettled: invalidateClassStatusQueries,
  });

  const stopTeachingMutation = useMutation({
    mutationFn: async (payload: { teacherId: string; reason?: string }) => {
      setStopTeachingPendingTeacherId(payload.teacherId);
      return classApi.stopClassTeacher(id, payload.teacherId, {
        reason: payload.reason,
      });
    },
    onSuccess: (result) => {
      toast.success("Đã chuyển gia sư sang nghỉ dạy lớp này.");
      toastWarnings(result.calendarSyncWarnings);
    },
    onError: (err: unknown) => {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        (err as Error)?.message ??
        "Không thể chuyển gia sư sang nghỉ dạy.";
      toast.error(msg);
    },
    onSettled: async () => {
      setStopTeachingPendingTeacherId(null);
      await invalidateClassStatusQueries();
    },
  });

  const handleUpdateSurvey = useCallback(
    async (surveyId: string, payload: UpdateClassSurveyPayload) => {
      await classApi.updateClassSurvey(id, surveyId, payload);
      await queryClient.invalidateQueries({ queryKey: ["class", "surveys", id] });
    },
    [id, queryClient],
  );

  const handleDeleteSurvey = useCallback(
    async (surveyId: string) => {
      await classApi.deleteClassSurvey(id, surveyId);
      await queryClient.invalidateQueries({ queryKey: ["class", "surveys", id] });
    },
    [id, queryClient],
  );

  const scheduleItems = (classDetail?.schedule ?? []).filter(
    (item) => item?.from && item?.to && !item?.deletedAt,
  );

  const classStudents = useMemo(() => classDetail?.students ?? [], [classDetail?.students]);
  const activeClassStudents = useMemo(
    () => classStudents.filter((student) => isClassStudentActive(student)),
    [classStudents],
  );
  const inactiveClassStudents = useMemo(
    () => classStudents.filter((student) => !isClassStudentActive(student)),
    [classStudents],
  );
  const totalSessionTuition = classDetail?.sessionTuitionTotal ?? 0;

  /**
   * #273: lớp chưa có học sinh đang học + chưa có Học phí lớp → mở popup Học phí lớp
   * trước, lưu xong mới mở popup thêm học sinh (backend vẫn chặn 400 nếu bỏ qua).
   */
  const openClassStudentsPopup = () => {
    if (
      classDetail &&
      canManageClassStudents &&
      canEditClassTuition &&
      needsClassTuitionBeforeFirstStudent(classDetail, activeClassStudents.length)
    ) {
      toast.info(CLASS_TUITION_REQUIRED_MESSAGE);
      setTuitionRequiredForFirstStudent(true);
      setTuitionPopupOpen(true);
      return;
    }
    setStudentsPopupOpen(true);
  };

  const activeSurveyStudents = useMemo(
    () =>
      (classDetail?.students ?? [])
        .filter((student) => (student.status ?? "active") === "active")
        .map((student) => ({ id: student.id, fullName: student.fullName })),
    [classDetail?.students],
  );

  const popupTeachers = useMemo(
    () =>
      (classDetail?.teachers ?? []).map((teacher) => ({
        id: teacher.id,
        fullName: teacher.fullName,
      })),
    [classDetail?.teachers],
  );
  const teacherNameById = useMemo(
    () =>
      new Map(
        (classDetail?.teachers ?? []).map((teacher) => [teacher.id, teacher.fullName]),
      ),
    [classDetail?.teachers],
  );
  const currentClassTeacherId = popupTeachers.length === 1 ? popupTeachers[0]?.id : undefined;
  const addSessionTeacherMode = popupTeachers.length === 1 ? "readOnly" : "select";
  const canCreateMakeupSchedule =
    canManageMakeupSchedule && popupTeachers.length > 0;
  const makeupScheduleDisabledMessage =
    canManageMakeupSchedule && popupTeachers.length === 0
      ? "Lop chua co gia su phu trach nen chua the tao buoi bu."
      : undefined;

  const popupStudents = useMemo(
    () =>
      activeClassStudents.map((student) => ({
        id: student.id,
        fullName: student.fullName,
        tuitionFee: getStudentEffectiveTuitionPerSession(student),
        tuitionPerBlock: student.customTuitionPerBlock ?? null,
      })),
    [activeClassStudents],
  );

  /**
   * 14/11: Trưởng ban Đào tạo chỉnh tay trợ cấp, Dạy thử, Học thử từng học
   * sinh qua `PATCH /staff-ops/sessions/:id/training-head` (form chỉ đọc phần còn lại).
   */
  const updateSessionAsTrainingHead = useCallback(
    (sessionId: string, data: SessionUpdatePayload) =>
      staffOpsApi.updateSessionAsTrainingHead(
        sessionId,
        toTrainingHeadSessionUpdatePayload(data),
      ),
    [],
  );

  const getClassStudents = useCallback(
    async (classId: string) => {
      if (classId !== id) return [];
      return activeClassStudents.map((student) => ({
        id: student.id,
        fullName: student.fullName,
        tuitionFee: getStudentEffectiveTuitionPerSession(student),
      }));
    },
    [id, activeClassStudents],
  );

  const stopStudentLearningMutation = useMutation({
    mutationFn: async (student: ClassStudent) => {
      setStopLearningPendingStudentId(student.id);
      return classApi.updateClassStudents(id, {
        students: activeClassStudents
          .filter((item) => item.id !== student.id)
          .map(toClassStudentRosterPayload),
      });
    },
    onSuccess: async (_data, student) => {
      setStopLearningTarget(null);
      toast.success(`Đã chuyển ${student.fullName} sang nghỉ học lớp này.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: classDetailQueryKey }),
        queryClient.invalidateQueries({ queryKey: ["class", "list"] }),
      ]);
    },
    onError: (err: unknown) => {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message ??
        (err as Error)?.message ??
        "Không thể chuyển học sinh sang nghỉ học.";
      toast.error(msg);
    },
    onSettled: () => setStopLearningPendingStudentId(null),
  });

  const handleOpenAddSessionPopup = useCallback(() => {
    if (!canCreateSession) return;

    if (popupTeachers.length === 0) {
      toast.error("Lớp chưa có gia sư phụ trách. Hãy phân công gia sư trước khi thêm buổi học.");
      return;
    }

    if (activeClassStudents.length === 0) {
      toast.error("Lớp chưa có học sinh đang học nên chưa thể tạo buổi học.");
      return;
    }

    setAddSessionPopupOpen(true);
  }, [activeClassStudents.length, canCreateSession, popupTeachers.length]);

  const resyncScheduleMutation = useMutation({
    mutationFn: () => classApi.resyncClassScheduleGoogleCalendar(id),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: classDetailQueryKey }),
        invalidateCalendarScopedQueries(queryClient),
      ]);
      toast.success(getScheduleResyncToastMessage(result.data));
    },
    onError: (mutationError: Error) => {
      toast.error(
        mutationError.message || "Không đồng bộ được Google Calendar.",
      );
    },
  });

  if (isLoading) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-bg-primary p-4 sm:p-6" aria-busy="true" aria-live="polite">
        <div className="mb-4 h-8 w-48 animate-pulse rounded bg-bg-tertiary" />
        <div className="mb-6 h-8 w-72 animate-pulse rounded bg-bg-tertiary" />

        <div className="mb-2 h-5 max-w-xl animate-pulse rounded bg-bg-tertiary" />

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-border-default bg-bg-surface p-4">
            <div className="mb-4 h-5 w-32 animate-pulse rounded bg-bg-tertiary" />
            <div className="space-y-3">
              <div className="h-10 w-full animate-pulse rounded bg-bg-tertiary" />
              <div className="h-10 w-full animate-pulse rounded bg-bg-tertiary" />
            </div>
          </div>
          <div className="rounded-lg border border-border-default bg-bg-surface p-4">
            <div className="mb-4 h-5 w-28 animate-pulse rounded bg-bg-tertiary" />
            <div className="space-y-3">
              <div className="h-10 w-full animate-pulse rounded bg-bg-tertiary" />
              <div className="h-10 w-full animate-pulse rounded bg-bg-tertiary" />
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-border-default bg-bg-surface p-4">
          <div className="mb-4 h-5 w-56 animate-pulse rounded bg-bg-tertiary" />
          <SessionHistoryTableSkeleton
            rows={1}
            entityMode="none"
            variant="classDetail"
            showBulkSelectionColumn
            showActionsColumn
          />
        </div>
      </div>
    );
  }

  if (!id || isError || !classDetail) {
    const message = !id ? "Thiếu mã lớp học." : "Không tìm thấy lớp học.";

    return (
      <div className="flex min-h-0 flex-1 flex-col bg-bg-primary p-4 sm:p-6">
        <button
          type="button"
          onClick={() => back()}
          className="mb-4 inline-flex min-h-11 min-w-11 items-center gap-2 rounded-md px-2 py-2.5 text-sm font-medium text-primary hover:text-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary sm:min-h-0 sm:min-w-0 sm:px-0"
        >
          <svg className="size-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          <span className="hidden sm:inline">Quay lại danh sách lớp</span>
        </button>
        <div className="rounded-lg border border-error/30 bg-error/10 px-4 py-6 text-error" role="alert">
          <p>{message}</p>
        </div>
      </div>
    );
  }

  const handleEndClass = () => {
    setEndClassReason("");
    setEndClassConfirmOpen(true);
  };

  const handleConfirmEndClass = () => {
    setEndClassConfirmOpen(false);
    endClassMutation.mutate(endClassReason.trim() || undefined);
  };
  const handleStopTeaching = (teacherId: string) => {
    const teacherName =
      classDetail?.teachers?.find((teacher) => teacher.id === teacherId)?.fullName?.trim() ||
      "gia sư";
    setStopTeachingReason("");
    setStopTeachingTarget({ teacherId, teacherName });
  };

  const handleConfirmStopTeaching = () => {
    if (!stopTeachingTarget) return;
    const reason = stopTeachingReason.trim();
    stopTeachingMutation.mutate({
      teacherId: stopTeachingTarget.teacherId,
      reason: reason || undefined,
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg-primary p-3 sm:p-5">
      <button
        type="button"
        onClick={() => back()}
        className="mb-3 inline-flex min-h-11 min-w-11 items-center gap-2 rounded-md px-2 py-2.5 text-sm font-medium text-primary hover:text-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary sm:min-h-0 sm:min-w-0 sm:px-0"
      >
        <svg className="size-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        <span className="hidden sm:inline">Quay lại danh sách lớp</span>
      </button>

      <ConfirmDialog
        open={stopTeachingTarget !== null}
        onOpenChange={(open) => {
          if (!open) setStopTeachingTarget(null);
        }}
        title={`Cho ${stopTeachingTarget?.teacherName ?? "gia sư"} nghỉ dạy lớp này?`}
        description="Lịch tương lai liên quan sẽ bị xoá. Trợ cấp các buổi đã phát sinh giữ nguyên."
        confirmLabel="Nghỉ dạy"
        variant="destructive"
        onConfirm={handleConfirmStopTeaching}
        confirmPending={stopTeachingMutation.isPending}
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="stop-teaching-reason"
            className="text-xs font-medium text-text-secondary"
          >
            Lý do (không bắt buộc)
          </label>
          <textarea
            id="stop-teaching-reason"
            value={stopTeachingReason}
            onChange={(event) => setStopTeachingReason(event.target.value)}
            rows={3}
            className="w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary outline-none focus:border-border-focus focus:ring-2 focus:ring-border-focus/30"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={stopLearningTarget !== null}
        onOpenChange={(open) => {
          if (!open) setStopLearningTarget(null);
        }}
        title="Cho học sinh nghỉ học lớp này?"
        description={`Chuyển ${stopLearningTarget?.fullName ?? "học sinh"} sang danh sách học sinh đã nghỉ?`}
        confirmLabel="Nghỉ học"
        variant="destructive"
        confirmPending={stopStudentLearningMutation.isPending}
        onConfirm={() => {
          if (stopLearningTarget) {
            stopStudentLearningMutation.mutate(stopLearningTarget);
          }
        }}
      />

      {canManageClassStatus ? (
        <ConfirmDialog
          open={endClassConfirmOpen}
          onOpenChange={setEndClassConfirmOpen}
          title="Kết thúc lớp?"
          description={
            <span className="whitespace-pre-line">
              {buildEndClassConfirmMessage(classDetail.endClassEligibility?.unpaidSessionCount)}
            </span>
          }
          confirmLabel="Kết thúc lớp"
          variant="destructive"
          onConfirm={handleConfirmEndClass}
          confirmPending={endClassMutation.isPending}
        >
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="end-class-reason"
              className="text-xs font-medium text-text-secondary"
            >
              Lý do (không bắt buộc)
            </label>
            <textarea
              id="end-class-reason"
              value={endClassReason}
              onChange={(event) => setEndClassReason(event.target.value)}
              rows={3}
              className="w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary outline-none focus:border-border-focus focus:ring-2 focus:ring-border-focus/30"
            />
          </div>
        </ConfirmDialog>
      ) : null}

      <ClassDetailHero
        classId={id}
        title={classDetail.name?.trim() || "Lớp học"}
        badges={
          showClassOperationalMeta ? (
            <>
              <ClassStatusBadge
                running={classDetail.status === "running"}
                label={STATUS_LABELS[classDetail.status]}
              />
              <span className={classHeroChipClassName}>
                {classDetail.course?.name ?? "—"}
              </span>
            </>
          ) : undefined
        }
        actions={
          canEditClassInfo ||
          (canManageClassStatus && classDetail.status === "running") ? (
            <>
              {canEditClassInfo ? (
                <button
                  type="button"
                  onClick={() => setBasicInfoPopupOpen(true)}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border-default bg-bg-surface text-text-muted transition hover:bg-bg-tertiary hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary"
                  aria-label="Chỉnh sửa thông tin lớp"
                  title="Chỉnh sửa thông tin lớp"
                >
                  <svg className="size-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </button>
              ) : null}
              {canManageClassStatus && classDetail.status === "running" ? (
                <button
                  type="button"
                  onClick={handleEndClass}
                  disabled={endClassMutation.isPending}
                  className="inline-flex min-h-8 shrink-0 items-center rounded-full border border-border-default bg-bg-surface px-3 text-xs font-semibold text-text-secondary transition hover:bg-bg-tertiary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary"
                >
                  {endClassMutation.isPending ? "Đang lưu..." : "Kết thúc lớp"}
                </button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {canEditClassInfo ? (
        <EditClassBasicInfoPopup
          open={basicInfoPopupOpen}
          onClose={() => setBasicInfoPopupOpen(false)}
          classDetail={classDetail}
          access={classWriteAccess}
          canEditTuition={canEditClassTuition}
          hasActiveStudents={activeClassStudents.length > 0}
        />
      ) : null}
      {canEditClassTuition ? (
        <EditClassTuitionPopup
          open={tuitionPopupOpen}
          onClose={() => {
            setTuitionPopupOpen(false);
            setTuitionRequiredForFirstStudent(false);
          }}
          classDetail={classDetail}
          requiredBeforeFirstStudent={tuitionRequiredForFirstStudent}
          hasActiveStudents={activeClassStudents.length > 0}
          onSaved={
            tuitionRequiredForFirstStudent
              ? () => {
                  setTuitionRequiredForFirstStudent(false);
                  setStudentsPopupOpen(true);
                }
              : undefined
          }
        />
      ) : null}
      {canEditTeacherRoster ? (
        <EditClassTeachersPopup
          open={teachersPopupOpen}
          onClose={() => setTeachersPopupOpen(false)}
          classDetail={classDetail}
        />
      ) : isTrainingHead ? (
        // #267/#277: thay cả danh sách gia sư chỉ Admin — Trưởng ban lưu theo
        // từng route staff-ops (thêm / dừng dạy / lương / Quản lý lớp, % chỉ Admin).
        <EditClassTeachersPopup
          open={teachersPopupOpen}
          onClose={() => setTeachersPopupOpen(false)}
          classDetail={classDetail}
          variant="trainingHead"
          actorStaffId={viewerStaffId}
        />
      ) : (
        <EditClassTeacherCompensationPopup
          open={teachersPopupOpen && canEditTeacherCompensation}
          onClose={() => setTeachersPopupOpen(false)}
          classDetail={classDetail}
        />
      )}
      {canManageClassLifecycle ? (
        <EditClassSchedulePopup
          open={schedulePopupOpen}
          onClose={() => setSchedulePopupOpen(false)}
          classDetail={classDetail}
          teachers={popupTeachers}
          defaultTeacherId={currentClassTeacherId}
        />
      ) : null}
      {canOpenClassStudentsPopup ? (
        <EditClassStudentsPopup
          open={studentsPopupOpen}
          onClose={() => setStudentsPopupOpen(false)}
          classDetail={classDetail}
          mode={canManageClassStudents ? "roster" : "tuition"}
        />
      ) : null}
      {canManageStudentTuition && selectedTuitionStudent ? (
        <StudentClassTuitionPopup
          open
          onClose={() => setSelectedTuitionStudent(null)}
          classId={id}
          className={classDetail.name}
          studentId={selectedTuitionStudent.id}
          initialPackageTotal={selectedTuitionStudent.customTuitionPackageTotal ?? null}
          initialPackageSession={selectedTuitionStudent.customTuitionPackageSession ?? null}
        />
      ) : null}

      {addSessionPopupOpen ? (
        <AddSessionPopup
          open={addSessionPopupOpen}
          allowTrialTeachingToggle={canEditSessions}
          classId={id}
          className={classDetail.name}
          defaultTeacherId={currentClassTeacherId}
          teachers={popupTeachers}
          students={popupStudents}
          sessionTuitionTotal={totalSessionTuition}
          noAttendance={classDetail.noAttendance}
          classPricing={{
            allowancePerSessionPerStudent: classDetail.allowancePerSessionPerStudent,
            allowancePerBlockPerStudent: classDetail.allowancePerBlockPerStudent ?? null,
            maxAllowancePerSession: classDetail.maxAllowancePerSession ?? null,
            maxAllowancePerBlock: classDetail.maxAllowancePerBlock ?? null,
            scaleAmount: classDetail.scaleAmount ?? null,
            pricingMode: classDetail.pricingMode ?? "per_session",
            studentTuitionPerBlock: classDetail.studentTuitionPerBlock ?? null,
            standardBlockCount: standardBlockCountFromClassSchedule(
              classDetail.schedule,
            ),
            teacherCustomAllowanceByTeacherId: Object.fromEntries(
              (classDetail.teachers ?? []).map((t) => [t.id, t.customAllowance ?? null]),
            ),
            teacherCustomScaleByTeacherId: Object.fromEntries(
              (classDetail.teachers ?? []).map((t) => [t.id, t.customScaleAmount ?? null]),
            ),
          }}
          teacherMode={addSessionTeacherMode}
          onClose={() => setAddSessionPopupOpen(false)}
          onCreated={handleSessionUpdated}
        />
      ) : null}

      <div className="flex flex-col gap-3">
        <QueryRefreshStrip
          active={isClassDetailFetching}
          label="Đang cập nhật dữ liệu lớp..."
        />
        {/* Row 1: Gia sư phụ trách (trái) | Khung giờ học (phải) */}
        <div
          className={cn(
            "grid gap-3 transition-opacity lg:grid-cols-2",
            isClassDetailFetching && "opacity-70",
          )}
        >
          <TutorCard
            teachers={classDetail.teachers}
            trainingManager={classDetail.trainingManager}
            trainingManagerRatePercent={classDetail.trainingManagerRatePercent}
            defaultAllowancePerStudent={classDetail.allowancePerSessionPerStudent}
            defaultScaleAmount={classDetail.scaleAmount}
            showTeacherCompensation={showTeacherCompensation}
            className="flex-1"
            getTeacherHref={resolveTeacherHref}
            canStopTeaching={canStopClassTeacher && classDetail.status === "running"}
            onStopTeaching={handleStopTeaching}
            stopTeachingPendingTeacherId={stopTeachingPendingTeacherId}
            action={
              canEditTeacherCompensation ? (
                <button
                  type="button"
                  onClick={() => setTeachersPopupOpen(true)}
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
                >
                  Chỉnh sửa
                </button>
              ) : null
            }
          />
          <ClassCard
            className="flex-1"
            title="Khung giờ học"
            action={
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                {canManageClassLifecycle ? (
                  <button
                    type="button"
                    onClick={() => resyncScheduleMutation.mutate()}
                    disabled={resyncScheduleMutation.isPending}
                    title="Đồng bộ Google Calendar"
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
                  >
                    <ArrowPathIcon
                      className={`size-3.5 ${
                        resyncScheduleMutation.isPending ? "animate-spin" : ""
                      }`}
                      aria-hidden
                    />
                    Đồng bộ Google
                  </button>
                ) : null}
                {canManageClassLifecycle ? (
                  <button
                    type="button"
                    onClick={() => setSchedulePopupOpen(true)}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
                  >
                    Chỉnh sửa
                  </button>
                ) : null}
              </div>
            }
          >
            {scheduleItems.length > 0 ? (
              <div className="space-y-2">
                {scheduleItems.map((item, index) => (
                  <ScheduleTimeCard
                    key={`${item.dayOfWeek}-${item.from}-${item.to}`}
                    index={index + 1}
                    from={item.from}
                    to={item.to}
                    dayOfWeek={item.dayOfWeek}
                    teacherName={item.teacherId ? teacherNameById.get(item.teacherId) : null}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border-default bg-bg-secondary/50 px-3 py-4 text-center text-xs text-text-muted">
                Chưa có khung giờ học.
              </div>
            )}
          </ClassCard>
        </div>

        {/* Row 2: Danh sách học sinh */}
        <ClassRosterCard
          activeCount={activeClassStudents.length}
          inactiveCount={inactiveClassStudents.length}
          action={
            canOpenClassStudentsPopup ? (
              <button
                type="button"
                onClick={openClassStudentsPopup}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
              >
                Chỉnh sửa
              </button>
            ) : null
          }
          inactiveContent={
            <>
              <div className="space-y-1.5 md:hidden">
                {inactiveClassStudents.map((student) => (
                  <button
                    key={`inactive-${student.id}`}
                    type="button"
                    onClick={
                      canOpenStudentDetails
                        ? () =>
                            push(
                              buildAdminLikePath(
                                routeBase,
                                `students/${encodeURIComponent(student.id)}`,
                              ),
                            )
                        : undefined
                    }
                    className={`w-full rounded-lg border border-border-default bg-bg-surface px-3 py-2 text-left text-sm ${canOpenStudentDetails ? "transition hover:bg-bg-secondary" : ""}`}
                  >
                    <span className="font-medium text-text-primary">{student.fullName}</span>
                    <span className="ml-2 rounded-full bg-error/15 px-2 py-0.5 text-[11px] font-medium text-error">
                      Đã nghỉ
                    </span>
                  </button>
                ))}
              </div>
              <div className="hidden flex-wrap gap-2 md:flex">
                {inactiveClassStudents.map((student) => (
                  <button
                    key={`inactive-chip-${student.id}`}
                    type="button"
                    onClick={
                      canOpenStudentDetails
                        ? () =>
                            push(
                              buildAdminLikePath(
                                routeBase,
                                `students/${encodeURIComponent(student.id)}`,
                              ),
                            )
                        : undefined
                    }
                    className={`inline-flex items-center rounded-full border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary ${canOpenStudentDetails ? "transition hover:bg-bg-secondary" : ""}`}
                  >
                    {student.fullName}
                  </button>
                ))}
              </div>
            </>
          }
        >
          <div className="overflow-x-auto">
            {/* Mobile: danh sách học sinh dạng thẻ */}
            <div className="space-y-2 md:hidden">
              {activeClassStudents.length === 0 ? (
                <p className="py-3 text-center text-xs text-text-muted">
                  Lớp chưa có học sinh đang học.
                </p>
              ) : (
                activeClassStudents.map((student) => {
                  const studentStatus = student.status ?? "active";
                  const isActive = studentStatus === "active";
                  const statusLabel = isActive ? "Đang học" : "Ngưng học";
                  const packageSummary = getStudentPackageSummary(
                    student,
                  );

                  return (
                    <article
                      key={`mobile-${student.id}`}
                      role={canOpenStudentDetails ? "button" : undefined}
                      tabIndex={canOpenStudentDetails ? 0 : undefined}
                      onClick={
                        canOpenStudentDetails
                          ? () =>
                              push(
                                buildAdminLikePath(
                                  routeBase,
                                  `students/${encodeURIComponent(student.id)}`,
                                ),
                              )
                          : undefined
                      }
                      onKeyDown={
                        canOpenStudentDetails
                          ? (event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                push(
                                  buildAdminLikePath(
                                    routeBase,
                                    `students/${encodeURIComponent(student.id)}`,
                                  ),
                                );
                              }
                            }
                          : undefined
                      }
                      className={`rounded-lg border border-border-default bg-bg-surface p-2.5 shadow-sm transition-colors ${canOpenStudentDetails ? "cursor-pointer hover:bg-bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-text-primary">
                            {student.fullName}
                          </p>
                          <ClassStudentCaretakerCell
                            caretaker={student.customerCareStaff}
                            href={resolveCaretakerHref(student)}
                            layout="mobile"
                          />
                          {showStudentTuitionColumn && packageSummary ? (
                            <p className="mt-1 text-xs font-medium text-primary">
                              {packageSummary}
                            </p>
                          ) : null}
                          {showStudentBalanceColumn ? (
                            <p className="mt-1 text-xs">
                              <ClassStudentWalletBalance
                                balance={student.accountBalance}
                              />
                            </p>
                          ) : null}
                          {showStudentActionColumn ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {canManageStudentTuition ? (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelectedTuitionStudent(student);
                                  }}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border-default bg-bg-surface px-2.5 py-1 text-xs font-medium text-text-primary transition-colors hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                                >
                                  <PencilSquareIcon className="size-3.5" aria-hidden />
                                  Điều chỉnh gói
                                </button>
                              ) : null}
                              {canManageClassStudents ? (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setStopLearningTarget(student);
                                  }}
                                  disabled={stopLearningPendingStudentId !== null}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-error/30 bg-error/5 px-2.5 py-1 text-xs font-medium text-error transition-colors hover:bg-error/10 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                                >
                                  <UserMinusIcon className="size-3.5" aria-hidden />
                                  {stopLearningPendingStudentId === student.id
                                    ? "Đang lưu…"
                                    : "Nghỉ học"}
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${isActive
                              ? "bg-success/15 text-success"
                              : "bg-error/15 text-error"
                            }`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {/* Desktop / tablet: bảng học sinh */}
            <table className="hidden w-full min-w-[520px] border-collapse text-left text-sm md:table">
              <caption className="sr-only">Danh sách học sinh trong lớp</caption>
              <thead>
                <tr className="border-b border-border-default bg-bg-secondary">
                  <th scope="col" className="px-3 py-2 text-xs font-medium text-text-primary">
                    Họ tên
                  </th>
                  <th scope="col" className="px-3 py-2 text-xs font-medium text-text-primary">
                    Người chăm sóc
                  </th>
                  {showStudentTuitionColumn ? (
                    <th scope="col" className="px-3 py-2 text-xs font-medium text-text-primary">
                      Gói học phí
                    </th>
                  ) : null}
                  {showStudentBalanceColumn ? (
                    <th scope="col" className="px-3 py-2 text-xs font-medium text-text-primary">
                      Số dư
                    </th>
                  ) : null}
                  <th scope="col" className="px-3 py-2 text-xs font-medium text-text-primary">
                    Trạng thái
                  </th>
                  {showStudentActionColumn ? (
                    <th scope="col" className="px-3 py-2 text-right text-xs font-medium text-text-primary">
                      Thao tác
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {activeClassStudents.length === 0 ? (
                  <tr className="border-b border-border-default bg-bg-surface">
                    <td
                      className="px-3 py-4 text-center text-xs text-text-muted"
                      colSpan={
                        3 +
                        (showStudentTuitionColumn ? 1 : 0) +
                        (showStudentBalanceColumn ? 1 : 0) +
                        (showStudentActionColumn ? 1 : 0)
                      }
                    >
                      Lớp chưa có học sinh đang học.
                    </td>
                  </tr>
                ) : (
                  activeClassStudents.map((student) => {
                    const studentStatus = student.status ?? "active";
                    const isActive = studentStatus === "active";
                    const statusLabel = isActive ? "Đang học" : "Ngưng học";
                    const packageSummary = getStudentPackageSummary(
                      student,
                    );

                    return (
                      <tr
                        key={`desktop-${student.id}`}
                        role={canOpenStudentDetails ? "button" : undefined}
                        tabIndex={canOpenStudentDetails ? 0 : undefined}
                        onClick={
                          canOpenStudentDetails
                            ? () =>
                                push(
                                  buildAdminLikePath(
                                    routeBase,
                                    `students/${encodeURIComponent(student.id)}`,
                                  ),
                                )
                            : undefined
                        }
                        onKeyDown={
                          canOpenStudentDetails
                            ? (event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  push(
                                    buildAdminLikePath(
                                      routeBase,
                                      `students/${encodeURIComponent(student.id)}`,
                                    ),
                                  );
                                }
                              }
                            : undefined
                        }
                        className={`border-b border-border-default bg-bg-surface transition-colors duration-200 ${canOpenStudentDetails ? "cursor-pointer hover:bg-bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus" : ""}`}
                      >
                        <td className="px-3 py-2 text-text-primary">{student.fullName}</td>
                        <td className="px-3 py-2">
                          <ClassStudentCaretakerCell
                            caretaker={student.customerCareStaff}
                            href={resolveCaretakerHref(student)}
                          />
                        </td>
                        {showStudentTuitionColumn ? (
                          <td className="px-3 py-2 text-text-secondary">
                            {packageSummary ? (
                              <span className="font-medium text-primary">{packageSummary}</span>
                            ) : (
                              "—"
                            )}
                          </td>
                        ) : null}
                        {showStudentBalanceColumn ? (
                          <td className="px-3 py-2 text-sm">
                            <ClassStudentWalletBalance
                              balance={student.accountBalance}
                            />
                          </td>
                        ) : null}
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${isActive
                                ? "bg-success/15 text-success"
                                : "bg-error/15 text-error"
                              }`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                        {showStudentActionColumn ? (
                          <td className="px-3 py-2">
                            <div className="flex justify-end gap-1.5">
                              {canManageStudentTuition ? (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelectedTuitionStudent(student);
                                  }}
                                  className="inline-flex size-8 items-center justify-center rounded-md border border-border-default bg-bg-surface text-text-primary transition-colors hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                                  aria-label={`Điều chỉnh gói học phí của ${student.fullName}`}
                                  title="Điều chỉnh gói học phí"
                                >
                                  <PencilSquareIcon className="size-3.5" aria-hidden />
                                </button>
                              ) : null}
                              {canManageClassStudents ? (
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setStopLearningTarget(student);
                                  }}
                                  disabled={stopLearningPendingStudentId !== null}
                                  className="inline-flex size-8 items-center justify-center rounded-md border border-error/30 bg-error/5 text-error transition-colors hover:bg-error/10 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                                  aria-label={`Chuyển ${student.fullName} sang nghỉ học lớp này`}
                                  title="Nghỉ học"
                                >
                                  <UserMinusIcon className="size-3.5" aria-hidden />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </ClassRosterCard>

        <ClassUniojLinkCard classDetail={classDetail} canEdit={canEditClassInfo} />

        <MakeupScheduleCard
          classId={id}
          teachers={popupTeachers}
          defaultTeacherId={currentClassTeacherId}
          teacherMode="select"
          canCreate={canCreateMakeupSchedule}
          canEdit={canManageMakeupSchedule}
          canViewEventDetails={usesStaffOpsClassOperations}
          canDelete={canManageMakeupSchedule}
          canResync={canManageMakeupSchedule}
          showPastEvents
          disabledCreateMessage={makeupScheduleDisabledMessage}
          month={selectedMonth}
          missedTeachingAlerts={missedTeachingAlerts}
          queryKeyPrefix={classDetailQueryKey}
          listFn={classApi.getClassMakeupEvents}
          createFn={classApi.createClassMakeupEvent}
          updateFn={classApi.updateClassMakeupEvent}
          deleteFn={classApi.deleteClassMakeupEvent}
          resyncFn={classApi.resyncClassMakeupGoogleCalendar}
          saveExplanationFn={sessionApi.createMissedTeachingExplanation}
          updateExplanationFn={sessionApi.updateMissedTeachingExplanation}
          onChanged={handleMakeupScheduleChanged}
        />

        {canViewClassSurveysAndAlerts ? (
          <MissedTeachingAlertsCard
            alerts={missedTeachingAlerts}
            canCreateMakeup={canCreateMakeupSchedule}
            createMakeupFn={classApi.createClassMakeupEvent}
            saveExplanationFn={
              usesStaffOpsClassOperations
                ? staffOpsApi.createMissedTeachingExplanation
                : sessionApi.createMissedTeachingExplanation
            }
            updateExplanationFn={
              usesStaffOpsClassOperations
                ? staffOpsApi.updateMissedTeachingExplanation
                : sessionApi.updateMissedTeachingExplanation
            }
            onChanged={handleMakeupScheduleChanged}
          />
        ) : null}

        {/* Row 3: Timeline lớp */}
        {canViewSessionHistory ? (
          <ClassCard title="Lịch sử & Nội dung" className="w-full">
            <div className="mb-3 flex flex-col gap-3">
              <ClassTabList
                tabs={CLASS_DETAIL_TABS}
                labels={CLASS_DETAIL_TAB_LABELS}
                activeTab={activeTab}
                onSelect={selectTab}
                idPrefix="admin-class-detail-tab"
                panelId="admin-class-detail-tabpanel"
                ariaLabel="Buổi học hoặc chuyên đề"
              />

              {isSessionsTab ? (
                <div className="flex flex-col gap-1.5 rounded-lg border border-border-default bg-bg-secondary/55 px-2.5 py-1.5 sm:flex-row sm:items-center sm:justify-between">
                  <MonthNav
                    value={selectedMonth}
                    onChange={setSelectedMonth}
                    monthPopupOpen={monthPopupOpen}
                    setMonthPopupOpen={setMonthPopupOpen}
                    countLabel={`Tổng: ${sessionsInMonth.length + surveysInMonth.length}`}
                    actionButton={
                      canCreateSession || canManageSurveys ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {canCreateSession ? (
                            <button
                              type="button"
                              onClick={handleOpenAddSessionPopup}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-text-inverse shadow-sm transition-colors hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                            >
                              <PlusIcon className="size-3.5 shrink-0" aria-hidden />
                              <span>Tạo buổi học</span>
                            </button>
                          ) : null}
                          {canManageSurveys ? (
                            <button
                              type="button"
                              onClick={() => setAddSurveyPopupOpen(true)}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary shadow-sm transition-colors hover:bg-bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                            >
                              <PlusIcon className="size-3.5 shrink-0" aria-hidden />
                              <span>Tạo khảo sát</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null
                    }
                  />
                </div>
              ) : null}
            </div>

            <section
              id="admin-class-detail-tabpanel"
              role="tabpanel"
              aria-labelledby={`admin-class-detail-tab-${activeTab}`}
              className="min-w-0"
            >
              {isSessionsTab ? (
                <>
                  {(isAdmin || isSaleCsHead) && (
                    <ClassSessionStatisticsButton classDetail={classDetail} scope="admin" />
                  )}
                  <QueryRefreshStrip
                    active={
                      (isSessionsFetching || isSurveysFetching) &&
                      !(isSessionsLoading || isSurveysLoading)
                    }
                    label="Đang tải lại dữ liệu…"
                    className="mb-3"
                  />
                  <ClassSurveyDeadlineExtensionsSection
                    classId={classDetail.id}
                    className={classDetail.name}
                    openSurveys={availableSurveys}
                    canRequest={false}
                  />
                  <ClassSurveyPanel
                    className={classDetail.name}
                    surveys={surveysInMonth}
                    availableSurveys={availableSurveys}
                    availableSurveysStatus={availableSurveysStatus}
                    teachers={popupTeachers}
                    students={activeSurveyStudents}
                    error={isSurveysError}
                    canManage={canManageSurveys}
                    canViewDetails={usesStaffOpsClassOperations}
                    createOpen={addSurveyPopupOpen}
                    onCreateOpenChange={setAddSurveyPopupOpen}
                    defaultTeacherId={currentClassTeacherId}
                    onCreate={handleCreateSurvey}
                    onUpdate={handleUpdateSurvey}
                    onDelete={handleDeleteSurvey}
                    renderList={(surveyRows) =>
                      isSessionsLoading || isSurveysLoading ? (
                        <SessionHistoryTableSkeleton
                          rows={5}
                          entityMode="none"
                          variant="classDetail"
                          showBulkSelectionColumn
                          showActionsColumn
                        />
                      ) : (
                        <div
                          className={cn(
                            "transition-opacity",
                            (isSessionsFetching || isSurveysFetching) && "opacity-70",
                          )}
                        >
                          <SessionHistoryTable
                            sessions={sessionsInMonth}
                            extraRows={surveyRows}
                            entityMode="teacher"
                            hideTeacherDisplay
                            variant="classDetail"
                            emptyText="Không có buổi học hay khảo sát trong tháng này."
                            editorLayout="wide"
                            enableBulkPaymentStatusEdit={canEditSessionPaymentStatus}
                            allowTeacherSelection={canEditSessions}
                            allowTrialTeachingToggle={canToggleTrialTeaching}
                            canToggleTrialForSession={canToggleTrialForSession}
                            allowFinancialEdits={canEditSessions}
                            skipRequiredReviewValidation={canSkipRequiredSessionReview}
                            allowAllowanceEdit={
                              canEditSessions || usesStaffOpsClassOperations
                            }
                            trainingHeadEdit={usesStaffOpsClassOperations}
                            updateSessionFn={
                              usesStaffOpsClassOperations
                                ? updateSessionAsTrainingHead
                                : undefined
                            }
                            allowAttendanceTuitionEdits={canEditSessions}
                            allowPaymentStatusEdit={canEditSessionPaymentStatus}
                            readOnlySessionDetails={!canEditSessions && !canEditSessionPaymentStatus}
                            allowDeleteSession={
                              (canEditSessions && !isAccountant) ||
                              canDeleteSessionsAsHeadRole
                            }
                            canDeleteSessionItem={
                              canDeleteSessionsAsHeadRole
                                ? canHeadDeleteSession
                                : undefined
                            }
                            onSessionUpdated={handleSessionUpdated}
                            teachers={popupTeachers}
                            getClassStudents={getClassStudents}
                            sessionTuitionTotal={totalSessionTuition}
                            // Trưởng ban ở lớp không quản lý: backend bỏ trợ cấp
                            // Quản lý lớp từng buổi.
                            showTrainingManagerAllowance={
                              showTeacherCompensation && !usesStaffOpsClassOperations
                            }
                          />
                        </div>
                      )
                    }
                  />
                  {isSessionsError ? (
                    <p className="mt-3 text-sm text-error" role="alert">
                      Không tải được lịch sử buổi học.
                    </p>
                  ) : null}
                </>
              ) : (
                <ClassModulesTab
                  classId={id}
                  canManageContent={canCreateSession}
                  practiceActionsBasePath={`${routeBase}/classes/${id}`}
                />
              )}
            </section>
          </ClassCard>
        ) : null}
      </div>
    </div>
  );
}
