import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SurveyDeadlineExtensionStatus } from 'generated/enums';
import { IsClassId } from '../common/entity-id.validators';

/**
 * **Yêu cầu dời báo cáo khảo sát** (CONTEXT.md): gia sư phụ trách / Quản lý lớp xin hạn
 * riêng cho một cặp (lớp, bài khảo sát). Bắt buộc lý do + ngày dời cụ thể.
 */
export class CreateSurveyDeadlineExtensionDto {
  @ApiProperty({ description: 'Id lớp.' })
  @IsClassId()
  class_id: string;

  @ApiProperty({ description: 'Id bài khảo sát.' })
  @IsString()
  survey_id: string;

  @ApiProperty({
    description:
      'Ngày dời (YYYY-MM-DD) — phải sau hạn đang áp cho lớp và sau hôm nay (giờ Việt Nam).',
    example: '2026-12-10',
  })
  @IsDateString()
  requested_date: string;

  @ApiProperty({ description: 'Lý do xin dời (bắt buộc).' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason: string;
}

export class RejectSurveyDeadlineExtensionDto {
  @ApiProperty({ description: 'Lý do từ chối (bắt buộc, hiện cho người gửi).' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reject_reason: string;
}

export class ListSurveyDeadlineExtensionsQueryDto {
  @ApiPropertyOptional({
    enum: SurveyDeadlineExtensionStatus,
    description: 'Lọc theo trạng thái. Bỏ trống = mọi trạng thái.',
  })
  @IsOptional()
  @IsEnum(SurveyDeadlineExtensionStatus)
  status?: SurveyDeadlineExtensionStatus;
}

export interface SurveyDeadlineExtensionDto {
  id: string;
  surveyId: string;
  surveyName: string;
  /** `endDate` gốc của bài khảo sát. */
  surveyEndDate: string | null;
  classId: string;
  className: string;
  requestedDate: string;
  reason: string;
  status: SurveyDeadlineExtensionStatus;
  requestedByUserId: string;
  requestedByName: string;
  reviewedByUserId: string | null;
  reviewedByName: string | null;
  rejectReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Người xem hiện tại duyệt / từ chối được yêu cầu này (đang chờ, đúng phạm vi, không phải người gửi). */
  canReview: boolean;
}

export interface SurveyDeadlineExtensionReviewAccessDto {
  /** Admin / Trưởng ban Đào tạo / Quản lý lớp của ít nhất một lớp. */
  canReview: boolean;
  /** Số yêu cầu đang chờ người xem duyệt được. */
  pendingCount: number;
}

export interface SurveyDeadlineExtensionOutstandingSurveysDto {
  /**
   * Bài khảo sát lớp **còn xin dời được**: đã mở (startDate ≤ hôm nay), có hạn, lớp
   * chưa nộp báo cáo và không bị loại trừ. Trang lớp chỉ hiện nút «Xin dời» cho các bài này.
   */
  surveyIds: string[];
}
