-- 1) Yêu cầu dời báo cáo khảo sát: hạn riêng theo cặp (lớp, bài khảo sát), phải được duyệt.
CREATE TYPE "SurveyDeadlineExtensionStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

CREATE TABLE "survey_deadline_extensions" (
    "id" TEXT NOT NULL,
    "survey_id" TEXT NOT NULL,
    "class_id" TEXT NOT NULL,
    "requested_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "SurveyDeadlineExtensionStatus" NOT NULL DEFAULT 'pending',
    "requested_by_user_id" TEXT NOT NULL,
    "reviewed_by_user_id" TEXT,
    "reject_reason" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "survey_deadline_extensions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "survey_deadline_extensions_survey_id_class_id_status_idx" ON "survey_deadline_extensions"("survey_id", "class_id", "status");
CREATE INDEX "survey_deadline_extensions_class_id_status_idx" ON "survey_deadline_extensions"("class_id", "status");
CREATE INDEX "survey_deadline_extensions_status_created_at_idx" ON "survey_deadline_extensions"("status", "created_at");

-- Tối đa một yêu cầu đang chờ / (bài khảo sát, lớp).
CREATE UNIQUE INDEX "survey_deadline_extensions_one_pending"
    ON "survey_deadline_extensions"("survey_id", "class_id")
    WHERE "status" = 'pending';

ALTER TABLE "survey_deadline_extensions" ADD CONSTRAINT "survey_deadline_extensions_survey_id_fkey" FOREIGN KEY ("survey_id") REFERENCES "survey_round"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "survey_deadline_extensions" ADD CONSTRAINT "survey_deadline_extensions_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2) Báo cáo tiến độ giáo án: mốc báo cáo trên task + bảng báo cáo.
ALTER TABLE "lesson_task" ADD COLUMN "report_milestone_date" DATE;

-- Chỉ task có hạn từ ngày tính năng lên production (giờ Việt Nam) trở đi mới chịu luật chặn;
-- task cũ đã quá hạn được miễn (mốc = NULL).
UPDATE "lesson_task"
SET "report_milestone_date" = "due_date"
WHERE "due_date" IS NOT NULL
  AND "due_date" >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
  AND "status" IN ('pending', 'in_progress');

CREATE INDEX "lesson_task_status_report_milestone_date_idx" ON "lesson_task"("status", "report_milestone_date");

CREATE TABLE "lesson_task_progress_reports" (
    "id" TEXT NOT NULL DEFAULT concat('UNILPR-', encode(gen_random_bytes(5), 'hex'::text)),
    "lesson_task_id" TEXT NOT NULL,
    "milestone_date" DATE NOT NULL,
    "is_done" BOOLEAN NOT NULL,
    "work_summary" TEXT NOT NULL,
    "blockers" TEXT,
    "delay_reason" TEXT,
    "expected_done_date" DATE,
    "reported_by_staff_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lesson_task_progress_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "lesson_task_progress_reports_lesson_task_id_created_at_idx" ON "lesson_task_progress_reports"("lesson_task_id", "created_at");

ALTER TABLE "lesson_task_progress_reports" ADD CONSTRAINT "lesson_task_progress_reports_lesson_task_id_fkey" FOREIGN KEY ("lesson_task_id") REFERENCES "lesson_task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lesson_task_progress_reports" ADD CONSTRAINT "lesson_task_progress_reports_reported_by_staff_id_fkey" FOREIGN KEY ("reported_by_staff_id") REFERENCES "staff_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
