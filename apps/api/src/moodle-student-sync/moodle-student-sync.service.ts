import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from 'generated/client';
import { StudentClassStatus } from 'generated/enums';
import { LmsProfileService } from 'src/lms-profile/lms-profile.service';
import {
  computeNextAttemptAt,
  generateUlid,
  PARTNER_EXTERNAL_ID_PATTERN,
  PartnerAccessReason,
} from 'src/partner-sync/partner-sync.util';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  MoodleCreateStudentInput,
  MoodleStudentData,
  MoodleStudentSyncClient,
  MoodleStudentSyncError,
} from './moodle-student-sync.client';
import {
  computeMoodleAccess,
  isMoodleStudentSyncSwitchOn,
  MoodleAccessSnapshot,
  MOODLE_USERNAME_PATTERN,
  MOODLE_USERNAME_RULE,
} from './moodle-student-sync.events';

export interface MoodleUsernameCheckResult {
  /** false = Moodle đang tắt (instance không phải IT hoặc công tắc tắt), không cần kiểm tra. */
  enabled: boolean;
  username: string;
  available: boolean;
  reason: 'INVALID_FORMAT' | 'TAKEN' | null;
  message: string | null;
}

/** Trạng thái đồng bộ Moodle hiện trên hồ sơ (badge phía admin). */
export interface MoodleSyncState {
  state: 'synced' | 'pending' | 'failed';
  lastError: string | null;
  /** Thời điểm ghi lệnh mới nhất. */
  since: string;
}

/** `code` trong body lỗi khi Moodle sập / không gọi được. Web báo «Hệ thống Moodle đang lỗi». */
export const MOODLE_UNAVAILABLE_ERROR_CODE = 'MOODLE_UNAVAILABLE';

/** 503 kèm `code: MOODLE_UNAVAILABLE`. */
export function moodleUnavailableException(message: string): HttpException {
  return new HttpException(
    {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      code: MOODLE_UNAVAILABLE_ERROR_CODE,
      message,
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

const TICK_BATCH_SIZE = 50;
/** Lệnh chờ quá ngưỡng này mới hiện badge «Chưa đồng bộ Moodle». */
export const MOODLE_PENDING_BADGE_AFTER_MS = 30 * 60_000;
const BACKFILL_CHUNK = 200;

/** Client tối thiểu để ghi lệnh trong transaction của caller (tx hoặc PrismaService). */
export type MoodleAccessSyncTx = Pick<
  Prisma.TransactionClient,
  'moodleStudentSyncEvent' | 'studentInfo'
>;

/**
 * Đồng bộ học sinh LMS → Moodle THPTQG (instance IT, CONTEXT «Đồng bộ học sinh Moodle THPTQG»).
 * `external_id` phía Moodle = mã hồ sơ học sinh (`student_info.id`).
 * - Tạo / ghép tài khoản: gọi đồng bộ; Moodle từ chối / không trả lời → báo lỗi ngay.
 * - Quyền khoá: outbox `moodle_student_sync_events` + cron `syncTick`.
 */
@Injectable()
export class MoodleStudentSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MoodleStudentSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: MoodleStudentSyncClient,
    private readonly lmsProfile: LmsProfileService,
    private readonly config: ConfigService,
  ) {}

  /** Instance IT **và** `MOODLE_STUDENT_SYNC_ENABLED=true` (Ngắt tạm Moodle, mặc định tắt). */
  get enabled(): boolean {
    return this.lmsProfile.isIt && isMoodleStudentSyncSwitchOn(this.config);
  }

  /** Ghép tài khoản Moodle có sẵn: chỉ cần instance IT, không phụ thuộc công tắc. */
  get linkAvailable(): boolean {
    return this.lmsProfile.isIt;
  }

  /**
   * Bật công tắc lần đầu: học sinh đã ghép lúc công tắc tắt chưa có lệnh nào → ghi lệnh quyền
   * cho họ. Lỗi không chặn app khởi động.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;
    try {
      const queued = await this.backfillAccessSync();
      if (queued > 0) {
        this.logger.log(
          `Moodle backfill: ghi lệnh quyền cho ${queued} học sinh`,
        );
      }
    } catch (error) {
      this.logger.error('Moodle backfill lỗi', error as Error);
    }
  }

  /** Ghi lệnh cho học sinh có `moodle_username` mà chưa từng có lệnh. Trả số học sinh. */
  async backfillAccessSync(now: Date = new Date()): Promise<number> {
    if (!this.enabled) return 0;
    const linked = await this.prisma.studentInfo.findMany({
      where: { moodleUsername: { not: null } },
      select: { id: true },
    });
    if (linked.length === 0) return 0;
    const withEvents = await this.prisma.moodleStudentSyncEvent.findMany({
      where: { externalId: { in: linked.map((s) => s.id) } },
      select: { externalId: true },
      distinct: ['externalId'],
    });
    const seen = new Set(withEvents.map((e) => e.externalId));
    const missing = linked.map((s) => s.id).filter((id) => !seen.has(id));
    for (let i = 0; i < missing.length; i += BACKFILL_CHUNK) {
      const chunk = missing.slice(i, i + BACKFILL_CHUNK);
      await this.prisma.$transaction((tx) =>
        this.enqueueAccessSync(tx, chunk, 'access_changed', now),
      );
    }
    return missing.length;
  }

  /**
   * Ghi lệnh `PUT access` (ảnh chụp Quyền Moodle) cho các học sinh, trong transaction của
   * caller và **sau** khi caller đã ghi thay đổi. Bỏ qua học sinh chưa có Tài khoản Moodle.
   * Công tắc tắt → không ghi gì. Lệnh mới thay lệnh pending cũ cùng học sinh.
   */
  async enqueueAccessSync(
    tx: MoodleAccessSyncTx,
    studentIds: Iterable<string>,
    reason: PartnerAccessReason = 'access_changed',
    occurredAt: Date = new Date(),
  ): Promise<void> {
    if (!this.enabled) return;
    const ids = [...new Set(studentIds)].filter(Boolean);
    if (ids.length === 0) return;
    const students = await tx.studentInfo.findMany({
      where: { id: { in: ids }, moodleUsername: { not: null } },
      select: {
        id: true,
        status: true,
        learningStage: true,
        studentClasses: {
          where: { status: StudentClassStatus.active },
          select: {
            class: {
              select: { course: { select: { moodleCourseUrls: true } } },
            },
          },
        },
      },
    });
    for (const student of students) {
      const snapshot = computeMoodleAccess({
        status: student.status,
        learningStage: student.learningStage,
        activeClasses: student.studentClasses.map((sc) => ({
          course: { moodleCourseUrls: sc.class.course?.moodleCourseUrls ?? [] },
        })),
      });
      await this.writeAccessEvent(tx, student.id, snapshot, reason, occurredAt);
    }
  }

  /** Hồ sơ đã xoá: treo mọi ghi danh Moodle. Gọi trong transaction xoá hồ sơ. */
  async enqueueAccessRevokeForDeleted(
    tx: MoodleAccessSyncTx,
    student: { id: string; moodleUsername: string | null },
    occurredAt: Date = new Date(),
  ): Promise<void> {
    if (!this.enabled || !student.moodleUsername) return;
    await this.writeAccessEvent(
      tx,
      student.id,
      computeMoodleAccess({
        status: null,
        learningStage: 'official',
        activeClasses: [],
      }),
      'student_deleted',
      occurredAt,
    );
  }

  private async writeAccessEvent(
    tx: MoodleAccessSyncTx,
    externalId: string,
    snapshot: MoodleAccessSnapshot,
    reason: PartnerAccessReason,
    occurredAt: Date,
  ): Promise<void> {
    await tx.moodleStudentSyncEvent.updateMany({
      where: { externalId, status: 'pending' },
      data: { status: 'done', lastError: 'superseded' },
    });
    await tx.moodleStudentSyncEvent.create({
      data: {
        id: generateUlid(occurredAt.getTime()),
        externalId,
        reason,
        occurredAt,
        payload: { ...snapshot },
      },
    });
  }

  /**
   * Badge hồ sơ: lệnh mới nhất `failed` → `failed`; `pending` quá 30 phút → `pending`;
   * còn lại `synced`. Chưa từng có lệnh → null.
   */
  async getSyncState(
    externalId: string,
    now: Date = new Date(),
  ): Promise<MoodleSyncState | null> {
    const latest = await this.prisma.moodleStudentSyncEvent.findFirst({
      // `last_error IS NULL` phải viết riêng: `NOT (last_error = 'superseded')` ra NULL với
      // lệnh thành công (last_error null) → bị loại (logic 3 giá trị của SQL).
      where: {
        externalId,
        OR: [{ lastError: null }, { lastError: { not: 'superseded' } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { status: true, lastError: true, createdAt: true },
    });
    if (!latest) return null;
    const since = latest.createdAt.toISOString();
    if (latest.status === 'failed') {
      return { state: 'failed', lastError: latest.lastError, since };
    }
    if (
      latest.status === 'pending' &&
      now.getTime() - latest.createdAt.getTime() > MOODLE_PENDING_BADGE_AFTER_MS
    ) {
      return { state: 'pending', lastError: latest.lastError, since };
    }
    return { state: 'synced', lastError: null, since };
  }

  /** Kiểm tra username trước khi tạo (form gọi khi gõ). Không giữ chỗ. */
  async checkUsername(raw: string): Promise<MoodleUsernameCheckResult> {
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
    if (!MOODLE_USERNAME_PATTERN.test(username)) {
      return {
        enabled: true,
        username,
        available: false,
        reason: 'INVALID_FORMAT',
        message: MOODLE_USERNAME_RULE,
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
            ? 'Tên đăng nhập đã có tài khoản Moodle.'
            : data.reason === 'INVALID_FORMAT'
              ? data.rule || MOODLE_USERNAME_RULE
              : null,
      };
    } catch (error) {
      throw this.toHttpError(error, 'kiểm tra tên đăng nhập');
    }
  }

  /** Validate trước khi tạo gì trên LMS. Công tắc tắt → 400 (caller đã chọn tạo Moodle). */
  assertCanProvision(username: string): void {
    if (!this.enabled) {
      throw new BadRequestException(
        'Đồng bộ Moodle đang tắt, chưa tạo được tài khoản Moodle.',
      );
    }
    if (!MOODLE_USERNAME_PATTERN.test(username)) {
      throw new BadRequestException(MOODLE_USERNAME_RULE);
    }
    this.assertConfigured();
  }

  /**
   * Tạo (upsert theo `external_id`) Tài khoản Moodle. Lỗi → HttpException để caller dừng.
   * Không log `input` (chứa mật khẩu rõ).
   */
  async provisionAccount(
    input: MoodleCreateStudentInput,
  ): Promise<MoodleStudentData> {
    this.assertCanProvision(input.username);
    if (!PARTNER_EXTERNAL_ID_PATTERN.test(input.external_id)) {
      throw new BadRequestException('Mã học sinh không hợp lệ để tạo Moodle.');
    }
    if ((input.password ?? '').length < 6) {
      throw new BadRequestException('Mật khẩu Moodle tối thiểu 6 ký tự.');
    }
    try {
      return await this.client.createStudent(input);
    } catch (error) {
      throw this.toHttpError(error, 'tạo tài khoản', input.username);
    }
  }

  /**
   * Gắn `external_id` (mã hồ sơ) vào tài khoản Moodle tạo tay. Idempotent cùng cặp.
   * Moodle lưu username chữ thường → trả username Moodle báo về.
   */
  async linkExistingAccount(
    externalId: string,
    username: string,
    fullName: string,
  ): Promise<{ username: string; created: boolean }> {
    if (!this.linkAvailable) {
      throw new BadRequestException(
        'Chỉ instance IT mới ghép được tài khoản Moodle.',
      );
    }
    if (!MOODLE_USERNAME_PATTERN.test(username)) {
      throw new BadRequestException(MOODLE_USERNAME_RULE);
    }
    if (!PARTNER_EXTERNAL_ID_PATTERN.test(externalId)) {
      throw new BadRequestException('Mã học sinh không hợp lệ để ghép Moodle.');
    }
    this.assertConfigured();
    try {
      const data = await this.client.linkStudent(externalId, {
        username,
        full_name: fullName,
      });
      return {
        username: data.username || username.toLowerCase(),
        created: data.created !== false,
      };
    } catch (error) {
      throw this.toHttpError(error, 'ghép tài khoản', username);
    }
  }

  /** Một lượt cron: gửi các lệnh quyền tới hạn. */
  async syncTick(now = new Date()): Promise<{ sent: number; failed: number }> {
    if (!this.enabled || !this.client.isConfigured) {
      return { sent: 0, failed: 0 };
    }
    const events = await this.prisma.moodleStudentSyncEvent.findMany({
      where: { status: 'pending', nextAttemptAt: { lte: now } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: TICK_BATCH_SIZE,
    });
    let sent = 0;
    let failed = 0;
    for (const event of events) {
      const attempts = event.attempts + 1;
      try {
        const snapshot = event.payload as unknown as MoodleAccessSnapshot;
        // `ignored: true` (lệnh cũ hơn trạng thái Moodle đang có) vẫn là đã nhận.
        await this.client.syncAccess(event.externalId, {
          reason: event.reason,
          event_id: event.id,
          occurred_at: event.occurredAt.toISOString(),
          course_ids: snapshot.course_ids ?? [],
          leave_all_courses: snapshot.leave_all_courses === true,
        });
        await this.prisma.moodleStudentSyncEvent.update({
          where: { id: event.id },
          data: { status: 'done', attempts, sentAt: now, lastError: null },
        });
        sent += 1;
      } catch (error) {
        const syncError =
          error instanceof MoodleStudentSyncError
            ? error
            : new MoodleStudentSyncError(String(error), null, null);
        // 401/403: sai key; API_DISABLED: Moodle tắt API — lỗi cấu hình, không phải lỗi dữ liệu
        // học sinh → hẹn thử lại thay vì đánh `failed`, rồi dừng lượt (mọi lệnh sau cũng lỗi).
        const haltTick =
          syncError.httpStatus === 401 ||
          syncError.httpStatus === 403 ||
          syncError.code === 'API_DISABLED';
        const permanent = !syncError.isTransient && !haltTick;
        await this.prisma.moodleStudentSyncEvent.update({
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
            `Moodle access ${event.externalId} (event ${event.id}) bị từ chối, cần admin xử lý: ${syncError.message}`,
          );
        }
        if (haltTick) {
          this.logger.error(
            `Moodle từ chối lượt đồng bộ (HTTP ${syncError.httpStatus ?? '-'}, ${syncError.code ?? '-'}) — kiểm tra MOODLE_API_KEY / API Moodle.`,
          );
          break;
        }
      }
    }
    return { sent, failed };
  }

  private assertConfigured(): void {
    if (!this.client.isConfigured) {
      this.logger.error('Chưa cấu hình MOODLE_API_KEY trên instance IT.');
      throw moodleUnavailableException(
        'Hệ thống Moodle đang lỗi (chưa cấu hình kết nối Moodle).',
      );
    }
  }

  private toHttpError(
    error: unknown,
    action: string,
    username?: string,
  ): HttpException {
    if (!(error instanceof MoodleStudentSyncError)) {
      this.logger.error(`Moodle ${action} lỗi`, error as Error);
      return moodleUnavailableException(
        `Hệ thống Moodle đang lỗi, chưa ${action} được.`,
      );
    }
    this.logger.warn(`Moodle ${action}: ${error.message}`);
    const name = username ? `«${username}»` : 'này';
    switch (error.code) {
      case 'USERNAME_TAKEN':
        return new BadRequestException(
          'Tên đăng nhập đã có tài khoản Moodle. Chọn tên khác.',
        );
      case 'INVALID_FIELD':
        return new BadRequestException(
          error.field === 'username'
            ? MOODLE_USERNAME_RULE
            : `Moodle từ chối dữ liệu học sinh${error.field ? ` (${error.field})` : ''}: ${error.message}`,
        );
      case 'USER_NOT_FOUND':
        return new BadRequestException(
          `Không có tài khoản Moodle tên ${name}. Kiểm tra lại tên đăng nhập trên Moodle.`,
        );
      case 'USERNAME_LINKED':
        return new ConflictException(
          `Tài khoản Moodle ${name} đã gắn với một học sinh khác.`,
        );
      case 'EXTERNAL_ID_LINKED':
        return new ConflictException(
          'Học sinh này đã gắn với một tài khoản Moodle khác. Liên hệ đội Moodle kiểm tra.',
        );
      case 'ACCOUNT_NOT_ALLOWED':
        return new BadRequestException(
          `Tài khoản Moodle ${name} là giáo viên / quản trị, không ghép được.`,
        );
      default:
        break;
    }
    if (error.httpStatus === 401 || error.httpStatus === 403) {
      this.logger.error(
        `Moodle từ chối key (HTTP ${error.httpStatus}) — kiểm tra MOODLE_API_KEY.`,
      );
      return moodleUnavailableException(
        `Hệ thống Moodle đang lỗi (LMS không được phép gọi Moodle), chưa ${action} được.`,
      );
    }
    this.logger.error(`Moodle ${action} lỗi: ${error.message}`);
    return moodleUnavailableException(
      `Hệ thống Moodle đang lỗi, chưa ${action} được.`,
    );
  }
}
