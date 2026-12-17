import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { StaffRole } from 'generated/enums';
import {
  assertNotEditingOwnCompensation,
  type StaffPolicyActor,
} from 'src/common/staff-role-policy';

/**
 * Quyền trên «Quản lý lớp» của lớp (biên bản 12/11/2026 mục 5.2, 6, 7).
 *
 * - **% trợ cấp quản lý lớp** (`classes.training_manager_rate_percent` và %
 *   trên từng buổi): Admin và **Trưởng ban Đào tạo** sửa (12/2026, nới từ
 *   #276 chỉ-Admin). Ban Đào tạo, Quản lý lớp, Trưởng phòng, Kế toán vẫn 403.
 *   Trưởng ban không được sửa % của lớp/buổi mà **chính mình** là Quản lý lớp
 *   (luật tự-chỉnh-lương, `assertNotEditingOwnCompensation`).
 * - **Giao / gỡ Quản lý lớp:** Admin và Trưởng ban Đào tạo trên **mọi lớp**
 *   (#277, mục 5.2 + 7).
 * - **Gán Quản lý lớp bắt buộc kèm % > 0** (12/2026): trước đây gán được với %
 *   trống → snapshot buổi học rỗng, quản lý không nhận trợ cấp (VIP24 JP,
 *   BASIC 25 IT). Xem `assertTrainingManagerRateRequired`.
 */

export function canEditClassManagerAllowanceRate(
  actor: Pick<StaffPolicyActor, 'isAdmin' | 'roles'>,
): boolean {
  return actor.isAdmin || actor.roles.includes(StaffRole.training_head);
}

export function canAssignClassManager(
  actor: Pick<StaffPolicyActor, 'isAdmin' | 'roles'>,
): boolean {
  return actor.isAdmin || actor.roles.includes(StaffRole.training_head);
}

export const CLASS_MANAGER_RATE_FORBIDDEN_MESSAGE =
  'Chỉ Admin hoặc Trưởng ban Đào tạo được sửa % trợ cấp quản lý lớp.';

export const CLASS_MANAGER_RATE_REQUIRED_MESSAGE =
  'Phải nhập % trợ cấp quản lý lớp (lớn hơn 0) khi giao Quản lý lớp.';

/**
 * @param managerStaffIds Quản lý lớp bị ảnh hưởng bởi lần sửa % (cũ và mới) —
 *   chặn non-Admin tự sửa % trợ cấp của chính mình.
 */
export function assertCanEditClassManagerAllowanceRate(
  actor: StaffPolicyActor,
  managerStaffIds: Iterable<string | null | undefined> = [],
): void {
  if (!canEditClassManagerAllowanceRate(actor)) {
    throw new ForbiddenException(CLASS_MANAGER_RATE_FORBIDDEN_MESSAGE);
  }
  assertNotEditingOwnCompensation(actor, managerStaffIds);
}

/**
 * Lớp có Quản lý lớp thì % phải > 0. Lớp không có quản lý thì % bỏ qua.
 * `rate` đã qua `normalizeTrainingManagerRatePercent` (null = trống/không hợp lệ).
 */
export function assertTrainingManagerRateRequired(
  staffId: string | null | undefined,
  rate: number | null | undefined,
): void {
  if (staffId && !(rate != null && rate > 0)) {
    throw new BadRequestException(CLASS_MANAGER_RATE_REQUIRED_MESSAGE);
  }
}

/**
 * `PATCH /class/:id/training-manager` nhận cả người quản lý lẫn %. Kiểm từng
 * phần **thật sự đổi** so với giá trị hiện tại, để form gửi lại % cũ không bị
 * chặn oan khi role chỉ được giao/gỡ quản lý (Trưởng ban Đào tạo, #277).
 */
export function assertClassTrainingManagerUpdateAllowed(
  actor: StaffPolicyActor,
  change: {
    changesManager: boolean;
    changesRate: boolean;
    /** Quản lý lớp hiện tại và sau khi sửa — dùng cho luật tự-chỉnh-lương. */
    managerStaffIds?: Iterable<string | null | undefined>;
  },
): void {
  if (
    !canAssignClassManager(actor) &&
    !canEditClassManagerAllowanceRate(actor)
  ) {
    throw new ForbiddenException(
      'Chỉ Admin hoặc Trưởng ban Đào tạo được giao / gỡ Quản lý lớp.',
    );
  }
  if (change.changesRate) {
    assertCanEditClassManagerAllowanceRate(actor, change.managerStaffIds);
  }
  if (change.changesManager && !canAssignClassManager(actor)) {
    throw new ForbiddenException('Không có quyền giao hoặc gỡ Quản lý lớp.');
  }
}
