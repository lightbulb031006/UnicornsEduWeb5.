import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from 'generated/enums';
import {
  CurrentUser,
  type JwtPayload,
} from 'src/auth/decorators/current-user.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { ParseClassIdPipe } from 'src/common/pipes/parse-entity-id.pipe';
import { CreateStaffOpsMakeupSessionDto } from 'src/dtos/session.dto';
import {
  StaffOpsMakeupSessionResult,
  StaffOpsMakeupSessionService,
} from './staff-ops-makeup-session.service';

@Controller('staff-ops/classes')
@ApiTags('staff-ops-classes')
@ApiCookieAuth('access_token')
@Roles(UserRole.staff, UserRole.admin)
export class StaffOpsMakeupSessionController {
  constructor(
    private readonly staffOpsMakeupSessionService: StaffOpsMakeupSessionService,
  ) {}

  @Post(':id/makeup-sessions')
  @ApiOperation({
    summary: 'Tạo buổi học lệch lịch như buổi bù cho một cảnh báo chưa dạy',
    description:
      'Một request: (1) lưu giải trình vắng cho buổi gốc nếu chưa có (`makeupExplanationReason` bắt buộc khi đó), (2) tạo buổi bù đúng ngày/giờ buổi học với ngày gốc = `makeupOriginalDate`, (3) tạo buổi học (cùng body/luật như `POST /staff-ops/classes/:classId/sessions`) và link `linkedSessionId`. Bước sau lỗi thì hoàn tác bước trước. Quyền như tạo buổi: gia sư chỉ buổi của mình, Admin / Quản lý lớp chọn gia sư của lớp.',
  })
  @ApiParam({ name: 'id', description: 'Class id' })
  @ApiBody({ type: CreateStaffOpsMakeupSessionDto })
  @ApiResponse({
    status: 201,
    description: '{ session, makeupEvent } — buổi học và buổi bù đã liên kết.',
  })
  @ApiResponse({
    status: 400,
    description:
      'Buổi gốc không còn trong cảnh báo chưa dạy; thiếu lý do giải trình; thiếu giờ; hoặc lỗi validate buổi học.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Không phải Admin / gia sư của lớp / Quản lý lớp; gia sư chọn gia sư khác; hoặc lớp chưa nộp khảo sát.',
  })
  createMakeupSession(
    @CurrentUser() user: JwtPayload,
    @Param('id', new ParseClassIdPipe()) id: string,
    @Body() dto: CreateStaffOpsMakeupSessionDto,
  ): Promise<StaffOpsMakeupSessionResult> {
    return this.staffOpsMakeupSessionService.createMakeupSessionForStaff(
      { id: user.id, roleType: user.roleType },
      id,
      dto,
      {
        userId: user.id,
        userEmail: user.email,
        roleType: user.roleType,
      },
    );
  }
}
