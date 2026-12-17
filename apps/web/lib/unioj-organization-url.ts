/** Cùng luật backend (`parseUniojOrganizationUrl`): /organization/<số>-<tên>. */
const UNIOJ_ORGANIZATION_URL_PATTERN = /\/organization\/(\d+)-[A-Za-z0-9_-]+/;

/** Id lớp OJ trong link, sai dạng → null. */
export function parseUniojOrganizationId(url: string): number | null {
  const match = UNIOJ_ORGANIZATION_URL_PATTERN.exec(url);
  return match ? Number(match[1]) : null;
}

/** Bỏ khoảng trắng hai đầu + dòng trống (dòng trống không gửi lên API). */
export function cleanUniojOrganizationUrls(urls: readonly string[]): string[] {
  return urls.map((url) => url.trim()).filter(Boolean);
}

/**
 * Lỗi từng dòng của form Liên kết OJ (Combo PRE nhiều lớp): sai dạng hoặc trùng lớp OJ với
 * dòng trên. Dòng trống → null (bỏ qua).
 */
export function validateUniojOrganizationUrls(urls: readonly string[]): (string | null)[] {
  const seen = new Map<number, number>();
  return urls.map((raw, index) => {
    const url = raw.trim();
    if (!url) return null;
    const id = parseUniojOrganizationId(url);
    if (id === null) return "Sai dạng https://oj.uniedu.vn/organization/<số>-<tên>.";
    const firstRow = seen.get(id);
    if (firstRow !== undefined) return `Trùng lớp OJ ở dòng ${firstRow + 1}.`;
    seen.set(id, index);
    return null;
  });
}
