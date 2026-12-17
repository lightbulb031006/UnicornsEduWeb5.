import type { StudentMoodleSync } from "./moodle-student-sync.dto";
import type { StaffStatus } from "./staff.dto";

export type StudentStatus = "active" | "inactive";
export type StudentGender = "male" | "female";

/**
 * Giai đoạn học (instance IT, quy trình 07/12) — quyết định quyền UNIOJ:
 * `test` vào lớp Test trên OJ, `trial` có role unistudent, `official` theo lớp đang học.
 * Nghỉ học vẫn là `status = inactive`.
 */
export type StudentLearningStage = "test" | "trial" | "official";

export const STUDENT_LEARNING_STAGE_LABELS: Record<StudentLearningStage, string> = {
  test: "Học sinh test",
  trial: "Học thử",
  official: "Học chính thức",
};

export const STUDENT_LEARNING_STAGE_OPTIONS: Array<{
  value: StudentLearningStage;
  label: string;
}> = (["test", "trial", "official"] as const).map((value) => ({
  value,
  label: STUDENT_LEARNING_STAGE_LABELS[value],
}));

/**
 * Trạng thái gộp hiển thị trên instance IT (13/12): Test → Thử → Chính thức → Nghỉ.
 * Chỉ là lớp giao diện — DB vẫn lưu `status` + `learning_stage`:
 * `inactive` ⇔ `status = inactive` (giữ nguyên giai đoạn đã lưu), còn lại ⇔ `status = active` + giai đoạn.
 */
export type StudentLifecycle = StudentLearningStage | "inactive";

export const STUDENT_LIFECYCLE_LABELS: Record<StudentLifecycle, string> = {
  test: "Học sinh test",
  trial: "Học thử",
  official: "Học chính thức",
  inactive: "Nghỉ học",
};

export const STUDENT_LIFECYCLE_OPTIONS: Array<{ value: StudentLifecycle; label: string }> = (
  ["test", "trial", "official", "inactive"] as const
).map((value) => ({ value, label: STUDENT_LIFECYCLE_LABELS[value] }));

export const STUDENT_CUSTOMER_SOURCES = [
  "tiktok",
  "fanpage_hoc_tin",
  "fanpage_luyen_tin",
  "acquaintance",
] as const;

export type StudentCustomerSource = (typeof STUDENT_CUSTOMER_SOURCES)[number];

export const STUDENT_CUSTOMER_SOURCE_LABELS: Record<StudentCustomerSource, string> = {
  tiktok: "Tiktok",
  fanpage_hoc_tin: "Fanpage Học Toán Cùng Chuyên Toán",
  fanpage_luyen_tin: "Fanpage Luyện Toán THPT",
  acquaintance: "Người quen",
};

export const STUDENT_DROP_OUT_REASON_MAX_LENGTH = 500;

export const STUDENT_CUSTOMER_SOURCE_OPTIONS = STUDENT_CUSTOMER_SOURCES.map((value) => ({
  value,
  label: STUDENT_CUSTOMER_SOURCE_LABELS[value],
}));
export type StudentWalletTransactionType =
  | "topup"
  | "loan"
  | "repayment"
  | "extend";

export interface StudentListMeta {
  total: number;
  page: number;
  limit: number;
}

export interface StudentClassItem {
  status?: "active" | "inactive" | null;
  class: {
    id: string;
    name: string;
    status?: "running" | "ended" | null;
  };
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

/** Item from GET /student list */
export interface StudentListItem {
  id: string;
  fullName: string;
  email?: string | null;
  parentEmail?: string | null;
  parentReceiptEmailEnabled?: boolean;
  accountBalance?: number | null;
  recentTopUpTotalLast21Days?: number;
  recentTopUpMeetsThreshold?: boolean;
  school?: string | null;
  province?: string | null;
  status?: StudentStatus;
  /** Instance IT: giai đoạn học (Học sinh test / Học thử / Học chính thức). */
  learningStage?: StudentLearningStage;
  gender?: StudentGender;
  createdAt?: string;
  updatedAt?: string;
  studentClasses?: StudentClassItem[];
}

export interface StudentListResponse {
  data: StudentListItem[];
  meta: StudentListMeta;
}

/** Detail from GET /student/:id */
export interface StudentDetail extends StudentListItem {
  userId?: string | null;
  /** Tên đăng nhập của tài khoản học sinh; `null` khi chưa có tài khoản. */
  accountHandle?: string | null;
  /** Instance IT: username tài khoản UNIOJ (cố định từ lúc tạo); `null` khi chưa có. */
  uniojUsername?: string | null;
  /** Instance IT: username Tài khoản Moodle THPTQG; `null` khi chưa có. */
  moodleUsername?: string | null;
  /** Instance IT: lệnh đồng bộ quyền Moodle mới nhất; `null` = chưa có lệnh. */
  moodleSync?: StudentMoodleSync | null;
  /** Cờ «Email đã xác thực» của tài khoản; `null` khi chưa có tài khoản. */
  emailVerified?: boolean | null;
  avatarUrl?: string | null;
  avatarPath?: string | null;
  birthYear?: number | null;
  parentName?: string | null;
  parentPhone?: string | null;
  goal?: string | null;
  dropOutDate?: string | null;
  /** Lý do nghỉ học; giữ lại khi học sinh học lại. */
  dropOutReason?: string | null;
  customerSource?: StudentCustomerSource;
  customerCare?: {
    staff: {
      id: string;
      fullName: string;
      roles: string[];
      status: StaffStatus;
    };
    profitPercent: number | null;
  } | null;
}

export interface StudentAssignableUser {
  id: string;
  email: string;
  accountHandle: string;
  province?: string | null;
  roleType: string;
  status: string;
  fullName?: string | null;
  hasStudentProfile: boolean;
  studentId?: string | null;
  hasStaffProfile: boolean;
  staffId?: string | null;
  isEligible: boolean;
  ineligibleReason?: string | null;
}

export interface StudentWalletTransaction {
  id: string;
  type: StudentWalletTransactionType;
  amount: number;
  note?: string | null;
  date?: string;
  createdAt: string;
}

export interface StudentExamScheduleItem {
  id: string;
  examDate: string;
  note?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StudentSelfClassItem = StudentClassItem;

/** Phản hồi POST /users/me/student-wallet-sepay-topup-order */
export interface StudentSePayTopUpOrderResponse {
  id?: string;
  status?: string;
  amount: number;
  amountRequested?: number;
  amountReceived?: number | null;
  transferNote: string;
  parentEmail?: string | null;
  orderCode: string;
  qrCode?: string | null;
  qrCodeUrl?: string | null;
  orderId?: string | null;
  vaNumber?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  accountHolderName?: string | null;
  expiredAt?: string | null;
}

export interface StudentSePayStaticQrResponse {
  studentId: string;
  classIds: string[];
  transferNote: string;
  qrCodeUrl: string;
  bankName?: string | null;
  accountNumber: string;
  accountHolderName?: string | null;
}

export type StudentWalletDirectTopUpRequestStatus =
  | "pending"
  | "approved"
  | "expired";

export interface CreateStudentWalletDirectTopUpRequestPayload {
  amount: number;
  reason: string;
}

export interface StudentWalletDirectTopUpRequestResponse {
  id: string;
  studentId: string;
  studentName: string;
  amount: number;
  reason: string;
  status: StudentWalletDirectTopUpRequestStatus;
  requestedByUserEmail?: string | null;
  requestedByRoleType?: string | null;
  expiresAt: string;
  createdAt: string;
  approvedAt?: string | null;
}

export type StudentWalletDirectTopUpRequestListStatus =
  | StudentWalletDirectTopUpRequestStatus
  | "all";

export interface StudentWalletDirectTopUpRequestListResponse {
  data: StudentWalletDirectTopUpRequestResponse[];
  meta: {
    total: number;
    page: number;
    limit: number;
  };
}

export interface StudentWalletDirectTopUpApprovalResult {
  message: string;
  status: StudentWalletDirectTopUpRequestStatus;
  balanceAfter?: number | null;
}

export interface StudentSelfDetail {
  id: string;
  fullName: string;
  email?: string | null;
  parentEmail?: string | null;
  parentReceiptEmailEnabled?: boolean;
  accountBalance?: number | null;
  school?: string | null;
  province?: string | null;
  status?: StudentStatus;
  gender?: StudentGender;
  createdAt?: string;
  updatedAt?: string;
  birthYear?: number | null;
  parentName?: string | null;
  parentPhone?: string | null;
  goal?: string | null;
  studentClasses?: StudentSelfClassItem[];
}

export interface UpdateStudentPayload {
  full_name?: string;
  email?: string;
  parent_email?: string;
  parent_receipt_email_enabled?: boolean;
  school?: string;
  province?: string;
  birth_year?: number;
  parent_name?: string;
  parent_phone?: string;
  status?: StudentStatus;
  gender?: StudentGender;
  goal?: string;
  drop_out_date?: string;
  drop_out_reason?: string;
  customer_care_staff_id?: string | null;
  customer_care_profit_percent?: number | null;
  customer_source?: StudentCustomerSource;
  /** Instance IT: đổi giai đoạn học → đồng bộ quyền UNIOJ. */
  learning_stage?: StudentLearningStage;
}

export interface CreateStudentPayload {
  full_name: string;
  email?: string;
  parent_email?: string;
  parent_receipt_email_enabled?: boolean;
  school?: string;
  province?: string;
  birth_year?: number;
  parent_name?: string;
  parent_phone?: string;
  status?: StudentStatus;
  gender?: StudentGender;
  goal?: string;
  drop_out_date?: string;
  user_id: string;
  customer_source: StudentCustomerSource;
}

export interface UpdateStudentAccountBalancePayload {
  student_id: string;
  amount: number;
  reason: string;
}

export interface UpdateStudentClassesPayload {
  class_ids: string[];
}

/** Response `PATCH /student/:id/email-verified`. */
/** Luật username UNIOJ (khớp backend `UNIOJ_USERNAME_PATTERN`). */
export const UNIOJ_USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
export const UNIOJ_USERNAME_RULE =
  "Tên đăng nhập 3–50 ký tự, chỉ gồm chữ không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).";

/** Body POST /student/:id/unioj-link (instance IT, ghép tài khoản UNIOJ có sẵn). */
export interface LinkStudentUniojAccountPayload {
  username: string;
}

export interface LinkStudentUniojAccountResult {
  studentId: string;
  /** Username đúng như UNIOJ lưu (có thể khác hoa thường so với ô nhập). */
  uniojUsername: string;
  /** false = cặp này đã gắn từ trước trên UNIOJ. */
  created: boolean;
  /** true = công tắc đồng bộ đang bật, quyền OJ của em được đồng bộ ngay. */
  accessSyncQueued: boolean;
}

/** Kết quả PUT /student/:id/unioj-link (đổi tài khoản UNIOJ đã ghép). */
export interface ChangeStudentUniojAccountResult extends LinkStudentUniojAccountResult {
  /** Tài khoản UNIOJ vừa bị đổi ra khỏi hồ sơ. */
  previousUniojUsername: string;
}

/** Body POST /student/:id/moodle-link (instance IT, ghép Tài khoản Moodle có sẵn). */
export interface LinkStudentMoodleAccountPayload {
  username: string;
}

export interface LinkStudentMoodleAccountResult {
  studentId: string;
  /** Username đúng như Moodle lưu (chữ thường). */
  moodleUsername: string;
  /** false = cặp này đã gắn từ trước trên Moodle. */
  created: boolean;
  /** true = công tắc đồng bộ Moodle đang bật, quyền Moodle của em được đồng bộ ngay. */
  accessSyncQueued: boolean;
}

/**
 * Body POST /student/:id/unioj-account và /student/:id/moodle-account: tạo tài khoản đối tác
 * sau khi đã có tài khoản LMS. Username = account handle LMS; mật khẩu tạm không lưu trên LMS.
 */
export interface CreateStudentPartnerAccountPayload {
  password: string;
}

/** Độ dài tối thiểu mật khẩu tạm khi tạo tài khoản đối tác. */
export const PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH = 6;

export interface CreateStudentUniojAccountResult {
  studentId: string;
  uniojUsername: string;
}

export interface CreateStudentMoodleAccountResult {
  studentId: string;
  moodleUsername: string;
}

export interface SetStudentEmailVerifiedResult {
  studentId: string;
  userId: string;
  emailVerified: boolean;
}

export interface UpdateStudentExamSchedulesPayload {
  items: Array<{
    id?: string;
    examDate: string;
    note?: string | null;
  }>;
}
