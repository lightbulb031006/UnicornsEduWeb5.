import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { StaffRole, UserRole } from 'generated/enums';
import { AllowStaffRolesOnAdminRoutes } from 'src/auth/decorators/allow-staff-roles-on-admin.decorator';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { SALE_CS_HEAD_ROLE } from 'src/common/sale-cs-head-access';
import { MoodleStudentSyncService } from './moodle-student-sync.service';

@ApiTags('moodle-student-sync')
@Controller('moodle-student-sync')
@ApiCookieAuth('access_token')
@Roles(UserRole.admin)
// Cùng nhóm quyền với `POST /users/student` và các thao tác tạo / ghép tài khoản đối tác.
@AllowStaffRolesOnAdminRoutes(SALE_CS_HEAD_ROLE, StaffRole.customer_care)
export class MoodleStudentSyncController {
  constructor(private readonly sync: MoodleStudentSyncService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Trạng thái tích hợp Moodle THPTQG',
    description:
      '`enabled`: instance IT và `MOODLE_STUDENT_SYNC_ENABLED=true` (hiện checkbox / nút tạo tài khoản Moodle, ô Liên kết Moodle). `linkAvailable`: instance IT (hiện nút Ghép Moodle).',
  })
  @ApiResponse({
    status: 200,
    description: '`{ enabled: boolean, linkAvailable: boolean }`',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized.' })
  @ApiResponse({ status: 403, description: 'Forbidden.' })
  status() {
    return {
      enabled: this.sync.enabled,
      linkAvailable: this.sync.linkAvailable,
    };
  }

  @Get('username-check')
  @ApiOperation({
    summary: 'Kiểm tra tên đăng nhập dùng được cho tài khoản Moodle',
    description:
      'Moodle bật: kiểm tra luật username rồi hỏi Moodle username còn trống không (không giữ chỗ). Moodle tắt trả `enabled: false`.',
  })
  @ApiQuery({ name: 'username', required: true, example: 'minh.nguyen' })
  @ApiResponse({
    status: 200,
    description:
      '`{ enabled, username, available, reason: null | INVALID_FORMAT | TAKEN, message }`',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized.' })
  @ApiResponse({ status: 403, description: 'Forbidden.' })
  @ApiResponse({
    status: 503,
    description:
      '`code: MOODLE_UNAVAILABLE` — Moodle không phản hồi hoặc chưa cấu hình MOODLE_API_KEY.',
  })
  checkUsername(@Query('username') username: string) {
    return this.sync.checkUsername(username ?? '');
  }
}
