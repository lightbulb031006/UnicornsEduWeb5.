import { formatScoreValue, parseScoreInput } from "@/lib/attempt-score";

/**
 * Thang điểm tiết thực hành JP (ADR 2026-12-11-jp-custom-lesson-points): gia sư
 * đặt tổng điểm + điểm từng câu/ý, lưu đơn vị 1/100 điểm, Σ phải bằng tổng.
 */

/** Hiện điểm (đơn vị 1/100) cho người dùng: `2,5`, `10`. */
export function formatPoints(centi: number): string {
  return formatScoreValue(centi, "custom_points").replace(/,?0+$/, "");
}

/** Đọc ô điểm (`2,5` / `2.5`) → đơn vị 1/100; null khi sai/âm/quá 2 chữ số lẻ. */
export function parsePoints(text: string): number | null {
  return parseScoreInput(text, "custom_points");
}

/** Chia đều `total` (đơn vị 1/100) cho các câu, phần dư +0,01 từ câu đầu. */
export function splitEvenly(total: number, linkIds: string[]): Record<string, string> {
  const n = linkIds.length;
  if (n === 0) return {};
  const base = Math.floor(total / n);
  const remainder = total % n;
  return Object.fromEntries(
    linkIds.map((id, i) => [id, formatPoints(i < remainder ? base + 1 : base)]),
  );
}

export type ScoringCheck =
  | { ok: true; total: number; scores: { linkId: string; score: number }[] }
  | { ok: false; reason: string; sum: number | null; total: number | null };

/** Kiểm tra bảng trước khi lưu: tổng ≥ 0,01, từng ô hợp lệ, Σ = tổng. */
export function checkScoring(
  totalText: string,
  drafts: Record<string, string>,
  orderedIds: string[],
): ScoringCheck {
  const total = parsePoints(totalText);
  const scores: { linkId: string; score: number }[] = [];
  let bad = 0;
  for (const linkId of orderedIds) {
    const text = drafts[linkId] ?? "";
    const score = text.trim() === "" ? 0 : parsePoints(text);
    if (score === null) bad += 1;
    else scores.push({ linkId, score });
  }
  const sum = bad > 0 ? null : scores.reduce((acc, s) => acc + s.score, 0);
  if (total === null || total <= 0) {
    return { ok: false, reason: "Tổng điểm phải > 0, tối đa 2 chữ số lẻ.", sum, total: null };
  }
  if (sum === null) {
    return { ok: false, reason: `${bad} ô điểm không hợp lệ.`, sum, total };
  }
  if (sum !== total) {
    const diff = total - sum;
    return {
      ok: false,
      reason:
        diff > 0
          ? `Còn thiếu ${formatPoints(diff)} điểm.`
          : `Dư ${formatPoints(-diff)} điểm.`,
      sum,
      total,
    };
  }
  return { ok: true, total, scores };
}
