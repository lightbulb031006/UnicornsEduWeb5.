import { randomBytes } from 'node:crypto';

/**
 * Hàm thuần dùng chung cho các outbox đồng bộ học sinh sang đối tác (UNIOJ, Moodle THPTQG).
 * ADR 2026-12-13-moodle-student-sync-separate-outbox.
 */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID 26 ký tự (48 bit thời gian + 80 bit ngẫu nhiên), dùng làm `event_id`. */
export function generateUlid(now = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i += 1) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i += 1) {
    rand += CROCKFORD[bytes[i] % 32];
  }
  return time + rand;
}

const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;

/** Backoff lũy thừa: 1, 2, 4… phút, trần 60 phút; tôn trọng `Retry-After`. */
export function computeNextAttemptAt(
  attempts: number,
  now: Date,
  retryAfterSeconds: number | null,
): Date {
  const exp = Math.min(
    BASE_BACKOFF_MS * 2 ** Math.max(attempts - 1, 0),
    MAX_BACKOFF_MS,
  );
  const delay = Math.max(exp, (retryAfterSeconds ?? 0) * 1000);
  return new Date(now.getTime() + delay);
}

/** Luật username chung của UNIOJ và Moodle THPTQG (Moodle làm theo luật UNIOJ). */
export const PARTNER_USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;

/** Mã học sinh LMS dùng làm `external_id` ở mọi đối tác. */
export const PARTNER_EXTERNAL_ID_PATTERN = /^UNIST-[0-9a-f]{10}$/;

/** Lý do ghi lệnh quyền — chỉ để lưu vết bên đối tác. */
export type PartnerAccessReason =
  | 'access_changed'
  | 'student_inactive'
  | 'student_reactivated'
  | 'student_deleted';
