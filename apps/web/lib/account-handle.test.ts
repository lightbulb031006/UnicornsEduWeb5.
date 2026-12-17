import { describe, expect, it } from "vitest";
import { suggestStudentAccountHandle, validateAccountHandle } from "./account-handle";

describe("validateAccountHandle (16/11)", () => {
  it("trim, giữ hoa thường", () => {
    expect(validateAccountHandle("  NguyenVanA.2010 ")).toEqual({
      ok: true,
      value: "NguyenVanA.2010",
    });
  });

  it("biên 3 và 50 ký tự hợp lệ", () => {
    expect(validateAccountHandle("abc").ok).toBe(true);
    expect(validateAccountHandle("a".repeat(50)).ok).toBe(true);
  });

  it.each(["", "  ", "ab", "a".repeat(51)])("sai độ dài (%j)", (raw) => {
    expect(validateAccountHandle(raw)).toEqual({
      ok: false,
      message: "Tên đăng nhập phải dài 3–50 ký tự.",
    });
  });

  it.each(["nguyen van a", "a\tb12", "hs@unicorns.edu.vn", "@hs01"])(
    "chặn khoảng trắng / @ (%j)",
    (raw) => {
      expect(validateAccountHandle(raw)).toEqual({
        ok: false,
        message: "Tên đăng nhập không được chứa khoảng trắng hoặc ký tự @.",
      });
    },
  );
});

describe("suggestStudentAccountHandle (14/12)", () => {
  const base = { lastName: "Vũ Minh", firstName: "Phương", province: "Vũng Tàu", birthYear: "2006" };

  it("Tên + viết tắt họ/đệm + viết tắt tỉnh + năm sinh", () => {
    expect(suggestStudentAccountHandle(base)).toBe("PhuongVMVT2006");
  });

  it("tách Họ/Tên kiểu nào cũng ra cùng kết quả", () => {
    expect(
      suggestStudentAccountHandle({ ...base, lastName: "Vũ", firstName: "Minh Phương" }),
    ).toBe("PhuongVMVT2006");
  });

  it("bỏ dấu cả đ/Đ, chuẩn hoa thường, gộp khoảng trắng", () => {
    expect(
      suggestStudentAccountHandle({
        lastName: "  đặng  thị ",
        firstName: "ĐÀO",
        province: "Hồ Chí Minh",
        birthYear: " 2008 ",
      }),
    ).toBe("DaoDTHCM2008");
  });

  it("thiếu tên / tỉnh / năm sinh 4 số → rỗng", () => {
    expect(suggestStudentAccountHandle({ ...base, lastName: "", firstName: "" })).toBe("");
    expect(suggestStudentAccountHandle({ ...base, province: " " })).toBe("");
    expect(suggestStudentAccountHandle({ ...base, birthYear: "06" })).toBe("");
  });

  it("kết quả qua được luật tên đăng nhập", () => {
    expect(validateAccountHandle(suggestStudentAccountHandle(base)).ok).toBe(true);
  });
});
