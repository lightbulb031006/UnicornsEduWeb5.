import { StudentLearningStage, StudentStatus } from 'generated/enums';
import { PARTNER_USERNAME_PATTERN } from 'src/partner-sync/partner-sync.util';

/** Luật username Moodle THPTQG = luật UNIOJ (tài liệu Moodle 4.3). */
export const MOODLE_USERNAME_PATTERN = PARTNER_USERNAME_PATTERN;
export const MOODLE_USERNAME_RULE =
  'Tên đăng nhập 3–50 ký tự, chỉ gồm chữ không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).';

export const MOODLE_DEFAULT_API_BASE =
  'https://tinthpt.uniedu.vn/local/unipartner/api.php';

/**
 * Công tắc **Ngắt tạm Moodle**: chỉ bật khi `MOODLE_STUDENT_SYNC_ENABLED=true`. Tắt → không tạo
 * Tài khoản Moodle, không nhận Liên kết Moodle, không ghi lệnh quyền. Ghép vẫn chạy.
 */
export function isMoodleStudentSyncSwitchOn(config: {
  get(key: string): string | undefined;
}): boolean {
  return (
    (config.get('MOODLE_STUDENT_SYNC_ENABLED') ?? '').trim().toLowerCase() ===
    'true'
  );
}

export const MOODLE_COURSE_URL_RULE =
  'Link khoá Moodle phải có dạng https://tinthpt.uniedu.vn/course/view.php?id=<số>, ví dụ https://tinthpt.uniedu.vn/course/view.php?id=2';

/** Số khoá Moodle tối đa một khoá học LMS được liên kết. */
export const MOODLE_MAX_COURSES_PER_COURSE = 20;

/**
 * Đọc id khoá Moodle từ link `…/course/view.php?id=N` do admin dán. Không kiểm tra domain.
 * `id = 1` là trang chủ site Moodle, không phải khoá học → null.
 */
export function parseMoodleCourseUrl(
  raw: string | null | undefined,
): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!/\/course\/view\.php$/.test(url.pathname)) return null;
  const idRaw = url.searchParams.get('id') ?? '';
  if (!/^\d+$/.test(idRaw)) return null;
  const id = Number(idRaw);
  if (!Number.isSafeInteger(id) || id <= 1) return null;
  return id;
}

/** Trim, bỏ dòng trống, bỏ link trùng id (giữ link đầu tiên). `invalid` = link sai dạng. */
export function normalizeMoodleCourseUrls(
  rawUrls: ReadonlyArray<string | null | undefined>,
): { urls: string[]; invalid: string[] } {
  const urls: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<number>();
  for (const raw of rawUrls) {
    const url = (raw ?? '').trim();
    if (!url) continue;
    const id = parseMoodleCourseUrl(url);
    if (id === null) {
      invalid.push(url);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    urls.push(url);
  }
  return { urls, invalid };
}

/** Quyền mong muốn của một học sinh trên Moodle — body lệnh `PUT access`. */
export interface MoodleAccessSnapshot {
  /** Các khoá Moodle học sinh phải vào được (tăng dần, không trùng). */
  course_ids: number[];
  /** true = treo MỌI ghi danh, kể cả khoá ghi danh tay (nghỉ học / xoá hồ sơ). */
  leave_all_courses: boolean;
}

export interface MoodleAccessInput {
  /** null = hồ sơ đã bị xoá. */
  status: StudentStatus | null;
  learningStage: StudentLearningStage;
  /** Các lớp học sinh đang học (`student_class.status = active`). */
  activeClasses: Array<{ course: { moodleCourseUrls: string[] } }>;
}

/**
 * **Quyền Moodle** (CONTEXT, chốt 13/12/2026):
 * - Nghỉ học / xoá hồ sơ → `[]` + treo mọi ghi danh.
 * - Học sinh test → `[]` (Moodle không có khoá tương đương Lớp Test).
 * - Học thử / Học chính thức → hợp Liên kết Moodle của các khoá có lớp đang học.
 */
export function computeMoodleAccess(
  input: MoodleAccessInput,
): MoodleAccessSnapshot {
  if (input.status === null || input.status === StudentStatus.inactive) {
    return { course_ids: [], leave_all_courses: true };
  }
  if (input.learningStage === StudentLearningStage.test) {
    return { course_ids: [], leave_all_courses: false };
  }
  const ids = new Set<number>();
  for (const cls of input.activeClasses) {
    for (const url of cls.course.moodleCourseUrls) {
      const id = parseMoodleCourseUrl(url);
      if (id !== null) ids.add(id);
    }
  }
  return {
    course_ids: [...ids].sort((a, b) => a - b),
    leave_all_courses: false,
  };
}
