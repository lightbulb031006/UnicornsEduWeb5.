-- Câu điền vào ô trống: giải thích riêng từng ô (string[]), kèm snapshot trong bài làm.
ALTER TABLE "questions" ADD COLUMN "blank_explanations" JSONB;
ALTER TABLE "attempt_answers" ADD COLUMN "blank_explanations" JSONB;
