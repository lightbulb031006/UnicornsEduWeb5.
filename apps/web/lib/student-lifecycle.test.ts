import { describe, expect, it } from "vitest";
import { fromStudentLifecycle, toStudentLifecycle } from "./student-lifecycle";

describe("toStudentLifecycle", () => {
  it("Nghỉ học thắng giai đoạn học", () => {
    expect(toStudentLifecycle("inactive", "trial")).toBe("inactive");
    expect(toStudentLifecycle("inactive", null)).toBe("inactive");
  });

  it("Đang học → theo giai đoạn, hồ sơ cũ thiếu giai đoạn → chính thức", () => {
    expect(toStudentLifecycle("active", "test")).toBe("test");
    expect(toStudentLifecycle("active", "trial")).toBe("trial");
    expect(toStudentLifecycle("active", undefined)).toBe("official");
    expect(toStudentLifecycle(undefined, undefined)).toBe("official");
  });
});

describe("fromStudentLifecycle", () => {
  it("Chọn giai đoạn → active + giai đoạn đó", () => {
    expect(fromStudentLifecycle("trial", "official")).toEqual({
      status: "active",
      learningStage: "trial",
    });
  });

  it("Chọn Nghỉ học → inactive, giữ giai đoạn đã lưu", () => {
    expect(fromStudentLifecycle("inactive", "trial")).toEqual({
      status: "inactive",
      learningStage: "trial",
    });
    expect(fromStudentLifecycle("inactive", null)).toEqual({
      status: "inactive",
      learningStage: "official",
    });
  });

  it("Đi tròn không đổi gì", () => {
    for (const stage of ["test", "trial", "official"] as const) {
      expect(fromStudentLifecycle(toStudentLifecycle("active", stage), stage)).toEqual({
        status: "active",
        learningStage: stage,
      });
    }
  });
});
