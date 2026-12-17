-- external_id UNIOJ riêng cho hồ sơ đã đổi tài khoản UNIOJ (null = dùng student_info.id).
ALTER TABLE "student_info" ADD COLUMN "unioj_external_id" VARCHAR(32);

CREATE UNIQUE INDEX "student_info_unioj_external_id_key" ON "student_info"("unioj_external_id");
