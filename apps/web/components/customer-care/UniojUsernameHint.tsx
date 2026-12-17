"use client";

import type { PartnerUsernameCheck } from "@/lib/hooks/usePartnerUsernameCheck";
import {
  UNIOJ_UNAVAILABLE_DESCRIPTION,
  UNIOJ_UNAVAILABLE_TITLE,
} from "@/lib/unioj-student-sync-error";
import PartnerUsernameHint from "./PartnerUsernameHint";

/** Dòng trạng thái dưới ô Tên đăng nhập: tên này tạo được tài khoản UNIOJ không (instance IT). */
export default function UniojUsernameHint({ check }: { check: PartnerUsernameCheck }) {
  return (
    <PartnerUsernameHint
      check={check}
      partnerLabel="UNIOJ"
      unavailableTitle={UNIOJ_UNAVAILABLE_TITLE}
      unavailableDescription={UNIOJ_UNAVAILABLE_DESCRIPTION}
    />
  );
}
