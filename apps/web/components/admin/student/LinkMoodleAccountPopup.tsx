"use client";

import { toast } from "sonner";
import * as studentApi from "@/lib/apis/student.api";
import {
  isMoodleUnavailableError,
  toastMoodleUnavailable,
} from "@/lib/moodle-student-sync-error";
import LinkPartnerAccountPopup from "./LinkPartnerAccountPopup";

type Props = {
  studentId: string;
  studentName: string;
  onClose: () => void;
};

/**
 * Instance IT: ghép Tài khoản Moodle THPTQG tạo tay có sẵn vào hồ sơ chưa có Tài khoản Moodle
 * (`POST /student/:id/moodle-link`). Ghép chạy cả khi công tắc đồng bộ Moodle tắt.
 */
export default function LinkMoodleAccountPopup({ studentId, studentName, onClose }: Props) {
  return (
    <LinkPartnerAccountPopup
      studentId={studentId}
      idPrefix="link-moodle-account"
      title="Ghép tài khoản Moodle"
      description="Cho học sinh đã có tài khoản trên Moodle THPTQG (tạo tay) nhưng chưa gắn với LMS. Mật khẩu, điểm và bài làm giữ nguyên."
      inputName="moodle_username"
      inputLabel="Tên đăng nhập trên Moodle"
      inputHelp="Tên đăng nhập em dùng ở tinthpt.uniedu.vn. Không phân biệt hoa thường."
      placeholder="vd minh.nguyen"
      maxLength={100}
      note="Khi đồng bộ Moodle bật, các khoá Moodle của tài khoản này sẽ theo lớp đang học trên LMS (vd nghỉ học thì bị treo mọi ghi danh)."
      submitLabel="Ghép tài khoản"
      pendingLabel="Đang ghép…"
      validate={(username) => (username ? null : "Vui lòng nhập tên đăng nhập Moodle.")}
      buildConfirm={(username) => ({
        title: "Ghép tài khoản Moodle?",
        description: (
          <>
            Gắn tài khoản <strong>{username}</strong> vào học sinh <strong>{studentName}</strong>.
            Sau khi ghép, LMS quản các khoá Moodle của tài khoản này.
          </>
        ),
        confirmLabel: "Ghép",
      })}
      mutationFn={(username) => studentApi.linkStudentMoodleAccount(studentId, { username })}
      onSuccess={(result) => {
        toast.success(`Đã ghép tài khoản Moodle «${result.moodleUsername}».`, {
          description: result.accessSyncQueued
            ? "Quyền Moodle của học sinh đang được đồng bộ theo LMS."
            : "Đồng bộ Moodle đang tắt; quyền sẽ cập nhật khi bật đồng bộ.",
        });
      }}
      handleError={(error) => {
        if (!isMoodleUnavailableError(error)) return false;
        toastMoodleUnavailable("Chưa ghép được tài khoản Moodle.");
        return true;
      }}
      errorFallback="Không ghép được tài khoản Moodle."
      onClose={onClose}
    />
  );
}
