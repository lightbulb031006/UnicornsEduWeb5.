"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  confirmUnsavedClose,
  useConfirmDialog,
} from "@/components/ui/ConfirmDialog";
import { MoneyInput } from "@/components/ui/MoneyInput";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import UpgradedSelect from "@/components/ui/UpgradedSelect";
import type { ManagedBonusPayload, StaffBonusView } from "@/dtos/bonus.dto";
import {
  moneyInputInitialFromNumber,
  parseMoneyInput,
} from "@/lib/money-input.helpers";

const FIELD_CLASS =
  "w-full rounded-md border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus";

type Props = {
  /** Có `bonus` → sửa khoản đó; không có → thêm mới. */
  bonus?: StaffBonusView;
  staffName: string;
  month: string;
  /** Loại công việc gợi ý (thường là role của nhân sự). */
  workTypeOptions: readonly string[];
  isPending: boolean;
  onSubmit: (payload: ManagedBonusPayload) => void;
  onClose: () => void;
};

/**
 * Trưởng phòng Sale & CSKH / Trưởng ban Đào tạo thêm hoặc sửa thưởng/phạt của
 * cấp dưới. Không có trạng thái thanh toán: backend luôn để «Chờ thanh toán».
 */
export default function StaffBonusFormDialog({
  bonus,
  staffName,
  month,
  workTypeOptions,
  isPending,
  onSubmit,
  onClose,
}: Props) {
  const titleId = useId();
  const descId = useId();
  const workTypeLabelId = useId();
  const { confirm, dialog } = useConfirmDialog();
  const isEdit = Boolean(bonus);

  const initial = useMemo(
    () => ({
      workType: bonus?.workType ?? workTypeOptions[0] ?? "",
      amount: bonus ? moneyInputInitialFromNumber(bonus.amount, true) : "",
      note: bonus?.note ?? "",
    }),
    [bonus, workTypeOptions],
  );
  const [workType, setWorkType] = useState(initial.workType);
  const [amount, setAmount] = useState(initial.amount);
  const [note, setNote] = useState(initial.note);

  // Khoản cũ có thể mang loại công việc ngoài danh sách gợi ý → giữ lại.
  const options = useMemo(() => {
    const values = new Set(workTypeOptions);
    if (initial.workType) values.add(initial.workType);
    if (workType) values.add(workType);
    return Array.from(values).map((value) => ({ value, label: value }));
  }, [workTypeOptions, initial.workType, workType]);

  const isDirty =
    workType !== initial.workType ||
    amount !== initial.amount ||
    note !== initial.note;

  const requestClose = async () => {
    if (isPending) return;
    if (await confirmUnsavedClose(confirm, isDirty)) onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    const trimmedWorkType = workType.trim();
    if (!trimmedWorkType) {
      toast.error("Vui lòng chọn loại công việc.");
      return;
    }
    const parsed = parseMoneyInput(amount, { allowNegative: true });
    if (parsed == null || parsed === 0) {
      toast.error("Số tiền không hợp lệ (số âm là phạt).");
      return;
    }
    onSubmit({
      workType: trimmedWorkType,
      month: bonus?.month ?? month,
      amount: Math.round(parsed),
      note: note.trim() || undefined,
    });
  };

  return (
    <>
      <ResponsiveDialog
        size="md"
        labelledBy={titleId}
        describedBy={descId}
        onBackdropClick={() => void requestClose()}
      >
        <div className="border-b border-border-default px-4 py-3 sm:px-5">
          <h2 id={titleId} className="text-base font-semibold text-text-primary">
            {isEdit ? "Sửa thưởng/phạt" : "Thêm thưởng/phạt"}
          </h2>
          <p
            id={descId}
            className="mt-1 text-sm text-text-secondary wrap-anywhere"
          >
            {staffName.trim() || "Nhân sự"} · Chờ thanh toán (Admin / Kế toán
            chi thanh toán)
          </p>
        </div>
        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col"
        >
          <ResponsiveDialogBody className="space-y-4">
            <div>
              <span
                id={workTypeLabelId}
                className="mb-1 block text-sm font-medium text-text-secondary"
              >
                Loại công việc
              </span>
              <UpgradedSelect
                labelId={workTypeLabelId}
                value={workType}
                onValueChange={setWorkType}
                options={options}
                placeholder="Chọn loại công việc"
                disabled={isPending}
              />
            </div>

            <label className="block">
              <span className="mb-1 block text-sm font-medium text-text-secondary">
                Số tiền thưởng/phạt
              </span>
              <MoneyInput
                allowNegative
                aria-label="Số tiền thưởng/phạt"
                value={amount}
                onValueChange={setAmount}
                placeholder="Ví dụ: 500.000 hoặc -100.000"
                disabled={isPending}
                className={FIELD_CLASS}
              />
              <span className="mt-1 block text-xs text-text-muted">
                Nhập số âm để phạt.
              </span>
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-medium text-text-secondary">
                Ghi chú
              </span>
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Lý do thưởng/phạt"
                disabled={isPending}
                className={FIELD_CLASS}
              />
            </label>
          </ResponsiveDialogBody>
          <ResponsiveActionFooter>
            <button
              type="button"
              onClick={() => void requestClose()}
              disabled={isPending}
              className="min-h-11 rounded-xl border border-border-default bg-bg-surface px-4 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-60"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={isPending || (isEdit && !isDirty)}
              className="min-h-11 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-text-inverse transition-colors hover:bg-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-60"
            >
              {isPending ? "Đang lưu…" : isEdit ? "Lưu" : "Thêm"}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      {dialog}
    </>
  );
}
