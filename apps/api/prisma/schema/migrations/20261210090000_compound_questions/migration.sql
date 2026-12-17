-- Câu lớn (10/12/2026, hồ sơ JP): yêu cầu chung + các ý (câu ngân hàng) trong một tiết.
-- Chỉ thêm bảng/cột nullable: tiết và lượt cũ không đổi.
CREATE TABLE "compound_questions" (
    "id" TEXT NOT NULL,
    "lesson_id" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "compound_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "compound_questions_lesson_id_idx" ON "compound_questions"("lesson_id");

ALTER TABLE "compound_questions" ADD CONSTRAINT "compound_questions_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "question_links" ADD COLUMN "compound_id" TEXT;
CREATE INDEX "question_links_compound_id_idx" ON "question_links"("compound_id");
ALTER TABLE "question_links" ADD CONSTRAINT "question_links_compound_id_fkey" FOREIGN KEY ("compound_id") REFERENCES "compound_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "lesson_quizzes" ADD COLUMN "compound_id" TEXT;
CREATE INDEX "lesson_quizzes_compound_id_idx" ON "lesson_quizzes"("compound_id");
ALTER TABLE "lesson_quizzes" ADD CONSTRAINT "lesson_quizzes_compound_id_fkey" FOREIGN KEY ("compound_id") REFERENCES "compound_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attempt_answers" ADD COLUMN "compound_id" TEXT,
ADD COLUMN "compound_prompt" TEXT;
