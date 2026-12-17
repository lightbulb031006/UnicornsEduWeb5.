import type { StudentMoodleSync } from "@/dtos/moodle-student-sync.dto";
import { formatVnDateTime } from "@/lib/formatters";

type Props = {
  sync: StudentMoodleSync | null | undefined;
};

/**
 * Badge «Chưa đồng bộ Moodle» (lệnh chờ quá 30 phút) / «Lỗi đồng bộ Moodle» (Moodle từ chối hẳn,
 * kèm lý do). Đã đồng bộ hoặc chưa có lệnh → không hiện.
 */
export default function StudentMoodleSyncBadge({ sync }: Props) {
  if (!sync || sync.state === "synced") return null;

  const since = sync.since ? formatVnDateTime(sync.since) : null;
  if (sync.state === "pending") {
    return (
      <span
        className="inline-flex max-w-full rounded-full border border-warning/30 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning"
        title={since ? `Lệnh ghi lúc ${since}; hệ thống đang tự gửi lại.` : undefined}
      >
        Chưa đồng bộ Moodle
      </span>
    );
  }
  return (
    <span
      className="inline-flex max-w-full flex-wrap gap-x-1 rounded-2xl border border-error/30 bg-error/10 px-2.5 py-1 text-xs font-medium text-error"
      title={since ? `Lệnh ghi lúc ${since}` : undefined}
    >
      <span>Lỗi đồng bộ Moodle</span>
      {sync.lastError ? (
        <span className="min-w-0 break-words font-normal">: {sync.lastError}</span>
      ) : null}
    </span>
  );
}
