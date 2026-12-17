import { createHash } from 'node:crypto';
import type { Prisma } from 'generated/client';
import {
  ClassUniojLinkMode,
  StudentLearningStage,
  StudentStatus,
} from 'generated/enums';
import {
  generateUlid,
  PARTNER_EXTERNAL_ID_PATTERN,
  PARTNER_USERNAME_PATTERN,
} from 'src/partner-sync/partner-sync.util';

/** Luật username UNIOJ (tài liệu partner-students): chặt hơn luật account handle LMS. */
export const UNIOJ_USERNAME_PATTERN = PARTNER_USERNAME_PATTERN;
export const UNIOJ_USERNAME_RULE =
  'Tên đăng nhập 3–50 ký tự, chỉ gồm chữ không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).';

/**
 * Công tắc ngắt tạm đồng bộ học sinh UNIOJ: chỉ bật khi `UNIOJ_STUDENT_SYNC_ENABLED=true`.
 * Tắt → không gọi UNIOJ khi tạo học sinh, không ghi lệnh gỡ/bật role vào outbox.
 */
export function isUniojStudentSyncSwitchOn(config: {
  get(key: string): string | undefined;
}): boolean {
  return (
    (config.get('UNIOJ_STUDENT_SYNC_ENABLED') ?? '').trim().toLowerCase() ===
    'true'
  );
}

export const UNIOJ_EXTERNAL_ID_PATTERN = PARTNER_EXTERNAL_ID_PATTERN;

/** `external_id` UNIOJ của hồ sơ: mã riêng sau khi đổi tài khoản, không thì chính mã hồ sơ. */
export function uniojExternalIdOf(student: {
  id: string;
  uniojExternalId?: string | null;
}): string {
  return student.uniojExternalId || student.id;
}

/**
 * Mã `external_id` mới khi đổi sang tài khoản UNIOJ `username` (UNIOJ không gỡ ghép được nên
 * mỗi lần đổi cần mã chưa gắn). Tất định theo (hồ sơ, username) → bấm lại sau lỗi mạng gặp
 * lại đúng cặp đã gắn (UNIOJ trả 200), và đổi qua lại hai tài khoản vẫn dùng lại link cũ.
 */
export function deriveUniojRelinkExternalId(
  studentId: string,
  username: string,
): string {
  const digest = createHash('sha256')
    .update(`${studentId}:${username.trim().toLowerCase()}`)
    .digest('hex');
  return `UNIST-${digest.slice(0, 10)}`;
}

export type UniojRoleReason =
  | 'student_inactive'
  | 'student_deleted'
  | 'student_reactivated';

export { generateUlid };

type SyncTx = Pick<Prisma.TransactionClient, 'uniojStudentSyncEvent'>;

/**
 * Ghi lệnh gỡ/bật role UNIOJ vào outbox, trong transaction của caller.
 * Chỉ học sinh đã có tài khoản UNIOJ (`uniojUsername`) mới có lệnh — điều này cũng
 * tự giới hạn ở instance IT, vì chỉ IT mới tạo tài khoản UNIOJ.
 */
export async function enqueueUniojRoleEvent(
  tx: SyncTx,
  student: {
    id: string;
    uniojUsername: string | null;
    uniojExternalId?: string | null;
  },
  reason: UniojRoleReason,
  occurredAt: Date = new Date(),
): Promise<void> {
  if (!student.uniojUsername) return;
  await tx.uniojStudentSyncEvent.create({
    data: {
      id: generateUlid(occurredAt.getTime()),
      externalId: uniojExternalIdOf(student),
      action: reason === 'student_reactivated' ? 'activate' : 'deactivate',
      reason,
      occurredAt,
    },
  });
}

/** Đổi trạng thái học sinh → lệnh UNIOJ tương ứng; không đổi thì không gửi. */
export async function enqueueUniojStatusChange(
  tx: SyncTx,
  student: {
    id: string;
    uniojUsername: string | null;
    uniojExternalId?: string | null;
    status: StudentStatus;
  },
  nextStatus: StudentStatus | undefined,
): Promise<void> {
  if (nextStatus === undefined || nextStatus === student.status) return;
  await enqueueUniojRoleEvent(
    tx,
    student,
    nextStatus === StudentStatus.inactive
      ? 'student_inactive'
      : 'student_reactivated',
  );
}

/** Lớp OJ nhận dạng từ link `…/organization/<id>-<slug>` (DMOJ: `id` là khoá, slug chỉ để đọc). */
export interface UniojOrganizationRef {
  id: number;
  slug: string;
}

const UNIOJ_ORGANIZATION_PATH = /\/organization\/(\d+)-([A-Za-z0-9_-]+)/;

export const UNIOJ_ORGANIZATION_URL_RULE =
  'Link lớp OJ phải có dạng https://oj.uniedu.vn/organization/<số>-<tên>, ví dụ https://oj.uniedu.vn/organization/25-testdauvao';

/**
 * Đọc link lớp OJ do admin dán (cả trang con như `/topics/`, `/users/`). Trả null nếu
 * không đúng dạng. Không kiểm tra domain: UNIOJ đã từng đổi domain.
 */
export function parseUniojOrganizationUrl(
  raw: string | null | undefined,
): UniojOrganizationRef | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const match = UNIOJ_ORGANIZATION_PATH.exec(value);
  if (!match) return null;
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { id, slug: match[2] };
}

/** Số lớp OJ tối đa một lớp LMS được liên kết (Combo PRE hiện dùng 2). */
export const UNIOJ_MAX_ORGANIZATIONS_PER_CLASS = 10;

/**
 * Chuẩn hoá danh sách link lớp OJ của một lớp LMS: trim, bỏ dòng trống, bỏ link trùng id lớp OJ
 * (giữ link đầu tiên). `invalid` = các link sai dạng (caller trả 400).
 */
export function normalizeUniojOrganizationUrls(
  rawUrls: ReadonlyArray<string | null | undefined>,
): { urls: string[]; invalid: string[] } {
  const urls: string[] = [];
  const invalid: string[] = [];
  const seenIds = new Set<number>();
  for (const raw of rawUrls) {
    const url = (raw ?? '').trim();
    if (!url) continue;
    const org = parseUniojOrganizationUrl(url);
    if (!org) {
      invalid.push(url);
      continue;
    }
    if (seenIds.has(org.id)) continue;
    seenIds.add(org.id);
    urls.push(url);
  }
  return { urls, invalid };
}

export const UNIOJ_PRODUCTION_BASE_URL = 'https://oj.uniedu.vn';

/** Staging UNIOJ (DB riêng, id lớp khác production) — không được rơi về lớp Test mặc định. */
export const UNIOJ_STAGING_BASE_URL = 'https://dev.uniedu.vn';

/**
 * Lớp Test đầu vào trên OJ production (UNIOJ chốt 08/12/2026): id 25 «Test Đầu Vào Miễn Phí».
 * Chỉ là giá trị mặc định cho production; staging có DB riêng nên phải đặt env.
 */
export const UNIOJ_DEFAULT_TEST_ORGANIZATION_URL =
  'https://oj.uniedu.vn/organization/25-testdauvao';

function uniojHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Id lớp Test đầu vào. Env `UNIOJ_TEST_ORGANIZATION_URL` có giá trị → dùng env (sai dạng → null).
 * Env trống → lớp mặc định 25 cho mọi base URL production, kể cả IP nội bộ (prod IT gọi OJ qua
 * `http://192.168.160.51`, 09/12/2026). Chỉ staging `dev.uniedu.vn` mà quên đặt env thì trả null
 * (không gửi lớp Test) thay vì gửi nhầm id của production.
 */
export function resolveUniojTestOrganizationId(
  rawOrganizationUrl: string | null | undefined,
  rawBaseUrl: string | null | undefined,
): number | null {
  if ((rawOrganizationUrl ?? '').trim()) {
    return parseUniojOrganizationUrl(rawOrganizationUrl)?.id ?? null;
  }
  const baseUrl = (rawBaseUrl ?? '').trim() || UNIOJ_PRODUCTION_BASE_URL;
  if (uniojHost(baseUrl) === uniojHost(UNIOJ_STAGING_BASE_URL)) return null;
  return (
    parseUniojOrganizationUrl(UNIOJ_DEFAULT_TEST_ORGANIZATION_URL)?.id ?? null
  );
}

/** Quyền mong muốn của một học sinh trên UNIOJ — body lệnh `sync_access`. */
export interface UniojAccessSnapshot {
  /** Có role unistudent hay không. */
  role_active: boolean;
  /** Toàn bộ lớp OJ do LMS quản lý mà học sinh phải là thành viên (đã sắp xếp, không trùng). */
  organization_ids: number[];
  /** true = xoá khỏi MỌI lớp trên OJ, kể cả lớp học sinh tự tham gia (nghỉ học / xoá hồ sơ). */
  leave_all_organizations: boolean;
}

export interface UniojAccessInput {
  /** null = hồ sơ đã bị xoá. */
  status: StudentStatus | null;
  learningStage: StudentLearningStage;
  /** Các lớp học sinh đang học (`student_class.status = active`). */
  activeClasses: Array<{
    uniojLinkMode: ClassUniojLinkMode;
    /** Các link lớp OJ (Combo PRE = nhiều lớp). */
    uniojOrganizationUrls: string[];
    /** `courses.unioj_linked` của khoá chứa lớp. false (vd THPTQG) = lớp không tính cho OJ. */
    course: { uniojLinked: boolean };
  }>;
  /** Lớp Test đầu vào (`UNIOJ_TEST_ORGANIZATION_URL`); null = chưa cấu hình. */
  testOrganizationId: number | null;
}

/**
 * Luật quy trình học sinh ↔ UNIOJ (chốt 07/12/2026, CONTEXT «Đồng bộ học sinh UNIOJ»):
 * - Nghỉ học / xoá hồ sơ → không role, rời mọi lớp OJ.
 * - Học sinh test → chỉ ở lớp Test, chưa có role unistudent.
 * - Học thử → rời lớp Test; có role unistudent, trừ khi lớp liên kết OJ đang học đều là lớp
 *   `organization` (PRE): khi đó chỉ vào lớp OJ, giống hệt lúc lên chính thức (chốt 08/12/2026,
 *   tránh «đóng tiền xong lại mất role»). Học thử chưa có lớp nào vẫn có role.
 * - Học chính thức → theo lớp đang học: lớp `role` (Basic/Adv/1-1) cho role unistudent,
 *   lớp `organization` (PRE) chỉ thêm vào lớp OJ tương ứng. Chưa xếp lớp nào → vẫn có role
 *   (chốt 10/12/2026: «lên chính thức là có role», không phụ thuộc thứ tự xếp lớp / đổi giai đoạn).
 * - Lớp thuộc khoá không liên kết OJ (`uniojLinked = false`, vd THPTQG) bị bỏ qua hoàn toàn.
 * Lớp `organization` áp ở mọi giai đoạn còn học (học sinh đã được xếp lớp PRE thì vào lớp OJ đó).
 */
export function computeUniojAccess(
  input: UniojAccessInput,
): UniojAccessSnapshot {
  if (input.status === null || input.status === StudentStatus.inactive) {
    return {
      role_active: false,
      organization_ids: [],
      leave_all_organizations: true,
    };
  }

  const organizationIds = new Set<number>();
  let hasRoleClass = false;
  let hasOrganizationClass = false;
  for (const cls of input.activeClasses) {
    if (!cls.course.uniojLinked) continue;
    if (cls.uniojLinkMode === ClassUniojLinkMode.role) {
      hasRoleClass = true;
    } else if (cls.uniojLinkMode === ClassUniojLinkMode.organization) {
      hasOrganizationClass = true;
      for (const url of cls.uniojOrganizationUrls) {
        const org = parseUniojOrganizationUrl(url);
        if (org) organizationIds.add(org.id);
      }
    }
  }

  let roleActive: boolean;
  switch (input.learningStage) {
    case StudentLearningStage.test:
      roleActive = false;
      if (input.testOrganizationId !== null) {
        organizationIds.add(input.testOrganizationId);
      }
      break;
    case StudentLearningStage.trial:
      // Chỉ học lớp PRE → không role (như chính thức); chưa xếp lớp → vẫn có role.
      roleActive = hasRoleClass || !hasOrganizationClass;
      break;
    default:
      // Chưa có lớp nào → có role (vừa lên chính thức, chưa kịp xếp lớp). Có lớp mà toàn
      // lớp PRE / khoá tắt liên kết OJ → theo lớp như cũ.
      roleActive = hasRoleClass || input.activeClasses.length === 0;
      break;
  }

  return {
    role_active: roleActive,
    organization_ids: [...organizationIds].sort((a, b) => a - b),
    leave_all_organizations: false,
  };
}
