
import { StaffInfoDto, StaffStatus } from "./staff.dto";

export type ClassStatus = "running" | "ended";

export type ClassPricingMode = "per_session" | "per_block" | "one_time";

/**
 * Liên kết OJ của lớp (instance IT, quy trình 07/12):
 * - `role`: lớp basic/adv/1-1 — học sinh chính thức có role unistudent, không vào lớp OJ nào.
 * - `organization`: lớp PRE-HSG / PRE-VOI / Combo PRE — không role, thêm vào lớp OJ theo link.
 * Không liên kết OJ (THPTQG) đặt ở cấp khoá: `Course.uniojLinked = false`.
 */
export type ClassUniojLinkMode = "role" | "organization";

export const CLASS_UNIOJ_LINK_MODE_LABELS: Record<ClassUniojLinkMode, string> = {
    role: "Role unistudent (basic / adv / 1-1)",
    organization: "Lớp trên OJ (PRE-HSG / PRE-VOI / Combo PRE)",
};

export const CLASS_UNIOJ_LINK_MODE_OPTIONS: Array<{
    value: ClassUniojLinkMode;
    label: string;
}> = (["role", "organization"] as const).map((value) => ({
    value,
    label: CLASS_UNIOJ_LINK_MODE_LABELS[value],
}));

/** Tối đa số lớp OJ cho một lớp LMS (cùng `UNIOJ_MAX_ORGANIZATIONS_PER_CLASS` ở backend). */
export const UNIOJ_MAX_ORGANIZATIONS_PER_CLASS = 10;

/** Payload for PATCH /class/:id/unioj-link. */
export interface UpdateClassUniojLinkPayload {
    mode: ClassUniojLinkMode;
    /**
     * `mode = organization`: ≥ 1 link (Combo PRE = nhiều lớp OJ), dạng
     * https://oj.uniedu.vn/organization/<số>-<tên>. Mode khác: gửi null/[].
     */
    organization_urls?: string[] | null;
}

export interface UpdateClassUniojLinkResponse {
    id: string;
    uniojLinkMode: ClassUniojLinkMode;
    uniojOrganizationUrls: string[];
}

/** Khoá học — chương trình học độc lập có nội dung học thuật riêng. */
export interface Course {
    id: string;
    name: string;
    /** Số ngày thời hạn mặc định. null/undefined = vô hạn. */
    defaultDurationDays?: number | null;
    sortOrder: number;
    isActive: boolean;
    /** Khoá bán một lần: mọi lớp của khoá trừ cả gói ở buổi học đầu. */
    isOneTime: boolean;
    /**
     * Ghi hình buổi học: bật thì link YouTube recording của buổi được gửi worker lưu
     * Video bảo vệ (R2) và học sinh xem được. Tắt thì link chỉ lưu ở buổi.
     */
    recordSessions: boolean;
    /**
     * Instance IT — Liên kết OJ của khoá (mặc định true). false (vd THPTQG): mọi lớp của
     * khoá không gán role unistudent, không thêm vào lớp OJ.
     */
    uniojLinked?: boolean;
    /**
     * Instance IT — Liên kết Moodle của khoá: link khoá Moodle THPTQG (`…/course/view.php?id=N`).
     * Mọi lớp của khoá dùng chung. Rỗng = không cấp quyền Moodle nào.
     */
    moodleCourseUrls?: string[];
    createdAt?: string;
    updatedAt?: string;
    /**
     * GET /courses: người gọi có được vào nội dung khoá không. Mọi người thấy mọi khoá;
     * đội chuyên môn chỉ vào được khoá được gán, role ngoài workspace luôn `false`.
     */
    canAccessContent?: boolean;
    /** Present when returned from GET /courses (list). */
    _count?: {
        classes: number;
        lessonPlanMembers: number;
        difficultyLevels: number;
    };
}

/** Mức độ khó do Khoá học tự định nghĩa. */
export interface CourseDifficultyLevel {
    id: string;
    courseId: string;
    name: string;
    sortOrder: number;
    isActive: boolean;
    createdAt?: string;
    updatedAt?: string;
}

export interface CreateCourseDifficultyLevelPayload {
    name: string;
    sort_order?: number;
}

export interface UpdateCourseDifficultyLevelPayload {
    name?: string;
    sort_order?: number;
    is_active?: boolean;
}

/** Nhân sự thuộc đội giáo án của một Khoá học. */
export interface CourseLessonPlanMember {
    id: string;
    courseId: string;
    staff: {
        id: string;
        fullName: string;
        roles: string[];
        status: string;
    };
}

/** Candidate nhân sự lesson_plan/lesson_plan_head để gán vào đội giáo án. */
export interface LessonPlanStaffOption {
    id: string;
    fullName: string;
    roles: string[];
}

/** Chi tiết khoá học (GET /courses/:id). */
export interface CourseDetail extends Course {
    difficultyLevels?: CourseDifficultyLevel[];
    lessonPlanMembers?: CourseLessonPlanMember[];
}

export interface CreateCoursePayload {
    name: string;
    default_duration_days?: number | null;
    sort_order?: number;
    is_one_time?: boolean;
    record_sessions?: boolean;
    /** Liên kết OJ của khoá (IT). Chỉ admin/trợ lí đổi được. */
    unioj_linked?: boolean;
}

export interface UpdateCoursePayload {
    name?: string;
    default_duration_days?: number | null;
    sort_order?: number;
    is_active?: boolean;
    is_one_time?: boolean;
    record_sessions?: boolean;
    /** Liên kết OJ của khoá (IT). Chỉ admin/trợ lí đổi được. */
    unioj_linked?: boolean;
    /**
     * Liên kết Moodle của khoá (IT, tối đa 20 link). Chỉ Admin; công tắc Moodle tắt → 400.
     * Gửi danh sách đầy đủ (thay thế), `[]` = bỏ hết.
     */
    moodle_course_urls?: string[];
}

export interface AssignCourseLessonPlanMembersPayload {
    staff_ids: string[];
}

export interface ClassScheduleItem {
    id?: string;
    dayOfWeek: number;
    from: string;
    to: string;
    teacherId?: string;
    googleCalendarEventId?: string | null;
    meetLink?: string | null;
    createdAt?: string | null;
    deletedAt?: string | null;
    /** Ngày slot có hiệu lực (YYYY-MM-DD). Dùng để backdate khi sửa lịch trễ so với ngày đổi thực tế. */
    effectiveFrom?: string | null;
}

export interface ClassListItem {
    id: string;
    name: string;
    courseId: string;
    course?: Course;
    status: ClassStatus;
    studentCount?: number;
    maxStudents: number;
    noAttendance: boolean;
    allowancePerSessionPerStudent: number;
    /** Expand: per 30-minute block; payroll still uses per-session fields. */
    allowancePerBlockPerStudent?: number | null;
    maxAllowancePerSession?: number | null;
    maxAllowancePerBlock?: number | null;
    scaleAmount?: number | null;
    schedule?: ClassScheduleItem[];
    studentTuitionPerSession?: number | null;
    studentTuitionPerBlock?: number | null;
    pricingMode?: ClassPricingMode;
    tuitionPackageTotal?: number | null;
    tuitionPackageSession?: number | null;
    teachers?: ClassTeacher[];
    createdAt: string;
    updatedAt: string;
}

export interface ClassListMeta {
    total: number;
    page: number;
    limit: number;
}

export interface ClassListResponse {
    data: ClassListItem[];
    meta: ClassListMeta;
}

export interface ClassTeacher {
    id: string;
    fullName: string;
    status?: StaffStatus;
    assignmentStatus?: "active" | "inactive" | string | null;
    /** Custom allowance for this teacher in this class (VNĐ). From class_teachers.custom_allowance. */
    customAllowance?: number | null;
    /** Scale riêng (VNĐ phẳng / buổi). Null = theo scale lớp; 0 = không có scale. From class_teachers.custom_scale_amount. */
    customScaleAmount?: number | null;
    /** Operating deduction rate for this teacher in this class in percent. */
    operatingDeductionRatePercent?: number | null;
}

export interface ClassTrainingManagerRef {
    id: string;
    fullName: string;
}

export type ClassStudentStatus = "active" | "inactive" | string;

/** CSKH đang gán qua customer_care_service — chỉ id + họ tên trên response lớp. */
export interface ClassStudentCaretaker {
    id: string;
    fullName: string;
}

export interface ClassStudent {
    id: string;
    fullName: string;
    status?: ClassStudentStatus;
    /** Present when viewer may see wallet balance; omitted when redacted. */
    accountBalance?: number | null;
    /** Người chăm sóc (CSKH) đang gán; null/undefined khi chưa gán. */
    customerCareStaff?: ClassStudentCaretaker | null;
    customTuitionPerSession?: number | null;
    customTuitionPerBlock?: number | null;
    customTuitionPackageTotal?: number | null;
    customTuitionPackageSession?: number | null;
    effectiveTuitionPerSession?: number | null;
    effectiveTuitionPackageTotal?: number | null;
    effectiveTuitionPackageSession?: number | null;
    tuitionPackageSource?: "custom" | "class" | "unset";
    totalAttendedSession?: number | null;
}

export interface ClassEndEligibility {
    canEnd: boolean;
    sessionCount: number;
    /** Buổi chưa thanh toán trợ cấp gia sư — chỉ để cảnh báo, không chặn kết thúc lớp. */
    unpaidSessionCount: number;
}

export interface ClassDetail extends ClassListItem {
    teachers?: ClassTeacher[];
    students?: ClassStudent[];
    sessionTuitionTotal?: number | null;
    endClassEligibility?: ClassEndEligibility;
    trainingManagerStaffId?: string | null;
    trainingManagerRatePercent?: number | null;
    trainingManager?: ClassTrainingManagerRef | null;
    /** Instance IT: cách lớp liên kết UNIOJ (mặc định `role`). */
    uniojLinkMode?: ClassUniojLinkMode;
    /** Các link lớp OJ khi `uniojLinkMode = organization` (Combo PRE = nhiều lớp). */
    uniojOrganizationUrls?: string[];
}

export interface CreateClassPayload {
    name: string;
    course_id?: string;
    status?: ClassStatus;
    max_students?: number;
    allowance_per_session_per_student?: number;
    max_allowance_per_session?: number | null;
    scale_amount?: number;
    schedule?: ClassScheduleItem[];
    student_tuition_per_session?: number;
    student_tuition_per_block?: number | null;
    pricing_mode?: ClassPricingMode;
    tuition_package_total?: number;
    tuition_package_session?: number;
    teacher_ids?: string[];
    /** Teachers with optional custom allowance. Takes precedence over teacher_ids when both sent. */
    teachers?: ClassTeacherPayload[];
    student_ids?: string[];
    /** #274: Quản lý lớp giao ngay khi tạo lớp (Admin / Trưởng ban Đào tạo). */
    training_manager_staff_id?: string;
    /** #276: % trợ cấp quản lý lớp (0–100) đặt khi tạo lớp — chỉ Admin. */
    training_manager_rate_percent?: number;
}

export interface UpdateClassPayload {
    id: string;
    name?: string;
    course_id?: string;
    status?: ClassStatus;
    max_students?: number;
    allowance_per_session_per_student?: number;
    max_allowance_per_session?: number | null;
    scale_amount?: number;
    schedule?: ClassScheduleItem[];
    student_tuition_per_session?: number;
    student_tuition_per_block?: number | null;
    tuition_package_total?: number;
    tuition_package_session?: number;
    teacher_ids?: string[];
    teachers?: ClassTeacherPayload[];
    student_ids?: string[];
}

/** Payload for PATCH /class/:id/basic-info */
export interface UpdateClassBasicInfoPayload {
    name?: string;
    course_id?: string;
    status?: ClassStatus;
    max_students?: number;
    no_attendance?: boolean;
    allowance_per_session_per_student?: number;
    max_allowance_per_session?: number | null;
    scale_amount?: number;
}

/**
 * Payload for PATCH /class/:id/tuition — **Học phí lớp** (#272).
 * Admin và Trưởng phòng Sale & CSKH sửa; Thông tin lớp không còn nhận học phí.
 */
export interface UpdateClassTuitionPayload {
    student_tuition_per_session?: number;
    student_tuition_per_block?: number | null;
    tuition_package_total?: number;
    tuition_package_session?: number;
}

export interface UpdateClassPricingModePayload {
    pricing_mode: ClassPricingMode;
}

/** Payload for PATCH /class/:id/teachers */
export interface UpdateClassTeachersPayload {
    teachers: ClassTeacherPayload[];
}

export interface UpdateClassTeacherCompensationPayload {
    teachers: Array<{
        teacher_id: string;
        custom_allowance?: number | null;
        /** Bỏ qua = giữ nguyên; null = theo scale lớp; số ≥ 0 = scale riêng. */
        custom_scale_amount?: number | null;
        operating_deduction_rate_percent?: number;
    }>;
}

export interface ClassStatusActionPayload {
    reason?: string;
}

/** Response `POST /class/:id/end` và `.../stop-teaching`. */
export interface ClassStatusActionResponse extends ClassDetail {
    /** Lỗi dọn Google Calendar sau khi DB đã lưu — thao tác vẫn thành công. */
    calendarSyncWarnings?: string[];
}

export interface ClassTeacherPayload {
    teacher_id: string;
    custom_allowance?: number | null;
    /** Bỏ qua = giữ nguyên (gán mới = null); null = theo scale lớp; số ≥ 0 = scale riêng. */
    custom_scale_amount?: number | null;
    operating_deduction_rate_percent?: number;
}

/** Payload for PATCH /class/:id/schedule */
export interface UpdateClassSchedulePayload {
    schedule: ClassScheduleItem[];
    /** Id các slot cần xoá tường minh (soft-delete). Slot active vắng mặt trong `schedule` mà không có ở đây sẽ được giữ nguyên. */
    removedEntryIds?: string[];
    /** `updatedAt` của lớp lúc client tải dữ liệu — dùng để bật optimistic lock, tránh ghi đè thay đổi của người khác. */
    expectedUpdatedAt?: string;
}

/** Payload for PATCH /class/:id/students */
export interface UpdateClassStudentItemPayload {
    id: string;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_per_session?: number | null;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_package_total?: number | null;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_package_session?: number | null;
}

/** Payload for PATCH /class/:id/students */
export interface UpdateClassStudentsPayload {
    students: UpdateClassStudentItemPayload[];
}

/** Payload for PATCH /class/:id/student-tuition */
export interface UpdateClassStudentTuitionPayload {
    student_id: string;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_per_session?: number | null;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_package_total?: number | null;
    /** null = kế thừa lớp; 0 = miễn phí. */
    custom_tuition_package_session?: number | null;
}

export interface ClassListItemDto {
    id: string;
    name: string;
    status: ClassStatus;
    courseId: string;
    course?: Course;
    studentCount?: number;
    maxStudents?: number;
    createdAt: Date;
    updatedAt: Date;
    teachers: StaffInfoDto[];
}

/** Ảnh bìa lớp (`GET/POST/DELETE /class/:id/cover-image`). `canManage` do backend quyết định. */
export interface ClassCoverImage {
  coverImageUrl: string | null;
  canManage: boolean;
}
