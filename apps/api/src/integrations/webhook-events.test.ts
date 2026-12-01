import { describe, expect, it, vi } from "vitest";
import { createSeed } from "../../../../packages/shared/src/seed";
import type { DemoState, Lesson } from "../../../../packages/shared/src/model";
import { applyClassInEvent } from "./webhook-events";

let currentState: DemoState;

vi.mock("../store", () => ({
  readState: async () => currentState,
  writeState: async (_tx: unknown, next: DemoState) => {
    currentState = next;
  },
}));

function makeLessonAndTx(lessonPatch: Partial<Lesson> = {}) {
  currentState = createSeed();
  const base = currentState.lessons[0];
  const lesson: Lesson = {
    ...base,
    id: "wh-lesson-1",
    date: "2026-11-02",
    time: "19:00",
    duration: 25,
    plannedUnits: 1,
    confirmedUnits: undefined,
    deducted: false,
    status: "未开始",
    attendance: "正常",
    ...lessonPatch,
  };
  currentState.lessons = [lesson];
  const tx = {
    classInLesson: {
      findFirst: async () => ({
        lessonId: lesson.id,
        courseId: "100",
        classId: "200",
        teacherUid: "t-uid",
        studentUid: "s-uid",
      }),
    },
  } as never;
  const start = Math.floor(Date.parse("2026-11-02T19:00:00+08:00") / 1000);
  const end = start + 25 * 60;
  return { tx, start, end };
}

describe("ClassIn Attendance webhook D02/D03/D04 rules", () => {
  it("D04: <=5 秒不计迟到早退，6 秒向上取整 1 分钟，分开 10 分钟判定缺席", async () => {
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start + 5, LastOutTime: end - 5, AttendanceTime: 1490 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["正常"]);
      expect(updated.classInTeacherExceptionMinutes).toBe(0);
    }
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start + 360, LastOutTime: end - 360, AttendanceTime: 780 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["迟到", "早退"]);
      expect(updated.classInTeacherLateMinutes).toBe(6);
      expect(updated.classInTeacherEarlyMinutes).toBe(6);
      expect(updated.classInTeacherExceptionMinutes).toBe(12);
    }
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start + 601, LastOutTime: end, AttendanceTime: 899 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
        ],
      });
      expect(currentState.lessons[0].teacherAttendance).toEqual(["缺席"]);
      expect(currentState.lessons[0].attendance).toBe("老师缺席");
    }
  });

  it("D02 & D03: 学员缺席时老师准时进且待满10分钟豁免早退；学员迟到>10m有交集完课，无交集判学员缺席；双缺席老师优先", async () => {
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [{ Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: start + 600, AttendanceTime: 600 }],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["正常"]);
      expect(updated.studentAttendance).toEqual(["缺席"]);
      expect(updated.classInTeacherExceptionMinutes).toBe(0);
    }
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start + 700, LastOutTime: end, AttendanceTime: 800 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.studentAttendance).toEqual(["迟到"]);
      expect(updated.classInStudentAbsentByRule).toBeUndefined();
    }
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: start + 620, AttendanceTime: 620 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start + 700, LastOutTime: end, AttendanceTime: 800 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["正常"]);
      expect(updated.studentAttendance).toEqual(["缺席"]);
      expect(updated.classInStudentAbsentByRule).toBe(true);
    }
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: 0, LastOutTime: 0, AttendanceTime: 0 },
          { Uid: "s-uid", Identity: 1, FirstInTime: 0, LastOutTime: 0, AttendanceTime: 0 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.attendance).toBe("老师缺席");
      expect(updated.deducted).toBe(false);
    }
  });
});
