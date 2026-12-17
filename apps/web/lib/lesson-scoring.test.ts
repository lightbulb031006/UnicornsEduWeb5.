import { describe, expect, it } from "vitest";
import {
  checkScoring,
  formatPoints,
  parsePoints,
  splitEvenly,
} from "./lesson-scoring";

describe("formatPoints / parsePoints", () => {
  it("bỏ số 0 thừa, dùng dấu phẩy", () => {
    expect(formatPoints(1000)).toBe("10");
    expect(formatPoints(250)).toBe("2,5");
    expect(formatPoints(125)).toBe("1,25");
    expect(formatPoints(0)).toBe("0");
  });

  it("đọc cả dấu phẩy và dấu chấm, chặn quá 2 chữ số lẻ", () => {
    expect(parsePoints("2,5")).toBe(250);
    expect(parsePoints("0.25")).toBe(25);
    expect(parsePoints("0,125")).toBeNull();
    expect(parsePoints("-1")).toBeNull();
  });
});

describe("splitEvenly", () => {
  it("chia đều, phần dư +0,01 từ câu đầu", () => {
    expect(splitEvenly(1000, ["a", "b", "c"])).toEqual({
      a: "3,34",
      b: "3,33",
      c: "3,33",
    });
  });
});

describe("checkScoring", () => {
  it("Σ khớp tổng → ok", () => {
    expect(checkScoring("10", { a: "7,5", b: "2.5" }, ["a", "b"])).toEqual({
      ok: true,
      total: 1000,
      scores: [
        { linkId: "a", score: 750 },
        { linkId: "b", score: 250 },
      ],
    });
  });

  it("thiếu / dư điểm → báo lệch", () => {
    const short = checkScoring("10", { a: "5", b: "4,5" }, ["a", "b"]);
    expect(short).toMatchObject({ ok: false, reason: "Còn thiếu 0,5 điểm.", sum: 950 });
    const over = checkScoring("10", { a: "6", b: "5" }, ["a", "b"]);
    expect(over).toMatchObject({ ok: false, reason: "Dư 1 điểm." });
  });

  it("ô trống tính 0, ô sai chặn lưu", () => {
    expect(checkScoring("10", { a: "10", b: "" }, ["a", "b"]).ok).toBe(true);
    expect(checkScoring("10", { a: "abc", b: "10" }, ["a", "b"])).toMatchObject({
      ok: false,
      sum: null,
    });
    expect(checkScoring("0", { a: "0" }, ["a"]).ok).toBe(false);
  });
});
