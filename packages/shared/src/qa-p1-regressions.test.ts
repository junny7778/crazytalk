import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { isRegularTime } from "./availability";
import {
  estimateTeacherLeaveImpact,
  halfMonthStatement,
} from "./halfMonthPayroll";
import { validateTeacherTimingMinutes } from "./lessonOutcome";
import { pruneSlotLocksAfterAvailabilityChange } from "./teacherSlotLocks";
import { DEMO_TODAY } from "./model";
import { migratePackageBalances } from "./packageBalances";

describe("QA-08: ops_lead 归属学员保存兼容", () => {
  it("学员负责教务为 ops_lead 时可正常保存档案", () => {
    const state = createSeed();
    const lead = state.accounts.find((a) => a.roleId === "ops_lead" && a.enabled)!;
    const stu = state.students.find((s) => s.ownerAccountId === "u2") ?? state.students[0]!;
    const after = transition(state, {
      type: "student.edit",
      id: stu.id,
      patch: {
        ownerAccountId: lead.id,
        owner: lead.name,
      },
    }).data;
    expect(after.students.find((s) => s.id === stu.id)?.ownerAccountId).toBe(
      lead.id,
    );
  });
});

describe("QA-09: 迟到/早退边界统一校验与计薪一致性", () => {
  it("无秒数时人工录入 completed_teacher_early + 5 分钟被前后端一致拦截", () => {
    expect(validateTeacherTimingMinutes("completed_teacher_early", 5)).toMatch(
      /课中异常 - 老师早退/,
    );
    const state = createSeed();
    const l = state.lessons.find((item) => item.status === "待确认")!;
    delete l.classInTeacherEarlySeconds;
    expect(() =>
      transition(state, {
        type: "lesson.resolve",
        ids: [l.id],
        decision: "扣课",
        outcomeCode: "completed_teacher_early",
        minutes: 5,
        reason: "人工误录5分钟",
      }),
    ).toThrow(/课中异常 - 老师早退/);
  });

  it("ClassIn 590s 迟到（ceil=10）与 290s 早退（ceil=5）人工确认后仍按完课扣上限计薪，不重判缺席/严重早退", () => {
    const state = createSeed();
    migratePackageBalances(state);
    const teacher = state.teachers.find((t) => t.payMode !== "OP")!;
    teacher.payMode = "NP";
    teacher.payModeHistory = undefined;
    teacher.rate = 100;
    const student = state.students.find((s) => s.status === "在读")!;
    const order = state.orders!.find((o) => o.studentIds.includes(student.id))!;
    order.balance = 20;

    const base = state.lessons[0]!;
    const lateLesson = {
      ...base,
      id: "qa09-late-590",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-05",
      time: "19:00",
      duration: 25,
      plannedUnits: 1,
      status: "待确认" as const,
      attendance: "正常" as const,
      deducted: false,
      orderId: order.id,
      sync: "已同步" as const,
      classInAttendanceReceived: true,
      teacherAttendance: ["迟到" as const],
      studentAttendance: ["正常" as const],
      classInTeacherLateSeconds: 590,
      classInTeacherLateMinutes: 10,
      classInTeacherExceptionMinutes: 10,
      outcome: undefined,
      incident: undefined,
      cancellation: undefined,
    };
    const earlyLesson = {
      ...base,
      id: "qa09-early-290",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-06",
      time: "19:00",
      duration: 25,
      plannedUnits: 1,
      status: "待确认" as const,
      attendance: "正常" as const,
      deducted: false,
      orderId: order.id,
      sync: "已同步" as const,
      classInAttendanceReceived: true,
      teacherAttendance: ["早退" as const],
      studentAttendance: ["正常" as const],
      classInTeacherEarlySeconds: 290,
      classInTeacherEarlyMinutes: 5,
      classInTeacherExceptionMinutes: 5,
      outcome: undefined,
      incident: undefined,
      cancellation: undefined,
    };
    state.lessons = [lateLesson, earlyLesson];
    state.reports = [
      {
        id: "rep-qa09-1",
        lessonId: lateLesson.id,
        studentId: student.id,
        teacherId: teacher.id,
        date: lateLesson.date,
        material: "G1",
        from: "P1",
        to: "P2",
        rating: 5,
        comment: "ok",
        suggestedLevel: "L1",
        screenshot: "data:image/png;base64,iVBORw0KGgo=",
      },
      {
        id: "rep-qa09-2",
        lessonId: earlyLesson.id,
        studentId: student.id,
        teacherId: teacher.id,
        date: earlyLesson.date,
        material: "G1",
        from: "P2",
        to: "P3",
        rating: 5,
        comment: "ok",
        suggestedLevel: "L1",
        screenshot: "data:image/png;base64,iVBORw0KGgo=",
      },
    ];
    state.halfMonthPayroll = [];
    state.actions = [];

    let after = transition(state, {
      type: "lesson.resolve",
      ids: [lateLesson.id],
      decision: "扣课",
      outcomeCode: "completed_teacher_late",
      minutes: 10,
      reason: "确认590秒迟到",
    }).data;
    after = transition(after, {
      type: "lesson.resolve",
      ids: [earlyLesson.id],
      decision: "扣课",
      outcomeCode: "completed_teacher_early",
      minutes: 5,
      reason: "确认290秒早退",
    }).data;

    const stmt = halfMonthStatement(after, teacher, "2026-10-1");
    const lateBase = stmt.rows.find(
      (r) => r.source === lateLesson.id && r.category === "底薪",
    );
    const lateFine = stmt.rows.find(
      (r) => r.source === lateLesson.id && r.category === "扣款",
    );
    expect(lateBase?.teacher).toBeGreaterThan(0);
    expect(lateFine?.teacher).toBe(-18);

    const earlyBase = stmt.rows.find(
      (r) => r.source === earlyLesson.id && r.category === "底薪",
    );
    const earlyFine = stmt.rows.find(
      (r) => r.source === earlyLesson.id && r.category === "扣款",
    );
    expect(earlyBase?.teacher).toBeGreaterThan(0);
    expect(earlyFine?.teacher).toBe(-10);
  });

  it("ClassIn 误报早退 310s 时允许人工纠偏为 completed_teacher_early + 2 分钟并按 2 分钟扣 ₱4", () => {
    const state = createSeed();
    migratePackageBalances(state);
    const teacher = state.teachers.find((t) => t.payMode !== "OP")!;
    teacher.payMode = "NP";
    teacher.payModeHistory = undefined;
    teacher.rate = 100;
    const student = state.students.find((s) => s.status === "在读")!;
    const order = state.orders!.find((o) => o.studentIds.includes(student.id))!;
    order.balance = 20;

    const lesson = {
      ...state.lessons[0]!,
      id: "qa09-early-310",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-07",
      time: "19:00",
      duration: 25,
      plannedUnits: 1,
      status: "待确认" as const,
      attendance: "正常" as const,
      deducted: false,
      orderId: order.id,
      sync: "已同步" as const,
      classInAttendanceReceived: true,
      teacherAttendance: ["早退" as const],
      studentAttendance: ["正常" as const],
      classInTeacherEarlySeconds: 310,
      classInTeacherEarlyMinutes: 6,
      outcome: undefined,
      incident: undefined,
      cancellation: undefined,
    };
    state.lessons = [lesson];
    state.reports = [
      {
        id: "rep-qa09-3",
        lessonId: lesson.id,
        studentId: student.id,
        teacherId: teacher.id,
        date: lesson.date,
        material: "G1",
        from: "P1",
        to: "P2",
        rating: 5,
        comment: "ok",
        suggestedLevel: "L1",
        screenshot: "data:image/png;base64,iVBORw0KGgo=",
      },
    ];
    state.halfMonthPayroll = [];
    state.actions = [];

    const after = transition(state, {
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      outcomeCode: "completed_teacher_early",
      minutes: 2,
      reason: "核实因断线误报，实际早退2分钟",
    }).data;

    const stmt = halfMonthStatement(after, teacher, "2026-10-1");
    expect(
      stmt.rows.find((r) => r.source === lesson.id && r.category === "底薪")
        ?.teacher,
    ).toBeGreaterThan(0);
    expect(
      stmt.rows.find((r) => r.source === lesson.id && r.category === "扣款")
        ?.teacher,
    ).toBe(-4);
  });
});

describe("QA-16: 跨月按课节请假与 T00:00 提前销假不误扣无关周期 PAB", () => {
  it("跨多半月按课节请假仅影响有课节的半月周期，不误扣中间期 PAB 且不误锁取消", () => {
    const state = createSeed();
    const teacher = state.teachers.find((t) => t.payMode !== "OP")!;
    const student = state.students[0]!;
    const base = state.lessons[0]!;

    // 构造 2026-10-2 达标完课（35节 × 2 课时 = 70 课时达标），以及 10/05、11/20 两节按课节请假课
    const completedOct2 = Array.from({ length: 35 }, (_, i) => ({
      ...base,
      id: `qa16-done-${i}`,
      studentId: student.id,
      teacherId: teacher.id,
      date: `2026-10-${String(16 + (i % 15)).padStart(2, "0")}`,
      time: `${String(10 + Math.floor(i / 15)).padStart(2, "0")}:00`,
      duration: 50,
      plannedUnits: 2,
      confirmedUnits: 2,
      status: "已完成" as const,
      attendance: "正常" as const,
      teacherAttendance: ["正常" as const],
      studentAttendance: ["正常" as const],
      classInAttendanceReceived: true,
      deducted: true,
      sync: "已同步" as const,
      outcome: {
        code: "completed" as const,
        source: "system" as const,
        updatedAt: "2026-10-25T00:00:00Z",
        updatedBy: "系统",
      },
      incident: undefined,
      cancellation: undefined,
    }));
    const leaveL1 = {
      ...base,
      id: "qa16-leave-oct5",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-05",
      time: "19:00",
      duration: 25,
      status: "未开始" as const,
      attendance: "正常" as const,
      leaveFlag: true,
      deducted: false,
      outcome: undefined,
      cancellation: undefined,
    };
    const leaveL2 = {
      ...base,
      id: "qa16-leave-nov20",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2027-03-20",
      time: "19:00",
      duration: 25,
      status: "未开始" as const,
      attendance: "正常" as const,
      leaveFlag: true,
      deducted: false,
      outcome: undefined,
      cancellation: undefined,
    };
    state.lessons = [...completedOct2, leaveL1, leaveL2];
    state.halfMonthPayroll = [];
    state.actions = [];
    state.feedback = [];
    state.leaves = [
      {
        id: "qa16-lv-lessons",
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: [leaveL1.id, leaveL2.id],
        start: "2026-10-05T19:00",
        end: "2027-03-20T19:25",
        reason: "跨月按课节请假",
        status: "已通过",
      },
    ];

    // 1. 中间期 2026-10-2 应正常获得全勤奖 ₱500
    const stmtOct2 = halfMonthStatement(
      state,
      teacher,
      "2026-10-2",
      Date.parse("2026-11-02T12:00:00+08:00"),
    );
    expect(
      stmtOct2.rows.find((r) => r.key === "attendance-award")?.teacher,
    ).toBe(500);

    // 2. estimateTeacherLeaveImpact 仅列出实际有课的半月周期
    const previewState = structuredClone(state);
    previewState.lessons.forEach((l) => {
      if (l.id === leaveL1.id || l.id === leaveL2.id) l.leaveFlag = false;
    });
    const impact = estimateTeacherLeaveImpact(
      previewState,
      teacher,
      { mode: "lessons", lessonIds: [leaveL1.id, leaveL2.id] },
      Date.parse("2026-10-01T00:00:00+08:00"),
    );
    expect(impact.affectedPeriods).toEqual(["2026-10-1", "2027-03-2"]);

    // 3. 当中间期 2026-10-2 工资单已确认时，取消 2027-03-20 课节不应被中间期锁账拦截
    state.halfMonthPayroll = [
      {
        teacherId: teacher.id,
        period: "2026-10-2",
        status: "已确认",
        adjustments: [],
      },
    ];
    const afterCancel = transition(state, {
      type: "leave.cancel",
      id: "qa16-lv-lessons",
      cancelAt: "2027-03-01T00:00",
      reason: "恢复3月20日上课",
    }).data;
    expect(
      afterCancel.leaves.find((lv) => lv.id === "qa16-lv-lessons")?.lessonIds,
    ).toEqual([leaveL1.id]);
  });

  it("提前销假结束于 2026-10-16T00:00（半开区间 0 分钟落入下半月）不误扣下半月 PAB", () => {
    const state = createSeed();
    const teacher = state.teachers.find((t) => t.payMode !== "OP")!;
    const student = state.students[0]!;
    const base = state.lessons[0]!;
    state.lessons = Array.from({ length: 35 }, (_, i) => ({
      ...base,
      id: `qa16-t00-${i}`,
      studentId: student.id,
      teacherId: teacher.id,
      date: `2026-10-${String(16 + (i % 15)).padStart(2, "0")}`,
      time: `${String(10 + Math.floor(i / 15)).padStart(2, "0")}:00`,
      duration: 50,
      plannedUnits: 2,
      confirmedUnits: 2,
      status: "已完成" as const,
      attendance: "正常" as const,
      teacherAttendance: ["正常" as const],
      studentAttendance: ["正常" as const],
      classInAttendanceReceived: true,
      deducted: true,
      sync: "已同步" as const,
      outcome: {
        code: "completed" as const,
        source: "system" as const,
        updatedAt: "2026-10-25T00:00:00Z",
        updatedBy: "系统",
      },
      incident: undefined,
      cancellation: undefined,
    }));
    state.halfMonthPayroll = [];
    state.actions = [];
    state.feedback = [];
    state.leaves = [
      {
        id: "qa16-lv-midnight",
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-10-14T09:00",
        end: "2026-10-16T00:00",
        reason: "提前销假至16日零点",
        status: "已通过",
      },
    ];
    const stmtOct2 = halfMonthStatement(
      state,
      teacher,
      "2026-10-2",
      Date.parse("2026-11-02T12:00:00+08:00"),
    );
    expect(
      stmtOct2.rows.find((r) => r.key === "attendance-award")?.teacher,
    ).toBe(500);
  });
});

describe("QA-17 & QA-18: 23:59 结束边界与 pendingSchedule 锁课保留", () => {
  it("QA-17: 开放至 23:59 时，23:30 30分钟锁课与 22:00 120分钟排课均合法且保存课表不误删", () => {
    const state = createSeed();
    const teacher = structuredClone(state.teachers[0]!);
    const targetDate = "2026-11-02"; // Monday (day 1)
    teacher.availability = [{ day: 1, start: "18:00", end: "23:59" }];
    teacher.availabilityFrom = "2026-10-01";
    teacher.pendingSchedule = undefined;
    teacher.payScheduleHistory = undefined;

    expect(isRegularTime(teacher, targetDate, "23:30", 30)).toBe(true);
    expect(isRegularTime(teacher, targetDate, "22:00", 120)).toBe(true);

    const existingLocks = [
      {
        id: "lock-2330",
        teacherId: teacher.id,
        kind: "series" as const,
        day: 1,
        time: "23:30",
        effectiveFrom: "2026-10-01",
        status: "locked" as const,
        lockedBy: "Admin",
        lockedByAccountId: "u1",
        lockNote: "",
        assignNote: "",
        lockedAt: `${DEMO_TODAY}T00:00:00Z`,
        updatedAt: `${DEMO_TODAY}T00:00:00Z`,
      },
    ];
    const pruned = pruneSlotLocksAfterAvailabilityChange(
      existingLocks,
      teacher,
      DEMO_TODAY,
    );
    expect(pruned.prunedSlots).toEqual([]);
    expect(pruned.locks.some((l) => l.time === "23:30")).toBe(true);
  });

  it("QA-18: 临时关闭当前课表时段但 pendingSchedule 重新开放时，保留未来生效后的锁课系列", () => {
    const state = createSeed();
    const teacher = structuredClone(state.teachers[0]!);
    teacher.availability = []; // 当前临时关闭周一 19:00
    teacher.availabilityFrom = "2026-10-01";
    teacher.payScheduleHistory = undefined;
    teacher.pendingSchedule = {
      effectiveDate: "2026-11-16",
      slots: [{ day: 1, start: "18:00", end: "21:00" }],
    };

    const existingLocks = [
      {
        id: "lock-mon-1900",
        teacherId: teacher.id,
        kind: "series" as const,
        day: 1,
        time: "19:00",
        effectiveFrom: "2026-10-01",
        status: "locked" as const,
        lockedBy: "Admin",
        lockedByAccountId: "u1",
        lockNote: "",
        assignNote: "",
        lockedAt: `${DEMO_TODAY}T00:00:00Z`,
        updatedAt: `${DEMO_TODAY}T00:00:00Z`,
      },
    ];
    const pruned = pruneSlotLocksAfterAvailabilityChange(
      existingLocks,
      teacher,
      "2026-10-28",
    );
    // 历史段截断到 2026-10-28，同时保留自 2026-11-16 起生效的未来锁课段
    expect(
      pruned.locks.some(
        (l) => l.effectiveFrom === "2026-10-01" && l.effectiveUntil === "2026-10-28",
      ),
    ).toBe(true);
    expect(
      pruned.locks.some(
        (l) => l.effectiveFrom === "2026-11-16" && !l.effectiveUntil,
      ),
    ).toBe(true);
  });
});
