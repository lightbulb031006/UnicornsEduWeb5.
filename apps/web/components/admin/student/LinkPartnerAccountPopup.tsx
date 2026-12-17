"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  confirmUnsavedClose,
  useConfirmDialog,
  type ConfirmRequest,
} from "@/components/ui/ConfirmDialog";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";

const INPUT_CLASS =
  "min-h-11 w-full rounded-xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus/40";

export type LinkPartnerAccountPopupProps<TResult> = {
  studentId: string;
  /** Tiền tố id cho aria (vd `link-unioj-account`). */
  idPrefix: string;
  title: string;
  description: ReactNode;
  inputName: string;
  inputLabel: string;
  inputHelp: ReactNode;
  placeholder?: string;
  maxLength?: number;
  /** Khung lưu ý dưới ô nhập. */
  note?: ReactNode;
  submitLabel: string;
  pendingLabel: string;
  /** Trả thông báo lỗi khi username không hợp lệ, `null` khi hợp lệ. */
  validate: (username: string) => string | null;
  /** Hộp xác nhận trước khi gửi. */
  buildConfirm: (username: string) => ConfirmRequest;
  mutationFn: (username: string) => Promise<TResult>;
  onSuccess: (result: TResult) => void;
  /** Xử lý lỗi riêng (vd hệ thống đối tác sập); trả `true` khi đã toast. */
  handleError?: (error: unknown) => boolean;
  errorFallback: string;
  onClose: () => void;
};

/**
 * Popup ghép / đổi tài khoản đối tác (UNIOJ, Moodle) có sẵn vào hồ sơ học sinh: một ô username,
 * hỏi xác nhận trước khi gửi, thành công thì làm mới chi tiết học sinh.
 */
export default function LinkPartnerAccountPopup<TResult>({
  studentId,
  idPrefix,
  title,
  description,
  inputName,
  inputLabel,
  inputHelp,
  placeholder,
  maxLength = 50,
  note,
  submitLabel,
  pendingLabel,
  validate,
  buildConfirm,
  mutationFn,
  onSuccess,
  handleError,
  errorFallback,
  onClose,
}: LinkPartnerAccountPopupProps<TResult>) {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirmDialog();
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const trimmed = username.trim();
  const isDirty = trimmed.length > 0;
  const titleId = `${idPrefix}-title`;
  const descId = `${idPrefix}-desc`;

  const mutation = useMutation({
    mutationFn: () => mutationFn(trimmed),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["student", "detail", studentId] });
      onSuccess(result);
      onClose();
    },
    onError: (mutationError) => {
      if (handleError?.(mutationError)) return;
      toast.error(getMutationErrorMessage(mutationError, errorFallback));
    },
  });

  const requestClose = async () => {
    if (mutation.isPending) return;
    if (await confirmUnsavedClose(confirm, isDirty)) onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validate(trimmed);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    if (await confirm(buildConfirm(trimmed))) mutation.mutate();
  };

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
            {title}
          </h2>
          <p id={descId} className="mt-1 text-sm text-text-secondary">
            {description}
          </p>
        </div>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <ResponsiveDialogBody className="space-y-3">
            <label className="flex flex-col gap-1 text-sm text-text-secondary">
              <span>
                {inputLabel}
                <span className="text-error"> *</span>
              </span>
              <input
                name={inputName}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={maxLength}
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  setError(null);
                }}
                placeholder={placeholder}
                aria-invalid={Boolean(error)}
                className={INPUT_CLASS}
              />
              {error ? (
                <span className="text-xs text-error">{error}</span>
              ) : (
                <span className="text-xs text-text-muted">{inputHelp}</span>
              )}
            </label>
            {note ? (
              <p className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
                {note}
              </p>
            ) : null}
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
              {mutation.isPending ? pendingLabel : submitLabel}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      {dialog}
    </>
  );
}
