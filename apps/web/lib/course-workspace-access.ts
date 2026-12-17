import { resolveAdminShellAccess } from "@/lib/admin-shell-access";
import type { UserInfoDto } from "@/dtos/Auth.dto";
import type { FullProfileDto } from "@/dtos/profile.dto";
import {
  COURSE_WORKSPACE_TAB_IDS,
  isCourseWorkspaceTabId,
  type CourseWorkspaceRouteBase,
  type CourseWorkspaceTabId,
} from "@/dtos/course-workspace.dto";

export type CourseWorkspaceCapabilities = {
  routeBase: CourseWorkspaceRouteBase;
  listHref: string;
  detailHref: (courseId: string) => string;
  canEnterWorkspace: boolean;
  canViewAllCourses: boolean;
  canMutateCourses: boolean;
  /** Bật/tắt "Bán một lần" của khoá: chỉ admin/trợ lí (BE chặn trưởng ban Chuyên môn). */
  canChangeCourseSaleMode: boolean;
  /** Bật/tắt "Liên kết OJ" của khoá (instance IT): chỉ admin/trợ lí (BE chặn trưởng ban Chuyên môn). */
  canChangeCourseUniojLink: boolean;
  /** Instance IT: sửa Liên kết Moodle của khoá — chỉ Admin. */
  canChangeCourseMoodleLink: boolean;
  canViewContentTab: boolean;
  canMutateContent: boolean;
  canViewQuestionTab: boolean;
  canMutateQuestions: boolean;
  canViewSettingsTab: boolean;
  canMutateDifficultyLevels: boolean;
  canViewLessonPlanTeam: boolean;
  canMutateLessonPlanTeam: boolean;
  visibleTabIds: CourseWorkspaceTabId[];
};

export type CourseWorkspaceTabResolve =
  | { status: "missing"; tab: CourseWorkspaceTabId | null }
  | { status: "ok"; tab: CourseWorkspaceTabId }
  | { status: "unknown"; tab: null }
  | { status: "forbidden"; tab: null };

function andShell(flag: boolean, allowedOnThisShell: boolean): boolean {
  return flag && allowedOnThisShell;
}

export function resolveCourseWorkspaceCapabilities(
  profile: FullProfileDto | UserInfoDto | null | undefined,
  routeBase: CourseWorkspaceRouteBase,
): CourseWorkspaceCapabilities {
  const access = resolveAdminShellAccess(profile);
  // #267: khoá học / ngân hàng câu hỏi chỉ Admin; Trợ lí không còn vào.
  const isFullAdmin = access.isAdmin;
  const isLessonPlanHead = access.isLessonPlanHead;
  const isLessonPlanMember = access.staffRoles.includes("lesson_plan");

  const profileCanEnter =
    isFullAdmin || isLessonPlanHead || isLessonPlanMember;
  // Trưởng ban Chuyên môn mutate được khoá, nhưng chỉ khoá có `canAccessContent` (được gán).
  const profileCanMutateCourses = isFullAdmin || isLessonPlanHead;
  // Mọi người thấy mọi khoá; cờ này = được vào nội dung mọi khoá (chỉ admin).
  const profileCanViewAllCourses = isFullAdmin;
  const profileCanUseAcademicTabs =
    isFullAdmin || isLessonPlanHead || isLessonPlanMember;
  const profileCanMutateTeam = isFullAdmin || isLessonPlanHead;

  // `/admin` is admin only. `/staff` never turns a false profile flag true.
  const allowedOnThisShell =
    routeBase === "/admin" ? isFullAdmin : profileCanEnter;

  const canEnterWorkspace = andShell(profileCanEnter, allowedOnThisShell);
  const canViewContentTab = andShell(
    profileCanUseAcademicTabs,
    allowedOnThisShell,
  );
  const canViewQuestionTab = andShell(
    profileCanUseAcademicTabs,
    allowedOnThisShell,
  );
  const canViewSettingsTab = canViewQuestionTab;

  const visibleTabIds = COURSE_WORKSPACE_TAB_IDS.filter((tabId) => {
    if (tabId === "noi-dung") return canViewContentTab;
    if (tabId === "cau-hoi") return canViewQuestionTab;
    return canViewSettingsTab;
  });

  return {
    routeBase,
    listHref: `${routeBase}/courses`,
    detailHref: (courseId: string) => `${routeBase}/courses/${courseId}`,
    canEnterWorkspace,
    canViewAllCourses: andShell(profileCanViewAllCourses, allowedOnThisShell),
    canMutateCourses: andShell(profileCanMutateCourses, allowedOnThisShell),
    canChangeCourseSaleMode: andShell(isFullAdmin, allowedOnThisShell),
    canChangeCourseUniojLink: andShell(isFullAdmin, allowedOnThisShell),
    canChangeCourseMoodleLink: andShell(isFullAdmin, allowedOnThisShell),
    canViewContentTab,
    canMutateContent: canViewContentTab,
    canViewQuestionTab,
    canMutateQuestions: canViewQuestionTab,
    canViewSettingsTab,
    canMutateDifficultyLevels: canViewSettingsTab,
    canViewLessonPlanTeam: canViewSettingsTab,
    canMutateLessonPlanTeam: andShell(profileCanMutateTeam, allowedOnThisShell),
    visibleTabIds,
  };
}

export function resolveCourseWorkspaceTab(
  tabParam: string | null,
  visibleTabIds: CourseWorkspaceTabId[],
): CourseWorkspaceTabResolve {
  if (!tabParam) {
    return { status: "missing", tab: visibleTabIds[0] ?? null };
  }
  if (!isCourseWorkspaceTabId(tabParam)) {
    return { status: "unknown", tab: null };
  }
  if (!visibleTabIds.includes(tabParam)) {
    return { status: "forbidden", tab: null };
  }
  return { status: "ok", tab: tabParam };
}
