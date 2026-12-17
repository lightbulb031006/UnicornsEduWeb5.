import { StudentLearningStage, StudentStatus } from 'generated/enums';
import {
  computeMoodleAccess,
  isMoodleStudentSyncSwitchOn,
  normalizeMoodleCourseUrls,
  parseMoodleCourseUrl,
} from './moodle-student-sync.events';

const course = (...urls: string[]) => ({ course: { moodleCourseUrls: urls } });
const url = (id: number | string) =>
  `https://tinthpt.uniedu.vn/course/view.php?id=${id}`;

describe('parseMoodleCourseUrl', () => {
  it.each([
    [url(2), 2],
    [url(123), 123],
    [`  ${url(7)}  `, 7],
    ['https://tinthpt.uniedu.vn/course/view.php?id=9&section=2', 9],
  ])('%s → %s', (raw, id) => {
    expect(parseMoodleCourseUrl(raw)).toBe(id);
  });

  it.each([
    [''],
    [null],
    ['not a url'],
    [url(1)], // trang chủ site
    [url(0)],
    [url('abc')],
    [url('-3')],
    ['https://tinthpt.uniedu.vn/mod/quiz/view.php?id=5'],
    ['https://tinthpt.uniedu.vn/course/view.php'],
  ])('%s → null', (raw) => {
    expect(parseMoodleCourseUrl(raw)).toBeNull();
  });
});

describe('normalizeMoodleCourseUrls', () => {
  it('trim, bỏ dòng trống, bỏ trùng id, gom link sai', () => {
    expect(
      normalizeMoodleCourseUrls([
        ` ${url(2)} `,
        '',
        `${url(2)}&section=1`,
        url(5),
        'abc',
      ]),
    ).toEqual({ urls: [url(2), url(5)], invalid: ['abc'] });
  });
});

describe('computeMoodleAccess', () => {
  const official = StudentLearningStage.official;

  it('đang học: hợp khoá Moodle các lớp, tăng dần, không trùng', () => {
    expect(
      computeMoodleAccess({
        status: StudentStatus.active,
        learningStage: official,
        activeClasses: [course(url(9), url(3)), course(url(3)), course()],
      }),
    ).toEqual({ course_ids: [3, 9], leave_all_courses: false });
  });

  it('học thử cũng được vào', () => {
    expect(
      computeMoodleAccess({
        status: StudentStatus.active,
        learningStage: StudentLearningStage.trial,
        activeClasses: [course(url(4))],
      }).course_ids,
    ).toEqual([4]);
  });

  it('học sinh test → []', () => {
    expect(
      computeMoodleAccess({
        status: StudentStatus.active,
        learningStage: StudentLearningStage.test,
        activeClasses: [course(url(4))],
      }),
    ).toEqual({ course_ids: [], leave_all_courses: false });
  });

  it('nghỉ học / xoá hồ sơ → treo mọi ghi danh', () => {
    for (const status of [StudentStatus.inactive, null]) {
      expect(
        computeMoodleAccess({
          status,
          learningStage: official,
          activeClasses: [course(url(4))],
        }),
      ).toEqual({ course_ids: [], leave_all_courses: true });
    }
  });
});

describe('isMoodleStudentSyncSwitchOn', () => {
  const cfg = (v?: string) => ({ get: () => v });
  it('chỉ bật khi đúng "true"', () => {
    expect(isMoodleStudentSyncSwitchOn(cfg('true'))).toBe(true);
    expect(isMoodleStudentSyncSwitchOn(cfg(' TRUE '))).toBe(true);
    expect(isMoodleStudentSyncSwitchOn(cfg('1'))).toBe(false);
    expect(isMoodleStudentSyncSwitchOn(cfg())).toBe(false);
  });
});
