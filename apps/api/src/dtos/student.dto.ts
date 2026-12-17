import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  IsStudentId,
  IsStaffId,
  IsClassId,
} from '../common/entity-id.validators';
import {
  Gender,
  StudentCustomerSource,
  StudentLearningStage,
  StudentStatus,
  StudentWalletDirectTopUpRequestStatus,
  UserRole,
  WalletTransactionType,
} from 'generated/enums';
import { PaginationQueryDto } from './pagination.dto';

export const STUDENT_CUSTOMER_SOURCE_VALUES = [
  StudentCustomerSource.tiktok,
  StudentCustomerSource.fanpage_hoc_tin,
  StudentCustomerSource.fanpage_luyen_tin,
  StudentCustomerSource.acquaintance,
] as const;

export const STUDENT_CUSTOMER_SOURCE_LABELS: Record<
  StudentCustomerSource,
  string
> = {
  tiktok: 'Tiktok',
  fanpage_hoc_tin: 'Fanpage Học Toán Cùng Chuyên Toán',
  fanpage_luyen_tin: 'Fanpage Luyện Toán THPT',
  acquaintance: 'Người quen',
};

export const STUDENT_DROP_OUT_REASON_MAX_LENGTH = 500;

export class SearchAssignableStudentUsersDto {
  @ApiProperty({
    description: 'Full or partial email to search existing users',
    example: 'student@example.com',
  })
  @IsString()
  @MinLength(2)
  email: string;
}

export class StudentListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    example: 'Nguyễn',
    description: 'Search by student full name (case-insensitive)',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    example: 'THPT ABC',
    description: 'Filter by school name (contains, case-insensitive)',
  })
  @IsOptional()
  @IsString()
  school?: string;

  @ApiPropertyOptional({
    example: 'TP.HCM',
    description: 'Filter by province (contains, case-insensitive)',
  })
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional({
    enum: StudentStatus,
    description: 'Filter by student status',
  })
  @IsOptional()
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @ApiPropertyOptional({
    enum: Gender,
    description: 'Filter by gender',
  })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({
    example: 'Toán 8A',
    description: 'Filter by class name (contains, case-insensitive)',
  })
  @IsOptional()
  @IsString()
  className?: string;
}

export class UpdateStudentBodyDto {
  @ApiPropertyOptional({ example: 'Nguyễn Văn B' })
  @IsOptional()
  @IsString()
  full_name?: string;

  @ApiPropertyOptional({ example: 'student@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'THPT ABC' })
  @IsOptional()
  @IsString()
  school?: string;

  @ApiPropertyOptional({ example: 'TP.HCM' })
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional({ example: 2010 })
  @IsOptional()
  @IsInt()
  @Min(1900)
  birth_year?: number;

  @ApiPropertyOptional({ example: 'Nguyễn Văn A' })
  @IsOptional()
  @IsString()
  parent_name?: string;

  @ApiPropertyOptional({ example: '0912345678' })
  @IsOptional()
  @IsString()
  parent_phone?: string;

  @ApiPropertyOptional({ example: 'parent@example.com', nullable: true })
  @IsOptional()
  @IsEmail()
  parent_email?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Khi false: webhook SePay không gửi email biên lai nạp ví (phụ huynh và CSKH).',
  })
  @IsOptional()
  @IsBoolean()
  parent_receipt_email_enabled?: boolean;

  @ApiPropertyOptional({ enum: StudentStatus })
  @IsOptional()
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @ApiPropertyOptional({
    enum: StudentLearningStage,
    description:
      'Giai đoạn học: test (Học sinh test) | trial (Học thử) | official (Học chính thức). Instance IT: đổi giai đoạn sẽ đồng bộ quyền UNIOJ.',
  })
  @IsOptional()
  @IsEnum(StudentLearningStage)
  learning_stage?: StudentLearningStage;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({ example: 'Đạt IELTS 7.0' })
  @IsOptional()
  @IsString()
  goal?: string;

  @ApiPropertyOptional({ example: '2026-03-10' })
  @IsOptional()
  @IsDateString()
  drop_out_date?: string;

  @ApiPropertyOptional({
    example: 'Chuyển sang học trung tâm khác.',
    description: `Lý do nghỉ học. Bắt buộc khi status chuyển sang inactive; chỉ nhận khi học sinh đang/sẽ nghỉ học. Tối đa ${STUDENT_DROP_OUT_REASON_MAX_LENGTH} ký tự.`,
  })
  @IsOptional()
  @IsString()
  @MaxLength(STUDENT_DROP_OUT_REASON_MAX_LENGTH)
  drop_out_reason?: string;

  @ApiPropertyOptional({
    example: 'UNISTAFF-c3d4e5f6a7',
    description: 'Assigned customer care staff ID. Set null to clear.',
    nullable: true,
  })
  @IsOptional()
  @IsStaffId()
  customer_care_staff_id?: string | null;

  @ApiPropertyOptional({
    example: 0.2,
    description:
      'Customer care profit coefficient stored in CustomerCareService (0.00 - 0.99).',
    nullable: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(0.99)
  customer_care_profit_percent?: number | null;

  @ApiPropertyOptional({
    enum: STUDENT_CUSTOMER_SOURCE_VALUES,
    description: 'Nguồn khách. Bỏ trống để giữ nguồn hiện tại.',
  })
  @IsOptional()
  @IsEnum(StudentCustomerSource)
  customer_source?: StudentCustomerSource;
}

export class CreateStudentDto {
  @ApiProperty({ example: 'Nguyễn Văn B' })
  @IsString()
  full_name: string;

  @ApiPropertyOptional({ example: 'student@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'THPT ABC' })
  @IsOptional()
  @IsString()
  school?: string;

  @ApiPropertyOptional({ example: 'TP.HCM' })
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional({ example: 2010 })
  @IsOptional()
  @IsInt()
  @Min(1900)
  birth_year?: number;

  @ApiPropertyOptional({ example: 'Nguyễn Văn A' })
  @IsOptional()
  @IsString()
  parent_name?: string;

  @ApiPropertyOptional({ example: '0912345678' })
  @IsOptional()
  @IsString()
  parent_phone?: string;

  @ApiPropertyOptional({ example: 'parent@example.com', nullable: true })
  @IsOptional()
  @IsEmail()
  parent_email?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Khi false: webhook SePay không gửi email biên lai nạp ví (phụ huynh và CSKH).',
  })
  @IsOptional()
  @IsBoolean()
  parent_receipt_email_enabled?: boolean;

  @ApiPropertyOptional({ enum: StudentStatus })
  @IsOptional()
  @IsEnum(StudentStatus)
  status?: StudentStatus;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({ example: 'Đạt IELTS 7.0' })
  @IsOptional()
  @IsString()
  goal?: string;

  @ApiPropertyOptional({ example: '2026-03-10' })
  @IsOptional()
  @IsDateString()
  drop_out_date?: string;

  @ApiProperty({ description: 'User id' })
  @IsUUID()
  user_id: string;

  @ApiProperty({
    enum: STUDENT_CUSTOMER_SOURCE_VALUES,
    description: 'Nguồn khách. Bắt buộc khi tạo hồ sơ mới.',
  })
  @IsEnum(StudentCustomerSource)
  customer_source: StudentCustomerSource;
}

export class UpdateStudentDto extends UpdateStudentBodyDto {
  @ApiProperty({
    description: 'Student id',
    example: 'UNIST-a1b2c3d4e5',
  })
  @IsStudentId()
  id: string;
}

/** 10/12: ghép tài khoản UNIOJ có sẵn vào hồ sơ học sinh (instance IT). */
export class LinkStudentUniojAccountDto {
  @ApiProperty({
    example: 'minh.nguyen',
    description:
      'Tên đăng nhập học sinh đang dùng trên UNIOJ (3–50 ký tự: chữ, số, dấu chấm, gạch dưới, gạch ngang; không phân biệt hoa thường).',
  })
  @IsString()
  @MaxLength(50)
  username: string;
}

export class LinkStudentMoodleAccountDto {
  @ApiProperty({
    example: 'minh.nguyen',
    description:
      'Tên đăng nhập học sinh đang dùng trên Moodle THPTQG (3–50 ký tự: chữ, số, dấu chấm, gạch dưới, gạch ngang; Moodle lưu chữ thường).',
  })
  @IsString()
  @MaxLength(50)
  username: string;
}

/** Tạo tài khoản đối tác sau: mật khẩu tạm người tạo tự gõ, LMS không lưu. */
export class CreateStudentPartnerAccountDto {
  @ApiProperty({
    example: 'tam123456',
    description:
      'Mật khẩu tạm (≥ 6 ký tự). LMS không lưu; người tạo tự gửi cho học sinh.',
  })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password: string;
}

/** Tối đa học sinh mỗi lượt ghép thật (mỗi em một lệnh `link` UNIOJ, gọi tuần tự). */
export const STUDENT_UNIOJ_BACKFILL_MAX_EXECUTE = 30;

/**
 * 10/12: ghép hàng loạt học sinh **đang học** chưa nối UNIOJ với tài khoản UNIOJ cùng tên
 * đăng nhập (= account handle LMS). Không tạo tài khoản mới.
 */
export class BackfillStudentUniojLinksDto {
  @ApiProperty({
    example: true,
    description:
      'true: chỉ kiểm tra (hỏi UNIOJ handle có tài khoản không, xem trước quyền OJ sẽ gửi), không ghi gì. false: ghép thật các học sinh trong `studentIds`.',
  })
  @IsBoolean()
  dryRun: boolean;

  @ApiPropertyOptional({
    type: [String],
    example: ['UNIST-0123456789'],
    description: `Giới hạn danh sách học sinh. Bắt buộc khi \`dryRun=false\` (tối đa ${STUDENT_UNIOJ_BACKFILL_MAX_EXECUTE} em mỗi lượt). Bỏ trống khi chạy thử = quét mọi học sinh đang học chưa nối.`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  studentIds?: string[];
}

export type StudentUniojBackfillSkipReason =
  /** Học sinh không còn đủ điều kiện (nghỉ học, đã nối, chưa có tài khoản LMS, không tồn tại). */
  | 'NOT_ELIGIBLE'
  /** Account handle LMS không hợp luật username UNIOJ. */
  | 'INVALID_HANDLE'
  /** UNIOJ chưa có tài khoản tên này (ghép hàng loạt không tạo tài khoản). */
  | 'NO_OJ_ACCOUNT'
  /** Username đã gắn với hồ sơ học sinh khác trên LMS. */
  | 'HANDLE_LINKED_IN_LMS';

export interface StudentUniojBackfillRow {
  studentId: string;
  fullName: string | null;
  username: string | null;
  /** Chạy thử: `link` | `skip`. Chạy thật: `linked` | `skip` | `failed`. */
  action: 'link' | 'skip' | 'linked' | 'failed';
  skipReason?: StudentUniojBackfillSkipReason;
  /** Chạy thử: quyền OJ LMS sẽ gửi sau khi ghép (role + lớp OJ do LMS quản lý). */
  access?: {
    role_active: boolean;
    organization_ids: number[];
    leave_all_organizations: boolean;
  };
  /** Chạy thật: `false` = cặp này đã gắn sẵn trên UNIOJ từ trước. */
  created?: boolean;
  /** Chạy thật, lỗi: mã HTTP + thông báo LMS. */
  error?: { status: number; message: string };
}

export interface StudentUniojBackfillResult {
  dryRun: boolean;
  /** Công tắc đồng bộ quyền đang bật: ghép xong sẽ có lệnh `sync_access` trong hàng đợi. */
  accessSyncEnabled: boolean;
  summary: Record<StudentUniojBackfillRow['action'], number>;
  rows: StudentUniojBackfillRow[];
}

/** 16/11: bật/tắt cờ «Email đã xác thực» của tài khoản học sinh. */
export class SetStudentEmailVerifiedDto {
  @ApiProperty({
    example: true,
    description:
      'true: học sinh đăng nhập được ngay, không cần mở link xác thực trong email.',
  })
  @IsBoolean()
  email_verified: boolean;
}

export class UpdateStudentStatusDto {
  @ApiProperty({
    enum: StudentStatus,
    description:
      'Operational student profile status. inactive closes active class memberships.',
  })
  @IsEnum(StudentStatus)
  status: StudentStatus;

  @ApiPropertyOptional({
    description: `Lý do đổi trạng thái. Bắt buộc khi chuyển sang inactive và được lưu làm lý do nghỉ học; khi chuyển về active chỉ ghi vào lịch sử thao tác. Tối đa ${STUDENT_DROP_OUT_REASON_MAX_LENGTH} ký tự.`,
    example: 'Phụ huynh báo học sinh nghỉ học.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(STUDENT_DROP_OUT_REASON_MAX_LENGTH)
  reason?: string;
}

export class UpdateStudentAccountBalanceCreateDto {
  @ApiProperty({
    description: 'Student id',
    example: 'UNIST-a1b2c3d4e5',
  })
  @IsStudentId()
  student_id: string;

  @ApiProperty({
    description:
      'Signed balance delta. Use a positive number to top up and a negative number to reduce balance.',
    example: 500000,
  })
  @Type(() => Number)
  @IsNumber()
  amount: number;

  @ApiProperty({
    description: 'Reason required for manual balance changes.',
    example: 'Phụ huynh chuyển khoản ngoài SePay',
  })
  @IsString()
  @MinLength(1)
  reason: string;
}

export class UpdateMyStudentAccountBalanceDto {
  @ApiProperty({
    description:
      'Legacy self-service wallet delta payload. The endpoint is blocked; use the SePay top-up order endpoint instead.',
    example: 500000,
  })
  @Type(() => Number)
  @IsNumber()
  amount: number;
}

export class CreateStudentSePayTopUpOrderDto {
  @ApiProperty({
    description:
      'Số tiền nạp (VND, số nguyên dương). Tạo đơn SePay kèm mã QR; không tự cộng số dư ví.',
    example: 500000,
    minimum: 1000,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(999_999_999_999)
  amount: number;
}

/** Phản hồi POST student-wallet-sepay-topup-order */
export class StudentSePayTopUpOrderResponseDto {
  @ApiProperty({ description: 'Persisted top-up order id' })
  id!: string;

  @ApiProperty({
    description:
      'Trạng thái đơn nạp SePay trong hệ thống (pending/completed/expired/cancelled/failed).',
  })
  status!: string;

  @ApiProperty({ description: 'Số tiền đơn' })
  amount!: number;

  @ApiProperty({ description: 'Số tiền yêu cầu nạp' })
  amountRequested!: number;

  @ApiPropertyOptional({ nullable: true })
  amountReceived?: number | null;

  @ApiProperty({
    description:
      'Nội dung chuyển khoản đề xuất (hiển thị / sao chép cho phụ huynh).',
  })
  transferNote!: string;

  @ApiPropertyOptional({ nullable: true })
  parentEmail?: string | null;

  @ApiProperty({ description: 'Mã đơn dùng để reconcile webhook SePay' })
  orderCode!: string;

  @ApiPropertyOptional({
    description: 'Ảnh QR dạng data URL (nếu SePay trả về)',
    nullable: true,
  })
  qrCode?: string | null;

  @ApiPropertyOptional({
    description: 'URL ảnh QR (nếu SePay trả về)',
    nullable: true,
  })
  qrCodeUrl?: string | null;

  @ApiPropertyOptional({ nullable: true })
  orderId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  vaNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  vaHolderName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  bankName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  accountNumber?: string | null;

  @ApiPropertyOptional({ nullable: true })
  accountHolderName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  expiredAt?: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

/** Phản hồi GET student-wallet-sepay-static-qr */
export class StudentSePayStaticQrResponseDto {
  @ApiProperty({ description: 'Student id encoded in the transfer note.' })
  studentId!: string;

  @ApiProperty({
    description: 'Active class ids encoded after the student id.',
    type: [String],
  })
  classIds!: string[];

  @ApiProperty({
    description: 'Nội dung chuyển khoản cố định để webhook map về học sinh.',
    example: 'SEVQR UNIST-a1b2c3d4e5 UNICL-b2c3d4e5f6 LOP Toan 8A',
  })
  transferNote!: string;

  @ApiProperty({
    description: 'URL ảnh VietQR tĩnh không chứa số tiền.',
  })
  qrCodeUrl!: string;

  @ApiPropertyOptional({ nullable: true })
  bankName?: string | null;

  @ApiProperty({ description: 'Số tài khoản nhận tiền.' })
  accountNumber!: string;

  @ApiPropertyOptional({ nullable: true })
  accountHolderName?: string | null;
}

export class CreateStudentWalletDirectTopUpRequestDto {
  @ApiProperty({
    example: 500000,
    minimum: 1,
    description: 'Số tiền VND muốn nạp thẳng, phải là số nguyên dương.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount!: number;

  @ApiProperty({
    example: 'Phụ huynh đã chuyển nhầm không dùng QR.',
    minLength: 3,
    description: 'Lý do cần nạp thẳng để admin đối soát trước khi duyệt.',
  })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class StudentWalletDirectTopUpRequestResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  studentId!: string;

  @ApiProperty()
  studentName!: string;

  @ApiProperty()
  amount!: number;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ enum: StudentWalletDirectTopUpRequestStatus })
  status!: StudentWalletDirectTopUpRequestStatus;

  @ApiProperty()
  requestedByUserEmail!: string | null;

  @ApiProperty({ enum: UserRole, nullable: true })
  requestedByRoleType!: UserRole | null;

  @ApiProperty()
  expiresAt!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiPropertyOptional({ nullable: true })
  approvedAt?: string | null;
}

export class StudentWalletDirectTopUpRequestListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: [...Object.values(StudentWalletDirectTopUpRequestStatus), 'all'],
    default: StudentWalletDirectTopUpRequestStatus.pending,
    description:
      'Filter approval queue by status. Pending excludes expired pending requests; expired includes rows past expiry.',
  })
  @IsOptional()
  @IsIn([...Object.values(StudentWalletDirectTopUpRequestStatus), 'all'])
  status?: StudentWalletDirectTopUpRequestStatus | 'all';
}

export class StudentWalletDirectTopUpRequestListResponseDto {
  @ApiProperty({ type: [StudentWalletDirectTopUpRequestResponseDto] })
  data!: StudentWalletDirectTopUpRequestResponseDto[];

  @ApiProperty({
    example: { total: 1, page: 1, limit: 20 },
  })
  meta!: {
    total: number;
    page: number;
    limit: number;
  };
}

export class StudentWalletDirectTopUpApprovalTokenDto {
  @ApiProperty({ description: 'Token duyệt nạp thẳng lấy từ link email.' })
  @IsString()
  @MinLength(20)
  token!: string;
}

export class StudentWalletDirectTopUpApprovalResultDto {
  @ApiProperty()
  message!: string;

  @ApiProperty({ enum: StudentWalletDirectTopUpRequestStatus })
  status!: StudentWalletDirectTopUpRequestStatus;

  @ApiPropertyOptional({ nullable: true })
  balanceAfter?: number | null;
}

export class StudentWalletHistoryQueryDto {
  @ApiPropertyOptional({
    example: 50,
    minimum: 1,
    maximum: 200,
    default: 50,
    description: 'Maximum number of wallet transactions to return.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    enum: [WalletTransactionType.topup],
    description: 'Optional wallet transaction type filter.',
  })
  @IsOptional()
  @IsEnum(WalletTransactionType)
  type?: WalletTransactionType;
}

export class UpdateStudentClassesDto {
  @ApiProperty({
    description:
      'Class ids assigned to the student. Replaces current memberships.',
    type: [String],
    example: ['UNICL-b2c3d4e5f6', 'UNICL-c3d4e5f6a7'],
  })
  @IsArray()
  @IsClassId({ each: true })
  class_ids: string[];
}

export class StudentExamScheduleItemDto {
  @ApiProperty({
    description: 'Exam schedule id',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsUUID()
  id: string;

  @ApiProperty({
    description: 'Exam date in YYYY-MM-DD format',
    example: '2026-05-03',
  })
  @IsDateString()
  examDate: string;

  @ApiPropertyOptional({
    description: 'Optional note for this exam schedule',
    example: 'Thi cuối kỳ môn Toán',
  })
  @IsOptional()
  @IsString()
  note?: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2026-04-19T08:30:00.000Z',
  })
  @IsDateString()
  createdAt: string;

  @ApiProperty({
    description: 'Update timestamp',
    example: '2026-04-19T08:30:00.000Z',
  })
  @IsDateString()
  updatedAt: string;
}

export class StudentExamScheduleUpsertItemDto {
  @ApiPropertyOptional({
    description: 'Exam schedule id. Optional for new rows.',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    description: 'Exam date in YYYY-MM-DD format',
    example: '2026-05-03',
  })
  @IsDateString()
  examDate: string;

  @ApiPropertyOptional({
    description: 'Optional note for this exam schedule',
    example: 'Thi cuối kỳ môn Toán',
  })
  @IsOptional()
  @IsString()
  note?: string | null;
}

export class UpdateStudentExamSchedulesDto {
  @ApiProperty({
    description: 'Replace-all payload for a student exam schedule list.',
    type: [StudentExamScheduleUpsertItemDto],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StudentExamScheduleUpsertItemDto)
  items: StudentExamScheduleUpsertItemDto[];
}

/** Đầu trang lớp học sinh — chỉ field hiển thị, không row user/staff. */
export class StudentClassDetailDto {
  @ApiProperty({ description: 'Class id', example: 'cls_01' })
  classId: string;

  @ApiProperty({ description: 'Tên lớp', example: 'Lớp Thuật toán 1' })
  className: string;

  @ApiProperty({ description: 'Trạng thái lớp', example: 'running' })
  classStatus: string;

  @ApiProperty({
    description: 'Tên khoá học của lớp',
    example: 'Thuật toán cơ bản',
  })
  courseName: string;

  @ApiProperty({
    description:
      'Họ tên các Gia sư đứng lớp đang hoạt động, sắp theo tên. Rỗng = FE ẩn khối.',
    type: [String],
    example: ['Nguyễn Văn A'],
  })
  teacherNames: string[];
}

/** Thẻ lớp đang học trên trang chủ học sinh — chỉ dữ liệu hiển thị, không học phí/gói. */
export class StudentClassCardDto {
  @ApiProperty({ description: 'Class id', example: 'cls_01' })
  classId: string;

  @ApiProperty({ description: 'Tên lớp', example: 'Lớp Thuật toán 1' })
  className: string;

  @ApiProperty({
    description: 'Tên khoá học của lớp',
    example: 'Thuật toán cơ bản',
  })
  courseName: string;

  @ApiProperty({
    description: 'Họ tên các Gia sư đứng lớp đang hoạt động, sắp theo tên',
    type: [String],
    example: ['Nguyễn Văn A'],
  })
  teacherNames: string[];

  @ApiPropertyOptional({
    description:
      'Signed URL ảnh bìa lớp (1 giờ). Null = FE hiện mascot theo ID lớp.',
    type: String,
    nullable: true,
  })
  coverImageUrl: string | null;
}
