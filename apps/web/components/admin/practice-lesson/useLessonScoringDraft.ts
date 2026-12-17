"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { LessonScoringPayload, QuestionLink } from "@/dtos/course-content.dto";
import * as classApi from "@/lib/apis/class.api";
import {
  checkScoring,
  formatPoints,
  parsePoints,
  splitEvenly,
  type ScoringCheck,
} from "@/lib/lesson-scoring";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";

const SNAPSHOT_NOTE =
  "Điểm mới chỉ áp cho bài làm bắt đầu sau khi lưu; bài đã bắt đầu giữ điểm cũ.";

/** Điểm đã lưu của một câu dưới dạng chữ trong ô (trống khi chưa từng đặt). */
function savedText(link: QuestionLink | undefined, customTotal: number | null): string {
  if (!link) return "";
  if (customTotal != null) return formatPoints(link.score ?? 0);
  return link.score != null ? formatPoints(link.score) : "";
}

/**
 * Bản nháp thang điểm sửa thẳng trên màn soạn đề (hồ sơ JP, ADR
 * 2026-12-11-jp-custom-lesson-points). Chỉ giữ ô người dùng đã gõ; ô chưa
 * đụng luôn đọc từ server nên refetch (thêm/gỡ câu) không làm lệch bản nháp.
 * Ô tổng trống = tiết chia 100 theo trọng số.
 */
export function useLessonScoringDraft({
  lessonId,
  links,
  orderedIds,
  customTotal,
  assigned,
  onSaved,
}: {
  lessonId: string;
  links: QuestionLink[];
  /** Mọi câu/ý theo thứ tự trên màn soạn đề. */
  orderedIds: string[];
  /** Tổng đã lưu (đơn vị 1/100); null = chia theo trọng số. */
  customTotal: number | null;
  assigned: boolean;
  onSaved: () => Promise<void> | void;
}) {
  const [totalOverride, setTotalOverride] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const { confirm, dialog } = useConfirmDialog();
  const byId = new Map(links.map((l) => [l.id, l]));

  const savedTotalText = customTotal != null ? formatPoints(customTotal) : "";
  const totalText = totalOverride ?? savedTotalText;
  /** Ô tổng có chữ → hiện ô điểm từng câu. */
  const enabled = totalText.trim() !== "";

  const valueOf = (id: string) => overrides[id] ?? savedText(byId.get(id), customTotal);
  const drafts = Object.fromEntries(orderedIds.map((id) => [id, valueOf(id)]));

  const dirty =
    totalText !== savedTotalText ||
    orderedIds.some((id) => valueOf(id) !== savedText(byId.get(id), customTotal));

  const check: ScoringCheck | null = enabled
    ? checkScoring(totalText, drafts, orderedIds)
    : null;

  /** Σ điểm các ý (câu lớn); null khi có ô sai. */
  const sumOf = (ids: string[]) => {
    let sum = 0;
    for (const id of ids) {
      const text = valueOf(id);
      const v = text.trim() === "" ? 0 : parsePoints(text);
      if (v === null) return null;
      sum += v;
    }
    return sum;
  };

  const reset = () => {
    setTotalOverride(null);
    setOverrides({});
  };

  const mutation = useMutation({
    mutationFn: (payload: LessonScoringPayload) =>
      classApi.updatePracticeLessonScoring(lessonId, payload),
    onSuccess: async (_, payload) => {
      toast.success(
        payload.totalPoints === null
          ? "Đã tắt thang điểm, tiết quay về chia 100 theo trọng số."
          : "Đã lưu điểm.",
      );
      await onSaved();
      reset();
    },
    onError: (error) =>
      toast.error(getMutationErrorMessage(error, "Không thể lưu điểm.")),
  });

  const fillEvenly = () => {
    const total = parsePoints(totalText);
    if (total === null || total <= 0) {
      toast.error("Nhập tổng điểm hợp lệ trước khi chia đều.");
      return;
    }
    setOverrides(splitEvenly(total, orderedIds));
  };

  /** Rời ô tổng lần đầu bật thang điểm: mọi ô còn trống → chia đều luôn. */
  const commitTotal = () => {
    const total = parsePoints(totalText);
    if (total === null || total <= 0) return;
    if (orderedIds.every((id) => valueOf(id).trim() === "")) {
      setOverrides(splitEvenly(total, orderedIds));
    }
  };

  const save = async () => {
    if (!enabled) {
      if (customTotal == null) return;
      const ok = await confirm({
        title: "Tắt thang điểm?",
        description: `Tiết quay về chia 100 theo trọng số. Điểm từng câu vẫn được giữ để bật lại. ${SNAPSHOT_NOTE}`,
        confirmLabel: "Tắt thang điểm",
        variant: "destructive",
      });
      if (ok) mutation.mutate({ totalPoints: null, scores: [] });
      return;
    }
    if (!check?.ok) {
      toast.error(check?.reason ?? "Điểm chưa hợp lệ.");
      return;
    }
    if (
      assigned &&
      !(await confirm({ title: "Đề đã giao cho lớp", description: SNAPSHOT_NOTE }))
    ) {
      return;
    }
    mutation.mutate({ totalPoints: check.total, scores: check.scores });
  };

  return {
    totalText,
    setTotalText: (text: string) => setTotalOverride(text),
    commitTotal,
    enabled,
    valueOf,
    setScore: (id: string, text: string) =>
      setOverrides((prev) => ({ ...prev, [id]: text })),
    sumOf,
    check,
    dirty,
    /** Lưu được: khớp tổng, hoặc xoá ô tổng của tiết đang có thang điểm (tắt). */
    canSave: enabled ? Boolean(check?.ok) : customTotal != null,
    fillEvenly,
    reset,
    save,
    isSaving: mutation.isPending,
    dialog,
  };
}

export type LessonScoringDraft = ReturnType<typeof useLessonScoringDraft>;
