-- Đồng bộ học sinh Moodle THPTQG (instance IT, 13/12/2026): username Moodle trên hồ sơ,
-- Liên kết Moodle trên khoá, outbox lệnh quyền riêng (không đụng bảng UNIOJ).
ALTER TABLE "student_info" ADD COLUMN "moodle_username" VARCHAR(50);
ALTER TABLE "courses" ADD COLUMN "moodle_course_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TYPE "MoodleStudentSyncStatus" AS ENUM ('pending', 'done', 'failed');

CREATE TABLE "moodle_student_sync_events" (
    "id" VARCHAR(26) NOT NULL,
    "external_id" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(32) NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "MoodleStudentSyncStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "moodle_student_sync_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "moodle_student_sync_events_status_next_attempt_at_idx" ON "moodle_student_sync_events"("status", "next_attempt_at");
CREATE INDEX "moodle_student_sync_events_external_id_created_at_idx" ON "moodle_student_sync_events"("external_id", "created_at");
