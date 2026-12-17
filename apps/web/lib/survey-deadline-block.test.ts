import { describe, expect, it } from "vitest";
import type { TeacherSurveyWarning } from "@/dtos/survey.dto";
import {
  getSurveyBlockedClassIds,
  getLessonTaskBlockedIds,
  isOnBlockedLessonTaskPage,
  isOnSurveyBlockedClassPage,
} from "./survey-deadline-block";

function warning(classId: string, blocking: boolean[]): TeacherSurveyWarning {
  return {
    classId,
    className: classId,
    pendingSurveys: blocking.map((flag, index) => ({
      surveyId: `${classId}-survey-${index}`,
      name: "Khảo sát",
      startDate: "2026-10-01",
      endDate: "2026-10-11",
      surveyEndDate: "2026-10-11",
      extensionDate: null,
      pendingExtension: null,
      latestRejection: null,
      blocking: flag,
    })),
  };
}

describe("getSurveyBlockedClassIds", () => {
  it("keeps only classes with at least one blocking survey", () => {
    const ids = getSurveyBlockedClassIds([
      warning("class-a", [false, true]),
      warning("class-b", [false]),
    ]);
    expect([...ids]).toEqual(["class-a"]);
  });
});

describe("isOnSurveyBlockedClassPage", () => {
  const blocked = new Set(["class-a"]);

  it("matches the blocked class detail page, with or without trailing slash", () => {
    expect(isOnSurveyBlockedClassPage("/staff/classes/class-a", blocked)).toBe(true);
    expect(isOnSurveyBlockedClassPage("/staff/classes/class-a/", blocked)).toBe(true);
  });

  it("does not match other classes, nested routes or missing pathname", () => {
    expect(isOnSurveyBlockedClassPage("/staff/classes/class-b", blocked)).toBe(false);
    expect(isOnSurveyBlockedClassPage("/staff/classes/class-a/edit", blocked)).toBe(false);
    expect(isOnSurveyBlockedClassPage("/staff/classes", blocked)).toBe(false);
    expect(isOnSurveyBlockedClassPage(null, blocked)).toBe(false);
  });
});

describe("lesson task report block", () => {
  const ids = getLessonTaskBlockedIds([
    { taskId: "t1", title: null, dueDate: null, reportMilestoneDate: "2026-12-01", blocking: true },
    { taskId: "t2", title: null, dueDate: null, reportMilestoneDate: "2026-12-02", blocking: false },
  ]);

  it("keeps only blocking tasks", () => {
    expect([...ids]).toEqual(["t1"]);
  });

  it("yields on the blocked task detail page only", () => {
    expect(isOnBlockedLessonTaskPage("/staff/lesson-plans/tasks/t1", ids)).toBe(true);
    expect(isOnBlockedLessonTaskPage("/staff/lesson-plans/tasks/t2", ids)).toBe(false);
    expect(isOnBlockedLessonTaskPage("/staff/lesson-plans", ids)).toBe(false);
  });
});
