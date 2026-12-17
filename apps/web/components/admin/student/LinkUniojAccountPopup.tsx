"use client";

import { toast } from "sonner";
import { UNIOJ_USERNAME_PATTERN, UNIOJ_USERNAME_RULE } from "@/dtos/student.dto";
import * as studentApi from "@/lib/apis/student.api";
import { isUniojUnavailableError, toastUniojUnavailable } from "@/lib/unioj-student-sync-error";
import LinkPartnerAccountPopup from "./LinkPartnerAccountPopup";

type Props = {
  studentId: string;
  studentName: string;
  /** Có giá trị = hồ sơ đã ghép, popup chuyển sang «Đổi tài khoản UNIOJ». */
  currentUsername?: string | null;
  onClose: () => void;
};

/**
 * Instance IT: ghép tài khoản UNIOJ học sinh tự tạo vào hồ sơ chưa có tài khoản (8.7 hướng A),
 * hoặc đổi tài khoản đã ghép sang tài khoản khác (`currentUsername`). Hỏi xác nhận trước khi gửi.
 */
export default function LinkUniojAccountPopup({
  studentId,
  studentName,
  currentUsername,
  onClose,
}: Props) {
  const isChange = Boolean(currentUsername);
  const verb = isChange ? "đổi" : "ghép";

  return (
    <LinkPartnerAccountPopup
      studentId={studentId}
      idPrefix="link-unioj-account"
      title={isChange ? "Đổi tài khoản UNIOJ" : "Ghép tài khoản UNIOJ"}
      description={
        isChange ? (
          <>
            Đang gắn <strong className="text-text-primary">{currentUsername}</strong>. Dùng khi tài
            khoản thật của em là tài khoản khác (vd LMS lỡ tạo tài khoản trùng). Mật khẩu và lịch sử
            nộp bài của tài khoản mới giữ nguyên.
          </>
        ) : (
          "Cho học sinh đã tự có tài khoản trên OJ nhưng chưa gắn với LMS. Mật khẩu và lịch sử nộp bài giữ nguyên."
        )
      }
      inputName="unioj_username"
      inputLabel={isChange ? "Tên đăng nhập OJ mới" : "Tên đăng nhập trên OJ"}
      inputHelp={
        <>
          Lấy ở trang hồ sơ OJ của em (oj.uniedu.vn/user/&lt;tên&gt;). Không phân biệt hoa thường.
        </>
      }
      placeholder="vd minh.nguyen"
      note="Khi đồng bộ OJ bật, role unistudent và lớp OJ của tài khoản này sẽ theo giai đoạn học và lớp đang học trên LMS (vd nghỉ học thì bị gỡ role và rời mọi lớp OJ)."
      submitLabel={isChange ? "Đổi tài khoản" : "Ghép tài khoản"}
      pendingLabel={isChange ? "Đang đổi…" : "Đang ghép…"}
      validate={(username) => {
        if (!UNIOJ_USERNAME_PATTERN.test(username)) return UNIOJ_USERNAME_RULE;
        if (currentUsername && currentUsername.toLowerCase() === username.toLowerCase()) {
          return "Học sinh đang dùng đúng tài khoản này.";
        }
        return null;
      }}
      buildConfirm={(username) =>
        currentUsername
          ? {
              title: "Đổi tài khoản UNIOJ?",
              description: (
                <>
                  Học sinh <strong>{studentName}</strong> chuyển từ <strong>{currentUsername}</strong>{" "}
                  sang <strong>{username}</strong>. Tài khoản <strong>{currentUsername}</strong> sẽ bị
                  gỡ role unistudent và rời các lớp OJ do LMS thêm (lớp em tự vào giữ nguyên); LMS
                  không quản tài khoản đó nữa.
                </>
              ),
              confirmLabel: "Đổi",
              variant: "destructive",
            }
          : {
              title: "Ghép tài khoản UNIOJ?",
              description: (
                <>
                  Gắn tài khoản <strong>{username}</strong> vào học sinh <strong>{studentName}</strong>.
                  Sau khi ghép, LMS quản role và lớp OJ của tài khoản này.
                </>
              ),
              confirmLabel: "Ghép",
            }
      }
      mutationFn={async (username) => {
        const payload = { username };
        if (!isChange) {
          const result = await studentApi.linkStudentUniojAccount(studentId, payload);
          return { ...result, previousUniojUsername: null as string | null };
        }
        return studentApi.changeStudentUniojAccount(studentId, payload);
      }}
      onSuccess={(result) => {
        if (result.previousUniojUsername) {
          toast.success(
            `Đã đổi tài khoản UNIOJ «${result.previousUniojUsername}» → «${result.uniojUsername}».`,
            {
              description: result.accessSyncQueued
                ? "Tài khoản cũ đang được gỡ role và lớp OJ do LMS thêm; tài khoản mới đồng bộ theo LMS."
                : "Đồng bộ quyền OJ đang tắt: tài khoản cũ chưa bị gỡ quyền, cần gỡ tay trên OJ.",
            },
          );
        } else {
          toast.success(`Đã ghép tài khoản UNIOJ «${result.uniojUsername}».`, {
            description: result.accessSyncQueued
              ? "Quyền OJ của học sinh đang được đồng bộ theo LMS."
              : "Đồng bộ quyền OJ đang tắt; quyền sẽ cập nhật khi bật đồng bộ.",
          });
        }
      }}
      handleError={(error) => {
        if (!isUniojUnavailableError(error)) return false;
        toastUniojUnavailable(`Chưa ${verb} được tài khoản UNIOJ.`);
        return true;
      }}
      errorFallback={`Không ${verb} được tài khoản UNIOJ.`}
      onClose={onClose}
    />
  );
}
