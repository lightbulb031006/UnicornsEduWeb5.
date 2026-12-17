import { lockOneTimeStudentPackages } from 'src/common/one-time-package-lock';
import { hasSaleCsHeadAccess } from 'src/common/sale-cs-head-access';
import { assertNotEditingOwnCompensation } from 'src/common/staff-role-policy';
import { normalizeCustomerCareProfitPercent } from 'src/customer-care/customer-care-profit-percent';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { UniojStudentSyncService } from 'src/unioj-student-sync/unioj-student-sync.service';
import { StudentAccessSyncService } from 'src/student-access-sync/student-access-sync.service';
import { MoodleStudentSyncService } from 'src/moodle-student-sync/moodle-student-sync.service';
import type { Prisma } from '../../generated/client';
import {
  assertClassTuitionBeforeFirstStudent,
  findClassIdsWithoutActiveStudents,
} from 'src/common/class-first-student-tuition';
import {
  generateStudentId,
  generateStaffId,
  isEntityIdUniqueConstraintError,
} from 'src/common/entity-id';
import { StaffRole, StudentClassStatus, UserRole } from 'generated/enums';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from 'src/action-history/action-history.service';
import { AuthService } from 'src/auth/auth.service';
import { StaffService } from 'src/staff/staff.service';
import type { PublicRequestOrigin } from 'src/mail/public-frontend-url';
import { STAFF_DATA_CONSENT_VERSION } from 'src/auth/constants';
import {
  UpdateMyProfileDto,
  UpdateMyStaffProfileDto,
  UpdateMyStudentProfileDto,
} from 'src/dtos/profile.dto';
import {
  AdminCreateStaffUserDto,
  AdminCreateStudentUserDto,
  AdminCreateUserDto,
  type AccountHandleResultDto,
  GetUsersQueryDto,
  UpdateUserDto,
} from 'src/dtos/user.dto';
import { changeAccountHandleInTx } from './account-handle';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  assertStaffCreateAllowed,
  assertStaffRoleChangeAllowed,
  assertUserRoleTypeChangeAllowed,
  resolveStaffPolicyActor,
} from 'src/common/staff-role-policy';
import type {
  StudentClassCardDto,
  StudentClassDetailDto,
} from 'src/dtos/student.dto';
import { ACTIVE_STANDING_TEACHER } from 'src/class/standing-teacher-filter';
import { createClassCoverSignedUrl } from 'src/class/class-cover.storage';
import {
  mapStudentClassCard,
  standingTeacherNames,
} from './student-class-card.util';
import {
  createSignedStorageUrl,
  normalizeHttpHttpsUrl,
  removeStorageObjects,
  uploadStorageObject,
  type UploadableFile,
  validateImageFile,
} from 'src/storage/supabase-storage';
import {
  bakeDiagonalWatermark,
  buildAvatarWatermarkedPath,
} from 'src/storage/image-watermark';
import {
  AVATAR_PUBLIC_BUCKET,
  AVATAR_STORAGE_BUCKET,
} from 'src/storage/media-buckets';
import {
  getUserFullNameFromParts,
  getPreferredUserFullName,
  splitFullName,
} from 'src/common/user-name.util';
import { releaseCustomerCareAssignmentsOnRoleRemovalInTx } from 'src/customer-care/customer-care-role-release';

type UserAuditClient = Prisma.TransactionClient | PrismaService;
const AVATAR_STORAGE_PATH_SEGMENT = 'avatar';
const AVATAR_SIGNED_URL_TTL_SECONDS = 60 * 60;

function normalizeOptionalText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

// Hoist ở module scope: tránh dựng lại Object.values(StaffRole) mỗi phần tử filter.
const STAFF_ROLE_VALUES = new Set<StaffRole>(Object.values(StaffRole));

const STANDING_TEACHER_NAME_SELECT = {
  where: ACTIVE_STANDING_TEACHER,
  select: {
    teacher: {
      select: { user: { select: { first_name: true, last_name: true } } },
    },
  },
} satisfies Prisma.Class$teachersArgs;

/** Tài khoản đối tác vừa tạo cho học sinh mới; `externalId` = mã hồ sơ sẽ lưu. */
interface NewStudentPartnerAccounts {
  externalId: string;
  uniojUsername: string | null;
  moodleUsername: string | null;
}

function partnerUsernameWrite(partner: {
  uniojUsername: string | null;
  moodleUsername: string | null;
}): { uniojUsername?: string; moodleUsername?: string } {
  return {
    ...(partner.uniojUsername ? { uniojUsername: partner.uniojUsername } : {}),
    ...(partner.moodleUsername
      ? { moodleUsername: partner.moodleUsername }
      : {}),
  };
}

@Injectable()
export class UserService {
  private readonly logger = new Logger(UserService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly authService: AuthService,
    private readonly staffService: StaffService,
    @Optional()
    private readonly uniojStudentSync?: UniojStudentSyncService,
    @Optional()
    private readonly studentAccessSync?: StudentAccessSyncService,
    @Optional()
    private readonly moodleStudentSync?: MoodleStudentSyncService,
  ) {}

  private buildAvatarStoragePath(userId: string) {
    return `users/${userId}/${AVATAR_STORAGE_PATH_SEGMENT}`;
  }

  private async createAvatarSignedUrl(path?: string | null) {
    return createSignedStorageUrl({
      bucket: AVATAR_STORAGE_BUCKET,
      path,
      expiresIn: AVATAR_SIGNED_URL_TTL_SECONDS,
    });
  }

  private validateAvatarImageFile(file: UploadableFile | undefined) {
    validateImageFile(file, 'Ảnh đại diện');
  }

  private async attachProfileMediaUrls<
    T extends {
      avatarPath?: string | null;
      first_name?: string | null;
      last_name?: string | null;
      accountHandle?: string | null;
      email?: string | null;
      staffInfo?: Record<string, unknown> | null;
    },
  >(profile: T) {
    const fullName = getPreferredUserFullName(profile) ?? null;
    const avatarUrl = await this.createAvatarSignedUrl(profile.avatarPath);

    return {
      ...profile,
      fullName,
      avatarUrl,
      staffInfo: profile.staffInfo
        ? {
            ...profile.staffInfo,
            fullName: fullName ?? '',
          }
        : profile.staffInfo,
    };
  }

  private sanitizeUser<
    T extends {
      passwordHash: string | null;
      refreshToken: string | null;
      emailVerified?: boolean | null;
      phoneVerified?: boolean | null;
    },
  >(user: T): Omit<T, 'passwordHash' | 'refreshToken'> {
    const { passwordHash, refreshToken, ...safeUser } = user;
    void passwordHash;
    void refreshToken;
    return {
      ...safeUser,
      emailVerified: Boolean(safeUser.emailVerified),
      phoneVerified: Boolean(safeUser.phoneVerified),
    };
  }

  private serializeUserDetail<
    T extends {
      passwordHash: string | null;
      refreshToken: string | null;
      accountHandle: string;
      email: string;
      first_name?: string | null;
      last_name?: string | null;
      staffInfo?: { id: string; roles?: StaffRole[] | null } | null;
      studentInfo?: { id: string } | null;
    },
  >(user: T) {
    const sanitized = this.sanitizeUser(user);

    return {
      ...sanitized,
      fullName: getPreferredUserFullName(sanitized) ?? null,
      staffInfo: user.staffInfo
        ? {
            id: user.staffInfo.id,
            roles: user.staffInfo.roles ?? [],
          }
        : null,
      studentInfo: user.studentInfo ? { id: user.studentInfo.id } : null,
    };
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private async withEntityIdRetry<T>(operation: () => Promise<T>): Promise<T> {
    const maxAttempts = 5;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        if (!isEntityIdUniqueConstraintError(error)) {
          throw error;
        }
        lastError = error;
      }
    }

    throw new BadRequestException(
      'Could not generate a unique entity id. Please retry.',
      { cause: lastError },
    );
  }

  private isNotFoundError(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2025'
    );
  }

  private async generateAutoStaffCccdNumber(tx: Prisma.TransactionClient) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = `${Date.now().toString().slice(-10)}${Math.floor(
        Math.random() * 100,
      )
        .toString()
        .padStart(2, '0')}`;
      const existing = await tx.staffInfo.findUnique({
        where: { cccdNumber: candidate },
        select: { id: true },
      });
      if (!existing) {
        return candidate;
      }
    }

    throw new InternalServerErrorException(
      'Không thể tạo số CCCD mặc định cho hồ sơ nhân sự.',
    );
  }

  private getUserAuditSnapshot(db: UserAuditClient, userId: string) {
    return db.user.findUnique({
      where: { id: userId },
      include: {
        staffInfo: true,
        studentInfo: true,
      },
    });
  }

  private getStaffAuditSnapshot(db: UserAuditClient, staffId: string) {
    return db.staffInfo.findUnique({
      where: { id: staffId },
    });
  }

  private getStudentAuditSnapshot(db: UserAuditClient, studentId: string) {
    return db.studentInfo.findUnique({
      where: { id: studentId },
    });
  }

  private getPreferredProfileFullName(user: {
    first_name?: string | null;
    last_name?: string | null;
    accountHandle: string;
    email: string;
  }) {
    return getPreferredUserFullName(user) ?? user.email;
  }

  private normalizeSelfStaffNameInput(dto: UpdateMyStaffProfileDto) {
    if (dto.full_name !== undefined) {
      const normalizedFullName = dto.full_name.trim();
      if (!normalizedFullName) {
        throw new BadRequestException('Tên nhân sự không được để trống.');
      }

      return splitFullName(normalizedFullName);
    }

    const payload: {
      first_name?: string;
      last_name?: string | null;
    } = {};

    if (dto.first_name !== undefined) {
      const firstName = dto.first_name.trim();
      if (!firstName) {
        throw new BadRequestException('first_name không được để trống.');
      }
      payload.first_name = firstName;
    }

    if (dto.last_name !== undefined) {
      const lastName = dto.last_name.trim();
      payload.last_name = lastName || null;
    }

    return payload;
  }

  private normalizeStaffRoles(staffRoles?: StaffRole[]) {
    if (!Array.isArray(staffRoles)) {
      return undefined;
    }

    const normalizedRoles = Array.from(
      new Set(
        staffRoles.filter((role): role is StaffRole =>
          STAFF_ROLE_VALUES.has(role),
        ),
      ),
    );

    return normalizedRoles;
  }

  private buildUserSearchWhere(search?: string): Prisma.UserWhereInput {
    const trimmedSearch = search?.trim();
    if (!trimmedSearch) {
      return {};
    }

    const tokens = trimmedSearch
      .split(/\s+/)
      .map((token) => token.trim())
      .filter(Boolean)
      .slice(0, 5);

    if (tokens.length === 0) {
      return {};
    }

    return {
      AND: tokens.map((token) => ({
        OR: [
          {
            accountHandle: {
              contains: token,
              mode: 'insensitive',
            },
          },
          {
            email: {
              contains: token,
              mode: 'insensitive',
            },
          },
          {
            phone: {
              contains: token,
              mode: 'insensitive',
            },
          },
          {
            first_name: {
              contains: token,
              mode: 'insensitive',
            },
          },
          {
            last_name: {
              contains: token,
              mode: 'insensitive',
            },
          },
        ],
      })),
    };
  }

  async getUsers(query: GetUsersQueryDto) {
    const parsedPage = Number(query.page);
    const parsedLimit = Number(query.limit);
    const page =
      Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, 100)
        : 20;
    const where = this.buildUserSearchWhere(query.search);
    const total = await this.prisma.user.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const users = await this.prisma.user.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: {
        staffInfo: { select: { id: true } },
        studentInfo: { select: { id: true } },
      },
    });

    return {
      data: users.map((user) => {
        const { staffInfo, studentInfo, ...safeUser } = user;

        return {
          ...this.sanitizeUser(safeUser),
          fullName: getPreferredUserFullName(user) ?? null,
          staffInfo: staffInfo ? { id: staffInfo.id } : null,
          studentInfo: studentInfo ? { id: studentInfo.id } : null,
        };
      }),
      meta: { total, page: safePage, limit },
    };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        staffInfo: { select: { id: true, roles: true } },
        studentInfo: { select: { id: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.serializeUserDetail(user);
  }

  async createUser(
    data: AdminCreateUserDto,
    auditActor?: ActionHistoryActor,
    emailLinkOrigin?: PublicRequestOrigin,
  ) {
    const nextRoleType = data.roleType ?? UserRole.guest;
    if (nextRoleType === UserRole.student && !getUserFullNameFromParts(data)) {
      throw new BadRequestException('Vui lòng nhập tên học sinh.');
    }

    // Chặn trước khi tạo user pending, tránh tạo xong mới 403.
    await this.assertRoleWriteAllowed(auditActor, {
      targetStaffId: null,
      previousRoleType: null,
      nextRoleType,
      previousStaffRoles: [],
      nextStaffRoles:
        nextRoleType === UserRole.staff ? (data.staffRoles ?? []) : [],
    });

    if (
      nextRoleType !== UserRole.student &&
      (data.create_unioj_account || data.create_moodle_account)
    ) {
      throw new BadRequestException(
        'Chỉ tạo tài khoản OJ / Moodle cho người dùng là học sinh.',
      );
    }
    // Học sinh: tài khoản đối tác đã chọn phải tạo TRƯỚC khi ghi gì trên LMS
    // (giống `createStudentUser`).
    const partner =
      nextRoleType === UserRole.student
        ? await this.provisionPartnerAccountsForNewStudent({
            ...data,
            first_name: data.first_name ?? '',
            last_name: data.last_name ?? '',
          })
        : null;

    try {
      return await this.createUserAfterPartnerProvision(
        data,
        nextRoleType,
        partner,
        auditActor,
        emailLinkOrigin,
      );
    } catch (error) {
      this.logPartnerOrphan(partner);
      throw error;
    }
  }

  private async createUserAfterPartnerProvision(
    data: AdminCreateUserDto,
    nextRoleType: UserRole,
    partner: NewStudentPartnerAccounts | null,
    auditActor?: ActionHistoryActor,
    emailLinkOrigin?: PublicRequestOrigin,
  ) {
    const response =
      await this.authService.createPendingUserWithVerificationEmail(data, {
        auditActor,
        createDescription: 'Tạo người dùng từ trang quản trị',
        updateDescription: 'Cập nhật user pending từ trang quản trị',
        successMessage: data.emailVerified
          ? 'Tạo user thành công (đã xác thực email).'
          : 'Tạo user thành công. Email xác thực đã được gửi.',
        emailVerified: data.emailVerified,
        emailLinkOrigin,
      });

    if (nextRoleType === UserRole.guest) {
      return response;
    }

    const createdUser = await this.prisma.user.findUnique({
      where: { email: data.email },
      select: { id: true },
    });

    if (!createdUser) {
      throw new InternalServerErrorException(
        'Không tìm thấy user vừa tạo để cập nhật phân quyền.',
      );
    }

    const roleUpdate: UpdateUserDto = {
      id: createdUser.id,
      roleType: nextRoleType,
      ...(nextRoleType === UserRole.staff && data.staffRoles
        ? { staffRoles: data.staffRoles }
        : {}),
      ...(data.emailVerified !== undefined
        ? { emailVerified: data.emailVerified }
        : {}),
    };
    if (partner) {
      await this.updateUser(roleUpdate, auditActor, {
        newStudentProfile: partner,
      });
      // User pending có sẵn hồ sơ (externalId = mã hồ sơ đó) → `updateUser` không
      // tạo hồ sơ mới, gắn username đối tác vào hồ sơ có sẵn.
      // Tài khoản đối tác tạo không kèm quyền: cấp quyền theo hồ sơ (outbox, cron gửi).
      // Cùng transaction để không có hồ sơ mang username đối tác mà thiếu lệnh quyền.
      await this.prisma.$transaction(async (tx) => {
        await tx.studentInfo.updateMany({
          where: { id: partner.externalId, userId: createdUser.id },
          data: partnerUsernameWrite(partner),
        });
        await this.studentAccessSync?.enqueueAccessSync(tx, [
          partner.externalId,
        ]);
      });
    } else {
      await this.updateUser(roleUpdate, auditActor);
    }

    return response;
  }

  /**
   * Người chăm sóc của học sinh mới tạo:
   * - CSKH thuần: luôn là chính người tạo, % mặc định trên hồ sơ; không được
   *   chọn người khác hay tự đặt % (luật không tự sửa thu nhập của mình).
   *   Học sinh đã có Người chăm sóc (user pending cũ) thì giữ nguyên.
   * - Admin / Trưởng phòng Sale & CSKH: tuỳ chọn `customer_care_staff_id`;
   *   bỏ trống % thì dùng % mặc định của CSKH được chọn.
   */
  private async resolveNewStudentCustomerCareAssignment(
    data: AdminCreateStudentUserDto,
    actor: ActionHistoryActor | undefined,
    creatorCustomerCareStaff: Awaited<
      ReturnType<UserService['resolveCreatorCustomerCareStaff']>
    >,
  ): Promise<{
    staffId: string;
    profitPercent: Prisma.Decimal | null;
    keepExisting: boolean;
  } | null> {
    const requestedStaffId = data.customer_care_staff_id ?? null;
    const requestedPercent = data.customer_care_profit_percent;

    if (creatorCustomerCareStaff) {
      if (
        (requestedStaffId &&
          requestedStaffId !== creatorCustomerCareStaff.id) ||
        requestedPercent !== undefined
      ) {
        throw new ForbiddenException(
          'CSKH tạo học sinh thì tự là Người chăm sóc với % mặc định. Đổi người hoặc % nhờ admin/Trưởng phòng Sale & CSKH.',
        );
      }
      return {
        staffId: creatorCustomerCareStaff.id,
        profitPercent:
          creatorCustomerCareStaff.customerCareDefaultProfitPercent,
        keepExisting: true,
      };
    }

    if (!requestedStaffId) {
      if (requestedPercent !== undefined) {
        throw new BadRequestException(
          'Hãy chọn nhân sự CSKH trước khi nhập tỷ lệ lợi nhuận.',
        );
      }
      return null;
    }

    const customerCareStaff = await this.prisma.staffInfo.findUnique({
      where: { id: requestedStaffId },
      select: { id: true, roles: true, customerCareDefaultProfitPercent: true },
    });
    if (!customerCareStaff) {
      throw new NotFoundException('Không tìm thấy nhân sự CSKH đã chọn.');
    }
    if (!customerCareStaff.roles.includes(StaffRole.customer_care)) {
      throw new BadRequestException('Nhân sự đã chọn không có vai trò CSKH.');
    }

    if (requestedPercent !== undefined && actor?.userId) {
      const actorStaff = await this.prisma.staffInfo.findUnique({
        where: { userId: actor.userId },
        select: { id: true, roles: true },
      });
      assertNotEditingOwnCompensation(
        {
          isAdmin:
            actor.roleType === UserRole.admin ||
            Boolean(actorStaff?.roles.includes(StaffRole.admin)),
          staffId: actorStaff?.id ?? null,
          roles: actorStaff?.roles ?? [],
        },
        [customerCareStaff.id],
      );
    }

    return {
      staffId: customerCareStaff.id,
      profitPercent:
        requestedPercent !== undefined
          ? (normalizeCustomerCareProfitPercent(requestedPercent) ?? null)
          : customerCareStaff.customerCareDefaultProfitPercent,
      keepExisting: false,
    };
  }

  /**
   * CSKH thuần (không kèm admin/trợ lí) tạo học sinh thì trả hồ sơ để gán làm
   * Người chăm sóc; admin/trợ lí tự chọn Người chăm sóc nên trả null.
   */
  private async resolveCreatorCustomerCareStaff(actor?: ActionHistoryActor) {
    if (!actor?.userId || actor.roleType === UserRole.admin) {
      return null;
    }

    const staff = await this.prisma.staffInfo.findUnique({
      where: { userId: actor.userId },
      select: {
        id: true,
        roles: true,
        customerCareDefaultProfitPercent: true,
      },
    });
    if (
      !staff?.roles.includes(StaffRole.customer_care) ||
      staff.roles.includes(StaffRole.admin) ||
      hasSaleCsHeadAccess(staff.roles)
    ) {
      return null;
    }

    return staff;
  }

  async createStudentUser(
    data: AdminCreateStudentUserDto,
    auditActor?: ActionHistoryActor,
    emailLinkOrigin?: PublicRequestOrigin,
  ) {
    const classIds = Array.from(new Set(data.class_ids));
    const creatorCustomerCareStaff =
      await this.resolveCreatorCustomerCareStaff(auditActor);
    if (creatorCustomerCareStaff && classIds.length > 0) {
      throw new ForbiddenException(
        'CSKH không được xếp lớp khi tạo học sinh. Nhờ admin/Trưởng phòng Sale & CSKH xếp lớp sau.',
      );
    }
    // Kiểm tra Người chăm sóc TRƯỚC khi tạo tài khoản: sai quyền/sai người thì
    // không để lại user pending mồ côi.
    const customerCareAssignment =
      await this.resolveNewStudentCustomerCareAssignment(
        data,
        auditActor,
        creatorCustomerCareStaff,
      );
    if (classIds.length > 0) {
      const classes = await this.prisma.class.findMany({
        where: { id: { in: classIds } },
        select: { id: true },
      });
      if (classes.length !== classIds.length) {
        throw new NotFoundException('One or more classes not found');
      }
      // #273: xếp vào lớp đang trống = học sinh đầu tiên → lớp phải có học phí.
      await assertClassTuitionBeforeFirstStudent(
        this.prisma,
        await findClassIdsWithoutActiveStudents(this.prisma, classIds),
      );
    }

    // Tài khoản đối tác đã chọn (Moodle, UNIOJ) tạo TRƯỚC khi ghi gì trên LMS — bên được
    // chọn từ chối hoặc không trả lời thì không tạo tài khoản LMS (CONTEXT «Tài khoản UNIOJ»,
    // «Tài khoản Moodle»).
    const partner = await this.provisionPartnerAccountsForNewStudent(data);

    const response =
      await this.authService.createPendingUserWithVerificationEmail(data, {
        auditActor,
        createDescription: 'Tạo học sinh đầy đủ từ trang quản trị',
        updateDescription: 'Cập nhật user pending từ luồng tạo học sinh',
        successMessage: data.emailVerified
          ? 'Tạo học sinh thành công (đã xác thực email).'
          : 'Tạo học sinh thành công. Email xác thực đã được gửi.',
        emailVerified: data.emailVerified,
        emailLinkOrigin,
      });

    const createdUser = await this.prisma.user.findUnique({
      where: { email: data.email },
      include: { studentInfo: { select: { id: true } } },
    });

    if (!createdUser) {
      throw new InternalServerErrorException(
        'Không tìm thấy user vừa tạo để cập nhật hồ sơ học sinh.',
      );
    }

    try {
      await this.withEntityIdRetry(() =>
        this.prisma.$transaction(async (tx) => {
          const beforeUserValue = await this.getUserAuditSnapshot(
            tx,
            createdUser.id,
          );
          if (!beforeUserValue) {
            throw new NotFoundException('User not found');
          }
          const beforeStudentValue = createdUser.studentInfo
            ? await this.getStudentAuditSnapshot(tx, createdUser.studentInfo.id)
            : null;

          await tx.user.update({
            where: { id: createdUser.id },
            data: { roleType: UserRole.student },
          });

          const fullName =
            `${data.last_name ?? ''} ${data.first_name ?? ''}`.trim() ||
            this.getPreferredProfileFullName(createdUser);

          const profileData: Omit<
            Prisma.StudentInfoUncheckedCreateInput,
            'id'
          > = {
            fullName,
            email: data.email,
            school: normalizeOptionalText(data.school),
            province: normalizeOptionalText(data.province),
            birthYear: data.birth_year,
            parentName: normalizeOptionalText(data.parent_name),
            parentPhone: normalizeOptionalText(data.parent_phone),
            parentEmail: normalizeOptionalText(data.parent_email),
            status: data.status,
            ...(data.learningStage
              ? { learningStage: data.learningStage }
              : {}),
            gender: data.gender,
            goal: normalizeOptionalText(data.goal),
            userId: createdUser.id,
            ...(partner ? partnerUsernameWrite(partner) : {}),
          };

          const student = createdUser.studentInfo
            ? await tx.studentInfo.update({
                where: { id: createdUser.studentInfo.id },
                data: profileData,
              })
            : await tx.studentInfo.create({
                data: {
                  ...profileData,
                  // Mã đã gửi sang đối tác làm `external_id` phải trùng mã hồ sơ.
                  id: partner?.externalId ?? generateStudentId(),
                },
              });

          const existingMemberships = await tx.studentClass.findMany({
            where: { studentId: student.id },
            select: { classId: true },
          });
          const existingClassIdSet = new Set(
            existingMemberships.map((membership) => membership.classId),
          );
          const normalizedClassIds = Array.from(new Set(classIds));
          const nextClassIdSet = new Set(normalizedClassIds);
          const classIdsToInactive = existingMemberships
            .map((membership) => membership.classId)
            .filter((classId) => !nextClassIdSet.has(classId));
          const classIdsToActivate = normalizedClassIds.filter((classId) =>
            existingClassIdSet.has(classId),
          );
          const classIdsToCreate = normalizedClassIds.filter(
            (classId) => !existingClassIdSet.has(classId),
          );

          if (classIdsToInactive.length > 0) {
            await tx.studentClass.updateMany({
              where: {
                studentId: student.id,
                classId: { in: classIdsToInactive },
              },
              data: { status: StudentClassStatus.inactive },
            });
          }

          if (classIdsToActivate.length > 0) {
            await tx.studentClass.updateMany({
              where: {
                studentId: student.id,
                classId: { in: classIdsToActivate },
              },
              data: {
                status: StudentClassStatus.active,
                customStudentTuitionPerSession: null,
                customTuitionPerBlock: null,
                customTuitionPackageTotal: null,
                customTuitionPackageSession: null,
              },
            });
          }

          if (classIdsToCreate.length > 0) {
            await tx.studentClass.createMany({
              data: classIdsToCreate.map((classId) => ({
                classId,
                studentId: student.id,
                status: StudentClassStatus.active,
              })),
            });
          }
          // 16/11: lớp bán một lần chốt gói lớp lúc vào lớp.
          await lockOneTimeStudentPackages(
            tx,
            normalizedClassIds.map((classId) => ({
              classId,
              studentId: student.id,
            })),
          );
          // Cấp quyền đối tác (UNIOJ / Moodle) theo giai đoạn + lớp vừa xếp (outbox, cron gửi).
          await this.studentAccessSync?.enqueueAccessSync(tx, [student.id]);

          if (customerCareAssignment) {
            const { staffId, profitPercent, keepExisting } =
              customerCareAssignment;
            await tx.customerCareService.upsert({
              where: { studentId: student.id },
              create: { studentId: student.id, staffId, profitPercent },
              update: keepExisting ? {} : { staffId, profitPercent },
            });
          }

          if (auditActor) {
            const afterUserValue = await this.getUserAuditSnapshot(
              tx,
              createdUser.id,
            );
            if (afterUserValue) {
              await this.actionHistoryService.recordUpdate(tx, {
                actor: auditActor,
                entityType: 'user',
                entityId: createdUser.id,
                description: 'Tạo user học sinh với hồ sơ đầy đủ',
                beforeValue: beforeUserValue,
                afterValue: afterUserValue,
              });
            }

            const afterStudentValue = await this.getStudentAuditSnapshot(
              tx,
              student.id,
            );
            if (afterStudentValue) {
              if (createdUser.studentInfo && beforeStudentValue) {
                await this.actionHistoryService.recordUpdate(tx, {
                  actor: auditActor,
                  entityType: 'student',
                  entityId: student.id,
                  description: 'Cập nhật hồ sơ học sinh khi tạo user',
                  beforeValue: beforeStudentValue,
                  afterValue: afterStudentValue,
                });
              } else {
                await this.actionHistoryService.recordCreate(tx, {
                  actor: auditActor,
                  entityType: 'student',
                  entityId: student.id,
                  description: 'Tạo hồ sơ học sinh đầy đủ từ trang quản trị',
                  afterValue: afterStudentValue,
                });
              }
            }
          }
        }),
      );
    } catch (error) {
      this.logPartnerOrphan(partner);
      if (this.isUniqueConstraintError(error)) {
        throw new BadRequestException('Email or account handle already exists');
      }
      throw error;
    }

    this.authService.invalidateAuthIdentityCache(createdUser.id);
    return response;
  }

  /**
   * Tạo các tài khoản đối tác đã chọn cho học sinh sắp tạo (`create_moodle_account`,
   * `create_unioj_account`, mặc định không). Không chọn gì → `null`. Mã học sinh được chốt
   * trước để làm `external_id`: dùng lại hồ sơ đã gắn với user pending cùng email, nếu không
   * thì sinh mã mới chưa ai dùng. Lệnh tạo là upsert theo `external_id` nên gửi lại an toàn.
   *
   * Thứ tự: kiểm tra hết (công tắc, luật username, LMS, username UNIOJ còn trống) → tạo Moodle
   * → tạo UNIOJ. Bên nào lỗi thì dừng, không tạo tài khoản LMS.
   */
  private async provisionPartnerAccountsForNewStudent(
    data: Pick<
      AdminCreateStudentUserDto,
      | 'accountHandle'
      | 'email'
      | 'password'
      | 'first_name'
      | 'last_name'
      | 'create_unioj_account'
      | 'create_moodle_account'
    > &
      Partial<Pick<AdminCreateStudentUserDto, 'province' | 'birth_year'>>,
  ): Promise<NewStudentPartnerAccounts | null> {
    const wantUnioj = data.create_unioj_account === true;
    const wantMoodle = data.create_moodle_account === true;
    if (!wantUnioj && !wantMoodle) return null;
    const handle = data.accountHandle;

    if (wantUnioj) {
      if (!this.uniojStudentSync?.enabled) {
        throw new BadRequestException(
          'Đồng bộ OJ đang tắt, chưa tạo được tài khoản OJ.',
        );
      }
      this.uniojStudentSync.assertUsernameFormat(handle);
    }
    if (wantMoodle) {
      if (!this.moodleStudentSync) {
        throw new BadRequestException(
          'Đồng bộ Moodle đang tắt, chưa tạo được tài khoản Moodle.',
        );
      }
      this.moodleStudentSync.assertCanProvision(handle);
    }

    // Chặn sớm các lỗi LMS chắc chắn xảy ra, để không tạo tài khoản đối tác thừa.
    const [handleOwner, emailOwner] = await Promise.all([
      this.prisma.user.findUnique({
        where: { accountHandle: handle },
        select: { email: true, emailVerified: true },
      }),
      this.prisma.user.findUnique({
        where: { email: data.email },
        select: {
          emailVerified: true,
          studentInfo: {
            select: {
              id: true,
              uniojUsername: true,
              uniojExternalId: true,
              moodleUsername: true,
            },
          },
        },
      }),
    ]);
    if (
      handleOwner &&
      (handleOwner.email !== data.email || handleOwner.emailVerified)
    ) {
      throw new BadRequestException('Handle already exists');
    }
    if (emailOwner?.emailVerified) {
      throw new BadRequestException('Email already exists');
    }
    // Email đang chờ xác thực nhưng hồ sơ đã gắn tài khoản đối tác: gửi lại cùng
    // `external_id` sẽ làm đối tác đổi username + mật khẩu của tài khoản đang dùng.
    const pendingProfile = emailOwner?.studentInfo;
    if (
      wantUnioj &&
      (pendingProfile?.uniojUsername || pendingProfile?.uniojExternalId)
    ) {
      throw new ConflictException(
        `Hồ sơ học sinh của email này đã liên kết tài khoản UNIOJ${pendingProfile.uniojUsername ? ` (${pendingProfile.uniojUsername})` : ''}. Bỏ chọn tạo tài khoản OJ.`,
      );
    }
    if (wantMoodle && pendingProfile?.moodleUsername) {
      throw new ConflictException(
        `Hồ sơ học sinh của email này đã liên kết tài khoản Moodle (${pendingProfile.moodleUsername}). Bỏ chọn tạo tài khoản Moodle.`,
      );
    }
    // Chọn cả hai: hỏi UNIOJ trước khi tạo Moodle, tránh Moodle tạo xong thì UNIOJ báo trùng.
    if (wantUnioj && wantMoodle) {
      const check = await this.uniojStudentSync!.checkUsername(handle);
      if (!check.available) {
        throw new BadRequestException(
          check.message ??
            'Tên đăng nhập đã có tài khoản UNIOJ. Chọn tên khác.',
        );
      }
    }

    const externalId =
      emailOwner?.studentInfo?.id ?? (await this.generateUnusedStudentId());
    const fullName =
      `${data.last_name ?? ''} ${data.first_name ?? ''}`.trim() || handle;
    const result: NewStudentPartnerAccounts = {
      externalId,
      uniojUsername: null,
      moodleUsername: null,
    };

    if (wantMoodle) {
      const created = await this.moodleStudentSync!.provisionAccount({
        external_id: externalId,
        username: handle,
        password: data.password,
        full_name: fullName,
        province: normalizeOptionalText(data.province) ?? null,
        birth_year: data.birth_year ?? null,
        email: data.email,
      });
      // Moodle lưu username chữ thường.
      result.moodleUsername = created.username || handle.toLowerCase();
    }

    if (wantUnioj) {
      try {
        const created = await this.uniojStudentSync!.provisionAccount({
          external_id: externalId,
          username: handle,
          password: data.password,
          full_name: fullName,
          province: normalizeOptionalText(data.province) ?? null,
          birth_year: data.birth_year ?? null,
          // Gửi email để UNIOJ không bắt học sinh nhập email ở lần đăng nhập đầu.
          email: data.email,
          // Quyền (role unistudent + lớp OJ) do lệnh `access` cấp ngay sau khi lưu hồ sơ.
          role_active: false,
        });
        result.uniojUsername = created.username || handle;
      } catch (error) {
        this.logPartnerOrphan(result);
        throw error;
      }
    }
    return result;
  }

  /** Đối tác đã tạo tài khoản nhưng LMS không lưu được hồ sơ: ghi log để đối soát. */
  private logPartnerOrphan(partner: NewStudentPartnerAccounts | null): void {
    if (!partner) return;
    if (partner.moodleUsername) {
      this.logger.error(
        `Moodle đã tạo tài khoản ${partner.moodleUsername} (external_id ${partner.externalId}) nhưng LMS chưa lưu hồ sơ — cần đối soát.`,
      );
    }
    if (partner.uniojUsername) {
      this.logger.error(
        `UNIOJ đã tạo tài khoản ${partner.uniojUsername} (external_id ${partner.externalId}) nhưng LMS chưa lưu hồ sơ — cần đối soát.`,
      );
    }
  }

  private async generateUnusedStudentId(): Promise<string> {
    for (let i = 0; i < 5; i += 1) {
      const id = generateStudentId();
      // Mã này còn là `external_id` UNIOJ → không được trùng mã đã cấp cho hồ sơ đổi tài khoản.
      const taken = await this.prisma.studentInfo.findFirst({
        where: { OR: [{ id }, { uniojExternalId: id }] },
        select: { id: true },
      });
      if (!taken) return id;
    }
    throw new InternalServerErrorException('Không sinh được mã học sinh.');
  }

  /**
   * 15/11: tạo tài khoản đăng nhập + hồ sơ nhân sự trong một bước (Admin, role
   * trưởng). Chỉ nhận email / tên đăng nhập chưa thuộc tài khoản nào: không gắn
   * hồ sơ vào, cũng không ghi đè (kể cả tài khoản chưa xác thực) user có sẵn.
   */
  async createStaffUser(
    data: AdminCreateStaffUserDto,
    auditActor?: ActionHistoryActor,
    emailLinkOrigin?: PublicRequestOrigin,
  ): Promise<{ message: string; staffId: string }> {
    const fullName = data.full_name.trim();
    if (!fullName) {
      throw new BadRequestException('Vui lòng nhập họ tên nhân sự.');
    }

    // Chặn quyền trước khi tạo user pending, tránh tạo xong mới 403.
    const policyActor = await resolveStaffPolicyActor(this.prisma, auditActor);
    assertStaffCreateAllowed(policyActor, {});
    assertStaffRoleChangeAllowed(policyActor, {
      targetStaffId: null,
      previousRoles: [],
      nextRoles: data.roles,
    });

    const email = data.email.trim();
    const accountHandle = data.accountHandle.trim();
    const [emailOwner, handleOwner, cccdOwner] = await Promise.all([
      this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      }),
      this.prisma.user.findFirst({
        where: {
          accountHandle: { equals: accountHandle, mode: 'insensitive' },
        },
        select: { id: true },
      }),
      this.prisma.staffInfo.findUnique({
        where: { cccdNumber: data.cccd_number },
        select: { id: true },
      }),
    ]);
    if (emailOwner) {
      throw new BadRequestException('Email này đã có tài khoản.');
    }
    if (handleOwner) {
      throw new BadRequestException('Tên đăng nhập đã được dùng.');
    }
    if (cccdOwner) {
      throw new BadRequestException('Số CCCD đã tồn tại trong hệ thống.');
    }

    const names = splitFullName(fullName);
    const response =
      await this.authService.createPendingUserWithVerificationEmail(
        {
          email,
          password: data.password,
          accountHandle,
          phone: data.phone?.trim() || undefined,
          first_name: names.first_name,
          last_name: names.last_name ?? undefined,
        },
        {
          auditActor,
          createDescription: 'Tạo tài khoản nhân sự',
          updateDescription: 'Cập nhật user pending từ luồng tạo nhân sự',
          successMessage: data.emailVerified
            ? 'Tạo nhân sự thành công (đã xác thực email).'
            : 'Tạo nhân sự thành công. Email xác thực đã được gửi.',
          emailVerified: data.emailVerified,
          emailLinkOrigin,
        },
      );

    const createdUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!createdUser) {
      throw new InternalServerErrorException(
        'Không tìm thấy user vừa tạo để tạo hồ sơ nhân sự.',
      );
    }

    const {
      email: _email,
      password: _password,
      accountHandle: _accountHandle,
      phone: _phone,
      emailVerified: _emailVerified,
      ...profile
    } = data;
    try {
      const staff = await this.staffService.createStaff(
        { ...profile, full_name: fullName, user_id: createdUser.id },
        auditActor,
      );
      return { message: response.message, staffId: staff.id };
    } catch (error) {
      // Hồ sơ lỗi (VD: CCCD vừa bị người khác dùng) → bỏ tài khoản vừa tạo,
      // không để lại user mồ côi chiếm email / tên đăng nhập.
      await this.prisma.user
        .delete({ where: { id: createdUser.id } })
        .catch(() => undefined);
      throw error;
    }
  }

  /** Luật 2 (#265): chỉ Admin cấp/thu hồi role trưởng, Admin; không tự thêm role. */
  private async assertRoleWriteAllowed(
    auditActor: ActionHistoryActor | undefined,
    change: {
      targetStaffId: string | null;
      previousRoleType: UserRole | null;
      nextRoleType: UserRole;
      previousStaffRoles: readonly StaffRole[];
      nextStaffRoles: readonly StaffRole[];
    },
  ) {
    const policyActor = await resolveStaffPolicyActor(this.prisma, auditActor);
    assertUserRoleTypeChangeAllowed(policyActor, change);
    assertStaffRoleChangeAllowed(policyActor, {
      targetStaffId: change.targetStaffId,
      previousRoles: change.previousStaffRoles,
      nextRoles: change.nextStaffRoles,
    });
  }

  /**
   * `PATCH /users/:id/account-handle` (16/11): Admin đổi tên đăng nhập mọi tài
   * khoản; Trưởng phòng Sale & CSKH chỉ tài khoản học sinh (cùng phạm vi đặt
   * mật khẩu). Đổi nhân sự của role trưởng đi qua route của module tương ứng.
   * Không đăng xuất thiết bị: phiên hiện tại vẫn hợp lệ, lần sau đăng nhập
   * bằng tên mới (hoặc email).
   */
  async setAccountHandle(
    targetUserId: string,
    accountHandle: string,
    auditActor: ActionHistoryActor,
  ): Promise<AccountHandleResultDto> {
    const [target, policyActor] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, roleType: true },
      }),
      resolveStaffPolicyActor(this.prisma, auditActor),
    ]);
    if (!target) {
      throw new NotFoundException('User not found');
    }
    if (!policyActor.isAdmin && target.roleType !== UserRole.student) {
      throw new ForbiddenException(
        'Chỉ Admin được đổi tên đăng nhập của tài khoản không phải học sinh.',
      );
    }

    const change = await this.prisma.$transaction(async (tx) => {
      const result = await changeAccountHandleInTx(tx, {
        userId: targetUserId,
        accountHandle,
      });
      if (result.changed) {
        await this.actionHistoryService.recordUpdate(tx, {
          actor: auditActor,
          entityType: 'user',
          entityId: targetUserId,
          description: 'Đổi tên đăng nhập',
          beforeValue: { accountHandle: result.previous },
          afterValue: { accountHandle: result.next },
        });
      }
      return result;
    });

    if (change.changed) {
      this.authService.invalidateAuthIdentityCache(targetUserId);
    }
    return { id: targetUserId, accountHandle: change.next };
  }

  async updateUser(
    data: UpdateUserDto,
    auditActor?: ActionHistoryActor,
    /**
     * Chỉ dùng nội bộ (`createUser`): hồ sơ học sinh tự tạo phải mang đúng mã đã
     * gửi đối tác làm `external_id`, kèm username UNIOJ / Moodle.
     */
    options?: { newStudentProfile?: NewStudentPartnerAccounts },
  ) {
    const existingUser = await this.getUserAuditSnapshot(this.prisma, data.id);

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const nextRoleType = data.roleType ?? existingUser.roleType;
    const normalizedStaffRoles = this.normalizeStaffRoles(data.staffRoles);
    const previousStaffRoles = existingUser.staffInfo?.roles ?? [];
    await this.assertRoleWriteAllowed(auditActor, {
      targetStaffId: existingUser.staffInfo?.id ?? null,
      previousRoleType: existingUser.roleType,
      nextRoleType,
      previousStaffRoles,
      nextStaffRoles:
        nextRoleType === UserRole.staff
          ? (normalizedStaffRoles ?? previousStaffRoles)
          : previousStaffRoles,
    });
    const updateData: Prisma.UserUpdateInput = {};

    if (data.email !== undefined) {
      const normalizedEmail = data.email.trim();
      updateData.email = normalizedEmail;
      if (
        normalizedEmail.toLowerCase() !== existingUser.email.toLowerCase() &&
        data.emailVerified === undefined
      ) {
        updateData.emailVerified = false;
      }
    }
    if (data.first_name !== undefined) updateData.first_name = data.first_name;
    if (data.last_name !== undefined) updateData.last_name = data.last_name;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.roleType !== undefined) updateData.roleType = data.roleType;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.linkId !== undefined) updateData.linkId = data.linkId;
    if (data.province !== undefined) updateData.province = data.province;
    if (data.accountHandle !== undefined)
      updateData.accountHandle = data.accountHandle;
    if (data.emailVerified !== undefined)
      updateData.emailVerified = data.emailVerified;
    if (data.phoneVerified !== undefined)
      updateData.phoneVerified = data.phoneVerified;

    try {
      const updatedUser = await this.withEntityIdRetry(() =>
        this.prisma.$transaction(async (tx) => {
          const updatedUser = await tx.user.update({
            where: { id: data.id },
            data: updateData,
          });

          if (nextRoleType === UserRole.staff) {
            if (!existingUser.staffInfo) {
              const createdStaff = await tx.staffInfo.create({
                data: {
                  id: generateStaffId(),
                  cccdNumber: await this.generateAutoStaffCccdNumber(tx),
                  roles: normalizedStaffRoles ?? [],
                  userId: data.id,
                },
              });

              if (auditActor) {
                const afterStaffValue = await this.getStaffAuditSnapshot(
                  tx,
                  createdStaff.id,
                );
                if (afterStaffValue) {
                  await this.actionHistoryService.recordCreate(tx, {
                    actor: auditActor,
                    entityType: 'staff',
                    entityId: createdStaff.id,
                    description:
                      'Tự động tạo hồ sơ nhân sự khi cập nhật phân quyền user',
                    afterValue: afterStaffValue,
                  });
                }
              }
            } else if (normalizedStaffRoles !== undefined) {
              await tx.staffInfo.update({
                where: { id: existingUser.staffInfo.id },
                data: {
                  roles: normalizedStaffRoles,
                },
              });

              // Follow-up 13/11 mục 2.1: tắt CSKH → học sinh mất Người chăm sóc ngay.
              await releaseCustomerCareAssignmentsOnRoleRemovalInTx(tx, {
                staffId: existingUser.staffInfo.id,
                previousRoles: existingUser.staffInfo.roles,
                nextRoles: normalizedStaffRoles,
              });

              if (auditActor) {
                const afterStaffValue = await this.getStaffAuditSnapshot(
                  tx,
                  existingUser.staffInfo.id,
                );
                if (afterStaffValue) {
                  await this.actionHistoryService.recordUpdate(tx, {
                    actor: auditActor,
                    entityType: 'staff',
                    entityId: existingUser.staffInfo.id,
                    description: 'Cập nhật staff roles từ tab phân quyền user',
                    beforeValue: existingUser.staffInfo,
                    afterValue: afterStaffValue,
                  });
                }
              }
            }
          }

          if (nextRoleType === UserRole.student && !existingUser.studentInfo) {
            const createdStudent = await tx.studentInfo.create({
              data: {
                id:
                  options?.newStudentProfile?.externalId ?? generateStudentId(),
                ...(options?.newStudentProfile
                  ? partnerUsernameWrite(options.newStudentProfile)
                  : {}),
                fullName: this.getPreferredProfileFullName(updatedUser),
                email: updatedUser.email,
                province: normalizeOptionalText(updatedUser.province),
                userId: data.id,
              },
            });

            if (auditActor) {
              const afterStudentValue = await this.getStudentAuditSnapshot(
                tx,
                createdStudent.id,
              );
              if (afterStudentValue) {
                await this.actionHistoryService.recordCreate(tx, {
                  actor: auditActor,
                  entityType: 'student',
                  entityId: createdStudent.id,
                  description:
                    'Tự động tạo hồ sơ học sinh khi cập nhật phân quyền user',
                  afterValue: afterStudentValue,
                });
              }
            }
          }

          if (
            existingUser.studentInfo &&
            (data.first_name !== undefined ||
              data.last_name !== undefined ||
              data.email !== undefined)
          ) {
            const studentUpdateData: Prisma.StudentInfoUpdateInput = {
              fullName: this.getPreferredProfileFullName(updatedUser),
            };
            if (data.email !== undefined) {
              studentUpdateData.email = updatedUser.email;
            }
            await tx.studentInfo.update({
              where: { id: existingUser.studentInfo.id },
              data: studentUpdateData,
            });

            if (auditActor) {
              const beforeStudentValue = await this.getStudentAuditSnapshot(
                tx,
                existingUser.studentInfo.id,
              );
              const afterStudentValue = await this.getStudentAuditSnapshot(
                tx,
                existingUser.studentInfo.id,
              );
              if (beforeStudentValue && afterStudentValue) {
                await this.actionHistoryService.recordUpdate(tx, {
                  actor: auditActor,
                  entityType: 'student',
                  entityId: existingUser.studentInfo.id,
                  description:
                    'Đồng bộ hồ sơ học sinh khi cập nhật thông tin user',
                  beforeValue: beforeStudentValue,
                  afterValue: afterStudentValue,
                });
              }
            }
          }

          const afterValue = await this.getUserAuditSnapshot(tx, data.id);
          if (!afterValue) {
            throw new NotFoundException('User not found');
          }

          if (auditActor) {
            await this.actionHistoryService.recordUpdate(tx, {
              actor: auditActor,
              entityType: 'user',
              entityId: data.id,
              description: 'Cập nhật người dùng',
              beforeValue: existingUser,
              afterValue,
            });
          }

          return this.serializeUserDetail(afterValue);
        }),
      );

      this.authService.invalidateAuthIdentityCache(data.id);
      return updatedUser;
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new BadRequestException('Email or account handle already exists');
      }

      if (this.isNotFoundError(error)) {
        throw new NotFoundException('User not found');
      }

      throw error;
    }
  }

  async deleteUser(id: string, auditActor?: ActionHistoryActor) {
    if (auditActor?.userId === id) {
      throw new BadRequestException('Không thể xóa tài khoản đang đăng nhập.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        staffInfo: { select: { id: true } },
        studentInfo: { select: { id: true } },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const preservedStaffInfoId = user.staffInfo?.id ?? null;
    const preservedStudentInfoId = user.studentInfo?.id ?? null;

    try {
      const deletedUser = await this.prisma.$transaction(async (tx) => {
        if (preservedStaffInfoId) {
          await tx.staffInfo.update({
            where: { id: preservedStaffInfoId },
            data: { userId: null },
          });
        }

        if (preservedStudentInfoId) {
          await tx.studentInfo.update({
            where: { id: preservedStudentInfoId },
            data: { userId: null },
          });
        }

        const deletedUser = await tx.user.delete({
          where: { id },
        });

        if (auditActor) {
          const { staffInfo, studentInfo, ...beforeValue } = user;
          void staffInfo;
          void studentInfo;
          await this.actionHistoryService.recordDelete(tx, {
            actor: auditActor,
            entityType: 'user',
            entityId: id,
            description:
              preservedStaffInfoId || preservedStudentInfoId
                ? 'Xóa tài khoản user (giữ lại hồ sơ nhân sự/học sinh liên kết)'
                : 'Xóa người dùng',
            beforeValue: {
              ...beforeValue,
              preservedStaffInfoId,
              preservedStudentInfoId,
            },
          });
        }

        return this.sanitizeUser(deletedUser);
      });

      this.authService.invalidateAuthIdentityCache(id);
      return deletedUser;
    } catch (error) {
      if (this.isNotFoundError(error)) {
        throw new NotFoundException('User not found');
      }

      throw error;
    }
  }

  /** Get full profile (user + staffInfo + studentInfo) for current user. */
  async getFullProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        staffInfo: {
          include: {
            _count: { select: { achievements: true } },
            achievements: {
              where: { isHighlight: true },
              select: { id: true, imagePath: true },
              take: 1,
            },
          },
        },
        studentInfo: true,
      },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    const {
      _count: staffCounts,
      achievements: highlightAchievements,
      ...staffInfo
    } = user.staffInfo ?? { _count: null, achievements: [] };
    const profile = await this.attachProfileMediaUrls(
      this.sanitizeUser({
        ...user,
        // Gate hồ sơ gia sư: bắt buộc >= 1 thành tích, có thành tích nổi bật và
        // thành tích nổi bật đã có ảnh minh chứng.
        staffInfo: user.staffInfo
          ? {
              ...staffInfo,
              achievementCount: staffCounts?.achievements ?? 0,
              hasHighlightAchievement: highlightAchievements.length > 0,
              hasHighlightAchievementProof: Boolean(
                highlightAchievements[0]?.imagePath,
              ),
            }
          : null,
      }),
    );
    const dataConsentAcceptedAt =
      profile.dataProcessingConsentAcceptedAt ?? null;
    const dataConsentVersion = profile.dataProcessingConsentVersion ?? null;

    return {
      ...profile,
      dataConsentAcceptedAt,
      dataConsentVersion,
      requiresStaffDataConsent: Boolean(
        profile.staffInfo?.id &&
        (!dataConsentAcceptedAt ||
          dataConsentVersion !== STAFF_DATA_CONSENT_VERSION),
      ),
    };
  }

  async getLinkedStaffId(userId: string): Promise<string> {
    const staff = await this.prisma.staffInfo.findFirst({
      where: { userId },
      select: { id: true },
    });

    if (!staff) {
      throw new BadRequestException('User has no linked staff record');
    }

    return staff.id;
  }

  async getLinkedStudentId(userId: string): Promise<string> {
    const student = await this.prisma.studentInfo.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!student) {
      throw new BadRequestException('User has no linked student record');
    }

    return student.id;
  }

  /**
   * Lớp học sinh đang học (enrollment active, chưa hết hạn xem nội dung) cho thẻ trang chủ.
   * Chỉ select tên — không trả bản ghi user của Gia sư.
   */
  async getMyStudentClassCards(
    studentId: string,
    now: Date = new Date(),
  ): Promise<StudentClassCardDto[]> {
    const rows = await this.prisma.studentClass.findMany({
      where: {
        studentId,
        status: StudentClassStatus.active,
        class: {
          OR: [
            { contentAccessExpiresAt: null },
            { contentAccessExpiresAt: { gt: now } },
          ],
        },
      },
      select: {
        class: {
          select: {
            id: true,
            name: true,
            coverImagePath: true,
            course: { select: { name: true } },
            teachers: STANDING_TEACHER_NAME_SELECT,
          },
        },
      },
    });

    const cards = await Promise.all(
      rows.map(async (row) =>
        mapStudentClassCard(
          row,
          await createClassCoverSignedUrl(row.class.coverImagePath),
        ),
      ),
    );
    return cards.sort((a, b) => a.className.localeCompare(b.className, 'vi'));
  }

  /**
   * Đầu trang lớp học sinh: tên lớp, khoá, trạng thái, họ tên Gia sư đứng lớp.
   * Chỉ field hiển thị — không trả row user/staff (email, hash...).
   */
  async getMyStudentClassDetail(
    studentId: string,
    classId: string,
    now: Date = new Date(),
  ): Promise<StudentClassDetailDto> {
    const enrollment = await this.prisma.studentClass.findFirst({
      where: { classId, studentId, status: StudentClassStatus.active },
      select: {
        class: {
          select: {
            id: true,
            name: true,
            status: true,
            contentAccessExpiresAt: true,
            course: { select: { name: true } },
            teachers: STANDING_TEACHER_NAME_SELECT,
          },
        },
      },
    });
    if (!enrollment) {
      throw new ForbiddenException('You are not enrolled in this class');
    }
    const cls = enrollment.class;
    if (cls.contentAccessExpiresAt && cls.contentAccessExpiresAt < now) {
      throw new ForbiddenException('This class has expired');
    }
    return {
      classId: cls.id,
      className: cls.name,
      classStatus: cls.status,
      courseName: cls.course.name,
      teacherNames: standingTeacherNames(cls.teachers),
    };
  }

  /** Update current user's basic info (self). */
  async updateMyProfile(
    userId: string,
    dto: UpdateMyProfileDto,
    auditActor?: ActionHistoryActor,
  ) {
    const existing = await this.getUserAuditSnapshot(this.prisma, userId);
    if (!existing) {
      throw new UnauthorizedException('User not found');
    }
    const data: Record<string, unknown> = {};
    if (dto.first_name !== undefined) data.first_name = dto.first_name;
    if (dto.last_name !== undefined) data.last_name = dto.last_name;
    if (dto.email !== undefined) {
      const normalizedEmail = dto.email.trim();
      if (!normalizedEmail) {
        throw new BadRequestException('Email không hợp lệ');
      }

      data.email = normalizedEmail;
      if (normalizedEmail.toLowerCase() !== existing.email.toLowerCase()) {
        data.emailVerified = false;
      }
    }
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.province !== undefined) data.province = dto.province;
    if (dto.accountHandle !== undefined) data.accountHandle = dto.accountHandle;
    if (Object.keys(data).length === 0) {
      return this.getFullProfile(userId);
    }
    try {
      const updatedProfile = await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: data as Parameters<typeof this.prisma.user.update>[0]['data'],
        });

        if (auditActor) {
          const afterValue = await this.getUserAuditSnapshot(tx, userId);
          if (afterValue) {
            await this.actionHistoryService.recordUpdate(tx, {
              actor: auditActor,
              entityType: 'user',
              entityId: userId,
              description: 'Cập nhật hồ sơ người dùng',
              beforeValue: existing,
              afterValue,
            });
          }
        }

        const updatedProfile = await tx.user.findUnique({
          where: { id: userId },
          include: {
            staffInfo: true,
            studentInfo: true,
          },
        });
        if (!updatedProfile) {
          throw new UnauthorizedException('User not found');
        }
        return this.sanitizeUser(updatedProfile);
      });

      this.authService.invalidateAuthIdentityCache(userId);
      return this.attachProfileMediaUrls(updatedProfile);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new BadRequestException('Email hoặc account handle đã tồn tại');
      }
      throw error;
    }
  }

  async uploadMyAvatar(
    userId: string,
    file: UploadableFile | undefined,
    auditActor?: ActionHistoryActor,
  ) {
    if (!file) {
      throw new BadRequestException('Vui lòng chọn ảnh đại diện để tải lên.');
    }

    this.validateAvatarImageFile(file);

    const existing = await this.getUserAuditSnapshot(this.prisma, userId);
    if (!existing) {
      throw new UnauthorizedException('User not found');
    }

    const avatarPath = this.buildAvatarStoragePath(userId);
    const avatarWatermarkedPath = buildAvatarWatermarkedPath(userId);
    const watermarked = await bakeDiagonalWatermark(file.buffer);

    await uploadStorageObject({
      bucket: AVATAR_STORAGE_BUCKET,
      path: avatarPath,
      body: file.buffer,
      contentType: file.mimetype,
      upsert: true,
    });

    try {
      await uploadStorageObject({
        bucket: AVATAR_PUBLIC_BUCKET,
        path: avatarWatermarkedPath,
        body: watermarked.buffer,
        contentType: watermarked.contentType,
        upsert: true,
      });
    } catch (error) {
      await removeStorageObjects({
        bucket: AVATAR_STORAGE_BUCKET,
        paths: [avatarPath],
      }).catch(() => undefined);
      throw error;
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { avatarPath, avatarWatermarkedPath },
      });

      if (auditActor) {
        const afterValue = await this.getUserAuditSnapshot(tx, userId);
        if (afterValue) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'user',
            entityId: userId,
            description: 'Cập nhật ảnh đại diện',
            beforeValue: existing,
            afterValue,
          });
        }
      }
    });

    this.authService.invalidateAuthIdentityCache(userId);
    return this.getFullProfile(userId);
  }

  async deleteMyAvatar(userId: string, auditActor?: ActionHistoryActor) {
    const existing = await this.getUserAuditSnapshot(this.prisma, userId);
    if (!existing) {
      throw new UnauthorizedException('User not found');
    }

    if (!existing.avatarPath && !existing.avatarWatermarkedPath) {
      return this.getFullProfile(userId);
    }

    await removeStorageObjects({
      bucket: AVATAR_STORAGE_BUCKET,
      paths: [existing.avatarPath],
    });
    await removeStorageObjects({
      bucket: AVATAR_PUBLIC_BUCKET,
      paths: [existing.avatarWatermarkedPath],
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { avatarPath: null, avatarWatermarkedPath: null },
      });

      if (auditActor) {
        const afterValue = await this.getUserAuditSnapshot(tx, userId);
        if (afterValue) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'user',
            entityId: userId,
            description: 'Xoá ảnh đại diện',
            beforeValue: existing,
            afterValue,
          });
        }
      }
    });

    this.authService.invalidateAuthIdentityCache(userId);
    return this.getFullProfile(userId);
  }

  /** Update current user's staff record (self). */
  async updateMyStaffProfile(
    userId: string,
    dto: UpdateMyStaffProfileDto,
    auditActor?: ActionHistoryActor,
  ) {
    const staff = await this.prisma.staffInfo.findFirst({
      where: { userId },
    });
    if (!staff) {
      throw new BadRequestException('User has no linked staff record');
    }
    const userNameData = this.normalizeSelfStaffNameInput(dto);
    const data: Record<string, unknown> = {};
    if (dto.cccd_number !== undefined) data.cccdNumber = dto.cccd_number;
    if (dto.ethnicity !== undefined) data.ethnicity = dto.ethnicity;
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.current_address !== undefined)
      data.currentAddress = dto.current_address;
    if (dto.cccd_issued_date !== undefined) {
      const cccdIssuedDate = new Date(dto.cccd_issued_date);
      data.cccdIssuedDate = Number.isNaN(cccdIssuedDate.getTime())
        ? undefined
        : cccdIssuedDate;
    }
    if (dto.cccd_issued_place !== undefined)
      data.cccdIssuedPlace = dto.cccd_issued_place;
    if (dto.birth_date !== undefined) {
      const d = new Date(dto.birth_date);
      data.birthDate = Number.isNaN(d.getTime()) ? undefined : d;
    }
    if (dto.university !== undefined) data.university = dto.university;
    if (dto.high_school !== undefined) data.highSchool = dto.high_school;
    if (dto.bank_account !== undefined) data.bankAccount = dto.bank_account;
    if (dto.bank_qr_link !== undefined) {
      data.bankQrLink = normalizeHttpHttpsUrl(
        dto.bank_qr_link,
        'Link QR ngân hàng',
      );
    }
    if (
      Object.keys(data).length === 0 &&
      Object.keys(userNameData).length === 0
    ) {
      return this.getFullProfile(userId);
    }
    const beforeStaffValue = auditActor
      ? await this.getStaffAuditSnapshot(this.prisma, staff.id)
      : null;
    const beforeUserValue = auditActor
      ? await this.getUserAuditSnapshot(this.prisma, userId)
      : null;

    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(userNameData).length > 0) {
        await tx.user.update({
          where: { id: userId },
          data: userNameData,
        });
      }

      if (Object.keys(data).length > 0) {
        await tx.staffInfo.update({
          where: { id: staff.id },
          data: data as Parameters<
            typeof this.prisma.staffInfo.update
          >[0]['data'],
        });
      }

      if (auditActor) {
        const afterUserValue = await this.getUserAuditSnapshot(tx, userId);
        if (
          beforeUserValue &&
          afterUserValue &&
          Object.keys(userNameData).length > 0
        ) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'user',
            entityId: userId,
            description: 'Cập nhật tên nhân sự từ hồ sơ tự phục vụ',
            beforeValue: beforeUserValue,
            afterValue: afterUserValue,
          });
        }

        const afterStaffValue = await this.getStaffAuditSnapshot(tx, staff.id);
        if (
          beforeStaffValue &&
          afterStaffValue &&
          Object.keys(data).length > 0
        ) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'staff',
            entityId: staff.id,
            description: 'Cập nhật hồ sơ nhân sự',
            beforeValue: beforeStaffValue,
            afterValue: afterStaffValue,
          });
        }
      }
    });

    if (Object.keys(userNameData).length > 0) {
      this.authService.invalidateAuthIdentityCache(userId);
    }

    return this.getFullProfile(userId);
  }

  /** Update current user's student record (self). */
  async updateMyStudentProfile(
    userId: string,
    dto: UpdateMyStudentProfileDto,
    auditActor?: ActionHistoryActor,
  ) {
    const student = await this.prisma.studentInfo.findFirst({
      where: { userId },
    });
    if (!student) {
      throw new BadRequestException('User has no linked student record');
    }
    const data: Record<string, unknown> = {};
    if (dto.full_name !== undefined) data.fullName = dto.full_name;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.school !== undefined) data.school = dto.school;
    if (dto.province !== undefined) data.province = dto.province;
    if (dto.birth_year !== undefined) data.birthYear = dto.birth_year;
    if (dto.parent_name !== undefined) data.parentName = dto.parent_name;
    if (dto.parent_phone !== undefined) data.parentPhone = dto.parent_phone;
    if (dto.parent_email !== undefined) {
      if (dto.parent_email === null) {
        data.parentEmail = null;
      } else {
        const trimmed = dto.parent_email.trim();
        data.parentEmail = trimmed ? trimmed : null;
      }
    }
    if (dto.parent_receipt_email_enabled !== undefined) {
      data.parentReceiptEmailEnabled = dto.parent_receipt_email_enabled;
    }
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.goal !== undefined) data.goal = dto.goal;
    if (Object.keys(data).length === 0) {
      return this.getFullProfile(userId);
    }
    const beforeValue = auditActor
      ? await this.getStudentAuditSnapshot(this.prisma, student.id)
      : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.studentInfo.update({
        where: { id: student.id },
        data: data as Parameters<
          typeof this.prisma.studentInfo.update
        >[0]['data'],
      });

      if (auditActor) {
        const afterValue = await this.getStudentAuditSnapshot(tx, student.id);
        if (beforeValue && afterValue) {
          await this.actionHistoryService.recordUpdate(tx, {
            actor: auditActor,
            entityType: 'student',
            entityId: student.id,
            description: 'Cập nhật hồ sơ học sinh',
            beforeValue,
            afterValue,
          });
        }
      }
    });

    return this.getFullProfile(userId);
  }
}
