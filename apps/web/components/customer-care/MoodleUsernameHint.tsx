"use client";

import type { PartnerUsernameCheck } from "@/lib/hooks/usePartnerUsernameCheck";
import {
  MOODLE_UNAVAILABLE_DESCRIPTION,
  MOODLE_UNAVAILABLE_TITLE,
} from "@/lib/moodle-student-sync-error";
import PartnerUsernameHint from "./PartnerUsernameHint";

/** Dòng trạng thái dưới ô Tên đăng nhập: tên này tạo được Tài khoản Moodle THPTQG không. */
export default function MoodleUsernameHint({ check }: { check: PartnerUsernameCheck }) {
  return (
    <PartnerUsernameHint
      check={check}
      partnerLabel="Moodle"
      unavailableTitle={MOODLE_UNAVAILABLE_TITLE}
      unavailableDescription={MOODLE_UNAVAILABLE_DESCRIPTION}
    />
  );
}
