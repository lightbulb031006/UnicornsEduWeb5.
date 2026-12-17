"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { confirmUnsavedClose, useConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import { PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH } from "@/dtos/student.dto";
import * as studentApi from "@/lib/apis/student.api";
import {
  isMoodleUnavailableError,
  toastMoodleUnavailable,
} from "@/lib/moodle-student-sync-error";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import { isUniojUnavailableError, toastUniojUnavailable } from "@/lib/unioj-student-sync-error";

const INPUT_CLASS =
  "min-h-11 w-full rounded-xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus/40";

export type PartnerAccountTarget = "unioj" | "moodle";

type TargetConfig = {
  /** Tên tài khoản trong câu, vd «tài khoản OJ». */
  accountLabel: string;
  siteHint: string;
  create: (studentId: string, password: string) => Promise<string>;
  isUnavailable: (error: unknown) => boolean;
  toastUnavailable: (outcome: string) => void;
};

const TARGETS: Record<PartnerAccountTarget, TargetConfig> = {
  unioj: {
    accountLabel: "tài khoản OJ",
    siteHint: "oj.uniedu.vn",
    create: async (studentId, password) =>
      (await studentApi.createStudentUniojAccount(studentId, { password })).uniojUsername,
    isUnavailable: isUniojUnavailableError,
    toastUnavailable: toastUniojUnavailable,
  },
  moodle: {
    accountLabel: "tài khoản Moodle",
    siteHint: "tinthpt.uniedu.vn",
    create: async (studentId, password) =>
      (await studentApi.createStudentMoodleAccount(studentId, { password })).moodleUsername,
    isUnavailable: isMoodleUnavailableError,
    toastUnavailable: toastMoodleUnavailable,
  },
};

type Props = {
  target: PartnerAccountTarget;
  studentId: string;
  studentName: string;
  /** Account handle LMS — cũng là username tài khoản đối tác. */
  accountHandle: string;
  onClose: () => void;
};

/**
 * Instance IT: tạo Tài khoản UNIOJ / Tài khoản Moodle cho học sinh đã có tài khoản LMS
 * (`POST /student/:id/unioj-account` | `/moodle-account`). Username = account handle LMS,
 * mật khẩu tạm do người tạo gõ — LMS không lưu, người tạo tự gửi cho học sinh.
 */
export default function CreatePartnerAccountDialog({
  target,
  studentId,
  studentName,
  accountHandle,
  onClose,
}: Props) {
  const config = TARGETS[target];
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirmDialog();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isDirty = password.length > 0;
  const titleId = `create-${target}-account-title`;
  const descId = `create-${target}-account-desc`;

  const mutation = useMutation({
    mutationFn: () => config.create(studentId, password),
    onSuccess: async (username) => {
      await queryClient.invalidateQueries({ queryKey: ["student", "detail", studentId] });
      toast.success(`Đã tạo ${config.accountLabel} «${username}».`, {
        description: `Gửi tên đăng nhập và mật khẩu tạm cho học sinh (đăng nhập ở ${config.siteHint}). LMS không lưu mật khẩu này.`,
        duration: 10_000,
      });
      onClose();
    },
    onError: (mutationError) => {
      if (config.isUnavailable(mutationError)) {
        config.toastUnavailable(`Chưa tạo được ${config.accountLabel}.`);
        return;
      }
      toast.error(getMutationErrorMessage(mutationError, `Không tạo được ${config.accountLabel}.`));
    },
  });

  const requestClose = async () => {
    if (mutation.isPending) return;
    if (await confirmUnsavedClose(confirm, isDirty)) onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password.length < PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH) {
      setError(`Mật khẩu tạm cần ít nhất ${PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH} ký tự.`);
      return;
    }
    setError(null);
    mutation.mutate();
  };

  const capitalizedLabel = config.accountLabel.charAt(0).toUpperCase() + config.accountLabel.slice(1);

  return (
    <>
      <ResponsiveDialog
        size="md"
        labelledBy={titleId}
        describedBy={descId}
        onBackdropClick={() => void requestClose()}
      >
        <div className="border-b border-border-default px-4 py-3 sm:px-6">
          <h2 id={titleId} className="text-lg font-semibold text-text-primary">
            Tạo {config.accountLabel}
          </h2>
          <p id={descId} className="mt-1 text-sm text-text-secondary">
            Cho học sinh <strong className="text-text-primary">{studentName}</strong> với tên đăng
            nhập <strong className="text-text-primary">{accountHandle}</strong> (giống tài khoản LMS).
          </p>
        </div>
        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <ResponsiveDialogBody className="space-y-3">
            <label className="flex flex-col gap-1 text-sm text-text-secondary">
              <span>
                Mật khẩu tạm
                <span className="text-error"> *</span>
              </span>
              <input
                name={`${target}_password`}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                minLength={PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH}
                maxLength={128}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
                aria-invalid={Boolean(error)}
                className={INPUT_CLASS}
              />
              {error ? (
                <span className="text-xs text-error">{error}</span>
              ) : (
                <span className="text-xs text-text-muted">
                  Ít nhất {PARTNER_ACCOUNT_PASSWORD_MIN_LENGTH} ký tự.
                </span>
              )}
            </label>
            <p className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
              LMS không lưu mật khẩu này. Ghi lại và gửi tên đăng nhập + mật khẩu tạm cho học sinh;
              em tự đổi mật khẩu trên {config.siteHint}. {capitalizedLabel} độc lập với tài khoản
              LMS: đổi mật khẩu LMS không đổi mật khẩu bên kia.
            </p>
          </ResponsiveDialogBody>
          <ResponsiveActionFooter>
            <button
              type="button"
              onClick={() => void requestClose()}
              disabled={mutation.isPending}
              className="min-h-11 rounded-xl border border-border-default px-4 py-2 text-sm text-text-secondary hover:bg-bg-secondary/40 disabled:opacity-50"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={mutation.isPending || !isDirty}
              className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-primary/90 disabled:opacity-50"
            >
              {mutation.isPending ? "Đang tạo…" : "Tạo tài khoản"}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      {dialog}
    </>
  );
}
