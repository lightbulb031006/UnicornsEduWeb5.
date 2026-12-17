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
import { UserRole } from 'generated/enums';
import {
  CurrentUser,
  type JwtPayload,
} from 'src/auth/decorators/current-user.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import {
  CreateLessonTaskProgressReportDto,
  ListLessonTaskProgressReportsQueryDto,
  type LessonTaskProgressReportDto,
  type LessonTaskProgressStateDto,
  type LessonTaskReportWarningDto,
} from 'src/dtos/lesson-task-progress-report.dto';
import { LessonTaskProgressReportService } from './lesson-task-progress-report.service';

/** **Báo cáo tiến độ giáo án** (CONTEXT.md). Chỉ instance IT. */
@Controller('lesson-task-progress-reports')
@ApiTags('lesson')
@ApiCookieAuth('access_token')
@Roles(UserRole.staff, UserRole.admin)
export class LessonTaskProgressReportController {
  constructor(private readonly service: LessonTaskProgressReportService) {}

  @Get('my-warnings')
  @ApiOperation({
    summary: 'Task giáo án của tôi tới / sắp tới mốc báo cáo',
    description:
      'blocking=true khi mốc ≤ hôm nay (giờ VN) — popup chặn không «Để sau»; false khi mốc là ngày mai (nhắc). Instance khác IT trả [].',
  })
  @ApiResponse({ status: 200, description: 'Danh sách task cần báo cáo.' })
  getMyWarnings(
    @CurrentUser() user: JwtPayload,
  ): Promise<LessonTaskReportWarningDto[]> {
    return this.service.getMyWarnings(user);
  }

  @Get()
  @ApiOperation({
    summary: 'Mọi báo cáo tiến độ (Admin, Trưởng ban Chuyên môn)',
  })
  @ApiQuery({ name: 'is_done', required: false, type: Boolean })
  @ApiResponse({ status: 200, description: 'Danh sách báo cáo.' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem.' })
  listAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListLessonTaskProgressReportsQueryDto,
  ): Promise<LessonTaskProgressReportDto[]> {
    return this.service.listAll(user, query);
  }

  @Get('tasks/:taskId')
  @ApiOperation({ summary: 'Mốc báo cáo + lịch sử báo cáo của một task' })
  @ApiParam({ name: 'taskId', description: 'Id task giáo án' })
  @ApiResponse({ status: 200, description: 'Trạng thái báo cáo.' })
  @ApiResponse({
    status: 403,
    description: 'Không phải nhân sự thực hiện / quản lý.',
  })
  getTaskState(
    @CurrentUser() user: JwtPayload,
    @Param('taskId') taskId: string,
  ): Promise<LessonTaskProgressStateDto> {
    return this.service.getTaskState(user, taskId);
  }

  @Post('tasks/:taskId')
  @ApiOperation({
    summary: 'Nộp báo cáo tiến độ cho mốc hiện tại',
    description:
      'Đã xong → task completed. Chưa xong → bắt buộc lý do + ngày dự kiến xong (sau hôm nay), ngày đó thành mốc kế tiếp. Nộp là gỡ chặn ngay cho mọi nhân sự thực hiện.',
  })
  @ApiParam({ name: 'taskId', description: 'Id task giáo án' })
  @ApiBody({ type: CreateLessonTaskProgressReportDto })
  @ApiResponse({ status: 201, description: 'Đã nộp; trả trạng thái mới.' })
  @ApiResponse({
    status: 400,
    description: 'Thiếu lý do / ngày, hoặc task không cần báo cáo.',
  })
  @ApiResponse({ status: 403, description: 'Không phải nhân sự thực hiện.' })
  @ApiResponse({ status: 409, description: 'Mốc vừa được người khác nộp.' })
  submit(
    @CurrentUser() user: JwtPayload,
    @Param('taskId') taskId: string,
    @Body() dto: CreateLessonTaskProgressReportDto,
  ): Promise<LessonTaskProgressStateDto> {
    return this.service.submit(user, taskId, dto, {
      userId: user.id,
      userEmail: user.email,
      roleType: user.roleType,
    });
  }
}
