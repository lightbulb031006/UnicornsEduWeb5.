/** Tách ô «Liên kết Moodle» (mỗi dòng một link) thành danh sách, bỏ dòng trống và link trùng. */
export function parseMoodleCourseUrls(raw: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const url = line.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

/** Hai danh sách Liên kết Moodle giống nhau không (không tính thứ tự). */
export function sameMoodleCourseUrls(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((url) => set.has(url));
}
