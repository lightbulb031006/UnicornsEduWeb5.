import { describe, expect, it } from "vitest";
import { appendLeftClassAttendance } from "./session-attendance-roster";

describe("appendLeftClassAttendance", () => {
  it("keeps attendance of students who left the class after the session", () => {
    const roster = [
      { studentId: "thai", status: "present" },
      { studentId: "minh", status: "present" },
    ];
    const sessionAttendance = [
      { studentId: "minh", status: "present" },
      { studentId: "nhat", status: "absent" },
      { studentId: "thai", status: "present" },
      { studentId: "quan", status: "present" },
    ];

    expect(appendLeftClassAttendance(roster, sessionAttendance)).toEqual([
      { studentId: "thai", status: "present" },
      { studentId: "minh", status: "present" },
      { studentId: "nhat", status: "absent", leftClass: true },
      { studentId: "quan", status: "present", leftClass: true },
    ]);
  });

  it("returns roster unchanged when every attendee is still in class", () => {
    const roster = [{ studentId: "a" }, { studentId: "b" }];

    expect(appendLeftClassAttendance(roster, [{ studentId: "a" }])).toEqual(
      roster,
    );
  });
});
