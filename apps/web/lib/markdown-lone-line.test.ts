import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { escapeLoneLineListMarker } from "./markdown-lone-line";

function render(content: string): string {
  return renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm, remarkMath] },
      escapeLoneLineListMarker(content),
    ),
  );
}

describe("escapeLoneLineListMarker", () => {
  it.each([
    ["2.", "<p>2.</p>"],
    ["3)", "<p>3)</p>"],
    ["2. phần mềm", "<p>2. phần mềm</p>"],
    ["- 5", "<p>- 5</p>"],
    ["*", "<p>*</p>"],
  ])("phương án một dòng %j giữ nguyên chữ", (content, html) => {
    expect(render(content)).toBe(html);
  });

  it.each(["2", "2 phần mềm", "+5", "1.5", "Câu 2. abc"])(
    "không đụng nội dung không phải marker danh sách: %j",
    (content) => {
      expect(escapeLoneLineListMarker(content)).toBe(content);
    },
  );

  it("giữ danh sách thật trong markdown nhiều dòng", () => {
    const content = "1. Ý một\n2. Ý hai";
    expect(escapeLoneLineListMarker(content)).toBe(content);
    expect(render(content)).toContain("<ol>");
  });
});
