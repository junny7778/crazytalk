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

  it("G13: 课中已有进教室记录且迟到超过 10 分钟时，摘要仍自动判老师缺席且不扣学员课时", async () => {
    const { tx, start, end } = makeLessonAndTx();
    const studentBefore = currentState.students[0].balance;
    await applyClassInEvent(tx, {
      Cmd: 67371107,
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      Identity: 1,
      ActionTime: start,
    });
    await applyClassInEvent(tx, {
      Cmd: 67371107,
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      Identity: 3,
      ActionTime: start + 627,
    });
    await applyClassInEvent(tx, {
      Cmd: "Attendance",
      CourseID: "100",
      ClassID: "200",
      ActionTime: end + 310,
      ClassEndTime: end,
      Data: [
        { Uid: "t-uid", Identity: 3, FirstInTime: start + 627, LastOutTime: end + 300, AttendanceTime: 1173 },
        { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end + 300, AttendanceTime: 1800 },
      ],
    });
    const updated = currentState.lessons[0];
    expect(updated.teacherAttendance).toEqual(["缺席"]);
    expect(updated.attendance).toBe("老师缺席");
    expect(updated.classInAttendanceIssue).toBeUndefined();
    expect(updated.status).toBe("已完成");
    expect(updated.deducted).toBe(false);
    expect(currentState.students[0].balance).toBe(studentBefore);
  });

  it("L2: 课中已进教室但摘要未到堂矛盾时，老师标记待核实且课程总出勤同步置为待核实", async () => {
    const { tx, start, end } = makeLessonAndTx();
    await applyClassInEvent(tx, {
      Cmd: 67371107,
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      Identity: 3,
      ActionTime: start,
    });
    await applyClassInEvent(tx, {
      Cmd: "Attendance",
      CourseID: "100",
      ClassID: "200",
      ActionTime: end + 10,
      ClassEndTime: end,
      Data: [
        { Uid: "t-uid", Identity: 3, FirstInTime: 0, LastOutTime: 0, AttendanceTime: 0 },
        { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
      ],
    });
    const updated = currentState.lessons[0];
    expect(updated.teacherAttendance).toEqual(["待核实"]);
    expect(updated.attendance).toBe("待核实");
    expect(updated.classInAttendanceIssue).toContain("已有到堂记录，与摘要缺席矛盾");
  });

  it("G2: 正常或轻微波动的 Net 回调不生成网络异常事件", async () => {
    const { tx, start } = makeLessonAndTx();
    const initialEvents = currentState.events.length;

    const r1 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 300,
      Data: { good: 591, normal: 0, poor: 0, bad: 0, notReach: 0, total: 591, loss: 0, avgDelay: 12 },
    });
    const r2 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      ActionTime: start + 600,
      Data: { good: 111, normal: 0, poor: 0, bad: 9, notReach: 0, total: 120, loss: 0, avgDelay: 14 },
    });

    expect(r1).toBeNull();
    expect(r2).toBeNull();
    expect(currentState.events.length).toBe(initialEvents);
  });

  it("G2: 真正异常的 Net 回调写入带成员与指标摘要的事件，同一成员同一课节去重", async () => {
    const { tx, start } = makeLessonAndTx();
    const initialEvents = currentState.events.length;

    const r1 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 320,
      Data: { good: 49, normal: 1, poor: 4, bad: 0, notReach: 1, total: 55, loss: 14, udpTotalPkts: 110, avgDelay: 0 },
    });
    const r2 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 420,
      Data: { good: 30, normal: 0, poor: 10, bad: 10, notReach: 2, total: 52, loss: 20, udpTotalPkts: 100, avgDelay: 350 },
    });
    const rTeacher = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      ActionTime: start + 450,
      Data: { good: 40, normal: 0, poor: 10, bad: 5, notReach: 1, total: 56, loss: 0, avgDelay: 18 },
    });

    expect(r1).toBeNull();
    expect(r2).toBeNull();
    expect(rTeacher).toBeNull();
    expect(currentState.events.length).toBe(initialEvents + 2);
    const netEvents = currentState.events.filter((e) => e.type === "网络报告待核实");
    expect(netEvents).toHaveLength(2);
    expect(netEvents.some((e) => e.content.includes("学员网络异常") && e.content.includes("断连 1 次") && e.content.includes("丢包 14"))).toBe(true);
    expect(netEvents.some((e) => e.content.includes("老师网络异常") && e.content.includes("断连 1 次"))).toBe(true);
  });
});
