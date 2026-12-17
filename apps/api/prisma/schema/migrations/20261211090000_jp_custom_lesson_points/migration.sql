-- Tổng điểm + điểm thành phần do gia sư đặt cho tiết thực hành (11/12/2026, hồ sơ JP).
-- Chỉ thêm cột nullable + giá trị enum: tiết cũ (total_points null) giữ chế độ trọng số chia 100.
ALTER TABLE "lessons" ADD COLUMN "total_points" INTEGER;
ALTER TABLE "question_links" ADD COLUMN "score" INTEGER;
ALTER TYPE "AttemptScoring" ADD VALUE 'custom_points';
