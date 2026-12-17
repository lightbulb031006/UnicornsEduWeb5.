import { SALE_CS_HEAD_ROLE } from 'src/common/sale-cs-head-access';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { StaffRole, UserRole } from 'generated/enums';
import {
  CurrentUser,
  type JwtPayload,
} from '../auth/decorators/current-user.decorator';
import { AllowStaffRolesOnAdminRoutes } from '../auth/decorators/allow-staff-roles-on-admin.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  CreateStudentGalleryItemDto,
  ReorderStudentGalleryDto,
  UpdateStudentGalleryItemDto,
} from '../dtos/student-gallery.dto';
import { ParseStudentIdPipe } from '../common/pipes/parse-entity-id.pipe';
import {
  buildImageUploadFileFilter,
  DEFAULT_MAX_IMAGE_BYTES,
} from '../storage/supabase-storage';
import { StudentGalleryService } from './student-gallery.service';

const imageUploadInterceptor = FileInterceptor('image', {
  limits: { fileSize: DEFAULT_MAX_IMAGE_BYTES },
  fileFilter: buildImageUploadFileFilter({
    defaultFieldLabel: 'Ảnh gallery',
    labelsByFieldName: { image: 'Ảnh gallery' },
  }),
});

@ApiTags('student-gallery')
@ApiCookieAuth('access_token')
@Controller('student/:studentId/gallery')
@Roles(UserRole.admin)
// Mutations (create/update/delete/upload/reorder): Admin, Trưởng phòng Sale & CSKH
// và CSKH (12/2026 — CSKH chỉ học sinh mình đang chăm sóc, chặn ở
// `assertCanEditStudentGallery`). accountant_income chỉ xem (xem `list()`).
@AllowStaffRolesOnAdminRoutes(SALE_CS_HEAD_ROLE, StaffRole.customer_care)
export class StudentGalleryController {
  constructor(private readonly galleryService: StudentGalleryService) {}

  @Get()
  // Viewing must match whoever can view the student profile itself
  // (GET student/:id also allows accountant_income on admin routes).
  @AllowStaffRolesOnAdminRoutes(
    SALE_CS_HEAD_ROLE,
    StaffRole.customer_care,
    StaffRole.accountant_income,
  )
  @ApiOperation({ summary: 'List student gallery items' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiResponse({
    status: 200,
    description: 'Gallery items ordered by sortOrder.',
  })
  list(@Param('studentId', new ParseStudentIdPipe()) studentId: string) {
    return this.galleryService.list(studentId);
  }

  @Post()
  @ApiOperation({ summary: 'Create student gallery item' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiBody({ type: CreateStudentGalleryItemDto })
  @ApiResponse({ status: 201, description: 'Created gallery item.' })
  async create(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Body() body: CreateStudentGalleryItemDto,
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.create(studentId, body);
  }

  @Patch(':itemId')
  @ApiOperation({ summary: 'Update student gallery caption/sortOrder' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiParam({ name: 'itemId', description: 'Gallery item UUID' })
  @ApiBody({ type: UpdateStudentGalleryItemDto })
  async update(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() body: UpdateStudentGalleryItemDto,
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.update(studentId, itemId, body);
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete student gallery item (and storage image)' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiParam({ name: 'itemId', description: 'Gallery item UUID' })
  async remove(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.remove(studentId, itemId);
  }

  @Put('reorder')
  @ApiOperation({ summary: 'Reorder student gallery items' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiBody({ type: ReorderStudentGalleryDto })
  async reorder(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Body() body: ReorderStudentGalleryDto,
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.reorder(studentId, body);
  }

  @Post(':itemId/image')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(imageUploadInterceptor)
  @ApiOperation({ summary: 'Upload/replace student gallery image' })
  @ApiConsumes('multipart/form-data')
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiParam({ name: 'itemId', description: 'Gallery item UUID' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: { image: { type: 'string', format: 'binary' } },
    },
  })
  async uploadImage(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @UploadedFile()
    file?: { buffer: Buffer; mimetype: string; size: number },
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.uploadImage(studentId, itemId, file);
  }

  @Delete(':itemId/image')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear student gallery image' })
  @ApiParam({ name: 'studentId', description: 'Student id (UNIST-…)' })
  @ApiParam({ name: 'itemId', description: 'Gallery item UUID' })
  async deleteImage(
    @CurrentUser() user: JwtPayload,
    @Param('studentId', new ParseStudentIdPipe()) studentId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    await this.galleryService.assertCanEditStudentGallery(studentId, {
      userId: user.id,
      roleType: user.roleType,
    });
    return this.galleryService.deleteImage(studentId, itemId);
  }
}
