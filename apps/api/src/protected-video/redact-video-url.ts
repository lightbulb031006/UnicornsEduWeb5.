/**
 * Link YouTube gốc không bao giờ tới trình duyệt học sinh (ADR
 * 2026-10-18-protected-video-via-unioj-sync). Response cho học sinh thay link bằng cờ
 * `hasVideo`/`hasRecording`; player xin link phát qua endpoint `…/playback`.
 */
export function redactLessonVideo<T extends { videoUrl: string | null }>(
  lesson: T,
): T & { hasVideo: boolean } {
  return {
    ...lesson,
    videoUrl: null,
    hasVideo: Boolean(lesson.videoUrl?.trim()),
  };
}

/**
 * `recordingEnabled` = khoá của lớp bật «Ghi hình buổi học». Khoá tắt thì link không
 * được gửi worker nên học sinh không có recording để xem → `hasRecording = false`.
 */
export function redactSessionRecording<
  T extends { recordingUrl: string | null },
>(session: T, recordingEnabled: boolean): T & { hasRecording: boolean } {
  return {
    ...session,
    recordingUrl: null,
    hasRecording: recordingEnabled && Boolean(session.recordingUrl?.trim()),
  };
}
