import { describe, expect, it } from "vitest";
import {
  compoundNumbers,
  layoutItems,
  layoutLabels,
  layoutUnits,
  moveIntoCompound,
  moveOutOfCompound,
  moveUnit,
  practiceUnits,
  segmentsByUnit,
  swapChildren,
  swapUnits,
} from "./practice-units";

const link = (
  id: string,
  setId: string | null = null,
  setPosition: number | null = null,
) => ({
  id,
  question: { sharedMaterialId: setId, setPosition },
});

describe("practiceUnits", () => {
  it("bộ là một mục liền ở chỗ câu đầu tiên của bộ, trong bộ theo thứ tự bộ", () => {
    const units = practiceUnits([
      link("x"),
      link("b", "S", 1),
      link("y"),
      link("a", "S", 0),
    ]);
    expect(units.map((u) => [u.setId, u.links.map((l) => l.id)])).toEqual([
      [null, ["x"]],
      ["S", ["a", "b"]],
      [null, ["y"]],
    ]);
  });
});

describe("moveUnit", () => {
  const units = practiceUnits([
    link("x"),
    link("a", "S", 0),
    link("b", "S", 1),
    link("y"),
  ]);

  it("đưa bộ xuống: cả bộ đổi chỗ với mục kề", () => {
    expect(moveUnit(units, 1, 1).map((l) => l.id)).toEqual([
      "x",
      "y",
      "a",
      "b",
    ]);
  });

  it("đưa câu lẻ xuống: nhảy qua cả bộ, không chen vào giữa", () => {
    expect(moveUnit(units, 0, 1).map((l) => l.id)).toEqual([
      "a",
      "b",
      "x",
      "y",
    ]);
  });
});

describe("segmentsByUnit", () => {
  it("gom các mục liền cùng mục vào một đoạn, giữ thứ tự", () => {
    const views = ["x", "a", "b", "c", "y"];
    const unitOf = new Map([["x", 0], ["a", 1], ["b", 1], ["c", 1], ["y", 2]]);
    expect(segmentsByUnit(views, (v) => unitOf.get(v)!)).toEqual([
      { unitIndex: 0, items: ["x"] },
      { unitIndex: 1, items: ["a", "b", "c"] },
      { unitIndex: 2, items: ["y"] },
    ]);
  });

  it("danh sách rỗng → không đoạn nào", () => {
    expect(segmentsByUnit([], () => 0)).toEqual([]);
  });
});

describe("bố cục câu lớn", () => {
  const row = (
    id: string,
    order: number | null,
    compoundId: string | null = null,
    setId: string | null = null,
    setPosition: number | null = null,
  ) => ({
    id,
    questionId: `q-${id}`,
    order,
    compoundId,
    question: { sharedMaterialId: setId, setPosition },
  });
  const links = [
    row("a", 0),
    row("k2", 1, "K"),
    row("k1", 0, "K"),
    row("s2", 3, null, "S", 2),
    row("s1", 4, null, "S", 1),
    row("b", 5),
  ];
  const compounds = [
    { id: "K", order: 2 },
    { id: "E", order: 9 },
  ];

  it("xếp câu lẻ, câu lớn, bộ theo order; ý theo order riêng; nhãn n.k", () => {
    const units = layoutUnits(links, compounds);
    expect(units.map((u) => u.kind)).toEqual([
      "single",
      "compound",
      "set",
      "single",
      "compound",
    ]);
    expect(units[1].links.map((l) => l.id)).toEqual(["k1", "k2"]);
    expect(units[2].links.map((l) => l.id)).toEqual(["s1", "s2"]);
    expect(Object.fromEntries(layoutLabels(units))).toEqual({
      a: "1",
      k1: "2.1",
      k2: "2.2",
      s1: "3",
      s2: "4",
      b: "5",
    });
    expect(Object.fromEntries(compoundNumbers(units))).toEqual({ K: 2, E: 6 });
    expect(layoutItems(units)).toEqual([
      { questionId: "q-a" },
      { compoundId: "K", questionIds: ["q-k1", "q-k2"] },
      { questionId: "q-s1" },
      { questionId: "q-s2" },
      { questionId: "q-b" },
      { compoundId: "E", questionIds: [] },
    ]);
  });

  it("đưa ý ra ngoài / vào câu lớn, đổi chỗ ý", () => {
    const units = layoutUnits(links, compounds);
    const out = moveOutOfCompound(units, "k1");
    expect(layoutItems(out).slice(0, 3)).toEqual([
      { questionId: "q-a" },
      { compoundId: "K", questionIds: ["q-k2"] },
      { questionId: "q-k1" },
    ]);
    const into = moveIntoCompound(units, "b", "E");
    expect(layoutItems(into).at(-1)).toEqual({
      compoundId: "E",
      questionIds: ["q-b"],
    });
    const swapped = swapChildren(units, 1, 0, 1);
    expect(swapped[1].links.map((l) => l.id)).toEqual(["k2", "k1"]);
    expect(swapUnits(units, 0, 1)[0].kind).toBe("compound");
  });
});
