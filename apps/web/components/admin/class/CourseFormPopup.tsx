"use client";

import { useEffect, useState, type SyntheticEvent } from "react";
import { toast } from "sonner";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveActionFooter,
} from "@/components/ui/ResponsiveDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import type { Course } from "@/dtos/class.dto";
import {
  MOODLE_COURSE_URL_EXAMPLE,
  MOODLE_COURSE_URL_PATTERN,
  MOODLE_COURSE_URLS_MAX,
} from "@/dtos/moodle-student-sync.dto";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { useMoodleStudentSyncStatus } from "@/lib/hooks/useMoodleStudentSyncStatus";
import { parseMoodleCourseUrls, sameMoodleCourseUrls } from "@/lib/moodle-course-urls";

export type CourseFormValues = {
  name: string;
  sortOrder: number;
  /** Số ngày thời hạn mặc định. null = vô hạn. */
  defaultDurationDays: number | null;
  /** Khoá bán một lần. Chỉ gửi lên khi người dùng được đổi chế độ bán. */
  isOneTime: boolean;
  /** Ghi hình buổi học: gửi link recording sang worker lưu Video bảo vệ. */
  recordSessions: boolean;
  /** Instance IT: khoá có liên kết UNIOJ không (tắt cho THPTQG). */
  uniojLinked: boolean;
  /**
   * Instance IT: Liên kết Moodle của khoá (danh sách đầy đủ). `undefined` = ô không hiện
   * (không phải Admin / công tắc Moodle tắt / đang tạo khoá) → không gửi.
   */
  moodleCourseUrls?: string[];
};

type Props = {
  open: boolean;
  course: Course | null;
  onClose: () => void;
  onSubmit: (values: CourseFormValues) => Promise<void>;
  /** Admin/trợ lí mới được bật/tắt "Bán một lần". */
  canChangeSaleMode?: boolean;
  /** Admin/trợ lí mới được bật/tắt "Liên kết OJ" (instance IT). */
  canChangeUniojLink?: boolean;
  /** Chỉ Admin sửa "Liên kết Moodle" (instance IT, khi sửa khoá). */
  canChangeMoodleLink?: boolean;
};

export default function CourseFormPopup({
  open,
  course,
  onClose,
  onSubmit,
  canChangeSaleMode = false,
  canChangeUniojLink = false,
  canChangeMoodleLink = false,
}: Props) {
  const { data: appConfig } = useAppConfig();
  const showUniojLink = appConfig?.profile === "it";
  const isEdit = Boolean(course);
  // Liên kết Moodle chỉ sửa trên khoá đã có (PATCH), chỉ Admin, chỉ khi công tắc Moodle bật.
  const moodleSyncStatus = useMoodleStudentSyncStatus(open && isEdit && canChangeMoodleLink);
  const showMoodleLink = isEdit && canChangeMoodleLink && moodleSyncStatus.enabled;
  const [moodleUrlsInput, setMoodleUrlsInput] = useState("");
  const [name, setName] = useState("");
  const [sortOrderInput, setSortOrderInput] = useState("0");
  const [durationInput, setDurationInput] = useState("");
  const [isOneTime, setIsOneTime] = useState(false);
  const [recordSessions, setRecordSessions] = useState(false);
  const [uniojLinked, setUniojLinked] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(course?.name ?? "");
    setSortOrderInput(String(course?.sortOrder ?? 0));
    setDurationInput(
      course?.defaultDurationDays != null ? String(course.defaultDurationDays) : "",
    );
    setIsOneTime(course?.isOneTime ?? false);
    setRecordSessions(course?.recordSessions ?? false);
    setUniojLinked(course?.uniojLinked ?? true);
    setMoodleUrlsInput((course?.moodleCourseUrls ?? []).join("\n"));
  }, [open, course]);

  if (!open) return null;

  const handleSubmit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();

    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error("Tên khoá học là bắt buộc.");
      return;
    }
    const sortOrder = Number(sortOrderInput);
    if (!Number.isFinite(sortOrder)) {
      toast.error("Thứ tự hiển thị không hợp lệ.");
      return;
    }
    let defaultDurationDays: number | null = null;
    const trimmedDuration = durationInput.trim();
    if (trimmedDuration) {
      defaultDurationDays = Number(trimmedDuration);
      if (!Number.isInteger(defaultDurationDays) || defaultDurationDays < 1) {
        toast.error("Thời hạn mặc định phải là số ngày nguyên dương.");
        return;
      }
    }

    let moodleCourseUrls: string[] | undefined;
    if (showMoodleLink) {
      moodleCourseUrls = parseMoodleCourseUrls(moodleUrlsInput);
      if (moodleCourseUrls.length > MOODLE_COURSE_URLS_MAX) {
        toast.error(`Liên kết Moodle tối đa ${MOODLE_COURSE_URLS_MAX} link.`);
        return;
      }
      const invalid = moodleCourseUrls.find((url) => !MOODLE_COURSE_URL_PATTERN.test(url));
      if (invalid) {
        toast.error(`Link Moodle không đúng dạng: ${invalid}`, {
          description: `Dạng đúng: ${MOODLE_COURSE_URL_EXAMPLE}`,
        });
        return;
      }
    }

    setSubmitting(true);
    try {
      await onSubmit({
        name: trimmedName,
        sortOrder: Math.trunc(sortOrder),
        defaultDurationDays,
        isOneTime,
        recordSessions,
        uniojLinked,
        ...(moodleCourseUrls ? { moodleCourseUrls } : {}),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveDialog labelledBy="course-form-title" onBackdropClick={onClose}>
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-border-subtle p-4 sm:p-5">
          <h2 id="course-form-title" className="text-lg font-semibold text-text-primary">
            {isEdit ? "Sửa khoá học" : "Thêm khoá học"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-text-muted transition-colors duration-200 hover:bg-bg-tertiary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            aria-label="Đóng"
          >
            <svg className="size-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <ResponsiveDialogBody className="space-y-4">
          <label className="flex flex-col gap-1 text-sm text-text-secondary">
            <span>Tên hiển thị</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-md border border-border-default bg-bg-surface px-3 py-2 text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
              required
            />
          </label>

          <label className="flex flex-col gap-1 text-sm text-text-secondary">
            <span>
              Thời hạn mặc định (số ngày)
            </span>
            <input
              type="number"
              min={1}
              placeholder="Để trống = vô hạn"
              value={durationInput}
              onChange={(e) => setDurationInput(e.target.value)}
              className="rounded-md border border-border-default bg-bg-surface px-3 py-2 text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            />
            <span className="text-xs text-text-muted">
              Số ngày mặc định khi tạo lớp từ khoá này. Để trống nghĩa là vô hạn.
            </span>
          </label>

          {isEdit ? (
            <Alert variant="warning">
              <AlertDescription>
                Chỉ áp dụng cho lớp tạo mới — Lớp đang chạy giữ nguyên hạn đã
                đặt. Đổi hạn từng lớp ở trang lớp.
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2 rounded-md border border-border-default p-3">
            <label className="flex items-start justify-between gap-3 text-sm text-text-secondary">
              <span className="min-w-0">
                <span className="block font-medium text-text-primary">Bán một lần</span>
                <span className="block text-xs text-text-muted">
                  Học sinh bị trừ cả tổng gói ở buổi học đầu, các buổi sau không trừ.
                  Lớp còn trống được để trống Tổng gói; lớp có học sinh học phải có Tổng gói lớn hơn 0đ.
                </span>
              </span>
              <Switch
                checked={isOneTime}
                onCheckedChange={setIsOneTime}
                disabled={!canChangeSaleMode}
                aria-label="Bán một lần"
              />
            </label>
            {!canChangeSaleMode ? (
              <p className="text-xs text-text-muted">
                Chỉ admin được đổi cài đặt này.
              </p>
            ) : isEdit && isOneTime !== (course?.isOneTime ?? false) ? (
              <Alert variant="warning">
                <AlertDescription>
                  {isOneTime
                    ? "Mọi lớp của khoá chuyển sang bán một lần. Chỉ bật được khi chưa lớp nào thu học phí. Học sinh đang học chưa có gói riêng được chốt theo gói lớp hiện tại."
                    : "Mọi lớp của khoá trở về tính theo buổi. Khoản đã trừ giữ nguyên, không tính lại. Học phí riêng (gói đã chốt) của mọi học sinh trong khoá bị xoá — các buổi sau thu theo học phí lớp."}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>

          <div className="space-y-2 rounded-md border border-border-default p-3">
            <label className="flex items-start justify-between gap-3 text-sm text-text-secondary">
              <span className="min-w-0">
                <span className="block font-medium text-text-primary">Ghi hình buổi học</span>
                <span className="block text-xs text-text-muted">
                  Bật: link YouTube recording của buổi được lưu vào kho Video bảo vệ và học sinh xem trong lớp.
                  Tắt: link vẫn lưu ở buổi cho gia sư / gửi Zalo, nhưng không lưu vào kho và học sinh không thấy recording.
                </span>
              </span>
              <Switch
                checked={recordSessions}
                onCheckedChange={setRecordSessions}
                aria-label="Ghi hình buổi học"
              />
            </label>
            {isEdit && recordSessions && !(course?.recordSessions ?? false) ? (
              <Alert variant="warning">
                <AlertDescription>
                  Chỉ buổi lưu link sau khi bật mới được gửi vào kho. Buổi cũ đã có link cần lưu lại để đồng bộ.
                </AlertDescription>
              </Alert>
            ) : null}
          </div>

          {showUniojLink ? (
            <div className="space-y-2 rounded-md border border-border-default p-3">
              <label className="flex items-start justify-between gap-3 text-sm text-text-secondary">
                <span className="min-w-0">
                  <span className="block font-medium text-text-primary">Liên kết OJ</span>
                  <span className="block text-xs text-text-muted">
                    Bật: học sinh các lớp của khoá được quyền trên OJ theo Liên kết OJ của từng lớp.
                    Tắt (vd THPTQG): không gán role unistudent, không thêm vào lớp OJ nào.
                  </span>
                </span>
                <Switch
                  checked={uniojLinked}
                  onCheckedChange={setUniojLinked}
                  disabled={!canChangeUniojLink}
                  aria-label="Liên kết OJ"
                />
              </label>
              {!canChangeUniojLink ? (
                <p className="text-xs text-text-muted">Chỉ admin được đổi cài đặt này.</p>
              ) : isEdit && uniojLinked !== (course?.uniojLinked ?? true) ? (
                <Alert variant="warning">
                  <AlertDescription>
                    {uniojLinked
                      ? "Học sinh đang học các lớp của khoá được đồng bộ lại quyền OJ theo Liên kết OJ của từng lớp."
                      : "Học sinh đang học các lớp của khoá mất quyền OJ đến từ khoá này (gỡ role unistudent / rời lớp OJ), trừ khi còn học lớp khác có liên kết."}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}

          {showMoodleLink ? (
            <div className="space-y-2 rounded-md border border-border-default p-3">
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                <span className="font-medium text-text-primary">Liên kết Moodle</span>
                <span className="text-xs text-text-muted">
                  Link khoá Moodle THPTQG học sinh đang học các lớp của khoá được vào, mỗi dòng một
                  link (tối đa {MOODLE_COURSE_URLS_MAX}). Để trống = không cấp khoá Moodle nào.
                </span>
                <textarea
                  name="moodle_course_urls"
                  rows={3}
                  value={moodleUrlsInput}
                  onChange={(e) => setMoodleUrlsInput(e.target.value)}
                  placeholder={MOODLE_COURSE_URL_EXAMPLE}
                  spellCheck={false}
                  autoCapitalize="none"
                  className="min-h-24 w-full rounded-md border border-border-default bg-bg-surface px-3 py-2 font-mono text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:text-sm"
                />
                <span className="text-xs text-text-muted">
                  Dạng: <span className="break-all font-mono">{MOODLE_COURSE_URL_EXAMPLE}</span>
                </span>
              </label>
              {!sameMoodleCourseUrls(
                parseMoodleCourseUrls(moodleUrlsInput),
                course?.moodleCourseUrls ?? [],
              ) ? (
                <Alert variant="warning">
                  <AlertDescription>
                    Lưu xong, quyền Moodle của mọi học sinh đang học các lớp của khoá được đồng bộ
                    lại: khoá Moodle bị bỏ khỏi danh sách sẽ bị treo ghi danh.
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}

          <label className="flex flex-col gap-1 text-sm text-text-secondary">
            <span>Thứ tự hiển thị</span>
            <input
              type="number"
              value={sortOrderInput}
              onChange={(e) => setSortOrderInput(e.target.value)}
              className="rounded-md border border-border-default bg-bg-surface px-3 py-2 text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            />
          </label>
        </ResponsiveDialogBody>

        <ResponsiveActionFooter>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-border-default bg-bg-surface px-4 py-2 text-sm font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary sm:min-h-10"
          >
            Huỷ
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-text-inverse transition-colors duration-200 hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
          >
            {submitting ? "Đang lưu..." : "Lưu"}
          </button>
        </ResponsiveActionFooter>
      </form>
    </ResponsiveDialog>
  );
}
