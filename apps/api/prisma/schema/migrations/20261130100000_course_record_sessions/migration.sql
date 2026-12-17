-- Cờ ghi hình buổi học cấp khoá. Mặc định tắt; chỉ khoá THPT bật sẵn.
ALTER TABLE "courses" ADD COLUMN "record_sessions" BOOLEAN NOT NULL DEFAULT false;
UPDATE "courses" SET "record_sessions" = true WHERE "name" ILIKE '%THPT%';
