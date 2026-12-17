import type { Rng, SetSlot } from './shuffle';
import { shuffledIndices } from './shuffle';
import { splitTotalPointsByWeight } from './split-total-points';

/**
 * Bố cục một tiết có **Câu lớn** (CONTEXT.md — Câu lớn, Ý). Ở cấp ngoài cùng tiết
 * xếp xen câu đứng riêng, Bộ câu hỏi và câu lớn theo cùng một không gian `order`;
 * ý của câu lớn có `order` riêng trong câu lớn.
 *
 * Đơn vị (unit) là thứ Đảo câu xáo như một khối:
 * - `single`: một câu đứng riêng;
 * - `set`: cả Bộ câu hỏi (bên trong giữ thứ tự bộ, mỗi câu một số riêng);
 * - `compound`: một câu lớn (một số, các ý 3.1, 3.2…; Đảo câu xáo cả ý bên trong).
 */
export type LessonUnit<T> =
  | { kind: 'single'; items: [T] }
  | { kind: 'set'; setId: string; items: T[] }
  | { kind: 'compound'; compoundId: string; items: T[] };

export interface CompoundRef {
  id: string;
  order: number;
}

export interface LayoutAccessors<T> {
  /** Khoá ổn định khi hoà `order` (id liên kết hoặc id câu). */
  idOf: (row: T) => string;
  orderOf: (row: T) => number | null;
  compoundOf: (row: T) => string | null;
  setOf: (row: T) => SetSlot | null;
}

const byOrder = (a: number | null, b: number | null) =>
  (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER);

/**
 * Dựng danh sách đơn vị theo thứ tự gốc của tiết. Câu lớn chưa có ý nào bị bỏ
 * (học sinh không thấy câu lớn rỗng). Ý trỏ tới câu lớn không còn → coi như câu
 * đứng riêng, để không mất câu khỏi đề.
 */
export function lessonUnits<T>(
  rows: T[],
  compounds: CompoundRef[],
  acc: LayoutAccessors<T>,
): LessonUnit<T>[] {
  const known = new Set(compounds.map((c) => c.id));
  const children = new Map<string, T[]>();
  const top: T[] = [];
  for (const row of rows) {
    const compoundId = acc.compoundOf(row);
    if (compoundId !== null && known.has(compoundId)) {
      const list = children.get(compoundId) ?? [];
      list.push(row);
      children.set(compoundId, list);
    } else {
      top.push(row);
    }
  }

  type Entry =
    | { order: number | null; tie: string; row: T }
    | { order: number | null; tie: string; compound: CompoundRef };
  const entries: Entry[] = [
    ...top.map((row) => ({
      order: acc.orderOf(row),
      tie: acc.idOf(row),
      row,
    })),
    ...compounds.map((compound) => ({
      order: compound.order,
      tie: compound.id,
      compound,
    })),
  ].sort((a, b) => byOrder(a.order, b.order) || a.tie.localeCompare(b.tie));

  const units: LessonUnit<T>[] = [];
  const setBlocks = new Map<string, { position: number; row: T }[]>();
  for (const entry of entries) {
    if ('compound' in entry) {
      const items = (children.get(entry.compound.id) ?? []).sort(
        (a, b) =>
          byOrder(acc.orderOf(a), acc.orderOf(b)) ||
          acc.idOf(a).localeCompare(acc.idOf(b)),
      );
      if (items.length > 0) {
        units.push({ kind: 'compound', compoundId: entry.compound.id, items });
      }
      continue;
    }
    const slot = acc.setOf(entry.row);
    if (slot === null) {
      units.push({ kind: 'single', items: [entry.row] });
      continue;
    }
    const block = setBlocks.get(slot.setId);
    if (block) {
      block.push({ position: slot.position, row: entry.row });
    } else {
      const created = [{ position: slot.position, row: entry.row }];
      setBlocks.set(slot.setId, created);
      units.push({ kind: 'set', setId: slot.setId, items: [] });
    }
  }
  // Bộ đứng tại vị trí câu đầu tiên của nó, bên trong theo thứ tự bộ.
  return units.map((unit) => {
    if (unit.kind !== 'set') return unit;
    const block = setBlocks.get(unit.setId) ?? [];
    return {
      ...unit,
      items: block
        .sort((x, y) => x.position - y.position)
        .map((entry) => entry.row),
    };
  });
}

/** Đảo câu: xáo thứ tự đơn vị; ý trong câu lớn cũng xáo; bộ giữ thứ tự bộ. */
export function shuffleUnits<T>(
  units: LessonUnit<T>[],
  rng: Rng = Math.random,
): LessonUnit<T>[] {
  return shuffledIndices(units.length, rng).map((i) => {
    const unit = units[i];
    if (unit.kind !== 'compound') return unit;
    return {
      ...unit,
      items: shuffledIndices(unit.items.length, rng).map((k) => unit.items[k]),
    };
  });
}

/**
 * Chia `total` điểm theo thứ tự hiển thị của `units` (CONTEXT.md — Thang điểm
 * JP, Câu lớn): mỗi câu đứng riêng / câu của bộ và mỗi câu lớn là một phần,
 * chia theo trọng số; điểm câu lớn chia tiếp cho các ý theo trọng số tương đối.
 * Không có câu lớn → giống hệt `splitTotalPointsByWeight` trên danh sách câu.
 * Kết quả thẳng hàng với `units.flatMap(u => u.items)`.
 */
export function unitPoints<T>(
  units: LessonUnit<T>[],
  total: number,
  weightOfRow: (row: T) => number,
  weightOfCompound: (compoundId: string) => number,
): number[] {
  const weights: number[] = [];
  for (const unit of units) {
    if (unit.kind === 'compound') {
      weights.push(weightOfCompound(unit.compoundId));
    } else {
      for (const row of unit.items) weights.push(weightOfRow(row));
    }
  }
  const shares = splitTotalPointsByWeight(total, weights);
  const out: number[] = [];
  let k = 0;
  for (const unit of units) {
    if (unit.kind === 'compound') {
      out.push(
        ...splitTotalPointsByWeight(shares[k], unit.items.map(weightOfRow)),
      );
      k += 1;
    } else {
      for (let i = 0; i < unit.items.length; i += 1) out.push(shares[k++]);
    }
  }
  return out;
}

/**
 * Nhãn số của từng câu theo thứ tự hiển thị: câu đứng riêng / câu của bộ mang
 * số riêng ("4"), ý của câu lớn mang số câu lớn + thứ tự ý ("3.1").
 */
export function unitLabels<T>(units: LessonUnit<T>[]): string[] {
  const labels: string[] = [];
  let number = 0;
  for (const unit of units) {
    if (unit.kind === 'compound') {
      number += 1;
      unit.items.forEach((_, i) => labels.push(`${number}.${i + 1}`));
    } else {
      for (let i = 0; i < unit.items.length; i += 1) {
        number += 1;
        labels.push(String(number));
      }
    }
  }
  return labels;
}
