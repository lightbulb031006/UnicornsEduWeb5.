-- Câu điền vào ô trống dạng trắc nghiệm (đọc hiểu đục lỗ): phương án từng ô.
ALTER TABLE "questions" ADD COLUMN "blank_choices" JSONB;
ALTER TABLE "attempt_answers" ADD COLUMN "blank_choices" JSONB;
