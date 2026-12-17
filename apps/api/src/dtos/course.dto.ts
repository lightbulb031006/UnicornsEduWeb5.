import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsStaffId } from '../common/entity-id.validators';

export class CreateCourseDto {
  @ApiProperty({
    description: 'Display name shown in the UI.',
    example: 'THPT Basic',
  })
  @IsString()
  name: string;

  @ApiPropertyOptional({
    description:
      'Số ngày thời hạn mặc định khi tạo lớp học từ khoá này. Để trống/null nghĩa là vô hạn.',
    example: 90,
    minimum: 1,
    nullable: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  default_duration_days?: number | null;

  @ApiPropertyOptional({ example: 10, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional({
    description:
      'Khoá bán một lần: mọi lớp của khoá trừ tổng gói ở buổi có mặt/nghỉ phép đầu tiên của từng học sinh. Chỉ admin đổi được. Chỉ bật được khi chưa lớp nào của khoá thu học phí; tắt không tính lại tiền.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  is_one_time?: boolean;

  @ApiPropertyOptional({
    description:
      'Ghi hình buổi học: bật thì link YouTube recording của buổi thuộc khoá được gửi sang worker lưu Video bảo vệ (R2) và học sinh xem qua player bảo vệ. Tắt thì link vẫn lưu ở buổi nhưng không gửi worker, học sinh không thấy recording.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  record_sessions?: boolean;

  @ApiPropertyOptional({
    description:
      'Instance IT — Liên kết OJ của khoá (mặc định true). Tắt (vd khoá THPTQG) thì mọi lớp của khoá không gán role unistudent, không thêm vào lớp OJ; Liên kết OJ từng lớp bị bỏ qua. Chỉ admin đổi được; đổi xong đồng bộ lại quyền UNIOJ của học sinh trong khoá.',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  unioj_linked?: boolean;
}

export class UpdateCourseDto {
  @ApiPropertyOptional({ example: 'THPT Advanced' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    description:
      'Số ngày thời hạn mặc định khi tạo lớp học từ khoá này. Truyền null để chuyển về vô hạn.',
    example: 90,
    minimum: 1,
    nullable: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  default_duration_days?: number | null;

  @ApiPropertyOptional({ example: 10, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional({
    description: 'Toggle visibility in dropdowns without deleting the course.',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({
    description:
      'Khoá bán một lần: mọi lớp của khoá trừ tổng gói ở buổi có mặt/nghỉ phép đầu tiên của từng học sinh. Chỉ admin đổi được. Chỉ bật được khi chưa lớp nào của khoá thu học phí; tắt không tính lại tiền.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  is_one_time?: boolean;

  @ApiPropertyOptional({
    description:
      'Ghi hình buổi học: bật thì link YouTube recording của buổi thuộc khoá được gửi sang worker lưu Video bảo vệ (R2) và học sinh xem qua player bảo vệ. Tắt thì link vẫn lưu ở buổi nhưng không gửi worker, học sinh không thấy recording.',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  record_sessions?: boolean;

  @ApiPropertyOptional({
    description:
      'Instance IT — Liên kết OJ của khoá (mặc định true). Tắt (vd khoá THPTQG) thì mọi lớp của khoá không gán role unistudent, không thêm vào lớp OJ; Liên kết OJ từng lớp bị bỏ qua. Chỉ admin đổi được; đổi xong đồng bộ lại quyền UNIOJ của học sinh trong khoá.',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  unioj_linked?: boolean;

  @ApiPropertyOptional({
    description:
      'Instance IT — Liên kết Moodle của khoá: danh sách link khoá Moodle THPTQG (`…/course/view.php?id=N`, N ≥ 2, tối đa 20 sau khi bỏ trùng). Học sinh đang học một lớp của khoá được vào các khoá Moodle này. Gửi cả danh sách, `[]` để xoá. Chỉ admin; công tắc MOODLE_STUDENT_SYNC_ENABLED tắt → 400. Đổi xong đồng bộ lại quyền Moodle của học sinh trong khoá.',
    example: ['https://tinthpt.uniedu.vn/course/view.php?id=2'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  moodle_course_urls?: string[];
}

export class CreateCourseDifficultyLevelDto {
  @ApiProperty({
    description: 'Tên mức độ khó (duy nhất trong khoá học).',
    example: 'Dễ',
  })
  @IsString()
  name: string;

  @ApiPropertyOptional({
    description: 'Thứ tự hiển thị.',
    example: 0,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;
}

export class UpdateCourseDifficultyLevelDto {
  @ApiPropertyOptional({
    description: 'Tên mức độ khó.',
    example: 'Trung bình',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    description: 'Thứ tự hiển thị.',
    example: 1,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;

  @ApiPropertyOptional({ description: 'Bật/tắt mức độ khó.', example: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class CourseDifficultyLevelReorderItem {
  @ApiProperty({ description: 'Id mức độ khó.', example: 'uuid' })
  @IsUUID()
  id: string;

  @ApiProperty({
    description: 'Thứ tự mới (tăng dần từ 0).',
    example: 0,
    minimum: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order: number;
}

export class ReorderCourseDifficultyLevelsDto {
  @ApiProperty({
    description: 'Danh sách đầy đủ các mức độ khó theo thứ tự mới.',
    type: [CourseDifficultyLevelReorderItem],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CourseDifficultyLevelReorderItem)
  levels: CourseDifficultyLevelReorderItem[];
}

export class AssignCourseLessonPlanMembersDto {
  @ApiProperty({
    description:
      'Danh sách staff id (nhân sự) của đội chuyên môn. Thay thế toàn bộ danh sách hiện tại của khoá.',
    type: [String],
    example: ['UNISTAFF-c3d4e5f6a7'],
  })
  @IsArray()
  @IsStaffId({ each: true })
  staff_ids: string[];
}
