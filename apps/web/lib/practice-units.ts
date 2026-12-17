import type { LessonLayoutItemDto } from "@/dtos/course-content.dto";

type SetMember = {
  question: { sharedMaterialId?: string | null; setPosition?: number | null };
};

/** Một mục trong tiết: câu lẻ, hoặc cả một Bộ câu hỏi. */
export interface PracticeUnit<L> {
  /** null = câu lẻ. */
  setId: string | null;
  links: L[];
}

/**
 * Chia câu của tiết thành mục: Bộ câu hỏi là một mục liền đứng ở chỗ câu đầu
 * tiên của bộ, bên trong theo thứ tự bộ (giống đề học sinh nhận).
 */
export function practiceUnits<L extends SetMember>(
  links: L[],
): PracticeUnit<L>[] {
  const units: PracticeUnit<L>[] = [];
  const bySet = new Map<string, PracticeUnit<L>>();
  for (const link of links) {
    const setId = link.question.sharedMaterialId ?? null;
    if (setId === null) {
      units.push({ setId, links: [link] });
      continue;
    }
    const unit = bySet.get(setId);
    if (unit) {
      unit.links.push(link);
    } else {
      const created = { setId, links: [link] };
      bySet.set(setId, created);
      units.push(created);
    }
  }
  for (const unit of bySet.values()) {
    unit.links.sort(
      (a, b) => (a.question.setPosition ?? 0) - (b.question.setPosition ?? 0),
    );
  }
  return units;
}

/** Đổi chỗ mục `index` với mục kề, trả danh sách câu phẳng theo thứ tự mới. */
export function moveUnit<L>(
  units: PracticeUnit<L>[],
  index: number,
  direction: -1 | 1,
): L[] {
  const next = [...units];
  const target = index + direction;
  [next[index], next[target]] = [next[target], next[index]];
  return next.flatMap((unit) => unit.links);
}

/** Một đoạn liền của danh sách hiển thị thuộc cùng một mục. */
export interface UnitSegment<T> {
  unitIndex: number;
  items: T[];
}

/**
 * Cắt danh sách hiển thị (đã theo thứ tự tiết) thành đoạn liền cùng mục — để
 * bọc cả Bộ câu hỏi (phần đầu bộ + các câu) trong một khung.
 */
export function segmentsByUnit<T>(
  items: T[],
  unitOf: (item: T) => number,
): UnitSegment<T>[] {
  const segments: UnitSegment<T>[] = [];
  for (const item of items) {
    const unitIndex = unitOf(item);
    const last = segments.at(-1);
    if (last && last.unitIndex === unitIndex) last.items.push(item);
    else segments.push({ unitIndex, items: [item] });
  }
  return segments;
}

// ─── Câu lớn (CONTEXT.md — Câu lớn, Ý; hồ sơ JP) ───

/** Câu trong tiết đủ để xếp bố cục: câu đứng riêng, câu của bộ hoặc ý của câu lớn. */
type LayoutRow = SetMember & {
  id: string;
  questionId: string;
  order: number | null;
  compoundId?: string | null;
};

/** Mục ở cấp ngoài cùng của tiết: câu lẻ, cả một bộ, hoặc một câu lớn và các ý. */
export type LayoutUnit<L> =
  | { kind: "single"; links: [L] }
  | { kind: "set"; setId: string; links: L[] }
  | { kind: "compound"; compoundId: string; links: L[] };

const byOrder = (a: number | null, b: number | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;

/**
 * Chia tiết thành mục theo đúng cách API xếp đề (`compound-layout.ts`): câu lẻ
 * và câu lớn xen nhau theo `order`; bộ là một khối tại câu đầu; ý trong câu
 * lớn theo `order` riêng. Câu lớn chưa có ý vẫn hiện (để thêm ý).
 */
export function layoutUnits<L extends LayoutRow>(
  links: L[],
  compounds: { id: string; order: number }[],
): LayoutUnit<L>[] {
  const known = new Set(compounds.map((c) => c.id));
  const children = new Map<string, L[]>();
  const top: L[] = [];
  for (const link of links) {
    const cid = link.compoundId ?? null;
    if (cid && known.has(cid)) {
      children.set(cid, [...(children.get(cid) ?? []), link]);
    } else top.push(link);
  }
  type Entry =
    | { order: number | null; tie: string; link: L }
    | { order: number | null; tie: string; compoundId: string };
  const entries: Entry[] = [
    ...top.map((link) => ({ order: link.order, tie: link.id, link })),
    ...compounds.map((c) => ({ order: c.order, tie: c.id, compoundId: c.id })),
  ].sort((a, b) => byOrder(a.order, b.order) || a.tie.localeCompare(b.tie));

  const units: LayoutUnit<L>[] = [];
  const bySet = new Map<string, L[]>();
  for (const entry of entries) {
    if ("compoundId" in entry) {
      const items = [...(children.get(entry.compoundId) ?? [])].sort(
        (a, b) => byOrder(a.order, b.order) || a.id.localeCompare(b.id),
      );
      units.push({ kind: "compound", compoundId: entry.compoundId, links: items });
      continue;
    }
    const setId = entry.link.question.sharedMaterialId ?? null;
    if (setId === null) {
      units.push({ kind: "single", links: [entry.link] });
      continue;
    }
    const members = bySet.get(setId);
    if (members) members.push(entry.link);
    else {
      const created = [entry.link];
      bySet.set(setId, created);
      units.push({ kind: "set", setId, links: created });
    }
  }
  for (const members of bySet.values()) {
    members.sort(
      (a, b) => (a.question.setPosition ?? 0) - (b.question.setPosition ?? 0),
    );
  }
  return units;
}

/** Nhãn theo bố cục: câu lẻ / câu của bộ "3", ý "4.1"; khoá = id liên kết. */
export function layoutLabels<L extends { id: string }>(
  units: LayoutUnit<L>[],
): Map<string, string> {
  const labels = new Map<string, string>();
  let n = 0;
  for (const unit of units) {
    if (unit.kind === "compound") {
      n += 1;
      unit.links.forEach((link, i) => labels.set(link.id, `${n}.${i + 1}`));
    } else {
      for (const link of unit.links) labels.set(link.id, `${(n += 1)}`);
    }
  }
  return labels;
}

/** Số thứ tự câu lớn theo bố cục (khớp phần trước dấu chấm của nhãn ý). */
export function compoundNumbers<L>(units: LayoutUnit<L>[]): Map<string, number> {
  const numbers = new Map<string, number>();
  let n = 0;
  for (const unit of units) {
    if (unit.kind === "compound") numbers.set(unit.compoundId, (n += 1));
    else n += unit.links.length;
  }
  return numbers;
}

/** Bố cục gửi lên `PUT /lessons/:id/layout`. */
export function layoutItems<L extends { questionId: string }>(
  units: LayoutUnit<L>[],
): LessonLayoutItemDto[] {
  return units.flatMap((unit): LessonLayoutItemDto[] =>
    unit.kind === "compound"
      ? [
          {
            compoundId: unit.compoundId,
            questionIds: unit.links.map((l) => l.questionId),
          },
        ]
      : unit.links.map((l) => ({ questionId: l.questionId })),
  );
}

/** Đổi chỗ mục ngoài cùng `index` với mục kề. */
export function swapUnits<L>(
  units: LayoutUnit<L>[],
  index: number,
  direction: -1 | 1,
): LayoutUnit<L>[] {
  const next = [...units];
  const target = index + direction;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Đổi chỗ ý `linkIndex` với ý kề trong câu lớn ở mục `index`. */
export function swapChildren<L>(
  units: LayoutUnit<L>[],
  index: number,
  linkIndex: number,
  direction: -1 | 1,
): LayoutUnit<L>[] {
  return units.map((unit, i) => {
    if (i !== index || unit.kind !== "compound") return unit;
    const links = [...unit.links];
    const target = linkIndex + direction;
    [links[linkIndex], links[target]] = [links[target], links[linkIndex]];
    return { ...unit, links };
  });
}

/** Đưa ý ra khỏi câu lớn: thành câu đứng riêng ngay sau câu lớn. */
export function moveOutOfCompound<L extends { id: string }>(
  units: LayoutUnit<L>[],
  linkId: string,
): LayoutUnit<L>[] {
  return units.flatMap((unit): LayoutUnit<L>[] => {
    if (unit.kind !== "compound") return [unit];
    const link = unit.links.find((l) => l.id === linkId);
    if (!link) return [unit];
    return [
      { ...unit, links: unit.links.filter((l) => l.id !== linkId) },
      { kind: "single", links: [link] },
    ];
  });
}

/** Đưa câu lẻ vào cuối câu lớn `compoundId`. */
export function moveIntoCompound<L extends { id: string }>(
  units: LayoutUnit<L>[],
  linkId: string,
  compoundId: string,
): LayoutUnit<L>[] {
  const single = units.find(
    (u) => u.kind === "single" && u.links[0].id === linkId,
  );
  if (!single) return units;
  return units
    .filter((u) => u !== single)
    .map((unit) =>
      unit.kind === "compound" && unit.compoundId === compoundId
        ? { ...unit, links: [...unit.links, single.links[0]] }
        : unit,
    );
}
