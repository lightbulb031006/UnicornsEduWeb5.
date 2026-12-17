-- Combo PRE (09/12/2026): một lớp LMS liên kết nhiều lớp OJ.
-- Expand: thêm cột mảng, chép link cũ sang. Cột cũ `unioj_organization_url` giữ lại để container
-- bản trước còn chạy trong lúc deploy không lỗi; xoá ở bản phát hành sau.
ALTER TABLE "classes" ADD COLUMN "unioj_organization_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "classes"
SET "unioj_organization_urls" = ARRAY["unioj_organization_url"]
WHERE "unioj_organization_url" IS NOT NULL AND btrim("unioj_organization_url") <> '';
