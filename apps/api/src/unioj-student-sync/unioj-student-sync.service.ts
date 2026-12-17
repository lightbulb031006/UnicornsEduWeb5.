import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from 'generated/client';
import { StudentClassStatus } from 'generated/enums';
import { LmsProfileService } from 'src/lms-profile/lms-profile.service';
import {
  computeNextAttemptAt,
  PartnerAccessReason,
} from 'src/partner-sync/partner-sync.util';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  UniojCreateStudentData,
  UniojCreateStudentInput,
  UniojStudentSyncClient,
  UniojStudentSyncError,
} from './unioj-student-sync.client';
import {
  computeUniojAccess,
  generateUlid,
  isUniojStudentSyncSwitchOn,
  resolveUniojTestOrganizationId,
  UniojAccessSnapshot,
  UNIOJ_EXTERNAL_ID_PATTERN,
  UNIOJ_USERNAME_PATTERN,
  UNIOJ_USERNAME_RULE,
  uniojExternalIdOf,
} from './unioj-student-sync.events';

export interface UniojUsernameCheckResult {
  /** false = instance không phải IT, không cần kiểm tra. */
  enabled: boolean;
  username: string;
  available: boolean;
  reason: 'INVALID_FORMAT' | 'TAKEN' | null;
  message: string | null;
}

/**
 * `code` trong body lỗi khi UNIOJ sập / không gọi được (5xx, timeout, mạng, sai key,
 * chưa cấu hình). Web dựa vào code này để báo «Hệ thống OJ đang lỗi».
 */
export const UNIOJ_UNAVAILABLE_ERROR_CODE = 'UNIOJ_UNAVAILABLE';

/** 503 kèm `code: UNIOJ_UNAVAILABLE`. */
export function uniojUnavailableException(message: string): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      code: UNIOJ_UNAVAILABLE_ERROR_CODE,
      message,
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

const TICK_BATCH_SIZE = 50;

/** Client tối thiểu để ghi lệnh trong transaction của caller (tx hoặc PrismaService). */
export type UniojAccessSyncTx = Pick<
  Prisma.TransactionClient,
  'uniojStudentSyncEvent' | 'studentInfo'
>;

export type UniojAccessReason = PartnerAccessReason;
export { computeNextAttemptAt };

/**
 * Đồng bộ học sinh LMS → UNIOJ (chỉ instance IT, CONTEXT «Đồng bộ học sinh UNIOJ»).
 * - Tạo tài khoản: gọi đồng bộ, UNIOJ từ chối/không trả lời thì không tạo tài khoản LMS.
 * - Gỡ/bật role: outbox `unioj_student_sync_events` + cron `syncTick`.
 */
@Injectable()
export class UniojStudentSyncService {
  private readonly logger = new Logger(UniojStudentSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: UniojStudentSyncClient,
    private readonly lmsProfile: LmsProfileService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Bật khi instance IT **và** `UNIOJ_STUDENT_SYNC_ENABLED=true` (công tắc ngắt tạm,
   * mặc định tắt). Tắt → tạo học sinh không gọi UNIOJ, cron không gửi lệnh gỡ/bật role.
   */
  get enabled(): boolean {
    return this.lmsProfile.isIt && isUniojStudentSyncSwitchOn(this.config);
  }

  /**
   * Lớp Test đầu vào trên OJ: env `UNIOJ_TEST_ORGANIZATION_URL`, trống thì mặc định lớp 25
   * (mọi base URL trừ staging `dev.uniedu.vn`). Null = không gửi lớp Test.
   */
  get testOrganizationId(): number | null {
    return resolveUniojTestOrganizationId(
      this.config.get<string>('UNIOJ_TEST_ORGANIZATION_URL'),
      this.config.get<string>('UNIOJ_BASE_URL'),
    );
  }

  /**
   * Ghi lệnh `sync_access` (ảnh chụp quyền role + lớp OJ) cho các học sinh, trong transaction
   * của caller và **sau** khi caller đã ghi thay đổi (đọc trạng thái mới nhất).
   * Bỏ qua học sinh chưa có tài khoản UNIOJ. Công tắc tắt → không ghi gì.
   * Lệnh mới thay lệnh pending cũ cùng học sinh (ảnh chụp mới nhất là đủ).
   */
  async enqueueAccessSync(
    tx: UniojAccessSyncTx,
    studentIds: Iterable<string>,
    reason: UniojAccessReason = 'access_changed',
    occurredAt: Date = new Date(),
  ): Promise<void> {
    if (!this.enabled) return;
    const snapshots = await this.loadAccessSnapshots(tx, studentIds, true);
    for (const { externalId, snapshot } of snapshots) {
      await this.writeAccessEvent(tx, externalId, snapshot, reason, occurredAt);
    }
  }

  /**
   * Ảnh chụp quyền OJ LMS **sẽ** gửi cho các học sinh (kể cả học sinh chưa ghép), không ghi
   * gì — dùng cho bước chạy thử của ghép hàng loạt.
   */
  async previewAccessSnapshots(
    studentIds: Iterable<string>,
  ): Promise<Map<string, UniojAccessSnapshot>> {
    const rows = await this.loadAccessSnapshots(this.prisma, studentIds, false);
    return new Map(rows.map((row) => [row.studentId, row.snapshot]));
  }

  private async loadAccessSnapshots(
    tx: UniojAccessSyncTx,
    studentIds: Iterable<string>,
    linkedOnly: boolean,
  ): Promise<
    { studentId: string; externalId: string; snapshot: UniojAccessSnapshot }[]
  > {
    const ids = [...new Set(studentIds)].filter(Boolean);
    if (ids.length === 0) return [];
    const students = await tx.studentInfo.findMany({
      where: {
        id: { in: ids },
        ...(linkedOnly ? { uniojUsername: { not: null } } : {}),
      },
      select: {
        id: true,
        uniojExternalId: true,
        status: true,
        learningStage: true,
        studentClasses: {
          where: { status: StudentClassStatus.active },
          select: {
            class: {
              select: {
                uniojLinkMode: true,
                uniojOrganizationUrls: true,
                course: { select: { uniojLinked: true } },
              },
            },
          },
        },
      },
    });
    const testOrganizationId = this.testOrganizationId;
    return students.map((student) => ({
      studentId: student.id,
      externalId: uniojExternalIdOf(student),
      snapshot: computeUniojAccess({
        status: student.status,
        learningStage: student.learningStage,
        activeClasses: student.studentClasses.map((sc) => sc.class),
        testOrganizationId,
      }),
    }));
  }

  /** Hồ sơ đã xoá: gỡ role + rời mọi lớp OJ. Gọi trong transaction xoá hồ sơ. */
  async enqueueAccessRevokeForDeleted(
    tx: UniojAccessSyncTx,
    student: {
      id: string;
      uniojUsername: string | null;
      uniojExternalId?: string | null;
    },
    occurredAt: Date = new Date(),
  ): Promise<void> {
    if (!this.enabled || !student.uniojUsername) return;
    await this.writeAccessEvent(
      tx,
      uniojExternalIdOf(student),
      computeUniojAccess({
        status: null,
        learningStage: 'official',
        activeClasses: [],
        testOrganizationId: null,
      }),
      'student_deleted',
      occurredAt,
    );
  }

  /**
   * Tài khoản UNIOJ cũ vừa bị đổi ra khỏi hồ sơ (`externalId` cũ): gỡ role + rời các lớp OJ do
   * LMS thêm. Không `leave_all`: lớp em tự tham gia trên OJ giữ nguyên. Sau lệnh này LMS
   * không gửi gì tới mã cũ nữa. Công tắc tắt → không ghi (vận hành tự gỡ trên OJ).
   */
  async enqueueAccessRevokeForUnlinked(
    tx: UniojAccessSyncTx,
    externalId: string,
    occurredAt: Date = new Date(),
  ): Promise<boolean> {
    if (!this.enabled) return false;
    await this.writeAccessEvent(
      tx,
      externalId,
      {
        role_active: false,
        organization_ids: [],
        leave_all_organizations: false,
      },
      'access_changed',
      occurredAt,
    );
    return true;
  }

  private async writeAccessEvent(
    tx: UniojAccessSyncTx,
    externalId: string,
    snapshot: UniojAccessSnapshot,
    reason: UniojAccessReason,
    occurredAt: Date,
  ): Promise<void> {
    await tx.uniojStudentSyncEvent.updateMany({
      where: { externalId, action: 'sync_access', status: 'pending' },
      data: { status: 'done', lastError: 'superseded' },
    });
    await tx.uniojStudentSyncEvent.create({
      data: {
        id: generateUlid(occurredAt.getTime()),
        externalId,
        action: 'sync_access',
        reason,
        occurredAt,
        payload: { ...snapshot },
      },
    });
  }

  /** Kiểm tra handle trước khi tạo (form gọi khi gõ). Không giữ chỗ username. */
  async checkUsername(raw: string): Promise<UniojUsernameCheckResult> {
    const username = (raw ?? '').trim();
    if (!this.enabled) {
      return {
        enabled: false,
        username,
        available: true,
        reason: null,
        message: null,
      };
    }
    if (!UNIOJ_USERNAME_PATTERN.test(username)) {
      return {
        enabled: true,
        username,
        available: false,
        reason: 'INVALID_FORMAT',
        message: UNIOJ_USERNAME_RULE,
      };
    }
    this.assertConfigured();
    try {
      const data = await this.client.checkUsername(username);
      return {
        enabled: true,
        username: data.username ?? username,
        available: data.available,
        reason: data.reason,
        message:
          data.reason === 'TAKEN'
            ? 'Tên đăng nhập đã có tài khoản UNIOJ.'
            : data.reason === 'INVALID_FORMAT'
              ? data.rule || UNIOJ_USERNAME_RULE
              : null,
      };
    } catch (error) {
      throw this.toHttpError(error, 'kiểm tra tên đăng nhập');
    }
  }

  /**
   * Username đã có tài khoản trên UNIOJ chưa (instance IT, không phụ thuộc công tắc — dùng cho
   * ghép hàng loạt). Sai luật username → `false`. Lỗi UNIOJ → HttpException.
   */
  async usernameExists(username: string): Promise<boolean> {
    if (!this.linkAvailable || !UNIOJ_USERNAME_PATTERN.test(username)) {
      return false;
    }
    this.assertConfigured();
    try {
      const data = await this.client.checkUsername(username);
      return data.reason === 'TAKEN';
    } catch (error) {
      throw this.toHttpError(error, 'kiểm tra tên đăng nhập');
    }
  }

  /** Validate trước khi tạo gì trên LMS (instance IT). */
  assertUsernameFormat(username: string): void {
    if (!this.enabled) return;
    if (!UNIOJ_USERNAME_PATTERN.test(username)) {
      throw new BadRequestException(UNIOJ_USERNAME_RULE);
    }
    this.assertConfigured();
  }

  /**
   * Tạo (upsert theo `external_id`) tài khoản UNIOJ. Lỗi → ném HttpException để caller
   * dừng việc tạo tài khoản LMS. Không log `input` (chứa mật khẩu rõ).
   */
  async provisionAccount(
    input: UniojCreateStudentInput,
  ): Promise<UniojCreateStudentData> {
    this.assertConfigured();
    if (!UNIOJ_EXTERNAL_ID_PATTERN.test(input.external_id)) {
      throw new BadRequestException('Mã học sinh không hợp lệ để tạo UNIOJ.');
    }
    try {
      return await this.client.createStudent(input);
    } catch (error) {
      throw this.toHttpError(error, 'tạo tài khoản');
    }
  }

  /**
   * Ghép được tài khoản UNIOJ có sẵn khi là instance IT, **không** phụ thuộc công tắc
   * `UNIOJ_STUDENT_SYNC_ENABLED`: lệnh `link` không đổi role / lớp / mật khẩu nên vận hành
   * ghép trước lúc bật đồng bộ được. Quyền OJ chỉ đổi khi công tắc bật (lệnh `sync_access`).
   */
  get linkAvailable(): boolean {
    return this.lmsProfile.isIt;
  }

  /**
   * 8.7 hướng A: gắn `external_id` (mã hồ sơ học sinh) vào tài khoản UNIOJ học sinh tự tạo
   * từ trước. Gọi lại cùng cặp là idempotent (`created: false`). Lỗi → HttpException.
   */
  async linkExistingAccount(
    externalId: string,
    username: string,
    fullName: string,
  ): Promise<{ username: string; created: boolean }> {
    if (!this.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới ghép được tài khoản UNIOJ.',
      );
    }
    if (!UNIOJ_USERNAME_PATTERN.test(username)) {
      throw new BadRequestException(UNIOJ_USERNAME_RULE);
    }
    if (!UNIOJ_EXTERNAL_ID_PATTERN.test(externalId)) {
      throw new BadRequestException('Mã học sinh không hợp lệ để ghép UNIOJ.');
    }
    this.assertConfigured();
    try {
      return await this.callLink(externalId, username, fullName);
    } catch (error) {
      throw this.toLinkHttpError(error, username);
    }
  }

  /**
   * Đổi tài khoản UNIOJ đã ghép: UNIOJ không gỡ ghép được, nên gắn `username` vào một
   * `external_id` khác. Thử lần lượt `candidates`; mã nào đã gắn tài khoản khác
   * (`EXTERNAL_ID_LINKED`) thì thử mã sau. Trả mã đã gắn thành công. Lỗi → HttpException.
   */
  async relinkAccount(
    candidates: string[],
    username: string,
    fullName: string,
  ): Promise<{ externalId: string; username: string; created: boolean }> {
    if (!this.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới đổi được tài khoản UNIOJ.',
      );
    }
    if (!UNIOJ_USERNAME_PATTERN.test(username)) {
      throw new BadRequestException(UNIOJ_USERNAME_RULE);
    }
    const ids = candidates.filter((id) => UNIOJ_EXTERNAL_ID_PATTERN.test(id));
    if (ids.length === 0) {
      throw new BadRequestException('Không sinh được mã UNIOJ mới cho hồ sơ.');
    }
    this.assertConfigured();
    let lastError: unknown = null;
    for (const externalId of ids) {
      try {
        const linked = await this.callLink(externalId, username, fullName);
        return { externalId, ...linked };
      } catch (error) {
        lastError = error;
        if (
          error instanceof UniojStudentSyncError &&
          error.code === 'EXTERNAL_ID_LINKED'
        ) {
          continue;
        }
        throw this.toLinkHttpError(error, username);
      }
    }
    throw this.toLinkHttpError(lastError, username);
  }

  private async callLink(
    externalId: string,
    username: string,
    fullName: string,
  ): Promise<{ username: string; created: boolean }> {
    const data = await this.client.linkStudent(externalId, {
      username,
      full_name: fullName,
    });
    return {
      username: data.username || username,
      created: data.created !== false,
    };
  }

  private toLinkHttpError(error: unknown, username: string): HttpException {
    const mapped =
      error instanceof UniojStudentSyncError
        ? this.mapLinkError(error, username)
        : null;
    if (mapped) {
      this.logger.warn(`UNIOJ ghép tài khoản: ${(error as Error).message}`);
      return mapped;
    }
    return this.toHttpError(error, 'ghép tài khoản');
  }

  private mapLinkError(
    error: UniojStudentSyncError,
    username: string,
  ): HttpException | null {
    switch (error.code) {
      case 'USER_NOT_FOUND':
        return new BadRequestException(
          `Không có tài khoản UNIOJ tên «${username}». Kiểm tra lại tên đăng nhập trên OJ.`,
        );
      case 'USERNAME_LINKED':
        return new ConflictException(
          `Tài khoản UNIOJ «${username}» đã gắn với một học sinh khác.`,
        );
      case 'EXTERNAL_ID_LINKED':
        return new ConflictException(
          'Học sinh này đã gắn với một tài khoản UNIOJ khác trên OJ. Liên hệ UNIOJ kiểm tra.',
        );
      case 'ACCOUNT_NOT_ALLOWED':
        return new BadRequestException(
          `«${username}» là tài khoản nhân viên / admin trên UNIOJ, không ghép được.`,
        );
      default:
        return null;
    }
  }

  /** Một lượt cron: gửi các lệnh gỡ/bật role tới hạn. */
  async syncTick(now = new Date()): Promise<{ sent: number; failed: number }> {
    if (!this.enabled || !this.client.isConfigured) {
      return { sent: 0, failed: 0 };
    }
    const events = await this.prisma.uniojStudentSyncEvent.findMany({
      where: { status: 'pending', nextAttemptAt: { lte: now } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: TICK_BATCH_SIZE,
    });
    let sent = 0;
    let failed = 0;
    for (const event of events) {
      const attempts = event.attempts + 1;
      try {
        // `ignored: true` (lệnh cũ hơn trạng thái UNIOJ đang có) vẫn là đã nhận.
        const base = {
          reason: event.reason,
          event_id: event.id,
          occurred_at: event.occurredAt.toISOString(),
        };
        if (event.action === 'sync_access') {
          const snapshot = event.payload as unknown as UniojAccessSnapshot;
          await this.client.syncAccess(event.externalId, {
            ...base,
            role_active: snapshot.role_active,
            organization_ids: snapshot.organization_ids ?? [],
            leave_all_organizations: snapshot.leave_all_organizations,
          });
        } else {
          await this.client.setRole(event.externalId, event.action, base);
        }
        await this.prisma.uniojStudentSyncEvent.update({
          where: { id: event.id },
          data: { status: 'done', attempts, sentAt: now, lastError: null },
        });
        sent += 1;
      } catch (error) {
        const syncError =
          error instanceof UniojStudentSyncError
            ? error
            : new UniojStudentSyncError(String(error), null, null);
        const permanent = !syncError.isTransient;
        await this.prisma.uniojStudentSyncEvent.update({
          where: { id: event.id },
          data: {
            attempts,
            lastError: syncError.message.slice(0, 500),
            ...(permanent
              ? { status: 'failed' }
              : {
                  nextAttemptAt: computeNextAttemptAt(
                    attempts,
                    now,
                    syncError.retryAfterSeconds,
                  ),
                }),
          },
        });
        if (permanent) {
          failed += 1;
          this.logger.error(
            `UNIOJ ${event.action} ${event.externalId} (event ${event.id}) bị từ chối, cần admin xử lý: ${syncError.message}`,
          );
        }
        // 401/403: mọi lệnh sau cũng sẽ lỗi — dừng lượt này.
        if (syncError.httpStatus === 401 || syncError.httpStatus === 403) {
          break;
        }
      }
    }
    return { sent, failed };
  }

  private assertConfigured(): void {
    if (!this.client.isConfigured) {
      this.logger.error('Chưa cấu hình UNIOJ_API_KEY trên instance IT.');
      throw uniojUnavailableException(
        'Hệ thống OJ đang lỗi (chưa cấu hình kết nối UNIOJ).',
      );
    }
  }

  private toHttpError(error: unknown, action: string) {
    if (!(error instanceof UniojStudentSyncError)) {
      this.logger.error(`UNIOJ ${action} lỗi`, error as Error);
      return uniojUnavailableException(
        `Hệ thống OJ đang lỗi, chưa ${action} được.`,
      );
    }
    this.logger.warn(`UNIOJ ${action}: ${error.message}`);
    switch (error.code) {
      case 'USERNAME_TAKEN':
        return new BadRequestException(
          'Tên đăng nhập đã có tài khoản UNIOJ. Chọn tên khác.',
        );
      case 'INVALID_USERNAME':
        return new BadRequestException(UNIOJ_USERNAME_RULE);
      case 'INVALID_FIELD':
        return new BadRequestException(
          `UNIOJ từ chối dữ liệu học sinh: ${error.message}`,
        );
      default:
        break;
    }
    if (error.httpStatus === 401 || error.httpStatus === 403) {
      this.logger.error(
        `UNIOJ từ chối key (HTTP ${error.httpStatus}) — kiểm tra UNIOJ_API_KEY / quyền Manage partner students.`,
      );
      return uniojUnavailableException(
        `Hệ thống OJ đang lỗi (LMS không được phép gọi UNIOJ), chưa ${action} được.`,
      );
    }
    if (!error.isTransient) {
      // 4xx khác (405, 404 dạng HTML…) — cũng là lỗi phía hệ thống, không phải người dùng.
      this.logger.error(`UNIOJ ${action} trả lỗi bất thường: ${error.message}`);
    } else {
      this.logger.error(`UNIOJ không phản hồi khi ${action}: ${error.message}`);
    }
    return uniojUnavailableException(
      `Hệ thống OJ đang lỗi, chưa ${action} được.`,
    );
  }
}
