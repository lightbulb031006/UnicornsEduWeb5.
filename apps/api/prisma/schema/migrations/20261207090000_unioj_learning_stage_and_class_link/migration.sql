-- Quy trình học sinh ↔ UNIOJ (07/12/2026): giai đoạn học, liên kết lớp ↔ OJ, lệnh đồng bộ quyền dạng ảnh chụp.
CREATE TYPE "StudentLearningStage" AS ENUM ('test', 'trial', 'official');
CREATE TYPE "ClassUniojLinkMode" AS ENUM ('role', 'organization');
ALTER TYPE "UniojStudentSyncAction" ADD VALUE 'sync_access';

-- Học sinh đang có mặc định Học chính thức.
ALTER TABLE "student_info" ADD COLUMN "learning_stage" "StudentLearningStage" NOT NULL DEFAULT 'official';

ALTER TABLE "classes" ADD COLUMN "unioj_link_mode" "ClassUniojLinkMode" NOT NULL DEFAULT 'role';
ALTER TABLE "classes" ADD COLUMN "unioj_organization_url" VARCHAR(300);

-- Không liên kết OJ (THPTQG) đặt ở cấp khoá; khoá đang có mặc định liên kết.
ALTER TABLE "courses" ADD COLUMN "unioj_linked" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "unioj_student_sync_events" ADD COLUMN "payload" JSONB;
