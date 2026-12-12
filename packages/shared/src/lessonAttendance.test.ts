import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { isTeacherAbsent, isTeacherStudentAbsent } from "./lessonAttendance";
import type { Lesson } from "./model";

function makeLesson(overrides: Partial<Lesson>): Lesson {
  const base = createSeed().lessons[0]!;
  return {
    ...base,
    status: "已完成",
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    ...overrides,
  };
}

describe("lessonAttendance: isTeacherAbsent 与 isTeacherStudentAbsent 对称判定", () => {
  it("ClassIn 终审/核实老师缺席（status=已完成, attendance=老师缺席）准确识别为老师缺席且非学员缺席", () => {
    const lesson = makeLesson({
      id: "l93-like",
      status: "已完成",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      studentAttendance: ["正常"],
      deducted: false,
      teacherIn: "",
      teacherOut: "",
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("待确认老师缺席（status=待确认, attendance=老师缺席）同样识别为老师缺席", () => {
    const lesson = makeLesson({
      status: "待确认",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("双方缺席（teacherAttendance 与 studentAttendance 均含缺席）优先认定为老师缺席", () => {
    const lesson = makeLesson({
      status: "已完成",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      studentAttendance: ["缺席"],
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("学员缺席（含已完成和历史 status=缺席）不会误判为老师缺席", () => {
    const completedStudentAbsent = makeLesson({
      status: "已完成",
      attendance: "学员缺席",
      teacherAttendance: ["正常"],
      studentAttendance: ["缺席"],
    });
    const legacyStudentAbsent = makeLesson({
      status: "缺席",
      attendance: "学员缺席",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    expect(isTeacherAbsent(completedStudentAbsent)).toBe(false);
    expect(isTeacherStudentAbsent(completedStudentAbsent)).toBe(true);
    expect(isTeacherAbsent(legacyStudentAbsent)).toBe(false);
    expect(isTeacherStudentAbsent(legacyStudentAbsent)).toBe(true);
  });

  it("兼容历史 status=缺席 且标记老师缺席的旧记录（同时不会把裸 status=缺席 误判为老师缺席）", () => {
    const legacyTeacherAbsent = makeLesson({
      status: "缺席",
      attendance: "老师缺席",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    const legacyStudentAbsentDefault = makeLesson({
      status: "缺席",
      attendance: "正常",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    expect(isTeacherAbsent(legacyTeacherAbsent)).toBe(true);
    expect(isTeacherStudentAbsent(legacyTeacherAbsent)).toBe(false);
    expect(isTeacherAbsent(legacyStudentAbsentDefault)).toBe(false);
    expect(isTeacherStudentAbsent(legacyStudentAbsentDefault)).toBe(true);
  });

  it("已取消和未开始课程不判定为老师缺席", () => {
    expect(
      isTeacherAbsent(
        makeLesson({
          status: "已取消",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
        }),
      ),
    ).toBe(false);
    expect(
      isTeacherAbsent(
        makeLesson({
          status: "未开始",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
        }),
      ),
    ).toBe(false);
  });
});
