import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { createSeed } from "./seed";
import { isAvailable, transition } from "./domain";
import { buildAdminNotifications, buildAdminTodos } from "./adminWork";
import { estimateTeacherLeaveImpact, halfMonthStatement } from "./halfMonthPayroll";
import { defaultPayRules } from "./halfMonthPayrollSchema";
import { assertCommandAccess, scopeState } from "./access";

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
      (r) => r.source === "lv-less-target" && r.title === "老师取消1-5天",
    );
    expect(fineRow).toBeTruthy();
    // V3 固定金额：26h 属于 1-5 天取消（-50p/课时），而非 24h 内（-100p/课时）
    expect(fineRow!.teacher).toBe(-50);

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
        (r) =>
          r.source === "lv-less-target" &&
          (r.title === "老师取消" || r.title === "老师取消1-5天" || r.title === "老师取消24h内"),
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

  it("Admin leave.cancel: full cancel before start restores scheduling, OP pay, attendance award, leaveFlag, and silently closes obsolete CS tasks", () => {
    vi.setSystemTime(new Date("2026-11-01T10:00:00+08:00"));
    const { data, teacher, student } = makeOpTeacherState();
    const targetLesson = {
      ...data.lessons[0],
      id: "lc-full-1",
      teacherId: teacher.id,
      studentId: student.id,
      date: "2026-11-04", // Wednesday 18:00-18:25 (scheduled fixed slot)
      time: "18:00",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
      leaveFlag: false,
    };
    const otherStudentLesson = {
      ...targetLesson,
      id: "lc-full-2",
      studentId: data.students[1].id,
      date: "2026-11-02", // Monday 18:00-18:25
      status: "未开始" as const,
    };
    data.lessons = [targetLesson, otherStudentLesson];

    // Approve teacher leave covering Nov 2 - Nov 4 20:00
    let state = transition(data, {
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-02T18:00",
        end: "2026-11-04T20:00",
        reason: "家庭事务请假",
      },
    }).data;
    const leaveId = state.leaves[0].id;
    state = transition(state, {
      type: "leave.review",
      id: leaveId,
      approve: true,
    }).data;
    expect(state.tasks.filter((t) => t.sourceId === `leave:${leaveId}` && t.status === "待处理")).toHaveLength(2);
    expect(isAvailable(state, teacher.id, "2026-11-04", "18:30", 25, student.id)).toEqual(["老师这段时间请假"]);

    // Full cancel before start
    state = transition(state, {
      type: "leave.cancel",
      id: leaveId,
      cancelAt: "2026-11-02T18:00",
      reason: "行程改期，老师正常上课",
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;

    const cancelledLeave = state.leaves[0];
    expect(cancelledLeave.status).toBe("已取消");
    expect(cancelledLeave.cancelReason).toBe("行程改期，老师正常上课");
    expect(cancelledLeave.cancelledBy).toBe("Tina");
    expect(cancelledLeave.cancelEffectiveFrom).toBe("2026-11-02T18:00");
    // Unlocks scheduling
    expect(isAvailable(state, teacher.id, "2026-11-04", "18:30", 25, student.id)).toEqual([]);
    // Clears leaveFlag on unstarted lessons
    expect(state.lessons.every((l) => l.leaveFlag === false)).toBe(true);
    // Silently auto-completes obsolete CS tasks and emits NO CS notifications
    const leaveTasks = state.tasks.filter((t) => t.sourceId === `leave:${leaveId}`);
    expect(leaveTasks.every((t) => t.status === "已完成" && t.result?.includes("后台已取消老师请假"))).toBe(true);
    const opsNotifs = buildAdminNotifications(state, { roleId: "ops", accountId: "u2", can: FULL_CAN });
    expect(opsNotifs.some((n) => n.kind === "teacher_leave")).toBe(false);
    // Sends teacher inbox message & audit event
    expect(state.teacherMessages.some((m) => m.title.includes("请假已取消") && m.body.includes("行程改期"))).toBe(true);
    expect(state.events.some((e) => e.type === "取消老师请假")).toBe(true);

    // Restores OP base pay & full attendance bonus
    vi.setSystemTime(new Date("2026-11-16T09:00:00+08:00"));
    state.lessons = [
      { ...targetLesson, status: "已完成", deducted: true },
    ];
    const pay = halfMonthStatement(state, teacher, "2026-11-1");
    expect(pay.rows.some((r) => r.key.includes("leave"))).toBe(false);
    expect(pay.rows.some((r) => r.key === "attendance-award")).toBe(true);
  });

  it("Admin leave.cancel: ongoing half-hour precision (00/30 only, ceil to next half-hour), partial shorten preserves history & already-cancelled lessons", () => {
    vi.setSystemTime(new Date("2026-11-02T16:21:00+08:00"));
    const { data, teacher, student } = makeOpTeacherState();
    const cancelledByCsLesson = {
      ...data.lessons[0],
      id: "lc-cs-cancelled",
      teacherId: teacher.id,
      studentId: student.id,
      date: "2026-11-04",
      time: "18:00",
      duration: 25,
      status: "已取消" as const,
      deducted: false,
      leaveFlag: true,
    };
    const stillUnstartedRetained = {
      ...data.lessons[0],
      id: "lc-retained",
      teacherId: teacher.id,
      studentId: student.id,
      date: "2026-11-02",
      time: "18:00",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
      leaveFlag: true,
    };
    const releasedUnstarted = {
      ...data.lessons[0],
      id: "lc-released",
      teacherId: teacher.id,
      studentId: data.students[1].id,
      date: "2026-11-04",
      time: "19:00",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
      leaveFlag: true,
    };
    data.lessons = [cancelledByCsLesson, stillUnstartedRetained, releasedUnstarted];

    // Registered leave spanning Nov 2 10:00 -> Nov 4 20:00 (currently 16:21, so ongoing)
    data.leaves.push({
      id: "lv-ongoing",
      teacherId: teacher.id,
      mode: "time_range",
      start: "2026-11-02T10:00",
      end: "2026-11-04T20:00",
      affectedLessonIds: [stillUnstartedRetained.id, releasedUnstarted.id],
      reason: "身体不适",
      status: "已登记",
      source: "tm",
    });
    data.tasks.push(
      {
        id: "task-retained",
        studentId: student.id,
        title: "请假跟进1",
        owner: "Rita",
        dueDate: "2026-11-02",
        sourceType: "teacher",
        sourceId: "leave:lv-ongoing",
        teacherId: teacher.id,
        lessonIds: [stillUnstartedRetained.id, cancelledByCsLesson.id],
        note: "",
        status: "待处理",
        result: "",
        completedAt: "",
      },
      {
        id: "task-released",
        studentId: data.students[1].id,
        title: "请假跟进2",
        owner: "Rita",
        dueDate: "2026-11-04",
        sourceType: "teacher",
        sourceId: "leave:lv-ongoing",
        teacherId: teacher.id,
        lessonIds: [releasedUnstarted.id],
        note: "",
        status: "待处理",
        result: "",
        completedAt: "",
      },
    );

    // Non-half-hour minutes rejected
    expect(() =>
      transition(data, {
        type: "leave.cancel",
        id: "lv-ongoing",
        cancelAt: "2026-11-02T16:45",
        reason: "非半点",
      }),
    ).toThrow("00 或 30");

    // Ongoing leave cannot select 16:00 or 16:20 before ceil(16:21) = 16:30
    expect(() =>
      transition(data, {
        type: "leave.cancel",
        id: "lv-ongoing",
        cancelAt: "2026-11-02T16:00",
        reason: "回溯时间",
      }),
    ).toThrow("16:30");

    // Partial cancel from 2026-11-04T18:30
    const next = transition(data, {
      type: "leave.cancel",
      id: "lv-ongoing",
      cancelAt: "2026-11-04T18:30",
      reason: "周三晚恢复后半段授课",
      operator: "Tina",
    }).data;

    const lv = next.leaves[0];
    expect(lv.status).toBe("已登记");
    expect(lv.end).toBe("2026-11-04T18:30");
    expect(lv.originalEnd).toBe("2026-11-04T20:00");
    expect(lv.cancelHistory).toHaveLength(1);
    expect(lv.cancelHistory![0].mode).toBe("partial");
    // Slot at 18:00 still blocked; slot at 18:30 unlocked!
    expect(isAvailable(next, teacher.id, "2026-11-04", "18:00", 25, student.id)).toEqual(["老师这段时间请假"]);
    expect(isAvailable(next, teacher.id, "2026-11-04", "18:30", 25, student.id)).toEqual([]);
    // Cancelled lesson by CS is NOT restored; released unstarted lesson clears flag; retained stays flagged
    expect(next.lessons.find((l) => l.id === "lc-cs-cancelled")?.status).toBe("已取消");
    expect(next.lessons.find((l) => l.id === "lc-retained")?.leaveFlag).toBe(true);
    expect(next.lessons.find((l) => l.id === "lc-released")?.leaveFlag).toBe(false);
    // Task for released lesson silently closes; task with retained unstarted stays open
    expect(next.tasks.find((t) => t.id === "task-released")?.status).toBe("已完成");
    expect(next.tasks.find((t) => t.id === "task-retained")?.status).toBe("待处理");
    expect(next.tasks.find((t) => t.id === "task-retained")?.lessonIds).toEqual(["lc-retained"]);
  });

  it("Admin leave.cancel: enforces Scheme B (expired blocked), payroll lock, and admin-only permission boundaries", () => {
    vi.setSystemTime(new Date("2026-11-10T10:00:00+08:00"));
    const { data, teacher } = makeOpTeacherState();
    data.leaves.push(
      {
        id: "lv-expired",
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-05T10:00",
        end: "2026-11-09T20:00",
        reason: "已结束请假",
        status: "已通过",
      },
      {
        id: "lv-future",
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-12T10:00",
        end: "2026-11-12T20:00",
        reason: "未来请假",
        status: "已通过",
      },
    );

    // Scheme B: expired leave rejected
    expect(() =>
      transition(data, {
        type: "leave.cancel",
        id: "lv-expired",
        cancelAt: "2026-11-05T10:00",
        reason: "事后取消",
      }),
    ).toThrow("请假已结束");

    // Empty reason rejected
    expect(() =>
      transition(data, {
        type: "leave.cancel",
        id: "lv-future",
        cancelAt: "2026-11-12T10:00",
        reason: "   ",
      }),
    ).toThrow("请填写取消请假原因");

    // Teacher H5 account strictly denied; Ops without teacher.leave denied; TM allowed
    data.accounts.push({
      id: "acc-t1",
      name: teacher.name,
      phone: teacher.phone,
      roleId: "teacher",
      teacherId: teacher.id,
      scope: "本人",
      enabled: true,
    });
    expect(() =>
      assertCommandAccess(
        data,
        {
          accountId: "acc-t1",
          roleId: "teacher",
          teacherId: teacher.id,
          name: teacher.name,
        },
        {
          type: "leave.cancel",
          id: "lv-future",
          cancelAt: "2026-11-12T10:00",
          reason: "老师无权取消",
        },
      ),
    ).toThrow("没有执行此操作的权限");
    expect(() =>
      assertCommandAccess(
        data,
        { accountId: "u2", roleId: "ops", name: "Rita" },
        {
          type: "leave.cancel",
          id: "lv-future",
          cancelAt: "2026-11-12T10:00",
          reason: "CS无权",
        },
      ),
    ).toThrow("权限");
    expect(() =>
      assertCommandAccess(
        data,
        { accountId: "u4", roleId: "tm", name: "Tina" },
        {
          type: "leave.cancel",
          id: "lv-future",
          cancelAt: "2026-11-12T10:00",
          reason: "TM有权",
        },
      ),
    ).not.toThrow();

    // Confirmed payroll period blocks cancellation
    data.halfMonthPayroll = [
      {
        teacherId: teacher.id,
        period: "2026-11-1",
        status: "已确认",
        adjustments: [],
      },
    ];
    expect(() =>
      transition(data, {
        type: "leave.cancel",
        id: "lv-future",
        cancelAt: "2026-11-12T10:00",
        reason: "已关账应拦截",
      }),
    ).toThrow("半月工资单已确认");
  });

  it("leave.cancel supports lessons-mode leaves (partial release then full cancel)", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-mode-l1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-04",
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
        id: "lv-mode-l2",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-04",
        time: "19:00",
        duration: 25,
        plannedUnits: undefined,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        status: "未开始",
        deducted: false,
        leaveFlag: false,
      },
    ];

    let state = transition(data, {
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: ["lv-mode-l1", "lv-mode-l2"],
        reason: "临时处理事务",
      },
    }).data;
    const leaveId = state.leaves[0].id;
    state = transition(state, { type: "leave.review", id: leaveId, approve: true }).data;
    expect(state.lessons.every((l) => l.leaveFlag)).toBe(true);

    // Partial cancel at 18:30 releases lv-mode-l2 (19:00) while keeping lv-mode-l1 (18:00)
    state = transition(state, {
      type: "leave.cancel",
      id: leaveId,
      cancelAt: "2026-11-04T18:30",
      reason: "晚间事务提前完成",
    }).data;
    expect(state.leaves[0].status).toBe("已通过");
    expect(state.leaves[0].end).toBe("2026-11-04T18:25");
    expect(state.lessons.find((l) => l.id === "lv-mode-l1")?.leaveFlag).toBe(true);
    expect(state.lessons.find((l) => l.id === "lv-mode-l2")?.leaveFlag).toBe(false);

    // Full cancel at 18:00 releases remaining lv-mode-l1 and sets status to 已取消
    state = transition(state, {
      type: "leave.cancel",
      id: leaveId,
      cancelAt: "2026-11-04T18:00",
      reason: "事务全部取消",
    }).data;
    expect(state.leaves[0].status).toBe("已取消");
    expect(state.lessons.find((l) => l.id === "lv-mode-l1")?.leaveFlag).toBe(false);
    expect(state.tasks.filter((t) => t.sourceId === `leave:${leaveId}` && t.status === "待处理")).toHaveLength(0);
  });

  it("Rescheduling clears leaveFlag while cancelling preserves it; completing all CS leave tasks emits 1 summary notification only to direct TM", () => {
    const { data: rawData, teacher, student } = makeOpTeacherState();
    const data = bindSchedulingStaff(rawData);
    data.classInAccounts = [
      {
        id: "login-resched",
        phone: "13900001234",
        uid: "101",
        studentIds: [student.id],
      },
    ];
    const student2 = data.students[1]!;
    student2.owner = "Roma";
    student2.ownerAccountId = "u3";
    student2.material = student.material;
    teacher.tmAccountId = "u4";
    data.accounts.push({
      id: "u-tm-other",
      name: "OtherTM",
      phone: "13900009999",
      roleId: "tm",
      scope: "全部",
      enabled: true,
    });

    const baseLesson = data.lessons[0]!;
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-resched-l1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02", // Monday 18:00 (regular slot)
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
        id: "lv-cancel-l2",
        studentId: student2.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "18:30",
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
        id: "lv-cancel-l3",
        studentId: student2.id,
        teacherId: teacher.id,
        date: "2026-11-02",
        time: "19:00",
        duration: 25,
        plannedUnits: undefined,
        confirmedUnits: undefined,
        cancellation: undefined,
        incident: undefined,
        status: "未开始",
        deducted: false,
        leaveFlag: false,
      },
    ];

    let state = transition(data, {
      type: "teacher.leave",
      teacherId: teacher.id,
      mode: "time_range",
      start: "2026-11-02T18:00",
      end: "2026-11-02T20:00",
      reason: "医院复诊",
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;

    expect(state.lessons.every((l) => l.leaveFlag)).toBe(true);
    const leaveId = state.leaves[0]!.id;
    const leaveTasks = state.tasks.filter((t) => t.sourceId === `leave:${leaveId}`);
    expect(leaveTasks).toHaveLength(2);

    // Cancel l1 (single-lesson reschedule removed -> cancel + rebook flow)
    state = transition(state, {
      type: "lesson.cancel",
      id: "lv-resched-l1",
      responsibility: "老师",
      kind: "老师请假/取消",
      reason: "老师请假取消后另约周三",
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    expect(state.lessons.find((l) => l.id === "lv-resched-l1")?.status).toBe("已取消");
    expect(state.lessons.find((l) => l.id === "lv-resched-l1")?.leaveFlag).toBe(true);

    // Cancel l2 -> keeps leaveFlag = true for traceability
    state = transition(state, {
      type: "lesson.cancel",
      id: "lv-cancel-l2",
      responsibility: "老师",
      kind: "老师取消",
      reason: "老师请假取消",
      operator: "Roma",
      operatorAccountId: "u3",
    }).data;
    expect(state.lessons.find((l) => l.id === "lv-cancel-l2")?.leaveFlag).toBe(true);
    expect(state.lessons.find((l) => l.id === "lv-cancel-l2")?.status).toBe("已取消");

    // Complete 1st of 2 CS tasks -> leave stays unresolved, no TM closure notification yet
    const task1 = state.tasks.find((t) => t.studentId === student.id && t.sourceId === `leave:${leaveId}`)!;
    const task2 = state.tasks.find((t) => t.studentId === student2.id && t.sourceId === `leave:${leaveId}`)!;
    state = transition(state, {
      type: "task.complete",
      id: task1.id,
      result: "已调至周三",
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    expect(state.leaves[0]!.csResolvedAt).toBeUndefined();
    expect(
      buildAdminNotifications(state, { roleId: "tm", accountId: "u4", can: FULL_CAN })
        .some((n) => n.kind === "teacher_leave_resolved"),
    ).toBe(false);

    // Complete 2nd (final) CS task -> records summary without mutating before.leaves, emits 1 notification to direct TM only
    const beforeFinal = state;
    const afterFinal = transition(beforeFinal, {
      type: "task.complete",
      id: task2.id,
      result: "已取消并通知家长",
      operator: "Roma",
      operatorAccountId: "u3",
    }).data;

    expect(beforeFinal.leaves[0]!.csResolvedAt).toBeUndefined();
    expect(afterFinal.leaves[0]!.csResolvedAt).toBeTruthy();
    expect(afterFinal.leaves[0]!.csResolvedStudentCount).toBe(2);
    expect(afterFinal.leaves[0]!.csResolvedLessonCount).toBe(3);
    expect(afterFinal.leaves[0]!.csResolvedOperators).toEqual(["Roma", "Rita"]);

    // Direct TM sees 1 aggregated summary notification (no new todo); other TM & CS see 0
    const directTmNotifs = buildAdminNotifications(afterFinal, {
      roleId: "tm",
      accountId: "u4",
      can: FULL_CAN,
    }).filter((n) => n.kind === "teacher_leave_resolved");
    expect(directTmNotifs).toHaveLength(1);
    expect(directTmNotifs[0]!.hasTodo).toBe(false);
    expect(directTmNotifs[0]!.tone).toBe("success");
    expect(directTmNotifs[0]!.categoryLabel).toBe("请假处理完成");
    expect(directTmNotifs[0]!.body).toContain("2 位学员（3 节课）");
    expect(directTmNotifs[0]!.body).toContain("Roma、Rita");
    expect(directTmNotifs[0]!.actions[0]!.path).toBe(
      `/todos?status=done&kind=teacher_leave&q=${encodeURIComponent(teacher.name)}`,
    );

    expect(
      buildAdminTodos(afterFinal, { roleId: "tm", accountId: "u4", can: FULL_CAN })
        .some((t) => t.id.includes("leave-resolved")),
    ).toBe(false);
    expect(
      buildAdminNotifications(afterFinal, {
        roleId: "tm",
        accountId: "u-tm-other",
        can: FULL_CAN,
      }).some((n) => n.kind === "teacher_leave_resolved"),
    ).toBe(false);
    expect(
      buildAdminNotifications(afterFinal, {
        roleId: "ops",
        accountId: "u2",
        can: FULL_CAN,
      }).some((n) => n.kind === "teacher_leave_resolved"),
    ).toBe(false);
  });

  it("Full leave.cancel auto-closing CS tasks does not trigger teacher_leave_resolved", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0]!;
    data.lessons = [
      {
        ...baseLesson,
        id: "lv-autocancel-l1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-02",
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
    ];
    let state = transition(data, {
      type: "teacher.leave",
      teacherId: teacher.id,
      mode: "time_range",
      start: "2026-11-02T18:00",
      end: "2026-11-02T19:00",
      reason: "测试取消请假不误发结案通知",
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;
    const leaveId = state.leaves[0]!.id;
    state = transition(state, {
      type: "leave.cancel",
      id: leaveId,
      cancelAt: "2026-11-02T18:00",
      reason: "事务取消恢复上课",
      operator: "Tina",
      operatorAccountId: "u4",
    }).data;
    expect(state.leaves[0]!.csResolvedAt).toBeUndefined();
    expect(
      buildAdminNotifications(state, { roleId: "tm", accountId: "u4", can: FULL_CAN })
        .some((n) => n.kind === "teacher_leave_resolved"),
    ).toBe(false);
  });

  it("estimateTeacherLeaveImpact: accurately calculates multi-tier fines, 50m=2 units, multi-period PAB, 0-lesson PAB, and teacher-scoped custom rules", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    const now = Date.parse("2026-12-14T10:00:00+08:00");
    data.lessons = [
      // Within 24h, 50min (2 units) -> 2 * 100 = 200 PHP
      {
        ...baseLesson,
        id: "est-24h-50m",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-14",
        time: "18:00",
        duration: 50,
        plannedUnits: 2,
        status: "未开始",
      },
      // 1-5 days (3 days ahead), 25min (1 unit) -> 1 * 50 = 50 PHP
      {
        ...baseLesson,
        id: "est-1-5d-25m",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-17",
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
      },
      // >5 days (7 days ahead), 25min (1 unit) -> 0 PHP fine
      {
        ...baseLesson,
        id: "est-gt5d-25m",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-21",
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
      },
    ];

    // 1. Cross-period range covering all 3 tiers and 2 half-month periods (12-1 & 12-2)
    const multi = estimateTeacherLeaveImpact(
      data,
      teacher,
      { mode: "time_range", start: "2026-12-14T00:00:00", end: "2026-12-21T23:59:59" },
      now,
    );
    expect(multi).toMatchObject({
      ready: true,
      lessonCount: 3,
      totalUnits: 4,
      totalFine: 250,
      affectedPeriods: ["2026-12-1", "2026-12-2"],
      pabAmountPerPeriod: 500,
      totalPabAtRisk: 1000,
      isOpTeacher: true,
    });
    expect(multi.tiers).toEqual([
      { code: "pre_teacher_cancel_24h", lessonCount: 1, units: 2, unitFine: 100, fine: 200 },
      { code: "pre_teacher_cancel_1_5d", lessonCount: 1, units: 1, unitFine: 50, fine: 50 },
      { code: "pre_teacher_leave_gt_5d", lessonCount: 1, units: 1, unitFine: 0, fine: 0 },
    ]);

    // 2. Time range with 0 lessons still reports PAB at risk
    const zeroLessons = estimateTeacherLeaveImpact(
      data,
      teacher,
      { mode: "time_range", start: "2026-12-25T00:00:00", end: "2026-12-26T23:59:59" },
      now,
    );
    expect(zeroLessons).toMatchObject({
      ready: true,
      lessonCount: 0,
      totalUnits: 0,
      totalFine: 0,
      affectedPeriods: ["2026-12-2"],
      totalPabAtRisk: 500,
    });

    // 3. Lessons mode with selected 50m lesson
    const byLesson = estimateTeacherLeaveImpact(
      data,
      teacher,
      { mode: "lessons", lessonIds: ["est-24h-50m"] },
      now,
    );
    expect(byLesson).toMatchObject({
      ready: true,
      lessonCount: 1,
      totalUnits: 2,
      totalFine: 200,
      affectedPeriods: ["2026-12-1"],
      totalPabAtRisk: 500,
    });

    // 4. Custom pay rules are projected via teacherLeavePenaltyPolicy while payRuleChanges stays hidden
    data.payRuleChanges = [
      {
        at: "2026-12-01T00:00:00+08:00",
        values: {
          ...defaultPayRules,
          teacherCancel24hFine: 150,
          teacherCancel1To5dFine: 80,
          attendanceAward: 600,
        },
      },
    ];
    const teacherAccount = data.accounts.find((a) => a.teacherId === teacher.id);
    if (teacherAccount) {
      const scoped = scopeState(data, {
        accountId: teacherAccount.id,
        roleId: teacherAccount.roleId,
        teacherId: teacher.id,
        name: teacherAccount.name,
      });
      expect(scoped.payRuleChanges).toBeUndefined();
      expect(scoped.teacherLeavePenaltyPolicy).toEqual({
        teacherCancel24hFine: 150,
        teacherCancel1To5dFine: 80,
        attendanceAward: 600,
      });
      const scopedEst = estimateTeacherLeaveImpact(
        scoped,
        scoped.teachers[0],
        { mode: "lessons", lessonIds: ["est-24h-50m", "est-1-5d-25m"] },
        now,
      );
      expect(scopedEst.totalFine).toBe(380); // 2*150 + 1*80
      expect(scopedEst.totalPabAtRisk).toBe(1200); // 2 periods * 600
    }
  });

  it("estimateTeacherLeaveImpact excludes already-started/ended lessons today and lessons already covered by leaveFlag", () => {
    const { data, teacher, student } = makeOpTeacherState();
    const baseLesson = data.lessons[0];
    const now = Date.parse("2026-12-14T15:00:00+08:00");
    data.lessons = [
      // Earlier today (already ended, awaiting ClassIn attendance -> still status "未开始")
      {
        ...baseLesson,
        id: "past-today",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-14",
        time: "09:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
        leaveFlag: false,
      },
      // Currently in progress (started at 15:00 -> stamp <= now)
      {
        ...baseLesson,
        id: "started-now",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-14",
        time: "15:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
        leaveFlag: false,
      },
      // Future today, but already marked leaveFlag: true
      {
        ...baseLesson,
        id: "already-on-leave",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-14",
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
        leaveFlag: true,
      },
      // Future today, eligible -> 1 unit, <=24h -> 100 PHP
      {
        ...baseLesson,
        id: "future-eligible",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-12-14",
        time: "20:00",
        duration: 25,
        plannedUnits: 1,
        status: "未开始",
        leaveFlag: false,
      },
    ];

    const rangeEst = estimateTeacherLeaveImpact(
      data,
      teacher,
      { mode: "time_range", start: "2026-12-14T00:00:00", end: "2026-12-14T23:59:59" },
      now,
    );
    expect(rangeEst).toMatchObject({
      ready: true,
      lessonCount: 1,
      totalUnits: 1,
      totalFine: 100,
    });

    const lessonsEst = estimateTeacherLeaveImpact(
      data,
      teacher,
      { mode: "lessons", lessonIds: ["past-today", "started-now", "already-on-leave", "future-eligible"] },
      now,
    );
    expect(lessonsEst).toMatchObject({
      ready: true,
      lessonCount: 1,
      totalUnits: 1,
      totalFine: 100,
    });
  });
});
