import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SurveyDeadlineExtensionStatus, UserRole } from 'generated/enums';
import type { ActionHistoryActor } from 'src/action-history/action-history.service';
import {
  CurrentUser,
  type JwtPayload,
} from 'src/auth/decorators/current-user.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import {
  CreateSurveyDeadlineExtensionDto,
  ListSurveyDeadlineExtensionsQueryDto,
  RejectSurveyDeadlineExtensionDto,
  type SurveyDeadlineExtensionDto,
  type SurveyDeadlineExtensionOutstandingSurveysDto,
  type SurveyDeadlineExtensionReviewAccessDto,
} from 'src/dtos/survey-deadline-extension.dto';
import { SurveyDeadlineExtensionService } from './survey-deadline-extension.service';

function toAuditActor(user: JwtPayload): ActionHistoryActor {
  return { userId: user.id, userEmail: user.email, roleType: user.roleType };
}

/**
 * **Yêu cầu dời báo cáo khảo sát** (CONTEXT.md). Gia sư phụ trách / Quản lý lớp gửi;
 * Admin + Trưởng ban Đào tạo (mọi lớp) hoặc Quản lý lớp (lớp mình) duyệt / từ chối.
 */
@Controller('survey-deadline-extensions')
@ApiTags('surveys')
@ApiCookieAuth('access_token')
@Roles(UserRole.staff, UserRole.admin)
export class SurveyDeadlineExtensionController {
  constructor(private readonly service: SurveyDeadlineExtensionService) {}

  @Post()
  @ApiOperation({
    summary: 'Gửi yêu cầu dời báo cáo khảo sát cho một lớp',
    description:
      'Gia sư phụ trách hoặc Quản lý lớp. Ngày dời phải sau hạn đang áp cho lớp và sau hôm nay (giờ VN). Tối đa 1 yêu cầu chờ duyệt / (lớp, bài).',
  })
  @ApiBody({ type: CreateSurveyDeadlineExtensionDto })
  @ApiResponse({ status: 201, description: 'Đã gửi yêu cầu.' })
  @ApiResponse({ status: 400, description: 'Ngày dời / lớp không hợp lệ.' })
  @ApiResponse({ status: 403, description: 'Không phải gia sư / Quản lý lớp.' })
  @ApiResponse({ status: 409, description: 'Đã có yêu cầu đang chờ duyệt.' })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateSurveyDeadlineExtensionDto,
  ): Promise<SurveyDeadlineExtensionDto> {
    return this.service.createRequest(user, dto, toAuditActor(user));
  }

  @Get()
  @ApiOperation({
    summary: 'Danh sách yêu cầu dời trong phạm vi duyệt của người xem',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: SurveyDeadlineExtensionStatus,
  })
  @ApiResponse({ status: 200, description: 'Danh sách yêu cầu dời.' })
  @ApiResponse({ status: 403, description: 'Không có quyền duyệt.' })
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListSurveyDeadlineExtensionsQueryDto,
  ): Promise<SurveyDeadlineExtensionDto[]> {
    return this.service.listForReviewer(user, query);
  }

  @Get('review-access')
  @ApiOperation({
    summary: 'Người xem có quyền duyệt yêu cầu dời không + số yêu cầu đang chờ',
  })
  @ApiResponse({ status: 200, description: 'Quyền duyệt.' })
  getReviewAccess(
    @CurrentUser() user: JwtPayload,
  ): Promise<SurveyDeadlineExtensionReviewAccessDto> {
    return this.service.getReviewAccess(user);
  }

  @Get('class/:classId')
  @ApiOperation({ summary: 'Lịch sử yêu cầu dời của một lớp' })
  @ApiParam({ name: 'classId', description: 'Id lớp' })
  @ApiResponse({ status: 200, description: 'Lịch sử yêu cầu dời.' })
  listForClass(
    @CurrentUser() user: JwtPayload,
    @Param('classId') classId: string,
  ): Promise<SurveyDeadlineExtensionDto[]> {
    return this.service.listForClass(user, classId);
  }

  @Get('class/:classId/outstanding-surveys')
  @ApiOperation({
    summary:
      'Bài khảo sát lớp còn xin dời được (đã mở, có hạn, chưa báo cáo, không loại trừ)',
  })
  @ApiParam({ name: 'classId', description: 'Id lớp' })
  @ApiResponse({ status: 200, description: 'Danh sách id bài khảo sát.' })
  listOutstandingSurveys(
    @CurrentUser() user: JwtPayload,
    @Param('classId') classId: string,
  ): Promise<SurveyDeadlineExtensionOutstandingSurveysDto> {
    return this.service.listOutstandingSurveys(user, classId);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Duyệt nguyên văn yêu cầu dời' })
  @ApiParam({ name: 'id', description: 'Id yêu cầu dời' })
  @ApiResponse({ status: 201, description: 'Đã duyệt.' })
  @ApiResponse({ status: 403, description: 'Ngoài phạm vi hoặc tự duyệt.' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn chờ duyệt.' })
  approve(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<SurveyDeadlineExtensionDto> {
    return this.service.approveRequest(user, id, toAuditActor(user));
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Từ chối yêu cầu dời (bắt buộc lý do)' })
  @ApiParam({ name: 'id', description: 'Id yêu cầu dời' })
  @ApiBody({ type: RejectSurveyDeadlineExtensionDto })
  @ApiResponse({ status: 201, description: 'Đã từ chối.' })
  @ApiResponse({ status: 403, description: 'Ngoài phạm vi hoặc tự duyệt.' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn chờ duyệt.' })
  reject(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: RejectSurveyDeadlineExtensionDto,
  ): Promise<SurveyDeadlineExtensionDto> {
    return this.service.rejectRequest(user, id, dto, toAuditActor(user));
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Người gửi huỷ yêu cầu đang chờ' })
  @ApiParam({ name: 'id', description: 'Id yêu cầu dời' })
  @ApiResponse({ status: 201, description: 'Đã huỷ.' })
  @ApiResponse({ status: 403, description: 'Không phải người gửi.' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn chờ duyệt.' })
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<SurveyDeadlineExtensionDto> {
    return this.service.cancelRequest(user, id, toAuditActor(user));
  }
}
