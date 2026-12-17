"use client";

import type { ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  ListPlus,
  Pencil,
  Rows3,
  Trash2,
} from "lucide-react";
import MathContent from "@/components/ui/MathContent";

const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-bg-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-40 sm:size-8";

/**
 * Khung Câu lớn trong màn soạn tiết: yêu cầu chung ở đầu, các ý bên trong.
 * Đổi chỗ / sửa / gỡ theo cả câu lớn; "Thêm ý" lấy câu từ ngân hàng.
 */
export function CompoundUnitCard({
  number,
  prompt,
  weight,
  scoreLabel,
  count,
  canEdit,
  canMoveUp,
  canMoveDown,
  onMove,
  onEdit,
  onRemove,
  onAddChild,
  children,
}: {
  /** Số câu lớn theo bố cục tiết ("Câu 3"). */
  number: number;
  prompt: string;
  /** Trọng số trong tiết (thực hành JP); undefined = không hiển thị. */
  weight?: number | null;
  /** Điểm câu lớn khi tiết có thang điểm (JP), vd "2,5 điểm" — thay cho trọng số. */
  scoreLabel?: string;
  count: number;
  canEdit: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: -1 | 1) => void;
  onEdit: () => void;
  onRemove: () => void;
  onAddChild: () => void;
  /** Các ý (mỗi ý một `<li>`). */
  children: ReactNode;
}) {
  const label = `Câu ${number}`;
  return (
    <li className="list-none space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-2">
      <div className="flex items-center gap-2 px-1">
        <Rows3 className="size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
          {label} · Câu lớn
          <span className="ml-1.5 text-xs font-normal text-text-muted">
            {count} ý
            {scoreLabel
              ? ` · ${scoreLabel}`
              : weight !== undefined
                ? ` · Trọng số ${weight ?? 1}`
                : ""}
          </span>
        </p>
        {canEdit ? (
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={!canMoveUp}
              onClick={() => onMove(-1)}
              aria-label={`Đưa ${label} lên trên`}
            >
              <ChevronUp className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={!canMoveDown}
              onClick={() => onMove(1)}
              aria-label={`Đưa ${label} xuống dưới`}
            >
              <ChevronDown className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              onClick={onEdit}
              aria-label={`Sửa yêu cầu ${label}`}
            >
              <Pencil className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={`${ICON_BUTTON} hover:bg-error/10 hover:text-error`}
              onClick={onRemove}
              aria-label={`Gỡ ${label} cùng các ý`}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
      <div className="rounded-md bg-bg-surface px-3 py-2 text-sm text-text-primary">
        <MathContent content={prompt} />
      </div>
      {count > 0 ? (
        <ul className="space-y-2 pl-2 sm:pl-4">{children}</ul>
      ) : (
        <p className="px-1 text-xs text-text-muted">Chưa có ý nào.</p>
      )}
      {canEdit ? (
        <button
          type="button"
          onClick={onAddChild}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-dashed border-primary/40 px-3 text-xs font-medium text-primary hover:bg-primary/10"
        >
          <ListPlus className="size-4" aria-hidden />
          Thêm ý từ ngân hàng
        </button>
      ) : null}
    </li>
  );
}

/** Hộp chọn câu lớn đích khi "Đưa vào câu lớn" một câu lẻ. */
export function MoveIntoCompoundPicker({
  options,
  onPick,
}: {
  options: { id: string; label: string }[];
  onPick: (compoundId: string) => void;
}) {
  return (
    <ul className="space-y-2">
      {options.map((option) => (
        <li key={option.id}>
          <button
            type="button"
            onClick={() => onPick(option.id)}
            className="flex min-h-11 w-full items-center rounded-md border border-border-default px-3 text-left text-sm text-text-primary hover:border-primary/40 hover:bg-primary/5"
          >
            {option.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
