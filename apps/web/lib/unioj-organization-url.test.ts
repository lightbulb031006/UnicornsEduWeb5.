import { describe, expect, it } from "vitest";
import {
  cleanUniojOrganizationUrls,
  parseUniojOrganizationId,
  validateUniojOrganizationUrls,
} from "./unioj-organization-url";

const HSG = "https://oj.uniedu.vn/organization/18-prehsg";
const VOI = "https://oj.uniedu.vn/organization/17-prevoi";

describe("unioj-organization-url (Combo PRE nhiều lớp OJ)", () => {
  it("parseUniojOrganizationId đọc id, link sai → null", () => {
    expect(parseUniojOrganizationId(`${VOI}/topics/`)).toBe(17);
    expect(parseUniojOrganizationId("https://oj.uniedu.vn/problems")).toBeNull();
  });

  it("cleanUniojOrganizationUrls trim + bỏ dòng trống, giữ thứ tự", () => {
    expect(cleanUniojOrganizationUrls([` ${HSG} `, "", "  ", VOI])).toEqual([HSG, VOI]);
  });

  it("validateUniojOrganizationUrls báo sai dạng và trùng lớp OJ theo dòng", () => {
    expect(
      validateUniojOrganizationUrls([HSG, "", VOI, "oj.uniedu.vn/abc", `${HSG}-cu`]),
    ).toEqual([
      null,
      null,
      null,
      "Sai dạng https://oj.uniedu.vn/organization/<số>-<tên>.",
      "Trùng lớp OJ ở dòng 1.",
    ]);
  });
});
