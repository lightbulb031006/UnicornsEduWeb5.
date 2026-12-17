"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  Layers,
  Pencil,
  Rows3,
  SquareArrowRight,
  Trash2,
} from "lucide-react";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog";
import MathContent from "@/components/ui/MathContent";
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import { CompoundQuestionDialog } from "@/components/admin/compound-question/CompoundQuestionDialog";
import { MoveIntoCompoundPicker } from "@/components/admin/compound-question/CompoundUnitCard";
import { useLessonCompounds } from "@/lib/hooks/useLessonCompounds";
import {
  compoundNumbers,
  layoutItems,
  layoutLabels,
  layoutUnits,
  moveIntoCompound,
  moveOutOfCompound,
  swapChildren,
  swapUnits,
  type LayoutUnit,
} from "@/lib/practice-units";
import { questionExcerpt } from "@/lib/question-excerpt";
import { questionTypeLabel } from "@/dtos/question.dto";
import type { LessonQuizQuestion } from "@/dtos/course-content.dto";

const ICON =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-primary/10 hover:text-primary disabled:pointer-events-none disabled:opacity-30 sm:size-8";

type Row = LessonQuizQuestion & { order: number };

/**
 * Bố cục bài tập ôn nhẹ với Câu lớn (hồ sơ JP): yêu cầu chung + các ý. Chỉ để
 * hiển thị và đánh số — ôn nhẹ không có điểm. Thao tác lưu ngay (không nằm
 * trong nút "Lưu tiết học"); câu chọn ở danh sách ngân hàng phía trên rồi đưa
 * vào câu lớn tại đây.
 */
export function QuizCompoundPanel({
  lessonId,
  quizzes,
  canEdit,
  onChanged,
}: {
  lessonId: string;
  /** Câu đã gắn vào bài ôn (dữ liệu đã lưu). */
  quizzes: LessonQuizQuestion[];
  canEdit: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const { compounds, create, update, remove, setLayout } = useLessonCompounds(
    lessonId,
    true,
    onChanged,
  );
  const { confirm, dialog } = useConfirmDialog();
  const [editor, setEditor] = useState<
    { mode: "create" } | { mode: "edit"; id: string } | null
  >(null);
  const [movingId, setMovingId] = useState<string | null>(null);

  const units = layoutUnits(quizzes as Row[], compounds);
  const labels = layoutLabels(units);
  const numbers = compoundNumbers(units);
  const compoundById = new Map(compounds.map((c) => [c.id, c]));
  const busy = setLayout.isPending;
  const save = (next: LayoutUnit<Row>[]) => setLayout.mutate(layoutItems(next));
  const options = units.flatMap((u) =>
    u.kind === "compound"
      ? [{ id: u.compoundId, label: `Câu ${numbers.get(u.compoundId)}` }]
      : [],
  );
  const editing =
    editor?.mode === "edit" ? compoundById.get(editor.id) : undefined;

  const requestRemove = async (id: string, label: string, count: number) => {
    const ok = await confirm({
      title: `Gỡ ${label}?`,
      description:
        count > 0
          ? `Gỡ câu lớn cùng ${count} ý khỏi bài ôn. Câu vẫn còn trong ngân hàng.`
          : "Gỡ câu lớn khỏi bài ôn.",
      confirmLabel: "Gỡ câu lớn",
      variant: "destructive",
    });
    if (ok) remove.mutate(id);
  };

  const row = (
    link: Row,
    actions: React.ReactNode,
    className = "border-border-default bg-bg-surface",
  ) => (
    <li
      key={link.id}
      className={`flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs ${className}`}
    >
      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary">
        {labels.get(link.id)}
      </span>
      <span className="min-w-0 flex-1 truncate text-text-primary">
        {questionExcerpt(link.question.content)}
        <span className="ml-1 text-text-muted">
          ({questionTypeLabel(link.question.type)})
        </span>
      </span>
      {canEdit ? <span className="flex shrink-0">{actions}</span> : null}
    </li>
  );

  const moveButtons = (
    canUp: boolean,
    canDown: boolean,
    onMove: (d: -1 | 1) => void,
    what: string,
  ) => (
    <>
      <button
        type="button"
        className={ICON}
        disabled={!canUp || busy}
        onClick={() => onMove(-1)}
        aria-label={`Đưa ${what} lên trên`}
      >
        <ChevronUp className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        className={ICON}
        disabled={!canDown || busy}
        onClick={() => onMove(1)}
        aria-label={`Đưa ${what} xuống dưới`}
      >
        <ChevronDown className="size-4" aria-hidden />
      </button>
    </>
  );

  return (
    <div className="space-y-2 rounded-md border border-border-default p-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-text-secondary">
          Bố cục bài ôn · Câu lớn
          <span className="ml-1 font-normal text-text-muted">
            (lưu ngay; câu mới chọn hiện ở đây sau khi bấm Lưu tiết học)
          </span>
        </p>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setEditor({ mode: "create" })}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-primary/40 px-2.5 text-xs font-medium text-primary hover:bg-primary/10"
          >
            <Rows3 className="size-3.5" aria-hidden />
            Thêm câu lớn
          </button>
        ) : null}
      </div>
      {units.length === 0 ? (
        <p className="px-1 text-xs italic text-text-muted">
          Chưa có câu nào trong bài ôn.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {units.map((unit, ui) => {
            const canUp = ui > 0;
            const canDown = ui < units.length - 1;
            const moveTop = (d: -1 | 1) => save(swapUnits(units, ui, d));
            if (unit.kind === "compound") {
              const compound = compoundById.get(unit.compoundId);
              if (!compound) return null;
              const label = `Câu ${numbers.get(unit.compoundId)}`;
              return (
                <li
                  key={unit.compoundId}
                  className="list-none space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-1.5"
                >
                  <div className="flex items-center gap-2 px-1 text-xs">
                    <Rows3 className="size-3.5 shrink-0 text-primary" aria-hidden />
                    <span className="min-w-0 flex-1 font-semibold text-text-primary">
                      {label} · Câu lớn
                      <span className="ml-1 font-normal text-text-muted">
                        {unit.links.length} ý
                      </span>
                    </span>
                    {canEdit ? (
                      <span className="flex shrink-0">
                        {moveButtons(canUp, canDown, moveTop, label)}
                        <button
                          type="button"
                          className={ICON}
                          onClick={() => setEditor({ mode: "edit", id: compound.id })}
                          aria-label={`Sửa yêu cầu ${label}`}
                        >
                          <Pencil className="size-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          className={`${ICON} hover:bg-error/10 hover:text-error`}
                          onClick={() =>
                            void requestRemove(compound.id, label, unit.links.length)
                          }
                          aria-label={`Gỡ ${label} cùng các ý`}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      </span>
                    ) : null}
                  </div>
                  <div className="rounded bg-bg-surface px-2 py-1.5 text-xs text-text-primary">
                    <MathContent content={compound.prompt} />
                  </div>
                  {unit.links.length > 0 ? (
                    <ul className="space-y-1 pl-2 sm:pl-4">
                      {unit.links.map((link, li) =>
                        row(
                          link,
                          <>
                            {moveButtons(
                              li > 0,
                              li < unit.links.length - 1,
                              (d) => save(swapChildren(units, ui, li, d)),
                              `ý ${labels.get(link.id)}`,
                            )}
                            <button
                              type="button"
                              className={ICON}
                              disabled={busy}
                              onClick={() => save(moveOutOfCompound(units, link.id))}
                              aria-label="Đưa ý ra khỏi câu lớn"
                            >
                              <CornerUpLeft className="size-4" aria-hidden />
                            </button>
                          </>,
                        ),
                      )}
                    </ul>
                  ) : (
                    <p className="px-1 text-[11px] text-text-muted">
                      Chưa có ý — dùng nút đưa vào câu lớn ở câu lẻ bên dưới.
                    </p>
                  )}
                </li>
              );
            }
            if (unit.kind === "set") {
              return (
                <li
                  key={unit.setId}
                  className="list-none space-y-1 rounded-md border border-info/30 bg-info/5 p-1.5"
                >
                  <div className="flex items-center gap-2 px-1 text-xs">
                    <Layers className="size-3.5 shrink-0 text-info" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-semibold text-text-primary">
                      Bộ câu hỏi · {unit.links.length} câu
                    </span>
                    {canEdit ? (
                      <span className="flex shrink-0">
                        {moveButtons(canUp, canDown, moveTop, "bộ")}
                      </span>
                    ) : null}
                  </div>
                  <ul className="space-y-1">
                    {unit.links.map((link) => row(link, null))}
                  </ul>
                </li>
              );
            }
            const [link] = unit.links;
            return row(
              link,
              <>
                {moveButtons(canUp, canDown, moveTop, `câu ${labels.get(link.id)}`)}
                {options.length > 0 ? (
                  <button
                    type="button"
                    className={ICON}
                    disabled={busy}
                    onClick={() => setMovingId(link.id)}
                    aria-label="Đưa câu vào câu lớn"
                  >
                    <SquareArrowRight className="size-4" aria-hidden />
                  </button>
                ) : null}
              </>,
            );
          })}
        </ul>
      )}

      {editor && (editor.mode === "create" || editing) ? (
        <CompoundQuestionDialog
          title={
            editor.mode === "create"
              ? "Thêm câu lớn"
              : `Sửa Câu ${numbers.get(editing!.id) ?? ""}`
          }
          initial={editing}
          showWeight={false}
          pending={create.isPending || update.isPending}
          onClose={() => setEditor(null)}
          onSubmit={(data) => {
            const done = { onSuccess: () => setEditor(null) };
            if (editor.mode === "create") create.mutate(data, done);
            else update.mutate({ id: editor.id, data }, done);
          }}
        />
      ) : null}
      {movingId ? (
        <ResponsiveDialog
          size="sm"
          labelledBy="quiz-move-into-compound-title"
          onBackdropClick={() => setMovingId(null)}
        >
          <div className="border-b border-border-default px-4 py-3">
            <h3
              id="quiz-move-into-compound-title"
              className="text-sm font-semibold text-text-primary"
            >
              Đưa Câu {labels.get(movingId)} vào câu lớn
            </h3>
          </div>
          <ResponsiveDialogBody>
            <MoveIntoCompoundPicker
              options={options}
              onPick={(compoundId) => {
                const id = movingId;
                setMovingId(null);
                save(moveIntoCompound(units, id, compoundId));
              }}
            />
          </ResponsiveDialogBody>
        </ResponsiveDialog>
      ) : null}
      {dialog}
    </div>
  );
}
