import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { LessonTaskStatus } from 'generated/enums';

/**
 * **Báo cáo tiến độ giáo án** (CONTEXT.md): nhân sự thực hiện task nộp khi tới mốc báo cáo.
 * «Chưa xong» bắt buộc lý do + ngày dự kiến xong (sau hôm nay, thành mốc kế tiếp).
 */
export class CreateLessonTaskProgressReportDto {
  @ApiProperty({
    description: 'Đã xong task chưa. `true` → task chuyển completed.',
  })
  @IsBoolean()
  is_done: boolean;

  @ApiProperty({ description: 'Đã làm được gì.' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  work_summary: string;

  @ApiPropertyOptional({ description: 'Vướng mắc (nếu có).' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  blockers?: string;

  @ApiPropertyOptional({
    description: 'Lý do chưa xong — bắt buộc khi is_done=false.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  delay_reason?: string;

  @ApiPropertyOptional({
    description:
      'Ngày dự kiến xong (YYYY-MM-DD, sau hôm nay giờ VN) — bắt buộc khi is_done=false.',
  })
  @IsOptional()
  @IsDateString()
  expected_done_date?: string;
}

export class ListLessonTaskProgressReportsQueryDto {
  @ApiPropertyOptional({
    description:
      'Lọc theo đã xong (`true`) / chưa xong (`false`). Bỏ trống = tất cả.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  is_done?: boolean;
}

export interface LessonTaskProgressReportDto {
  id: string;
  lessonTaskId: string;
  lessonTaskTitle: string | null;
  milestoneDate: string;
  isDone: boolean;
  workSummary: string;
  blockers: string | null;
  delayReason: string | null;
  expectedDoneDate: string | null;
  reportedByStaffId: string;
  reportedByName: string;
  createdAt: string;
}

/** Trạng thái báo cáo của một task — cho trang chi tiết task. */
export interface LessonTaskProgressStateDto {
  taskId: string;
  status: LessonTaskStatus;
  dueDate: string | null;
  /** Mốc báo cáo hiện tại; `null` = không bao giờ chặn (không dueDate / task cũ được miễn). */
  reportMilestoneDate: string | null;
  /** Người xem là nhân sự thực hiện và task còn mở + có mốc. */
  canReport: boolean;
  reports: LessonTaskProgressReportDto[];
}

/** Một task tới (hoặc sắp tới) mốc báo cáo của người xem — cho popup chặn / nhắc. */
export interface LessonTaskReportWarningDto {
  taskId: string;
  title: string | null;
  dueDate: string | null;
  reportMilestoneDate: string;
  /** `true` = mốc ≤ hôm nay (chặn, không «Để sau»); `false` = mốc là ngày mai (nhắc). */
  blocking: boolean;
}
