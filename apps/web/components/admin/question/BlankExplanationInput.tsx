"use client";

import MathRichTextEditor from "@/components/ui/MathRichTextEditor";

/**
 * Ô giải thích riêng của một ô trống — rich text như "Giải thích chung"
 * (đoạn văn, danh sách, in đậm, LaTeX). Học sinh thấy ngay dưới ô đó khi xem
 * lại bài đã công bố kết quả. Để trống = ô không có giải thích.
 */
export default function BlankExplanationInput({
  blank,
  value,
  onChange,
}: {
  /** Vị trí ô (0-based). */
  blank: number;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="block text-xs font-medium text-text-muted">
        Giải thích ô 【{blank + 1}】 (tuỳ chọn)
      </span>
      <MathRichTextEditor
        value={value}
        onChange={onChange}
        ariaLabel={`Giải thích ô ${blank + 1}`}
        placeholder="Vì sao chọn đáp án này..."
        minHeight="min-h-[64px]"
      />
    </div>
  );
}
