/**
 * Helper ngày (YYYY-MM-DD) theo giờ Việt Nam cho các luật chặn / hạn — khớp
 * `getVietnamToday()` phía API, không phụ thuộc timezone máy người dùng.
 */
const VN_ISO_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getVietnamTodayIso(now = new Date()): string {
  return VN_ISO_DATE_FORMATTER.format(now);
}

/** Cộng `days` ngày vào chuỗi YYYY-MM-DD. */
export function addDaysIso(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** Muộn hơn giữa hai chuỗi YYYY-MM-DD (bỏ qua `null`). */
export function maxIsoDate(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.slice(0, 10) >= b.slice(0, 10) ? a : b;
}

/** `10/12/2026` từ YYYY-MM-DD; `—` khi trống. */
export function formatIsoDateVi(value: string | null | undefined): string {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}
