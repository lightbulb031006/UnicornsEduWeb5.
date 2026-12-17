import { StaffRole } from 'generated/enums';

/** Staff được decorator cây Chuyên đề / Tiết học. Service vẫn `assertCanManageCourse`. */
export const COURSE_TREE_STAFF_ROLES = [
  StaffRole.teacher,
  StaffRole.lesson_plan,
  StaffRole.lesson_plan_head,
] as const;

/**
 * Staff được decorator nội dung lớp (tab **Chuyên đề** trang lớp): gia sư + Ban
 * Đào tạo (Quản lý lớp). Service vẫn `validateStaffClassAccess` — chỉ gia sư
 * active của lớp hoặc Quản lý lớp của chính lớp đó qua được.
 */
export const CLASS_CONTENT_STAFF_ROLES = [
  StaffRole.teacher,
  StaffRole.training,
  StaffRole.training_head,
] as const;
