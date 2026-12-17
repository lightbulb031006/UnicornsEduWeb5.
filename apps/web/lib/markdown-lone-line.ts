/**
 * Nội dung một dòng (thường là phương án trắc nghiệm: "2.", "3)", "- 5") mà
 * Markdown hiểu thành danh sách: "2." → `<ol start="2"><li></li></ol>` — số
 * nằm ở marker, còn `<li>` rỗng nên học sinh thấy phương án trống.
 *
 * Chỉ escape marker đầu dòng khi nội dung **một dòng**: markdown nhiều dòng
 * (tiết lý thuyết, đề soạn bằng danh sách thật) giữ nguyên.
 */
const LONE_LINE_LIST_MARKER = /^(\s*)(?:(\d{1,9})([.)])|([-*+]))(?=\s|$)/;

export function escapeLoneLineListMarker(content: string): string {
  if (content.trim().includes("\n")) return content;
  return content.replace(
    LONE_LINE_LIST_MARKER,
    (_match, indent: string, digits?: string, delimiter?: string, bullet?: string) =>
      digits != null ? `${indent}${digits}\\${delimiter}` : `${indent}\\${bullet}`,
  );
}
