"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog";
import MathRichTextEditorWithPreview from "@/components/ui/MathRichTextEditorWithPreview";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import type { CompoundQuestionPayload } from "@/dtos/course-content.dto";

/** HTML rỗng của editor (vd `<p></p>`) coi như chưa nhập yêu cầu. */
const isBlankHtml = (html: string) =>
  html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";

/**
 * Tạo / sửa Câu lớn: yêu cầu chung (chữ có định dạng, không ảnh/audio) và —
 * ở tiết thực hành — trọng số của câu lớn trong tiết. Bài ôn nhẹ không có điểm
 * nên ẩn trọng số.
 */
export function CompoundQuestionDialog({
  title,
  initial,
  showWeight,
  pending,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: { prompt: string; points: number | null };
  showWeight: boolean;
  pending: boolean;
  onSubmit: (data: Required<Pick<CompoundQuestionPayload, "prompt">> &
    CompoundQuestionPayload) => void;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [weight, setWeight] = useState(initial?.points?.toString() ?? "");
  const { confirm, dialog } = useConfirmDialog();
  const dirty =
    prompt !== (initial?.prompt ?? "") ||
    weight !== (initial?.points?.toString() ?? "");

  const requestClose = async () => {
    if (
      dirty &&
      !(await confirm({
        title: "Bỏ thay đổi?",
        description: "Yêu cầu / trọng số vừa sửa chưa được lưu.",
        confirmLabel: "Bỏ thay đổi",
        variant: "destructive",
      }))
    ) {
      return;
    }
    onClose();
  };

  const submit = () => {
    if (isBlankHtml(prompt)) {
      toast.error("Nhập yêu cầu của câu lớn.");
      return;
    }
    const points = weight.trim() === "" ? null : Number(weight);
    if (points !== null && (!Number.isInteger(points) || points < 1)) {
      toast.error("Trọng số phải là số nguyên ≥ 1 (để trống = 1).");
      return;
    }
    onSubmit(showWeight ? { prompt, points } : { prompt });
  };

  return (
    <ResponsiveDialog
      size="2xl"
      labelledBy="compound-question-dialog-title"
      onBackdropClick={() => void requestClose()}
    >
      <div className="border-b border-border-default px-4 py-3">
        <h3
          id="compound-question-dialog-title"
          className="text-sm font-semibold text-text-primary"
        >
          {title}
        </h3>
      </div>
      <ResponsiveDialogBody className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-text-primary">Yêu cầu</p>
          <MathRichTextEditorWithPreview
            value={prompt}
            onChange={setPrompt}
            ariaLabel="Yêu cầu của câu lớn"
            placeholder="Ví dụ: Chọn từ thích hợp điền vào chỗ trống."
            minHeight="min-h-[120px]"
          />
        </div>
        {showWeight ? (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-text-primary">
              Trọng số trong tiết
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="1"
              className="w-full rounded-md border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary focus:border-border-focus focus:outline-none sm:w-40"
            />
            <span className="block text-xs text-text-muted">
              Câu lớn nhận phần 100 điểm theo trọng số này, rồi chia tiếp cho
              các ý theo trọng số của từng ý.
            </span>
          </label>
        ) : null}
      </ResponsiveDialogBody>
      <ResponsiveActionFooter>
        <button
          type="button"
          onClick={() => void requestClose()}
          className="min-h-10 rounded-md border border-border-default px-3 text-sm font-medium text-text-secondary hover:bg-bg-tertiary"
        >
          Huỷ
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={submit}
          className="min-h-10 rounded-md bg-primary px-3 text-sm font-medium text-text-inverse hover:bg-primary-hover disabled:opacity-60"
        >
          {pending ? "Đang lưu…" : "Lưu"}
        </button>
      </ResponsiveActionFooter>
      {dialog}
    </ResponsiveDialog>
  );
}
