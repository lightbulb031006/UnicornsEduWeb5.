import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import {
  ClassPricingMode,
  ClassStatus,
  ClassUniojLinkMode,
} from 'generated/enums';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  IsStudentId,
  IsStaffId,
  IsClassId,
} from '../common/entity-id.validators';

export class ClassTeacherItemDto {
  @ApiProperty({
    description: 'Teacher (staff) id',
    example: 'UNISTAFF-c3d4e5f6a7',
  })
  @IsStaffId()
  teacher_id: string;

  @ApiPropertyOptional({
    description:
      'Custom allowance for this teacher in this class (VNĐ). Omit to preserve an existing value or inherit the class default for new assignments. Send null to clear an override and inherit the class default.',
    example: 150000,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_allowance?: number | null;

  @ApiPropertyOptional({
    description:
      'Custom scale for this teacher in this class (VNĐ, flat per session). Omit to preserve an existing value or inherit the class scale_amount for new assignments. Send null to inherit the class scale_amount. 0 means no scale for this teacher.',
    example: 50000,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_scale_amount?: number | null;

  @ApiPropertyOptional({
    description:
      'Operating deduction rate for this teacher-class relation in percent. If omitted, backend persists 0.',
    example: 10,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  operating_deduction_rate_percent?: number;

  @ApiPropertyOptional({
    description:
      'Deprecated alias for operating_deduction_rate_percent. Backend still accepts it during transition.',
    example: 10,
    minimum: 0,
    maximum: 100,
    deprecated: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tax_rate_percent?: number;
}

export class CreateClassDto {
  @ApiProperty({ example: 'Math 10A' })
  @IsString()
  name: string;

  @ApiPropertyOptional({
    description: 'Course id (see GET /courses).',
    example: 'a1b2c3d4-...-uuid',
  })
  @IsOptional()
  @IsString()
  course_id?: string;

  @ApiPropertyOptional({ enum: ClassStatus, default: ClassStatus.running })
  @IsOptional()
  @IsEnum(ClassStatus)
  status?: ClassStatus;

  @ApiPropertyOptional({ example: 15, minimum: 1, default: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  max_students?: number;

  @ApiPropertyOptional({ example: 120000, minimum: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  allowance_per_session_per_student?: number;

  @ApiPropertyOptional({
    example: 200000,
    minimum: 0,
    nullable: true,
    description:
      'Maximum teacher allowance per session. null or 0 means unlimited (0 is stored as null).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  max_allowance_per_session?: number | null;

  @ApiPropertyOptional({ example: 2, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  scale_amount?: number;

  @ApiPropertyOptional({
    example: [
      {
        from: '19:00:00',
        to: '20:30:00',
      },
    ],
    description: 'Class schedule JSON array in { from, to } format',
  })
  @IsOptional()
  @IsArray()
  schedule?: unknown[];

  @ApiPropertyOptional({ example: 300000, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  student_tuition_per_session?: number;

  @ApiPropertyOptional({
    example: 100000,
    minimum: 0,
    nullable: true,
    description:
      'Đơn giá học phí / học viên / 30 phút. Số dương: giữ nguyên, không suy từ gói. null hoặc bỏ trống: suy ROUND(học phí mỗi buổi ÷ số block chuẩn) như trước. Không ghi đè student_tuition_per_session.',
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  student_tuition_per_block?: number | null;

  @ApiPropertyOptional({
    enum: ClassPricingMode,
    default: ClassPricingMode.per_session,
    description:
      'Chế độ tính tiền của lớp. Mặc định theo buổi. Theo block 30 phút chỉ khi lịch chuẩn suy được số block. Lớp thuộc khoá bán một lần luôn là one_time (bỏ qua giá trị gửi lên); gửi one_time cho khoá thường bị 400. Lớp khoá bán một lần bắt buộc tuition_package_total > 0.',
  })
  @IsOptional()
  @IsEnum(ClassPricingMode)
  pricing_mode?: ClassPricingMode;

  @ApiPropertyOptional({ example: 3600000, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  tuition_package_total?: number;

  @ApiPropertyOptional({ example: 12, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  tuition_package_session?: number;

  @ApiPropertyOptional({
    description:
      'Lớp không cần điểm danh (lớp quá đông). Hệ thống tự sinh Attendance present cho mọi học sinh đang học.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  no_attendance?: boolean;

  @ApiPropertyOptional({
    description:
      'Staff ids (gia sư phụ trách). Ignored if teachers[] is provided.',
    type: [String],
    example: ['UNISTAFF-c3d4e5f6a7'],
  })
  @IsOptional()
  @IsArray()
  @IsStaffId({ each: true })
  teacher_ids?: string[];

  @ApiPropertyOptional({
    description:
      'Teachers with optional custom allowance and operating deduction rate per teacher. Takes precedence over teacher_ids.',
    type: [ClassTeacherItemDto],
    example: [
      {
        teacher_id: 'UNISTAFF-c3d4e5f6a7',
        custom_allowance: 150000,
        operating_deduction_rate_percent: 10,
      },
    ],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassTeacherItemDto)
  teachers?: ClassTeacherItemDto[];

  @ApiPropertyOptional({
    description: 'Student ids (học sinh trong lớp).',
    type: [String],
    example: ['UNIST-a1b2c3d4e5'],
  })
  @IsOptional()
  @IsArray()
  @IsStudentId({ each: true })
  student_ids?: string[];

  @ApiPropertyOptional({
    description:
      'Quản lý lớp (staff id) giao ngay khi tạo lớp (#274). Phải là nhân sự Đào Tạo hoặc gia sư đang hoạt động; gia sư chưa thuộc Ban Đào Tạo được cấp thêm role `training`. % trợ cấp quản lý lớp gửi kèm ở `training_manager_rate_percent` — **bắt buộc > 0** khi có Quản lý lớp.',
    example: 'UNISTAFF-c3d4e5f6a7',
  })
  @IsOptional()
  @IsStaffId()
  training_manager_staff_id?: string;

  @ApiPropertyOptional({
    description:
      '% trợ cấp quản lý lớp (0–100, tối đa 2 chữ số thập phân) đặt ngay khi tạo lớp. Admin và Trưởng ban Đào tạo (Trưởng ban không tự đặt % cho chính mình); role khác gửi trường này bị 403. **Bắt buộc > 0** khi gửi `training_manager_staff_id` (thiếu → 400). Không giao Quản lý lớp thì bỏ trống.',
    example: 10,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  training_manager_rate_percent?: number;
}

/**
 * Trường thuộc **Học phí lớp** (#272). Chỉ sửa qua `PATCH /class/:id/tuition`;
 * `PATCH /class/:id/basic-info` (Thông tin lớp) không nhận các trường này.
 */
export const CLASS_TUITION_FIELDS = [
  'student_tuition_per_session',
  'student_tuition_per_block',
  'tuition_package_total',
  'tuition_package_session',
] as const;

/**
 * DTO for PATCH /class/:id/basic-info – **Thông tin lớp** (tên, khoá, trạng
 * thái, sĩ số, không điểm danh, hạn xem nội dung) + lương gia sư mặc định của
 * lớp. Không có học phí (#272 → `UpdateClassTuitionDto`).
 */
export class UpdateClassBasicInfoDto extends PartialType(
  PickType(CreateClassDto, [
    'name',
    'course_id',
    'status',
    'max_students',
    'allowance_per_session_per_student',
    'max_allowance_per_session',
    'scale_amount',
    'no_attendance',
  ]),
) {
  @ApiPropertyOptional({
    description:
      'Ngày hết hạn xem nội dung của lớp (YYYY-MM-DD). Gửi null để xoá hạn (vô hạn).',
    example: '2026-12-31',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'content_access_expires_at must be in YYYY-MM-DD format',
  })
  content_access_expires_at?: string | null;
}

/**
 * DTO for PATCH /class/:id/unioj-link – **Liên kết OJ** của lớp (instance IT, 07/12/2026).
 * `role` = lớp thường (Basic/Adv/1-1) → học sinh có role unistudent;
 * `organization` = lớp một lần (PRE) → thêm vào lớp OJ theo link, không gán role;
 * Không liên kết OJ (THPTQG) đặt ở cấp khoá: `PATCH /courses/:id` `{ unioj_linked: false }`.
 */
export class UpdateClassUniojLinkDto {
  @ApiProperty({ enum: ClassUniojLinkMode, example: 'organization' })
  @IsEnum(ClassUniojLinkMode)
  mode: ClassUniojLinkMode;

  @ApiPropertyOptional({
    description:
      'Các link lớp trên OJ (mode = organization: ≥ 1, tối đa 10; Combo PRE = nhiều lớp), dạng https://oj.uniedu.vn/organization/<id>-<slug>. Link trùng id lớp OJ bị gộp. Mode khác: bỏ qua và xoá link đã lưu.',
    example: [
      'https://oj.uniedu.vn/organization/18-prehsg',
      'https://oj.uniedu.vn/organization/17-prevoi',
    ],
    type: [String],
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  organization_urls?: string[] | null;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Dạng cũ (một link). Dùng `organization_urls`; chỉ đọc khi `organization_urls` không gửi.',
    example: 'https://oj.uniedu.vn/organization/18-prehsg',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(300)
  organization_url?: string | null;
}

/** DTO for PATCH /class/:id/tuition – **Học phí lớp** (#272). */
export class UpdateClassTuitionDto extends PartialType(
  PickType(CreateClassDto, CLASS_TUITION_FIELDS),
) {}

export class UpdateClassPricingModeDto {
  @ApiProperty({
    enum: ClassPricingMode,
    description:
      'Đổi chế độ tính tiền giữa per_session và per_block: buổi unpaid được tính lại, buổi paid/deposit/cọc giữ nguyên. one_time đi theo khoá (PATCH /courses/:id is_one_time): gửi one_time hoặc đổi lớp one_time ở đây bị 400.',
    example: ClassPricingMode.per_session,
  })
  @IsEnum(ClassPricingMode)
  pricing_mode: ClassPricingMode;
}

/** DTO for PATCH /class/:id/teachers – replace teachers list */
export class UpdateClassTeachersDto {
  @ApiProperty({
    description:
      'Teachers with optional custom allowance and operating deduction rate. Replaces current list; omitted custom_allowance inherits allowance_per_session_per_student of the class, omitted operating_deduction_rate_percent persists 0.',
    type: [ClassTeacherItemDto],
    example: [
      {
        teacher_id: 'uuid-1',
        custom_allowance: 150000,
        operating_deduction_rate_percent: 10,
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassTeacherItemDto)
  teachers: ClassTeacherItemDto[];
}

export class ClassStatusActionDto {
  @ApiPropertyOptional({
    description: 'Optional audit reason for the operational status action.',
    example: 'Lớp đã hoàn thành chương trình.',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ClassTeacherCompensationItemDto {
  @ApiProperty({
    description: 'Teacher (staff) id already assigned to the class',
    example: 'UNISTAFF-c3d4e5f6a7',
  })
  @IsStaffId()
  teacher_id: string;

  @ApiPropertyOptional({
    description:
      'Custom allowance for this teacher in this class (VNĐ). Omit to leave unchanged. Send null to inherit the class default.',
    example: 150000,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_allowance?: number | null;

  @ApiPropertyOptional({
    description:
      'Custom scale for this teacher in this class (VNĐ, flat per session). Omit to leave unchanged. Send null to inherit the class scale_amount. 0 means no scale for this teacher.',
    example: 50000,
    minimum: 0,
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_scale_amount?: number | null;

  @ApiPropertyOptional({
    description:
      'Operating deduction rate for this teacher-class relation in percent. Omitted value keeps the current rate.',
    example: 10,
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  operating_deduction_rate_percent?: number;

  @ApiPropertyOptional({
    description:
      'Deprecated alias for operating_deduction_rate_percent. Backend still accepts it during transition.',
    example: 10,
    minimum: 0,
    maximum: 100,
    deprecated: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tax_rate_percent?: number;
}

export class UpdateClassTeacherCompensationDto {
  @ApiProperty({
    description:
      'Teacher compensation updates. Does not change teacher roster.',
    type: [ClassTeacherCompensationItemDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassTeacherCompensationItemDto)
  teachers: ClassTeacherCompensationItemDto[];
}

/**
 * DTO for PATCH /staff-ops/classes/:id/teacher-pay — Ban Đào Tạo (quản lý lớp)
 * chỉnh lương gia sư. Chỉ field trợ cấp/scale; không có học phí hay thông tin lớp.
 */
export class UpdateClassTeacherPayDto extends PartialType(
  PickType(CreateClassDto, [
    'allowance_per_session_per_student',
    'max_allowance_per_session',
    'scale_amount',
  ]),
) {
  @ApiPropertyOptional({
    description:
      'Per-teacher compensation updates for teachers already in the class. Omit to leave all teachers unchanged.',
    type: [ClassTeacherCompensationItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassTeacherCompensationItemDto)
  teachers?: ClassTeacherCompensationItemDto[];
}

/** DTO for POST /staff-ops/classes/:id/teachers — thêm (hoặc mở lại) 1 gia sư. */
export class AddClassTeacherDto {
  @ApiProperty({
    description:
      'Staff id of an active staff with role `teacher`. If the teacher previously stopped teaching this class, the assignment is reactivated with pay reset to class defaults.',
    example: 'UNISTAFF-c3d4e5f6a7',
  })
  @IsStaffId()
  teacher_id: string;
}

export class UpdateClassStudentTuitionDto {
  @ApiProperty({
    description: 'Student id already enrolled in the class',
    example: 'UNIST-a1b2c3d4e5',
  })
  @IsStudentId()
  student_id: string;

  @ApiPropertyOptional({
    example: 3600000,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_package_total?: number | null;

  @ApiPropertyOptional({
    example: 12,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_package_session?: number | null;

  @ApiPropertyOptional({
    example: 300000,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_per_session?: number | null;
}

/** Schedule slot for UpdateClassScheduleDto */
export class ScheduleSlotDto {
  @ApiPropertyOptional({
    description:
      'Unique identifier for this schedule slot. Optional for new rows; backend auto-generates UUID when omitted.',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    description: 'Day of week (0-6, 0=Chủ Nhật, 1=Thứ Hai, ...)',
    example: 1,
  })
  @IsInt()
  @IsIn([0, 1, 2, 3, 4, 5, 6])
  dayOfWeek: number;

  @ApiProperty({ description: 'Start time HH:mm:ss', example: '19:00:00' })
  @IsString()
  from: string;

  @ApiProperty({ description: 'End time HH:mm:ss', example: '21:00:00' })
  @IsString()
  to: string;

  @ApiPropertyOptional({
    description:
      'Responsible tutor for this schedule slot. PATCH /class/:id/schedule requires this field and it must belong to the class teachers.',
    example: 'UNISTAFF-c3d4e5f6a7',
  })
  @IsOptional()
  @IsStaffId()
  teacherId?: string;

  @ApiPropertyOptional({
    description: 'Creation ISO timestamp',
    example: '2026-06-03T14:12:42.000Z',
  })
  @IsOptional()
  @IsString()
  createdAt?: string;

  @ApiPropertyOptional({
    description: 'Deletion ISO timestamp',
    example: '2026-06-03T14:12:42.000Z',
  })
  @IsOptional()
  @IsString()
  deletedAt?: string;

  @ApiPropertyOptional({
    description:
      'Ngày slot này thực sự bắt đầu có hiệu lực (YYYY-MM-DD). Dùng để backdate khi admin sửa lịch trễ so với ngày đổi thực tế. Mặc định là hôm nay nếu bỏ trống.',
    example: '2026-08-01',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'effectiveFrom must be in YYYY-MM-DD format',
  })
  effectiveFrom?: string;
}

/** DTO for PATCH /class/:id/schedule – upsert schedule slots */
export class UpdateClassScheduleDto {
  @ApiProperty({
    description:
      'Danh sách slot lịch cần thêm mới/cập nhật. Slot đang active nhưng KHÔNG có mặt ở đây sẽ được GIỮ NGUYÊN (không tự xoá) — muốn xoá phải liệt kê id trong `removedEntryIds`.',
    type: [ScheduleSlotDto],
    example: [{ from: '19:00:00', to: '20:30:00' }],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleSlotDto)
  schedule: ScheduleSlotDto[];

  @ApiPropertyOptional({
    description: 'Id các slot cần xoá tường minh (soft-delete).',
    type: [String],
    example: ['550e8400-e29b-41d4-a716-446655440000'],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  removedEntryIds?: string[];

  @ApiPropertyOptional({
    description:
      'ISO timestamp `updatedAt` của lớp lúc client tải dữ liệu — dùng để phát hiện xung đột (optimistic lock). Nếu lớp đã bị người khác cập nhật sau thời điểm này, request bị từ chối với 409.',
    example: '2026-08-18T14:50:43.600Z',
  })
  @IsOptional()
  @IsString()
  expectedUpdatedAt?: string;
}

/** DTO for POST /staff-ops/classes – minimal class metadata only */
export class CreateStaffOpsClassDto extends PickType(CreateClassDto, [
  'name',
  'course_id',
  'status',
] as const) {
  @ApiPropertyOptional({
    description: 'Class schedule array { from, to } in HH:mm:ss',
    type: [ScheduleSlotDto],
    example: [{ from: '19:00:00', to: '20:30:00' }],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ScheduleSlotDto)
  schedule?: ScheduleSlotDto[];
}

export class StudentClassCreateDto {
  @ApiProperty({
    description: 'Student id',
    example: 'UNIST-a1b2c3d4e5',
  })
  @IsStudentId()
  id: string;

  @ApiPropertyOptional({
    example: 300000,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_per_session?: number | null;

  @ApiPropertyOptional({
    example: 3600000,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_package_total?: number | null;

  @ApiPropertyOptional({
    example: 12,
    minimum: 0,
    nullable: true,
    description: 'null/bỏ trống = kế thừa lớp; 0 = miễn phí.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  custom_tuition_package_session?: number | null;
}

/** DTO for PATCH /class/:id/students – replace students list */
export class UpdateClassStudentsDto {
  @ApiProperty({
    description:
      'Student memberships in the class. Replaces current list and lets backend derive effective tuition overrides.',
    type: [StudentClassCreateDto],
    example: [
      {
        id: 'UNIST-a1b2c3d4e5',
        custom_tuition_package_total: 3600000,
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StudentClassCreateDto)
  students: StudentClassCreateDto[];
}

// #274: Quản lý lớp chỉ nhận khi tạo lớp; sửa sau dùng PATCH /class/:id/training-manager.
export class UpdateClassDto extends PartialType(
  OmitType(CreateClassDto, ['training_manager_staff_id'] as const),
) {
  @ApiProperty({
    description: 'Class id',
    example: 'UNICL-b2c3d4e5f6',
  })
  @IsClassId()
  id: string;

  @ApiPropertyOptional({
    description:
      'Staff ids (gia sư phụ trách). Ignored if teachers[] is provided.',
    type: [String],
    example: ['UNISTAFF-c3d4e5f6a7'],
  })
  @IsOptional()
  @IsArray()
  @IsStaffId({ each: true })
  teacher_ids?: string[];

  @ApiPropertyOptional({
    description:
      'Teachers with optional custom allowance. Sync replaces current list. Takes precedence over teacher_ids.',
    type: [ClassTeacherItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClassTeacherItemDto)
  teachers?: ClassTeacherItemDto[];

  @ApiPropertyOptional({
    description:
      'Student ids (học sinh trong lớp). Sync replaces current list.',
    type: [String],
    example: ['UNIST-a1b2c3d4e5'],
  })
  @IsOptional()
  @IsArray()
  @IsStudentId({ each: true })
  student_ids?: string[];
}

export class ClassCoverImageDto {
  @ApiPropertyOptional({
    description:
      'Signed URL ảnh bìa (hết hạn sau 1 giờ). Null = chưa có ảnh bìa, FE hiện mascot.',
    type: String,
    nullable: true,
  })
  coverImageUrl: string | null;

  @ApiProperty({
    description:
      'Người gọi có được upload/thay/gỡ ảnh bìa lớp này không (admin, Gia sư đứng lớp, Quản lý lớp).',
  })
  canManage: boolean;
}
