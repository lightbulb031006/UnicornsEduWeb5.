import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import { MOODLE_DEFAULT_API_BASE } from './moodle-student-sync.events';

/** `GET /partner-students/username-check/` */
export interface MoodleUsernameCheckData {
  username: string;
  available: boolean;
  reason: 'INVALID_FORMAT' | 'TAKEN' | null;
  rule?: string;
}

/** Body `POST /partner-students/`. Chứa mật khẩu rõ — KHÔNG log. */
export interface MoodleCreateStudentInput {
  external_id: string;
  username: string;
  password: string;
  full_name: string;
  province: string | null;
  birth_year: number | null;
  email: string | null;
}

/** Trạng thái học sinh phía Moodle (4.3 / 4.4 / 4.6). */
export interface MoodleStudentData {
  external_id: string;
  /** Moodle lưu chữ thường. */
  username: string;
  full_name?: string;
  origin?: 'created' | 'linked';
  account_suspended?: boolean;
  course_ids?: number[];
  enrolled_course_ids?: number[];
  last_event_at?: string | null;
  created?: boolean;
}

/** Body `PUT /partner-students/<external_id>/access/`. */
export interface MoodleAccessEventInput {
  reason: string;
  event_id: string;
  occurred_at: string;
  course_ids: number[];
  leave_all_courses: boolean;
}

export interface MoodleAccessEventData {
  external_id: string;
  course_ids: number[];
  ignored?: boolean;
}

/** Body `POST /partner-students/<external_id>/link/`. */
export interface MoodleLinkStudentInput {
  username: string;
  full_name?: string;
}

/**
 * Lỗi gọi Moodle. `code` = `error.code` (USERNAME_TAKEN, STUDENT_NOT_FOUND, BUSY, API_DISABLED…),
 * null khi lỗi mạng hoặc body không phải JSON. `field` = `error.field` khi `INVALID_FIELD`.
 */
export class MoodleStudentSyncError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number | null,
    readonly code: string | null,
    readonly retryAfterSeconds: number | null = null,
    readonly field: string | null = null,
  ) {
    super(message);
  }

  /** 429 / 5xx (gồm `503 BUSY`, `503 API_DISABLED`) / timeout / mạng: gửi lại được. */
  get isTransient(): boolean {
    return (
      this.httpStatus === null ||
      this.httpStatus === 429 ||
      this.httpStatus >= 500
    );
  }
}

const CHECK_TIMEOUT_MS = 5_000;
const WRITE_TIMEOUT_MS = 15_000;

/** Client API Moodle THPTQG «partner students» (`local/unipartner`). */
@Injectable()
export class MoodleStudentSyncClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(
    config: ConfigService,
    private readonly http: HttpService,
  ) {
    this.apiKey = config.get<string>('MOODLE_API_KEY', '') ?? '';
    this.baseUrl = (
      config.get<string>('MOODLE_API_BASE', MOODLE_DEFAULT_API_BASE) ||
      MOODLE_DEFAULT_API_BASE
    ).replace(/\/+$/, '');
  }

  get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  ping(): Promise<{ ok: boolean; site?: string }> {
    return this.request('GET', '/ping/', { timeout: CHECK_TIMEOUT_MS });
  }

  checkUsername(username: string): Promise<MoodleUsernameCheckData> {
    return this.request('GET', '/partner-students/username-check/', {
      params: { username },
      timeout: CHECK_TIMEOUT_MS,
    });
  }

  createStudent(input: MoodleCreateStudentInput): Promise<MoodleStudentData> {
    return this.request('POST', '/partner-students/', {
      data: input,
      timeout: WRITE_TIMEOUT_MS,
    });
  }

  /** Gắn `external_id` vào tài khoản Moodle tạo tay. Không đổi mật khẩu, ghi danh, điểm. */
  linkStudent(
    externalId: string,
    input: MoodleLinkStudentInput,
  ): Promise<MoodleStudentData> {
    return this.request(
      'POST',
      `/partner-students/${encodeURIComponent(externalId)}/link/`,
      { data: input, timeout: WRITE_TIMEOUT_MS },
    );
  }

  /** Ảnh chụp danh sách khoá. Idempotent theo `event_id`, lệnh cũ hơn bị bỏ qua. */
  syncAccess(
    externalId: string,
    input: MoodleAccessEventInput,
  ): Promise<MoodleAccessEventData> {
    return this.request(
      'PUT',
      `/partner-students/${encodeURIComponent(externalId)}/access/`,
      { data: input, timeout: WRITE_TIMEOUT_MS },
    );
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options: {
      params?: Record<string, string>;
      data?: unknown;
      timeout: number;
    },
  ): Promise<T> {
    const label = `Moodle ${method} ${path.split('/').slice(0, 2).join('/')}`;
    try {
      const res = await this.http.axiosRef.request<{ data?: T }>({
        method,
        url: `${this.baseUrl}${path}`,
        headers: { Authorization: `Bearer ${this.apiKey}` },
        params: options.params,
        data: options.data,
        timeout: options.timeout,
        // Tài liệu Moodle 3.1: gặp 3xx là sai base URL — không theo redirect.
        maxRedirects: 0,
      });
      if (!res.data?.data) {
        throw new MoodleStudentSyncError(
          `${label}: dữ liệu rỗng`,
          res.status,
          null,
        );
      }
      return res.data.data;
    } catch (error) {
      if (error instanceof MoodleStudentSyncError) throw error;
      if (isAxiosError(error)) {
        const status = error.response?.status ?? null;
        // Chỉ đọc `error.code/message/field` — không bao giờ đưa request body (mật khẩu) vào lỗi.
        const body: unknown = error.response?.data;
        const apiError =
          body && typeof body === 'object' && 'error' in body
            ? (
                body as {
                  error?: {
                    code?: unknown;
                    message?: unknown;
                    field?: unknown;
                  };
                }
              ).error
            : undefined;
        const code = typeof apiError?.code === 'string' ? apiError.code : null;
        const field =
          typeof apiError?.field === 'string' ? apiError.field : null;
        const detail =
          (typeof apiError?.message === 'string' && apiError.message) ||
          (status ? `HTTP ${status}` : error.code || 'network error');
        const retryAfter = Number(error.response?.headers?.['retry-after']);
        throw new MoodleStudentSyncError(
          `${label} ${status ?? 'network'}${code ? ` ${code}` : ''}: ${detail}`.slice(
            0,
            500,
          ),
          status,
          code,
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
          field,
        );
      }
      throw new MoodleStudentSyncError(
        error instanceof Error ? error.message.slice(0, 500) : 'Unknown error',
        null,
        null,
      );
    }
  }
}
