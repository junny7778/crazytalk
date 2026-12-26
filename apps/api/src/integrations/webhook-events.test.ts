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
  const networkReports = new Map<string, Record<string, unknown>>();
  const classroomExits = new Map<string, Record<string, unknown>>();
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
    classInNetworkReport: {
      upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const next = networkReports.has(where.id)
          ? { ...networkReports.get(where.id)!, ...update }
          : create;
        networkReports.set(where.id, next);
        return next;
      },
      findMany: async ({ where }: { where: { lessonId: string } }) =>
        Array.from(networkReports.values()).filter((row) => row.lessonId === where.lessonId),
    },
    classInClassroomExit: {
      upsert: async ({ where, create, update }: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const next = classroomExits.has(where.id)
          ? { ...classroomExits.get(where.id)!, ...update }
          : create;
        classroomExits.set(where.id, next);
        return next;
      },
      findMany: async ({ where }: { where: { lessonId: string } }) =>
        Array.from(classroomExits.values()).filter((row) => row.lessonId === where.lessonId),
    },
  } as never;
  const start = Math.floor(Date.parse("2026-11-02T19:00:00+08:00") / 1000);
  const end = start + 25 * 60;
  return { tx, start, end, networkReports, classroomExits };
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
      // V3：老师早退 6 分钟（>=5 分钟）直接归入「课中异常-老师早退」，优先于 <10 分钟迟到，保留原始迟到/早退分钟字段
      expect(updated.teacherAttendance).toEqual(["早退"]);
      expect(updated.classInTeacherLateMinutes).toBe(6);
      expect(updated.classInTeacherEarlyMinutes).toBe(6);
      expect(updated.classInTeacherExceptionMinutes).toBe(6);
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
      const balBefore = currentState.students[0].balance;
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
      expect(updated.status).toBe("已完成");
      expect(updated.deducted).toBe(true);
      expect(updated.outcome).toMatchObject({
        code: "in_student_absent",
        source: "system",
      });
      expect(currentState.students[0].balance).toBe(balBefore - 1);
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
      const balBefore = currentState.students[0].balance;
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
      expect(updated.teacherAttendance).toEqual(["缺席"]);
      expect(updated.studentAttendance).toEqual(["缺席"]);
      expect(updated.status).toBe("已完成");
      expect(updated.deducted).toBe(true);
      expect(updated.outcome).toMatchObject({
        code: "in_both_absent",
        source: "system",
      });
      expect(updated.outcome?.compensatedUnits).toBeUndefined();
      expect(currentState.students[0].balance).toBe(balBefore - 1);
    }
    // 余额不足时双缺席不抛错回滚回调，优雅保留待确认等待处理
    {
      const { tx, start, end } = makeLessonAndTx();
      currentState.students[0].balance = 0;
      if (currentState.orders) {
        for (const o of currentState.orders) {
          if (o.studentIds.includes(currentState.students[0].id)) o.balance = 0;
        }
      }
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
      expect(updated.teacherAttendance).toEqual(["缺席"]);
      expect(updated.studentAttendance).toEqual(["缺席"]);
      expect(updated.status).toBe("待确认");
      expect(updated.deducted).toBe(false);
      expect(updated.autoSettlementPaused).toBe(false);
    }
  });

  it("V3考勤分段：老师早退<5分 vs ≥5分、同时迟到早退(迟到>早退)、学员早退不误判缺席、师生双缺席不补偿", async () => {
    // 1. 老师早退 6 分钟（≥5分）：系统直接判定「课中-老师早退」（不扣课，不触发老师缺席补偿），后续支持人工更正
    {
      const { tx, start, end } = makeLessonAndTx();
      const balBefore = currentState.students[0].balance;
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: end - 360, AttendanceTime: 1140 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["早退"]);
      expect(updated.classInTeacherEarlySeconds).toBe(360);
      expect(updated.classInTeacherExceptionMinutes).toBe(6);
      expect(updated.status).toBe("已完成");
      expect(updated.deducted).toBe(false);
      expect(updated.outcome).toMatchObject({
        code: "in_teacher_early",
        source: "system",
        minutes: 6,
      });
      expect(updated.incident).toBeUndefined();
      expect(currentState.students[0].balance).toBe(balBefore);
    }

    // 2. 老师迟到 3 分钟 + 轻微早退 2 分钟（<5分）：迟到 > 早退，只标记迟到且异常分钟数仅取迟到 3 分钟
    {
      const { tx, start, end } = makeLessonAndTx();
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ActionTime: end + 10,
        ClassEndTime: end,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start + 180, LastOutTime: end - 120, AttendanceTime: 1200 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["迟到"]);
      expect(updated.classInTeacherExceptionMinutes).toBe(3);
      expect(updated.classInTeacherLateSeconds).toBe(180);
      expect(updated.classInTeacherEarlySeconds).toBe(120);
    }

    // 3. 学员早退 12 分钟（正常进教室后提前离堂未再进）：仅记早退，不误判为学员缺席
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
          { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end - 720, AttendanceTime: 780 },
        ],
      });
      const updated = currentState.lessons[0];
      expect(updated.teacherAttendance).toEqual(["正常"]);
      expect(updated.studentAttendance).toEqual(["早退"]);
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
    expect(updated.outcome).toMatchObject({
      code: "in_teacher_absent",
      compensatedUnits: 1,
    });
    // 老师缺席返还本节并自动等量补偿 +1 课时
    expect(currentState.students[0].balance).toBe(studentBefore + 1);
  });

  it("人工定性 outcome.source=manual 后，延迟到达的 ClassIn 考勤摘要不会覆盖人工结论或重复发放补偿", async () => {
    const { tx, start, end } = makeLessonAndTx({
      status: "已完成",
      attendance: "正常",
      deducted: false,
      outcome: {
        code: "post_error_student_notified",
        source: "manual",
        note: "操作失误-学员已通知",
      },
    });
    const balanceBefore = currentState.students[0].balance;
    await applyClassInEvent(tx, {
      Cmd: "Attendance",
      CourseID: "100",
      ClassID: "200",
      ActionTime: end + 300,
      ClassEndTime: end,
      Data: [
        { Uid: "t-uid", Identity: 3, FirstInTime: 0, LastOutTime: 0, AttendanceTime: 0 },
        { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: end, AttendanceTime: 1500 },
      ],
    });
    const after = currentState.lessons[0];
    expect(after.outcome?.code).toBe("post_error_student_notified");
    expect(after.outcome?.compensatedUnits).toBeUndefined();
    expect(currentState.students[0].balance).toBe(balanceBefore);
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

  it("G2: 仅 good/normal/bad 或单成员糟糕/掉线不足 3 次时标正常，不生成网络异常事件", async () => {
    const { tx, start, networkReports } = makeLessonAndTx();
    const initialEvents = currentState.events.length;

    const r1 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 300,
      Data: { good: 591, normal: 0, poor: 0, bad: 0, notReach: 0, total: 591, loss: 0, avgDelay: "12" },
    }, "net-1");
    const r2 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      ActionTime: start + 600,
      Data: { good: 111, normal: 0, poor: 0, bad: 9, notReach: 0, total: 120, loss: 0, avgDelay: 14 },
    }, "net-2");
    const r3 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 900,
      Data: { good: 49, normal: 1, poor: 4, bad: 0, notReach: 1, total: 55, loss: 14, udpTotalPkts: 110, avgDelay: 0 },
    }, "net-3");
    const r4 = await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      ActionTime: start + 1200,
      Data: { good: 40, normal: 0, poor: 2, bad: 0, notReach: 0, total: 42, loss: 1, udpTotalPkts: 80, avgDelay: "68.5" },
    }, "net-4");

    expect([r1, r2, r3, r4]).toEqual([null, null, null, null]);
    expect(networkReports.size).toBe(4);
    expect(currentState.lessons[0].classInNetworkSummary?.status).toBe("正常");
    expect(currentState.lessons[0].classInNetworkSummary?.studentIssueCount).toBe(2);
    expect(currentState.lessons[0].classInNetworkSummary?.teacherIssueCount).toBe(0);
    expect(currentState.events.length).toBe(initialEvents);
  });

  it("G2: 同一成员 >= 3 次糟糕/掉线上报标网络异常，并支持 67371111 退出原因与 Device 记录", async () => {
    const { tx, start, classroomExits } = makeLessonAndTx();
    const initialEvents = currentState.events.length;

    await applyClassInEvent(tx, {
      Cmd: 67371107,
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      Identity: 3,
      Device: 9,
      ActionTime: start,
    }, "in-t");

    await applyClassInEvent(tx, {
      Cmd: 67371111,
      CourseID: "100",
      ClassID: "200",
      UID: "s-uid",
      Identity: 1,
      ClientID: 0,
      Reason: 56,
      ActionTime: start + 420,
    }, "exit-s");

    for (const [idx, patch] of [
      { poor: 4, notReach: 0 },
      { poor: 0, notReach: 2 },
      { poor: 3, notReach: 1 },
    ].entries()) {
      await applyClassInEvent(tx, {
        Cmd: "Net",
        CourseID: "100",
        ClassID: "200",
        UID: "s-uid",
        ActionTime: start + (idx + 1) * 300,
        Data: { good: 40, normal: 0, bad: 0, total: 50, avgDelay: "79", avgVariance: "2.126", ...patch },
      }, `net-s-${idx}`);
    }

    // 老师端仅 bad>0（不是 poor/notReach）不计糟糕
    await applyClassInEvent(tx, {
      Cmd: "Net",
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      ActionTime: start + 300,
      Data: { good: 100, normal: 0, bad: 20, poor: 0, notReach: 0, total: 120, avgDelay: 18 },
    }, "net-t-1");

    const updated = currentState.lessons[0];
    expect(updated.classInTeacherDevice).toBe(9);
    expect(classroomExits.size).toBe(1);
    expect(updated.classInNetworkSummary?.status).toBe("网络异常");
    expect(updated.classInNetworkSummary?.studentIssueCount).toBe(3);
    expect(updated.classInNetworkSummary?.studentDisconnectCount).toBe(1);
    expect(updated.classInNetworkSummary?.teacherIssueCount).toBe(0);
    const netEvents = currentState.events.filter((e) => e.type === "网络报告待核实");
    expect(netEvents).toHaveLength(1);
    expect(netEvents[0].content).toContain("学员本节课出现 3 次糟糕/掉线网络上报");
    expect(currentState.events.length).toBe(initialEvents + 1);
    expect(updated.networkAlertAt).toBe(new Date((start + 900) * 1000).toISOString());
    expect(updated.networkAlertSides).toEqual(["学员"]);
  });

  it("课后收到 Net 上报仍更新网络明细，但不触发课中网络异常告警", async () => {
    const { tx, start, end } = makeLessonAndTx();

    for (const idx of [0, 1, 2]) {
      await applyClassInEvent(tx, {
        Cmd: "Net",
        CourseID: "100",
        ClassID: "200",
        UID: "t-uid",
        ActionTime: end + (idx + 1) * 60,
        Data: { good: 30, normal: 0, poor: 2, bad: 0, notReach: 1, total: 33, avgDelay: 80 },
      }, `net-after-${idx}`);
    }

    const updated = currentState.lessons[0];
    expect(updated.classInNetworkSummary?.status).toBe("网络异常");
    expect(updated.classInNetworkSummary?.teacherIssueCount).toBe(3);
    expect(updated.networkAlertAt).toBeUndefined();
    expect(updated.networkAlertSides).toBeUndefined();
  });

  it("课中 67371111 连续网络掉线 >= 2 次时即使暂无 Net 报告也触发课中网络异常告警", async () => {
    const { tx, start } = makeLessonAndTx();

    await applyClassInEvent(tx, {
      Cmd: 67371111,
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      Identity: 3,
      Reason: 56,
      ActionTime: start + 180,
    }, "exit-t-1");
    expect(currentState.lessons[0].networkAlertAt).toBeUndefined();

    await applyClassInEvent(tx, {
      Cmd: 67371111,
      CourseID: "100",
      ClassID: "200",
      UID: "t-uid",
      Identity: 3,
      Reason: 6,
      ActionTime: start + 360,
    }, "exit-t-2");

    const updated = currentState.lessons[0];
    expect(updated.networkAlertAt).toBe(new Date((start + 360) * 1000).toISOString());
    expect(updated.networkAlertSides).toEqual(["老师"]);
  });
});

describe("ClassIn Rating webhook 1-5 星课后评价与覆盖更新", () => {
  it("1–2 星写入待处理差评并关联课节，3–4 星为中评、5 星为好评且均 autoArchived=true，T2S 被过滤不误入库", async () => {
    // 1. T2S（老师评学生）被忽略返回错误提示
    {
      const { tx, end } = makeLessonAndTx();
      const beforeCount = currentState.feedback.length;
      const err = await applyClassInEvent(tx, {
        Cmd: "Rating",
        CourseID: "100",
        ClassID: "200",
        TUID: "t-uid",
        ActionTime: end + 60,
        Comments: {
          "s-uid": { T2S: { Score: 5, Comment: "Good student" } },
        },
      });
      expect(err).toBe("评价未包含本节学员对老师的评分");
      expect(currentState.feedback.length).toBe(beforeCount);
    }

    // 2. 1 星 & 2 星 -> 差评 + 待处理 + entrySource="classin" + autoArchived falsy
    for (const [score, grade] of [[1, "一星"], [2, "二星"]] as const) {
      const { tx, end } = makeLessonAndTx();
      currentState.feedback = [];
      const err = await applyClassInEvent(tx, {
        Cmd: "Rating",
        CourseID: "100",
        ClassID: "200",
        TUID: "t-uid",
        ActionTime: end + 60,
        Comments: {
          "s-uid": { S2T: { Score: score, Comment: "  老师语速偏快  " } },
        },
      });
      expect(err).toBeNull();
      expect(currentState.feedback).toHaveLength(1);
      expect(currentState.feedback[0]).toMatchObject({
        lessonId: "wh-lesson-1",
        rating: "差评",
        grade,
        entrySource: "classin",
        status: "待处理",
        classInScore: score,
        classInComment: "老师语速偏快",
        content: "老师语速偏快",
        date: "2026-11-02",
      });
      expect(currentState.feedback[0].autoArchived).toBeFalsy();
    }

    // 3. 3/4 星 -> 中评，5 星 -> 好评，且均已完成 + autoArchived=true，Comment 为 null/空时回退默认文案
    for (const [score, grade, expectedRating] of [
      [3, "三星", "中评"],
      [4, "四星", "中评"],
      [5, "五星", "好评"],
    ] as const) {
      const { tx, end } = makeLessonAndTx();
      currentState.feedback = [];
      const err = await applyClassInEvent(tx, {
        Cmd: "Rating",
        CourseID: "100",
        ClassID: "200",
        TUID: "t-uid",
        ActionTime: end + 90,
        Comments: {
          "s-uid": { S2T: { Score: score, Comment: score === 4 ? null : "" } },
        },
      });
      expect(err).toBeNull();
      expect(currentState.feedback).toHaveLength(1);
      expect(currentState.feedback[0]).toMatchObject({
        lessonId: "wh-lesson-1",
        rating: expectedRating,
        grade,
        entrySource: "classin",
        autoArchived: true,
        status: "已完成",
        classInScore: score,
        classInComment: "",
        content: `ClassIn ${score} 星评价`,
      });
    }
  });

  it("同课节多次提交 Rating 覆盖更新同一记录：4 星改 2 星激活待办，2 星改 5 星变好评且保留处理中", async () => {
    const { tx, end } = makeLessonAndTx();
    currentState.feedback = [];

    // 4 星自动归档
    await applyClassInEvent(tx, {
      Cmd: "Rating",
      CourseID: "100",
      ClassID: "200",
      TUID: "t-uid",
      ActionTime: end + 60,
      Comments: {
        "s-uid": { S2T: { Score: 4, Comment: "还可以" } },
      },
    });
    expect(currentState.feedback).toHaveLength(1);
    const recordId = currentState.feedback[0].id;
    expect(currentState.feedback[0].autoArchived).toBe(true);
    expect(currentState.feedback[0].status).toBe("已完成");

    // 学员二次评价改为 2 星 -> 同记录激活为 待处理 差评
    await applyClassInEvent(tx, {
      Cmd: "Rating",
      CourseID: "100",
      ClassID: "200",
      TUID: "t-uid",
      ActionTime: end + 120,
      Comments: {
        "s-uid": { S2T: { Score: 2, Comment: "后面回看觉得互动太少" } },
      },
    });
    expect(currentState.feedback).toHaveLength(1);
    expect(currentState.feedback[0]).toMatchObject({
      id: recordId,
      rating: "差评",
      grade: "二星",
      status: "待处理",
      customerProgress: "未处理",
      autoArchived: false,
      classInScore: 2,
      content: "后面回看觉得互动太少",
    });

    // 客服改为处理中后，学员再次改为 5 星 -> 不自动结单，保留处理中
    currentState.feedback[0].status = "处理中";
    await applyClassInEvent(tx, {
      Cmd: "Rating",
      CourseID: "100",
      ClassID: "200",
      TUID: "t-uid",
      ActionTime: end + 180,
      Comments: {
        "s-uid": { S2T: { Score: 5, Comment: "老师沟通后已解决" } },
      },
    });
    expect(currentState.feedback).toHaveLength(1);
    expect(currentState.feedback[0]).toMatchObject({
      id: recordId,
      grade: "五星",
      rating: "好评",
      status: "处理中",
      classInScore: 5,
      content: "老师沟通后已解决",
    });
  });

  it("QA-10: 老师 19:00 进、19:08 离（未等满 10 分钟早退），学员 19:12 进或未进均不误判学员缺席也不扣学员课时", async () => {
    // 场景 A：学员 19:12 进
    {
      const { tx } = makeLessonAndTx();
      const lesson = currentState.lessons[0]!;
      const start = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) / 1000;
      const end = start + 25 * 60;
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ClassEndTime: end,
        ActionTime: end + 30,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: start + 8 * 60, AttendanceTime: 8 * 60 },
          { Uid: "s-uid", Identity: 1, FirstInTime: start + 12 * 60, LastOutTime: end, AttendanceTime: 13 * 60 },
        ],
      });
      const updated = currentState.lessons[0]!;
      expect(updated.outcome?.code).toBe("in_teacher_early");
      expect(updated.deducted).toBe(false);
    }

    // 场景 B：学员全程未进（仅老师一人名单）
    {
      const { tx } = makeLessonAndTx();
      const lesson = currentState.lessons[0]!;
      const start = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) / 1000;
      const end = start + 25 * 60;
      await applyClassInEvent(tx, {
        Cmd: "Attendance",
        CourseID: "100",
        ClassID: "200",
        ClassEndTime: end,
        ActionTime: end + 30,
        Data: [
          { Uid: "t-uid", Identity: 3, FirstInTime: start, LastOutTime: start + 8 * 60, AttendanceTime: 8 * 60 },
        ],
      });
      const updated = currentState.lessons[0]!;
      expect(updated.outcome?.code).toBe("in_teacher_early");
      expect(updated.deducted).toBe(false);
    }
  });

  it("QA-11: 老师晚于 ClassEndTime 入室触发 67371107 后，Attendance 缺席摘要仍完成缺席通知、结课与自动补偿", async () => {
    const { tx } = makeLessonAndTx();
    const lesson = currentState.lessons[0]!;
    const start = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) / 1000;
    const end = start + 25 * 60;

    // 老师在计划下课后 60 秒才进教室
    await applyClassInEvent(tx, {
      Cmd: "67371107",
      CourseID: "100",
      ClassID: "200",
      ActionTime: end + 60,
      UID: "t-uid",
      Identity: 3,
    });
    expect(currentState.lessons[0]!.attendanceUpdates?.老师).toBeTruthy();

    // 随后 Attendance 终态摘要到达（老师晚于开课 10 分钟后才进，判老师缺席）
    await applyClassInEvent(tx, {
      Cmd: "Attendance",
      CourseID: "100",
      ClassID: "200",
      ClassEndTime: end,
      ActionTime: end + 120,
      Data: [
        { Uid: "t-uid", Identity: 3, FirstInTime: end + 60, LastOutTime: end + 100, AttendanceTime: 40 },
        { Uid: "s-uid", Identity: 1, FirstInTime: start, LastOutTime: start + 15 * 60, AttendanceTime: 15 * 60 },
      ],
    });
    const updated = currentState.lessons[0]!;
    expect(updated.status).toBe("已完成");
    expect(updated.outcome?.code).toBe("in_teacher_absent");
    expect(updated.outcome?.compensatedCreditId).toBeTruthy();
    expect(updated.absenceNotifications?.老师).toBeTruthy();
  });
});
