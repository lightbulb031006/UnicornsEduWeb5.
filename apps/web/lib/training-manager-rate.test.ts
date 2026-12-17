import { describe, expect, it } from "vitest";
import {
  TRAINING_MANAGER_RATE_REQUIRED_MESSAGE,
  resolveTrainingManagerRateForSave,
} from "./training-manager-rate";

describe("resolveTrainingManagerRateForSave", () => {
  it("có Quản lý lớp mà % trống → lỗi bắt buộc", () => {
    expect(resolveTrainingManagerRateForSave("UNISTAFF-1", "  ")).toEqual({
      ok: false,
      message: TRAINING_MANAGER_RATE_REQUIRED_MESSAGE,
    });
  });

  it.each(["0", "-1", "101", "abc", "2.555"])(
    "có Quản lý lớp, %% không hợp lệ %s → lỗi",
    (raw) => {
      expect(resolveTrainingManagerRateForSave("UNISTAFF-1", raw).ok).toBe(false);
    },
  );

  it.each([
    ["5", 5],
    ["2,5", 2.5],
    ["100", 100],
  ])("%s → %d", (raw, expected) => {
    expect(resolveTrainingManagerRateForSave("UNISTAFF-1", raw)).toEqual({
      ok: true,
      rate: expected,
    });
  });

  it("không có Quản lý lớp, % trống → null", () => {
    expect(resolveTrainingManagerRateForSave(null, "")).toEqual({
      ok: true,
      rate: null,
    });
  });
});
