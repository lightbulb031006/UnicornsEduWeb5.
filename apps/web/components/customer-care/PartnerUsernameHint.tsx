"use client";

import type { PartnerUsernameCheck } from "@/lib/hooks/usePartnerUsernameCheck";

type Props = {
  check: PartnerUsernameCheck;
  /** Tên hệ thống đối tác hiện cho người dùng, vd «UNIOJ», «Moodle». */
  partnerLabel: string;
  unavailableTitle: string;
  unavailableDescription: string;
};

/** Dòng trạng thái dưới ô Tên đăng nhập: tên này tạo được tài khoản trên hệ thống đối tác không. */
export default function PartnerUsernameHint({
  check,
  partnerLabel,
  unavailableTitle,
  unavailableDescription,
}: Props) {
  if (!check.syncEnabled) return null;

  if (check.isChecking) {
    return (
      <p className="text-xs text-text-muted" aria-live="polite">
        Đang kiểm tra với {partnerLabel}…
      </p>
    );
  }
  if (check.isError) {
    return (
      <p className="text-xs text-warning" aria-live="polite">
        {unavailableTitle}, chưa kiểm tra được tên đăng nhập. {unavailableDescription}
      </p>
    );
  }
  if (check.switchOff) {
    return (
      <p className="text-xs text-warning" aria-live="polite">
        Đồng bộ {partnerLabel} đang tắt, chưa tạo được tài khoản {partnerLabel}.
      </p>
    );
  }
  if (!check.result) {
    return (
      <p className="text-xs text-text-muted">
        Tên đăng nhập này cũng là tên đăng nhập {partnerLabel}, mật khẩu {partnerLabel} ban đầu
        trùng mật khẩu LMS.
      </p>
    );
  }
  if (check.result.available) {
    return (
      <p className="text-xs text-success" aria-live="polite">
        Tên dùng được cho tài khoản {partnerLabel}.
      </p>
    );
  }
  return (
    <p className="text-xs text-error" aria-live="polite">
      {check.result.message ?? `Tên đăng nhập không dùng được trên ${partnerLabel}.`}
    </p>
  );
}
