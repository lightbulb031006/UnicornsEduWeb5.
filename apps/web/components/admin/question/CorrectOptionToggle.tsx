import { Check } from "lucide-react";

/**
 * Ô tick chọn đáp án đúng của câu trắc nghiệm: xanh có dấu ✓ khi là đáp án,
 * viền xám khi chưa chọn. Nằm trong `role="radiogroup"` — chỉ một đáp án đúng.
 */
export default function CorrectOptionToggle({
  label,
  checked,
  onSelect,
}: {
  label: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={`Chọn ${label} là đáp án đúng`}
      title={checked ? "Đáp án đúng" : `Chọn ${label} là đáp án đúng`}
      onClick={onSelect}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-md border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success/50 ${
        checked
          ? "border-success bg-success text-text-inverse"
          : "border-border-default bg-bg-surface text-transparent hover:border-success hover:text-success/40"
      }`}
    >
      <Check className="size-5" strokeWidth={3} aria-hidden />
    </button>
  );
}
