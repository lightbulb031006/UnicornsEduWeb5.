"use client";

import { useId, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import type { CreatePartnerAccountOptions } from "@/lib/hooks/useCreatePartnerAccountOptions";
import MoodleUsernameHint from "./MoodleUsernameHint";
import UniojUsernameHint from "./UniojUsernameHint";

type Props = {
  options: CreatePartnerAccountOptions;
  /** Ẩn gợi ý kiểm tra tên đăng nhập (vd ô tên đăng nhập đang báo lỗi khác). */
  hideHints?: boolean;
  disabled?: boolean;
};

type OptionRowProps = {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  /** Lý do công tắc bị khoá (vd đồng bộ chưa bật trên server). */
  unavailableNote?: string | null;
  onChange: (checked: boolean) => void;
  hint: ReactNode;
};

function OptionRow({ label, description, checked, disabled, unavailableNote, onChange, hint }: OptionRowProps) {
  const id = useId();
  const locked = disabled || Boolean(unavailableNote);

  return (
    <div className="space-y-1">
      <div className="flex items-start justify-between gap-3">
        <label htmlFor={id} className={locked ? "min-w-0 text-sm" : "min-w-0 cursor-pointer text-sm"}>
          <span className="block font-medium text-text-primary">{label}</span>
          <span className="block text-xs text-text-muted">{description}</span>
          {unavailableNote ? (
            <span className="mt-1 block text-xs text-warning">{unavailableNote}</span>
          ) : null}
        </label>
        <Switch id={id} checked={checked} disabled={locked} onCheckedChange={onChange} className="mt-0.5" />
      </div>
      {checked ? <div>{hint}</div> : null}
    </div>
  );
}

/**
 * Công tắc «Tạo tài khoản OJ» / «Tạo tài khoản Moodle» trong form tạo học sinh (instance IT).
 * Đồng bộ chưa bật trên server → công tắc hiện nhưng khoá, kèm lý do.
 * Không hiện gì khi không phải instance IT.
 */
export default function PartnerAccountOptionsFields({ options, hideHints = false, disabled }: Props) {
  if (!options.showUnioj && !options.showMoodle) return null;

  return (
    <fieldset className="space-y-3 rounded-xl border border-border-default bg-bg-secondary/40 p-3">
      <legend className="px-1 text-xs font-medium text-text-secondary">Tài khoản hệ thống khác</legend>
      {options.showUnioj ? (
        <OptionRow
          label="Tạo tài khoản OJ"
          description="Tạo Tài khoản UNIOJ cùng lúc, username và mật khẩu ban đầu như tài khoản LMS. UNIOJ không nhận thì không tạo được học sinh."
          checked={options.createUnioj}
          disabled={disabled}
          unavailableNote={
            options.uniojEnabled ? null : "Đồng bộ UNIOJ đang tắt trên server — nhờ quản trị hệ thống bật để dùng."
          }
          onChange={options.setCreateUnioj}
          hint={hideHints ? null : <UniojUsernameHint check={options.uniojCheck} />}
        />
      ) : null}
      {options.showMoodle ? (
        <OptionRow
          label="Tạo tài khoản Moodle"
          description="Tạo Tài khoản Moodle THPTQG cùng lúc, username và mật khẩu ban đầu như tài khoản LMS. Moodle không nhận thì không tạo được học sinh."
          checked={options.createMoodle}
          disabled={disabled}
          unavailableNote={
            options.moodleEnabled ? null : "Đồng bộ Moodle đang tắt trên server — nhờ quản trị hệ thống bật để dùng."
          }
          onChange={options.setCreateMoodle}
          hint={hideHints ? null : <MoodleUsernameHint check={options.moodleCheck} />}
        />
      ) : null}
    </fieldset>
  );
}
