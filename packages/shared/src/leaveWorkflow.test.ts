import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { isAvailable, transition } from "./domain";
import { buildAdminNotifications, buildAdminTodos } from "./adminWork";
import { halfMonthStatement } from "./halfMonthPayroll";
import { defaultPayRules } from "./halfMonthPayrollSchema";
import { assertCommandAccess } from "./access";

const FULL_CAN = () => true;

function makeOpTeacherState() {
  const data = createSeed();
  data.leaves = [];
  data.tasks = [];
  data.teacherMessages = [];
  const teacher = data.teachers[0];
  teacher.payMode = "OP";
  teacher.payModeHistory = undefined;
  teacher.payRateHistory = undefined;
  teacher.rate = 200;
  teacher.availability = [
    { day: 1, start: "18:00", end: "20:00" },
    { day: 3, start: "18:00", end: "20:00" },
  ];
  teacher.availabilityFrom = "";
  const student = data.students[0];
  student.owner = "Rita";
  student.ownerAccountId = "u2";
  teacher.tmAccountId = "u4";
  data.payRuleChanges = [
    {
      at: "2026-10-01T00:00:00+08:00",
      values: { ...defaultPayRules, attendanceUnits: 1 },
    },
  ];
  return { data, teacher, student };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T10:00:00+08:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Teacher leave / specific-lesson cancel dual-track workflow", () => {
  it("Track 1 (time_range): pending isolates scheduling, lessons, CS tasks, and OP payroll; withdraw clears TM todo", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-op-l1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02", // Monday
        time: "18:00",
        duration: 25,
        plannedUnits: undefined,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        status: "未开始",
        deducted: false,
        leaveFlag: false,
      },
      {
        ...baseLesson,
        id: "lv-op-done",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-04", // Wednesday
        time: "18:00",
        duration: 25,
        plannedUnits: undefined,
        status: "已完成",
        attendance: "正常",
        deducted: true,
        confirmedUnits: 1,
        cancellation: undefined,
        incident: undefined,
        leaveFlag: false,
      },
    ];

    const pendingState = transition(data, {
      type: "leave.request",
      operator: teacher.name,
      leave: {
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-02T18:00",
        end: "2026-11-02T19:00",
        reason: "复诊请假",
      },
    }).data;

    expect(pendingState.leaves).toHaveLength(1);
    expect(pendingState.leaves[0].status).toBe("待审批");
    expect(pendingState.leaves[0].source).toBe("teacher");
    // No leaveFlag, no CS task, scheduling NOT blocked while pending
    expect(pendingState.lessons.find((l) => l.id === "lv-op-l1")?.leaveFlag).toBe(false);
    expect(pendingState.tasks).toHaveLength(0);
    expect(
      isAvailable(pendingState, teacher.id, "2026-11-02", "18:30", 25, student.id),
    ).toEqual([]);

    // OP base pay NOT deducted and full-attendance bonus NOT blocked while pending
    const pendingPayroll = halfMonthStatement(
      pendingState,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    expect(
      pendingPayroll.rows.some((r) => r.key.startsWith("reversal:leave:")),
    ).toBe(false);
    expect(
      pendingPayroll.rows.some((r) => r.key === "attendance-award"),
    ).toBe(true);

    // TM sees leave_review todo and notification
    const tmTodos = buildAdminTodos(pendingState, {
      roleId: "tm",
      accountId: "u4",
      can: FULL_CAN,
    });
    expect(tmTodos.some((t) => t.kind === "leave_review" && t.status === "待处理")).toBe(true);
    const tmNotifs = buildAdminNotifications(pendingState, {
      roleId: "tm",
      accountId: "u4",
      can: FULL_CAN,
    });
    expect(tmNotifs.some((n) => n.kind === "leave_review")).toBe(true);

    // Teacher withdraws -> status 已撤回, TM todo & notification removed
    const withdrawnState = transition(pendingState, {
      type: "leave.withdraw",
      id: pendingState.leaves[0].id,
    }).data;
    expect(withdrawnState.leaves[0].status).toBe("已撤回");
    expect(
      buildAdminTodos(withdrawnState, { roleId: "tm", accountId: "u4", can: FULL_CAN }).some(
        (t) => t.kind === "leave_review",
      ),
    ).toBe(false);
    expect(
      buildAdminNotifications(withdrawnState, { roleId: "tm", accountId: "u4", can: FULL_CAN }).some(
        (n) => n.kind === "leave_review",
      ),
    ).toBe(false);
  });

  it("Track 1 (lessons rejected): TM rejection closes TM todo, notifies teacher, leaves zero CS/lesson/payroll side effects", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-rej-1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "18:00",
        duration: 25,
        plannedUnits: undefined,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        deducted: false,
        status: "未开始",
        leaveFlag: false,
      },
      {
        ...baseLesson,
        id: "lv-rej-2",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "19:00",
        duration: 25,
        plannedUnits: undefined,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        deducted: false,
        status: "未开始",
        leaveFlag: false,
      },
    ];

    const pending = transition(data, {
      type: "leave.request",
      operator: teacher.name,
      leave: {
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: ["lv-rej-1", "lv-rej-2"],
        reason: "个人安排",
      },
    }).data;

    const rejected = transition(pending, {
      type: "leave.review",
      id: pending.leaves[0].id,
      approve: false,
      note: "临近开课请先协调",
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;

    expect(rejected.leaves[0].status).toBe("已驳回");
    expect(rejected.leaves[0].reviewNote).toBe("临近开课请先协调");
    expect(rejected.tasks).toHaveLength(0);
    expect(rejected.lessons.every((l) => !l.leaveFlag && l.status === "未开始")).toBe(true);
    expect(
      rejected.teacherMessages.some((m) => m.title.includes("未通过") && m.body.includes("临近开课请先协调")),
    ).toBe(true);
    const tmTodo = buildAdminTodos(rejected, {
      roleId: "tm",
      accountId: "u4",
      can: FULL_CAN,
    }).find((t) => t.kind === "leave_review");
    expect(tmTodo?.status).toBe("已完成");
    expect(tmTodo?.result).toContain("已驳回：临近开课请先协调");
  });

  it("Track 1 (lessons approved + Option B + submittedAt baseline + OP payroll + waiveCancelPenalty)", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-less-target",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        deducted: false,
        status: "未开始",
        leaveFlag: false,
      },
      {
        ...baseLesson,
        id: "lv-less-other-slot",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "19:00",
        duration: 25,
        plannedUnits: 1,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        deducted: false,
        status: "未开始",
        leaveFlag: false,
      },
    ];

    // Teacher submits 26 hours before 2026-11-02T18:00 (2026-11-01T16:00)
    vi.setSystemTime(new Date("2026-11-01T16:00:00+08:00"));
    const pending = transition(data, {
      type: "leave.request",
      operator: teacher.name,
      leave: {
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: ["lv-less-target"],
        reason: "家里临时有事",
      },
    }).data;

    // TM approves 2 hours later (24h before? 2026-11-01T18:00)
    vi.setSystemTime(new Date("2026-11-01T18:00:00+08:00"));
    const approved = transition(pending, {
      type: "leave.review",
      id: pending.leaves[0].id,
      approve: true,
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;

    expect(approved.leaves[0].status).toBe("已通过");
    // Option B: ONLY target lesson gets leaveFlag = true and stays 未开始
    expect(approved.lessons.find((l) => l.id === "lv-less-target")).toMatchObject({
      status: "未开始",
      leaveFlag: true,
    });
    expect(approved.lessons.find((l) => l.id === "lv-less-other-slot")).toMatchObject({
      status: "未开始",
      leaveFlag: false,
    });
    // Other open slots on the same day remain schedulable!
    expect(
      isAvailable(approved, teacher.id, "2026-11-02", "18:30", 25, student.id),
    ).toEqual([]);
    // CS teacher_leave todo created
    const csTodos = buildAdminTodos(approved, {
      roleId: "ops",
      accountId: "u2",
      can: FULL_CAN,
    });
    expect(csTodos.some((t) => t.kind === "teacher_leave" && t.status === "待处理")).toBe(true);

    // OP teacher lessons mode must NOT deduct fixed-slot base pay
    const preCancelPayroll = halfMonthStatement(
      approved,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    expect(
      preCancelPayroll.rows.some((r) => r.key.startsWith("reversal:leave:")),
    ).toBe(false);

    // CS cancels 21 hours before class WITHOUT passing cancelledAt -> uses leave.submittedAt (26h -> earlyCancelMultiple = 1, NOT shortCancelMultiple = 2)
    vi.setSystemTime(new Date("2026-11-01T21:00:00+08:00"));
    const cancelled = transition(approved, {
      type: "lesson.cancel",
      id: "lv-less-target",
      reason: "老师请假取消",
      responsibility: "老师",
      kind: "老师取消",
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    const cancelledLesson = cancelled.lessons.find((l) => l.id === "lv-less-target")!;
    expect(cancelledLesson.cancellation?.at).toBe(approved.leaves[0].submittedAt);
    expect(cancelledLesson.cancellation?.waived).toBe(false);

    const payrollWithSubmittedAt = halfMonthStatement(
      cancelled,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    const fineRow = payrollWithSubmittedAt.rows.find(
      (r) => r.source === "lv-less-target" && r.title === "老师取消",
    );
    expect(fineRow).toBeTruthy();
    // earlyCancelMultiple (1) vs shortCancelMultiple (2): rate 200 -> fine is -200, not -400
    expect(fineRow!.teacher).toBe(-200);

    // Now repeat with waiveCancelPenalty: true on leave.review -> cancel fine is 0
    vi.setSystemTime(new Date("2026-11-01T18:00:00+08:00"));
    const approvedWaived = transition(pending, {
      type: "leave.review",
      id: pending.leaves[0].id,
      approve: true,
      waiveCancelPenalty: true,
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;
    vi.setSystemTime(new Date("2026-11-01T21:00:00+08:00"));
    const cancelledWaived = transition(approvedWaived, {
      type: "lesson.cancel",
      id: "lv-less-target",
      reason: "不可抗力免罚",
      responsibility: "老师",
      kind: "老师取消",
      operator: "Rita",
    }).data;
    expect(
      cancelledWaived.lessons.find((l) => l.id === "lv-less-target")?.cancellation,
    ).toMatchObject({
      waived: true,
      waivedBy: "Tina",
    });
    const payrollWaived = halfMonthStatement(
      cancelledWaived,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    expect(
      payrollWaived.rows.some(
        (r) => r.source === "lv-less-target" && r.title === "老师取消",
      ),
    ).toBe(false);
  });

  it("Track 1 (time_range approved): blocks scheduling, deducts OP base pay, and disqualifies attendance award", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-tr-done",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-04",
        time: "18:00",
        duration: 25,
        plannedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        status: "已完成",
        attendance: "正常",
        deducted: true,
        confirmedUnits: 1,
      },
    ];
    const pending = transition(data, {
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-02T18:00",
        end: "2026-11-02T19:00",
        reason: "整段请假",
      },
    }).data;
    const approved = transition(pending, {
      type: "leave.review",
      id: pending.leaves[0].id,
      approve: true,
      operator: "Tina",
    }).data;

    expect(approved.teacherMessages[0]?.body).toContain("2026-11-02 18:00 至 2026-11-02 19:00");
    expect(approved.teacherMessages[0]?.body).not.toContain("2026-11-02T18:00");

    expect(
      isAvailable(approved, teacher.id, "2026-11-02", "18:30", 25, student.id),
    ).toContain("老师这段时间请假");
    const payroll = halfMonthStatement(
      approved,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    expect(payroll.rows.some((r) => r.key.startsWith("reversal:leave:"))).toBe(true);
    expect(payroll.rows.some((r) => r.key === "attendance-award")).toBe(false);
  });

  it("Track 2 (TM teacher.leave): time_range and lessons modes register immediately without TM review todo", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "tm-lv-l1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        deducted: false,
        status: "未开始",
        leaveFlag: false,
      },
    ];

    // Lessons mode with no OP base deduction, Option B, waiveCancelPenalty
    const afterTmLessons = transition(data, {
      type: "teacher.leave",
      teacherId: teacher.id,
      mode: "lessons",
      lessonIds: ["tm-lv-l1"],
      reason: "TM 登记取消本节",
      cancelLessons: false,
      waiveCancelPenalty: true,
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;

    expect(afterTmLessons.leaves[0]).toMatchObject({
      status: "已登记",
      source: "tm",
      mode: "lessons",
      waiveCancelPenalty: true,
    });
    expect(afterTmLessons.lessons[0]).toMatchObject({
      status: "未开始",
      leaveFlag: true,
    });
    expect(
      buildAdminTodos(afterTmLessons, { roleId: "tm", accountId: "u4", can: FULL_CAN }).some(
        (t) => t.kind === "leave_review",
      ),
    ).toBe(false);
    expect(
      buildAdminTodos(afterTmLessons, { roleId: "ops", accountId: "u2", can: FULL_CAN }).some(
        (t) => t.kind === "teacher_leave",
      ),
    ).toBe(true);
    const opPayroll = halfMonthStatement(
      afterTmLessons,
      teacher,
      "2026-11-1",
      Date.parse("2026-11-20T12:00:00+08:00"),
    );
    expect(opPayroll.rows.some((r) => r.key.startsWith("reversal:leave:"))).toBe(false);

    // Time range without impacted lessons -> no CS tasks created
    const afterEmptyWindow = transition(data, {
      type: "teacher.leave",
      teacherId: teacher.id,
      mode: "time_range",
      start: "2026-11-09T18:00",
      end: "2026-11-09T19:00",
      reason: "未来无课请假",
      cancelLessons: false,
      operator: "Tina",
    }).data;
    expect(afterEmptyWindow.leaves[0].status).toBe("已登记");
    expect(afterEmptyWindow.tasks).toHaveLength(0);
  });

  it("Permission boundaries: TM can collaborate across teachers, Ops denied leave.review", () => {
    const data = createSeed();
    const tmAccount = data.accounts.find((a) => a.id === "u4")!;
    const opsAccount = data.accounts.find((a) => a.id === "u2")!;
    const assignedTeacher = data.teachers[0];
    const unassignedTeacher = data.teachers[1];
    assignedTeacher.tmAccountId = tmAccount.id;
    unassignedTeacher.tmAccountId = "other-tm";

    data.leaves.push(
      {
        id: "perm-lv-own",
        teacherId: assignedTeacher.id,
        start: "2026-12-01",
        end: "2026-12-01",
        reason: "测试",
        status: "待审批",
      },
      {
        id: "perm-lv-other",
        teacherId: unassignedTeacher.id,
        start: "2026-12-01",
        end: "2026-12-01",
        reason: "测试",
        status: "待审批",
      },
    );

    const tmIdentity = {
      accountId: tmAccount.id,
      name: tmAccount.name,
      roleId: "tm",
    };
    const opsIdentity = {
      accountId: opsAccount.id,
      name: opsAccount.name,
      roleId: "ops",
    };

    expect(() =>
      assertCommandAccess(data, tmIdentity, {
        type: "leave.review",
        id: "perm-lv-own",
        approve: true,
      }),
    ).not.toThrow();

    expect(() =>
      assertCommandAccess(data, tmIdentity, {
        type: "leave.review",
        id: "perm-lv-other",
        approve: true,
      }),
    ).not.toThrow();

    expect(() =>
      assertCommandAccess(data, tmIdentity, {
        type: "teacher.leave",
        teacherId: unassignedTeacher.id,
        start: "2026-12-02",
        end: "2026-12-02",
        reason: "协同登记",
        cancelLessons: false,
      }),
    ).not.toThrow();

    expect(() =>
      assertCommandAccess(data, opsIdentity, {
        type: "leave.review",
        id: "perm-lv-own",
        approve: true,
      }),
    ).toThrow("权限");
  });
});
