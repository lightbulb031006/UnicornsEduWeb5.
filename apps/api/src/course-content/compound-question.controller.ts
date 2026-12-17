import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { StaffRole, UserRole } from 'generated/enums';
import { AllowStaffRolesOnAdminRoutes } from 'src/auth/decorators/allow-staff-roles-on-admin.decorator';
import {
  CurrentUser,
  type JwtPayload,
} from 'src/auth/decorators/current-user.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import {
  CompoundQuestionCreateDto,
  CompoundQuestionResponseDto,
  CompoundQuestionUpdateDto,
  LessonLayoutDto,
} from 'src/dtos/course-content.dto';
import { CompoundQuestionService } from './compound-question.service';

const COURSE_CONTENT_FORBIDDEN =
  'Không thuộc đội chuyên môn của khoá. Dạy lớp không đồng nghĩa soạn giáo án.';

const actorOf = (user: JwtPayload) => ({
  userId: user.id,
  userEmail: user.email,
  roleType: user.roleType,
});

/**
 * Câu lớn (hồ sơ JP): yêu cầu chung + các ý trong tiết thực hành hoặc bài tập
 * ôn nhẹ của tiết lý thuyết, và bố cục tiết (thứ tự câu / câu lớn / ý).
 */
@Controller('lessons/:lessonId')
@ApiTags('compound-questions')
@ApiCookieAuth('access_token')
@Roles(UserRole.admin)
@AllowStaffRolesOnAdminRoutes(
  StaffRole.lesson_plan,
  StaffRole.lesson_plan_head,
  StaffRole.teacher,
)
export class CompoundQuestionController {
  constructor(private readonly compounds: CompoundQuestionService) {}

  @Get('compound-questions')
  @ApiOperation({ summary: 'Danh sách câu lớn của tiết' })
  @ApiParam({ name: 'lessonId', description: 'ID tiết' })
  @ApiResponse({ status: 200, description: 'Danh sách câu lớn theo thứ tự.' })
  @ApiResponse({ status: 403, description: COURSE_CONTENT_FORBIDDEN })
  @ApiResponse({ status: 404, description: 'Tiết không tồn tại.' })
  list(
    @CurrentUser() user: JwtPayload,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
  ): Promise<CompoundQuestionResponseDto[]> {
    return this.compounds.list(lessonId, actorOf(user));
  }

  @Post('compound-questions')
  @ApiOperation({ summary: 'Tạo câu lớn ở cuối tiết (chỉ hồ sơ JP)' })
  @ApiParam({ name: 'lessonId', description: 'ID tiết' })
  @ApiBody({ type: CompoundQuestionCreateDto })
  @ApiResponse({ status: 201, description: 'Đã tạo câu lớn.' })
  @ApiResponse({
    status: 400,
    description: 'Dữ liệu không hợp lệ / hồ sơ không có câu lớn.',
  })
  @ApiResponse({ status: 403, description: COURSE_CONTENT_FORBIDDEN })
  @ApiResponse({ status: 404, description: 'Tiết không tồn tại.' })
  create(
    @CurrentUser() user: JwtPayload,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Body() dto: CompoundQuestionCreateDto,
  ): Promise<CompoundQuestionResponseDto> {
    return this.compounds.create(lessonId, dto, actorOf(user));
  }

  @Patch('compound-questions/:compoundId')
  @ApiOperation({ summary: 'Sửa yêu cầu / trọng số câu lớn' })
  @ApiParam({ name: 'lessonId', description: 'ID tiết' })
  @ApiParam({ name: 'compoundId', description: 'ID câu lớn' })
  @ApiBody({ type: CompoundQuestionUpdateDto })
  @ApiResponse({ status: 200, description: 'Đã sửa câu lớn.' })
  @ApiResponse({ status: 403, description: COURSE_CONTENT_FORBIDDEN })
  @ApiResponse({ status: 404, description: 'Câu lớn không có trong tiết.' })
  update(
    @CurrentUser() user: JwtPayload,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Param('compoundId', ParseUUIDPipe) compoundId: string,
    @Body() dto: CompoundQuestionUpdateDto,
  ): Promise<CompoundQuestionResponseDto> {
    return this.compounds.update(lessonId, compoundId, dto, actorOf(user));
  }

  @Delete('compound-questions/:compoundId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Gỡ câu lớn khỏi tiết (gỡ cả các ý; câu vẫn ở ngân hàng)',
  })
  @ApiParam({ name: 'lessonId', description: 'ID tiết' })
  @ApiParam({ name: 'compoundId', description: 'ID câu lớn' })
  @ApiResponse({ status: 204, description: 'Đã gỡ câu lớn.' })
  @ApiResponse({ status: 403, description: COURSE_CONTENT_FORBIDDEN })
  @ApiResponse({ status: 404, description: 'Câu lớn không có trong tiết.' })
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Param('compoundId', ParseUUIDPipe) compoundId: string,
  ): Promise<void> {
    return this.compounds.remove(lessonId, compoundId, actorOf(user));
  }

  @Put('layout')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Đặt lại bố cục tiết: thứ tự câu / câu lớn ở cấp ngoài cùng, ý thuộc câu lớn nào và thứ tự ý',
  })
  @ApiParam({ name: 'lessonId', description: 'ID tiết' })
  @ApiBody({ type: LessonLayoutDto })
  @ApiResponse({ status: 204, description: 'Đã lưu bố cục.' })
  @ApiResponse({
    status: 400,
    description:
      'Bố cục thiếu/lặp câu hoặc câu lớn, câu thuộc bộ trong câu lớn, bộ không liền khối.',
  })
  @ApiResponse({ status: 403, description: COURSE_CONTENT_FORBIDDEN })
  setLayout(
    @CurrentUser() user: JwtPayload,
    @Param('lessonId', ParseUUIDPipe) lessonId: string,
    @Body() dto: LessonLayoutDto,
  ): Promise<void> {
    return this.compounds.setLayout(lessonId, dto.items, actorOf(user));
  }
}
