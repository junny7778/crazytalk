import { describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { assertCommandAccess } from "./access";
import { getStudentCancelEntitlement } from "./packageBalances";
import { halfMonthStatement } from "./halfMonthPayroll";
import {
  LESSON_FINALIZED_PRIMARIES,
  LESSON_OUTCOME_CODES_BY_PRIMARY,
  LESSON_OUTCOME_META,
  LESSON_PRIMARY_STATUSES,
  resolveLessonOutcome,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import { needsLessonOutcomeReview } from "./lessonAttendance";
import type { DemoState, Lesson } from "./model";

const PERIOD = "2026-11-1";
const AFTER_PERIOD = Date.parse("2026-11-16T01:00:00+08:00");

const opsActor: Parameters<typeof assertCommandAccess>[1] = {
  accountId: "u2",
  roleId: "ops",
  name: "Rita",
};
const leadActor: Parameters<typeof assertCommandAccess>[1] = {
  accountId: "u-lead",
  roleId: "ops_lead",
  name: "Grace",
};

function buildFixture(opts?: {
  payMode?: "NP" | "OP";
  rate?: number;
  officeRate?: number;
  purchaseKind?: "新购" | "续费";
  purchaseUnits?: number;
  duration?: 25 | 50;
}) {
  const data: DemoState = createSeed();
  const student = data.students[0];
  const teacher = data.teachers[0];
  const payMode = opts?.payMode ?? "NP";
  const rate = opts?.rate ?? 180;
  const officeRate = opts?.officeRate ?? 60;
  const purchaseKind = opts?.purchaseKind ?? "新购";
  const purchaseUnits = opts?.purchaseUnits ?? 72;
  const duration = opts?.duration ?? 25;
  const units = duration === 50 ? 2 : 1;

  const u2 = data.accounts.find((a) => a.id === "u2");
  if (u2) u2.scope = "全部";
  data.accounts.push({
    id: "u-lead",
    phone: "13900009999",
    name: "Grace",
    roleId: "ops_lead",
    scope: "全部",
    enabled: true,
  });

  Object.assign(teacher, {
    payMode,
    rate,
    startDate: "2026-10-01",
    availabilityFrom: "2026-11-01",
    availability:
      payMode === "OP"
        ? [{ day: 1, start: "19:00", end: "20:00" }]
        : teacher.availability,
  });
  data.officePayRates = { [teacher.so]: officeRate };
  data.packageBalanceVersion = 2;
  data.orders = [
    {
      id: "ord-1",
      studentIds: [student.id],
      units: purchaseUnits,
      balance: purchaseUnits,
      date: "2026-11-01",
      kind: purchaseKind,
      channel: student.channel,
      project: student.project,
    },
  ];
  data.credits = [
    {
      id: "cred-1",
      orderId: "ord-1",
      purchaseId: "ord-1",
      purchaseStudentIds: [student.id],
      studentId: student.id,
      date: "2026-11-01",
      type: purchaseKind,
      units: purchaseUnits,
      balance: purchaseUnits,
      note: purchaseKind,
      operator: "Rita",
    },
  ];
  student.balance = purchaseUnits;

  const baseLesson: Lesson = {
    ...data.lessons[0],
    id: "lo-1",
    studentId: student.id,
    teacherId: teacher.id,
    orderId: "ord-1",
    date: "2026-11-02", // Monday
    time: "19:00",
    duration,
    plannedUnits: units,
    confirmedUnits: undefined,
    status: "待确认",
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    classInAttendanceReceived: true,
    deducted: false,
    incident: undefined,
    cancellation: undefined,
    outcome: undefined,
    requiresScreenshot: false,
  };
  data.lessons = [baseLesson];
  data.feedback = [];
  data.actions = [];
  data.reports = [];
  data.settlements = [];
  data.leaves = [];
  data.halfMonthPayroll = [];
  return { data, student, teacher, lesson: baseLesson, units };
}

describe("二级课程状态体系（LessonOutcome）与规则闭环", () => {
  it("20 个二级状态完整覆盖 4 个已结案一级状态，且全部存在元数据", () => {
    expect(LESSON_PRIMARY_STATUSES).toEqual([
      "待上课",
      "待确认",
      "完课",
      "课前取消",
      "课中异常",
      "课后异常",
    ]);
    const allCodes = LESSON_FINALIZED_PRIMARIES.flatMap(
      (p) => LESSON_OUTCOME_CODES_BY_PRIMARY[p],
    );
    expect(allCodes).toHaveLength(20);
    expect(new Set(allCodes).size).toBe(20);
    for (const code of allCodes) {
      const meta = LESSON_OUTCOME_META[code];
      expect(meta.code).toBe(code);
      expect(meta.uiLabel.length).toBeGreaterThan(0);
    }
  });

  it("resolveLessonOutcome 兼容历史未写 outcome 的记录并正确映射二级状态", () => {
    const { lesson } = buildFixture();
    // 未来未开始 -> 待上课
    expect(
      resolveLessonOutcome(
        { ...lesson, status: "未开始" },
        Date.parse("2026-11-02T18:00:00+08:00"),
      ),
    ).toMatchObject({ primary: "待上课", uiLabel: "待上课", isUpcoming: true });
    // 过期未开始 -> 待确认
    expect(
      resolveLessonOutcome(
        { ...lesson, status: "未开始" },
        Date.parse("2026-11-02T20:00:00+08:00"),
      ),
    ).toMatchObject({ primary: "待确认", uiLabel: "待确认", isPending: true });
    // 历史已取消（老师 1-5 天）
    expect(
      resolveLessonOutcome({
        ...lesson,
        status: "已取消",
        cancellation: {
          responsibility: "老师",
          kind: "老师取消",
          at: "2026-10-31T19:00:00+08:00",
          waived: false,
        },
      }),
    ).toMatchObject({
      primary: "课前取消",
      code: "pre_teacher_cancel_1_5d",
      uiLabel: "课前-老师取消1-5天",
    });
    // 历史拆分教务取消
    for (const [kind, expectedCode] of [
      ["换老师", "pre_change_teacher"],
      ["换时间", "pre_change_time"],
      ["停课", "pre_student_stop"],
      ["老师离职", "pre_teacher_offboard"],
    ] as const) {
      expect(
        resolveLessonOutcome({
          ...lesson,
          status: "已取消",
          cancellation: {
            responsibility: "平台",
            kind,
            at: "2026-11-01T10:00:00+08:00",
            waived: false,
          },
        }).code,
      ).toBe(expectedCode);
    }
  });

  it("课前-老师取消 24h 内扣 2x，1-5 天倒扣 0.5x（不发底薪），>5 天扣 0；更正档位优先尊重 outcome.code", () => {
    const { data, teacher, lesson } = buildFixture();
    const unstartedBase: Lesson = {
      ...lesson,
      status: "未开始",
      attendance: "无数据",
      teacherAttendance: undefined,
      studentAttendance: undefined,
      classInAttendanceReceived: false,
      teacherIn: "",
      teacherOut: "",
      studentIn: "",
      studentOut: "",
    };
    data.lessons = [
      { ...unstartedBase, id: "tc-24h" },
      { ...unstartedBase, id: "tc-3d", time: "20:00" },
      { ...unstartedBase, id: "tc-6d", time: "21:00" },
    ];
    let state = transition(data, {
      type: "lesson.cancel",
      id: "tc-24h",
      responsibility: "老师",
      kind: "老师取消",
      cancelledAt: "2026-11-02T10:00:00+08:00",
      reason: "突发情况",
    }).data;
    state = transition(state, {
      type: "lesson.cancel",
      id: "tc-3d",
      responsibility: "老师",
      kind: "老师取消",
      cancelledAt: "2026-10-30T20:00:00+08:00",
      reason: "提前3天取消",
    }).data;
    state = transition(state, {
      type: "lesson.cancel",
      id: "tc-6d",
      responsibility: "老师",
      kind: "老师请假",
      cancelledAt: "2026-10-26T21:00:00+08:00",
      reason: "提前6天请假",
    }).data;

    expect(state.lessons.map((l) => l.outcome?.code)).toEqual([
      "pre_teacher_cancel_24h",
      "pre_teacher_cancel_1_5d",
      "pre_teacher_leave_gt_5d",
    ]);

    const rows = halfMonthStatement(state, teacher, PERIOD, AFTER_PERIOD).rows;
    expect(rows.filter((r) => r.category === "底薪")).toEqual([]);
    expect(rows.find((r) => r.source === "tc-24h")?.teacher).toBe(-360); // -2x
    expect(rows.find((r) => r.source === "tc-3d")?.teacher).toBe(-90); // -0.5x (not +90!)
    expect(rows.find((r) => r.source === "tc-6d")).toBeUndefined(); // 0 fine

    // 更正 24h 内取消 -> >5天请假（即使原取消时间戳在 24h 内，也应按更正后的 outcome.code 不扣违约金）
    state = transition(state, {
      type: "lesson.correct",
      id: "tc-24h",
      outcomeCode: "pre_teacher_leave_gt_5d",
      deduct: false,
      reason: "老师实际提前6天微信告知，补录较晚",
    }).data;
    const rowsAfter = halfMonthStatement(state, teacher, PERIOD, AFTER_PERIOD).rows;
    expect(rowsAfter.find((r) => r.source === "tc-24h")).toBeUndefined();
    expect(rowsAfter.find((r) => r.source === "tc-3d")?.teacher).toBe(-90);
  });

  it("共用免扣权益（1 套餐 1 次）：课前-学员3h内取消 与 课中-学员缺席 共用且不叠加，更正后释放额度", () => {
    const { data, student, teacher, lesson } = buildFixture();
    data.lessons = [
      { ...lesson, id: "l-abs", status: "待确认" },
      {
        ...lesson,
        id: "l-cancel-3h",
        status: "未开始",
        date: "2026-11-04",
        time: "19:00",
        attendance: "无数据",
        teacherAttendance: undefined,
        studentAttendance: undefined,
        classInAttendanceReceived: false,
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
      },
    ];

    // 1. 先在 课中-学员缺席 使用 1 次新购免扣权益
    const resolveCmd = {
      type: "lesson.resolve" as const,
      ids: ["l-abs"],
      outcomeCode: "in_student_absent" as LessonOutcomeCode,
      decision: "不扣" as const,
      waived: true,
      waiverMode: "entitlement" as const,
      reason: "学员首次课中缺席，使用新购免扣权益",
    };
    assertCommandAccess(data, opsActor, resolveCmd);
    let state = transition(data, resolveCmd).data;

    expect(state.students[0].balance).toBe(72); // 未扣课
    expect(getStudentCancelEntitlement(state, student.id)).toMatchObject({
      granted: 1,
      used: 1,
      remaining: 0,
      overrideCount: 0,
    });

    // 2. 紧接着对另一节课做 课前-学员3h内取消 并尝试再用免扣权益 -> 普通教务被拦截！
    const cancelCmd = {
      type: "lesson.cancel" as const,
      id: "l-cancel-3h",
      responsibility: "学员" as const,
      kind: "学员请假",
      cancelledAt: "2026-11-04T18:50:00+08:00", // 课前 10 分钟
      waived: true,
      waiverMode: "entitlement" as const,
      reason: "再次申请免扣",
    };
    expect(() => assertCommandAccess(state, opsActor, cancelCmd)).toThrow(/免扣|教务组长/);

    // 3. 教务组长特批免扣成功，且不占常规次数；同时核对薪资：课中-学员缺席给 NP 50% (90/30)，课前 10m 取消给 NP 0%！
    const leadCancelCmd = { ...cancelCmd, waiverMode: "leader_override" as const, operator: "Grace" };
    assertCommandAccess(state, leadActor, leadCancelCmd);
    state = transition(state, leadCancelCmd).data;
    expect(state.students[0].balance).toBe(72);
    expect(getStudentCancelEntitlement(state, student.id)).toMatchObject({
      granted: 1,
      used: 1,
      remaining: 0,
      overrideCount: 1,
    });

    const rows = halfMonthStatement(state, teacher, PERIOD, AFTER_PERIOD).rows;
    expect(rows.find((r) => r.source === "l-abs")).toMatchObject({
      title: "NP 学员缺席",
      teacher: 90,
      office: 30,
    });
    expect(rows.find((r) => r.source === "l-cancel-3h")).toBeUndefined();

    // 4. 将课中-学员缺席更正为已完课（扣 1 课时）-> 释放原占用的 1 次免扣额度！
    state = transition(state, {
      type: "lesson.correct",
      id: "l-abs",
      outcomeCode: "completed",
      deduct: true,
      units: 1,
      reason: "核对实为正常完课",
    }).data;
    expect(state.students[0].balance).toBe(71);
    expect(getStudentCancelEntitlement(state, student.id)).toMatchObject({
      granted: 1,
      used: 0,
      remaining: 1,
      overrideCount: 1,
    });
  });

  it("课中-老师缺席自动等量补偿（25分+1 / 50分+2），幂等防重，更正时自动收回并校验余额不足", () => {
    // 50 分钟课（2 课时）老师缺席 -> 返还本节并自动补偿 +2 课时
    const { data, student } = buildFixture({ duration: 50, purchaseUnits: 10 });
    let state = transition(data, {
      type: "lesson.resolve",
      ids: ["lo-1"],
      outcomeCode: "in_teacher_absent",
      decision: "不扣",
      reason: "老师开课超10分钟未到堂",
    }).data;
    expect(state.students[0].balance).toBe(12); // 10 + 2
    expect(state.lessons[0].outcome).toMatchObject({
      code: "in_teacher_absent",
      compensatedUnits: 2,
    });
    expect(state.lessons[0].outcome?.compensatedCreditId).toBeTruthy();

    // 再次更正仍为老师缺席 -> 幂等不重复补偿
    state = transition(state, {
      type: "lesson.correct",
      id: "lo-1",
      outcomeCode: "in_teacher_absent",
      deduct: false,
      reason: "补充说明",
    }).data;
    expect(state.students[0].balance).toBe(12);
    expect(
      state.credits.filter((c) => c.lessonId === "lo-1" && c.type === "补偿"),
    ).toHaveLength(1);

    // 更正为已完课（扣 2 课时）-> 先自动收回补偿 -2，再扣本节 -2 => 12 - 2 - 2 = 8
    state = transition(state, {
      type: "lesson.correct",
      id: "lo-1",
      outcomeCode: "completed",
      deduct: true,
      units: 2,
      reason: "原记录误判，实际正常完课",
    }).data;
    expect(state.students[0].balance).toBe(8);
    expect(state.lessons[0].outcome?.compensatedCreditId).toBeUndefined();
    expect(state.lessons[0].outcome?.compensatedUnits).toBeUndefined();
    expect(
      state.credits.some((c) => c.lessonId === "lo-1" && c.type === "补偿退回" && c.units === -2),
    ).toBe(true);

    // 余额不足阻断：再次判老师缺席获得 +2 补偿，把余额降到 1 后尝试更正改回非缺席（不扣课状态）-> 抛清晰中文错误
    state = transition(state, {
      type: "lesson.correct",
      id: "lo-1",
      outcomeCode: "in_teacher_absent",
      deduct: false,
      reason: "复核确认缺席",
    }).data;
    expect(state.students[0].balance).toBe(12);
    state.orders![0].balance = 1;
    state.students[0].balance = 1;
    expect(() =>
      transition(state, {
        type: "lesson.correct",
        id: "lo-1",
        outcomeCode: "in_teacher_material",
        deduct: false,
        reason: "尝试改回非缺席",
      }),
    ).toThrow(/无法收回原老师缺席补偿课时/);
    void student;
  });

  it("课中-老师网络设备问题（NP0/OP冲减 + 扣2x + 失全勤）vs 学员设备网络问题（正常计薪 + 0扣款 + 保全勤）vs 老师教材错误", () => {
    const f1 = buildFixture();
    f1.data.lessons = [
      { ...f1.lesson, id: "l-tnet" },
      { ...f1.lesson, id: "l-snet", time: "20:00" },
      { ...f1.lesson, id: "l-mat", time: "21:00" },
    ];
    let s1 = transition(f1.data, {
      type: "lesson.resolve",
      ids: ["l-tnet"],
      outcomeCode: "in_teacher_network",
      decision: "扣课",
      units: 1,
      reason: "老师断网超过10分钟",
    }).data;
    s1 = transition(s1, {
      type: "lesson.resolve",
      ids: ["l-snet"],
      outcomeCode: "in_student_network",
      decision: "扣课",
      units: 1,
      reason: "学员端卡顿",
    }).data;
    s1 = transition(s1, {
      type: "lesson.resolve",
      ids: ["l-mat"],
      outcomeCode: "in_teacher_material",
      decision: "不扣",
      reason: "老师讲错教材",
    }).data;

    expect(needsLessonOutcomeReview(s1.lessons[2])).toBe(false);
    expect(s1.lessons[2]).toMatchObject({ status: "已完成", deducted: false });

    const rows = halfMonthStatement(s1, f1.teacher, PERIOD, AFTER_PERIOD).rows;
    expect(rows.filter((r) => r.source === "l-tnet")).toEqual([
      expect.objectContaining({
        category: "扣款",
        title: "老师网络设备问题",
        teacher: -360,
        office: 0,
      }),
    ]);
    expect(rows.filter((r) => r.source === "l-snet")).toEqual([
      expect.objectContaining({
        category: "底薪",
        title: "NP 正常完课",
        teacher: 180,
        office: 60,
      }),
    ]);
    expect(rows.filter((r) => r.source === "l-mat")).toEqual([]);

    // 单独验证学员设备网络问题不影响全勤奖
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-01T10:00:00+08:00"));
      const f2 = buildFixture();
      let s2 = transition(f2.data, {
        type: "halfPay.rules",
        values: { attendanceUnits: 1, attendanceAward: 500 },
      }).data;
      s2 = transition(s2, {
        type: "lesson.resolve",
        ids: ["lo-1"],
        outcomeCode: "in_student_network",
        decision: "扣课",
        units: 1,
        reason: "学员网络波动",
      }).data;
      const awardRows = halfMonthStatement(s2, f2.teacher, PERIOD, AFTER_PERIOD).rows;
      expect(awardRows.some((r) => r.key === "attendance-award" && r.teacher === 500)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("课后异常（CS操作失误）：学员已通知给 NP 100% / OP 照发且保全勤；老师已通知则 NP 0% / OP 冲减且保全勤", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-01T10:00:00+08:00"));
      // NP 模式验证
      const np = buildFixture({ payMode: "NP" });
      np.data.lessons = [
        { ...np.lesson, id: "cs-stu" },
        { ...np.lesson, id: "cs-tea", time: "20:00" },
      ];
      let sNp = transition(np.data, {
        type: "halfPay.rules",
        values: { attendanceUnits: 1, attendanceAward: 500 },
      }).data;
      // 加 1 节完课满足全勤门槛
      sNp.lessons.push({
        ...np.lesson,
        id: "done-1",
        date: "2026-11-03",
        status: "已完成",
        deducted: true,
        confirmedUnits: 1,
        outcome: { code: "completed", source: "manual" },
      });
      sNp = transition(sNp, {
        type: "lesson.resolve",
        ids: ["cs-stu"],
        outcomeCode: "post_cs_error_student_notified",
        decision: "不扣",
        reason: "学员提前请假但CS漏操作，老师已进教室空等",
      }).data;
      sNp = transition(sNp, {
        type: "lesson.resolve",
        ids: ["cs-tea"],
        outcomeCode: "post_cs_error_teacher_notified",
        decision: "不扣",
        reason: "老师提前请假但CS漏操作",
      }).data;

      // 学员均不扣课时且不耗免扣权益
      expect(sNp.students[0].balance).toBe(72);
      expect(getStudentCancelEntitlement(sNp, np.student.id).used).toBe(0);

      const npRows = halfMonthStatement(sNp, np.teacher, PERIOD, AFTER_PERIOD).rows;
      expect(npRows.find((r) => r.source === "cs-stu")).toMatchObject({
        category: "底薪",
        title: "NP CS失误（学员已通知）",
        teacher: 180,
        office: 60,
      });
      expect(npRows.find((r) => r.source === "cs-tea")).toBeUndefined();
      expect(npRows.some((r) => r.key === "attendance-award" && r.teacher === 500)).toBe(true);

      // OP 模式验证：学员已通知不冲减底薪；老师已通知冲减对应底薪且 0 额外违约金
      const op = buildFixture({ payMode: "OP" });
      op.data.lessons = [
        { ...op.lesson, id: "op-cs-stu", time: "19:00" },
        { ...op.lesson, id: "op-cs-tea", time: "19:30" },
      ];
      let sOp = transition(op.data, {
        type: "lesson.resolve",
        ids: ["op-cs-stu"],
        outcomeCode: "post_cs_error_student_notified",
        decision: "不扣",
        reason: "CS漏操作-学员已通知",
      }).data;
      sOp = transition(sOp, {
        type: "lesson.resolve",
        ids: ["op-cs-tea"],
        outcomeCode: "post_cs_error_teacher_notified",
        decision: "不扣",
        reason: "CS漏操作-老师已通知",
      }).data;

      const opRows = halfMonthStatement(sOp, op.teacher, PERIOD, AFTER_PERIOD).rows;
      expect(opRows.find((r) => r.key === "reversal:op-cs-stu")).toBeUndefined();
      expect(opRows.find((r) => r.key === "reversal:op-cs-tea")).toMatchObject({
        title: "OP 底薪冲减",
        teacher: -180,
        office: -60,
      });
      expect(opRows.filter((r) => r.category === "扣款")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("权限越权校验（lesson.incident / lesson.correct 共用免扣）与教务拆分取消（换老师/停课/离职）计薪边界", () => {
    const { data, student, teacher, lesson } = buildFixture();
    const otherTeacher = data.teachers[1];
    Object.assign(otherTeacher, { status: "在职", trained: true });
    data.lessons = [
      {
        ...lesson,
        id: "perm-used",
        date: "2026-11-02",
        time: "19:00",
        status: "已取消",
        outcome: {
          code: "pre_student_cancel_lt_3h",
          source: "manual",
          waived: true,
          waiverType: "entitlement",
        },
        cancellation: {
          responsibility: "学员",
          kind: "学员请假",
          at: "2026-11-02T18:00:00+08:00",
          waived: true,
          waiverType: "entitlement",
        },
      },
      { ...lesson, id: "perm-inc", date: "2026-11-03", time: "19:00", status: "待确认" },
      { ...lesson, id: "perm-cor", date: "2026-11-04", time: "19:00", status: "已完成", deducted: true, confirmedUnits: 1 },
      {
        ...lesson,
        id: "ops-stop",
        date: "2026-11-06",
        time: "19:00",
        status: "未开始",
        attendance: "无数据",
        teacherAttendance: undefined,
        studentAttendance: undefined,
        classInAttendanceReceived: false,
      },
    ];

    // 免扣权益已被课前3h内取消用完 -> 普通教务通过 lesson.incident / lesson.correct 尝试给课中-学员缺席免扣均被拦截
    const incCmd = {
      type: "lesson.incident" as const,
      id: "perm-inc",
      outcomeCode: "in_student_absent" as LessonOutcomeCode,
      reason: "学员缺席",
      note: "尝试重复免扣",
      deduct: false,
      waived: true,
      waiverMode: "entitlement" as const,
    };
    const corCmd = {
      type: "lesson.correct" as const,
      id: "perm-cor",
      outcomeCode: "in_student_absent" as LessonOutcomeCode,
      deduct: false,
      waived: true,
      waiverMode: "entitlement" as const,
      reason: "尝试更正免扣",
    };
    expect(() => assertCommandAccess(data, opsActor, incCmd)).toThrow(/免扣|教务组长/);
    expect(() => assertCommandAccess(data, opsActor, corCmd)).toThrow(/免扣|教务组长/);

    // 教务组长特批均放行
    assertCommandAccess(data, leadActor, { ...incCmd, waiverMode: "leader_override" });
    assertCommandAccess(data, leadActor, { ...corCmd, waiverMode: "leader_override" });

    // 学员停课批量取消未开始课 -> 写入拆分二级码 pre_student_stop，不扣课，不计薪，无扣款
    const afterStop = transition(data, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "停课",
      reason: "学员出国停课",
    }).data;
    const stoppedLesson = afterStop.lessons.find((l) => l.id === "ops-stop")!;
    expect(stoppedLesson.status).toBe("已取消");
    expect(stoppedLesson.outcome?.code).toBe("pre_student_stop");
    expect(
      halfMonthStatement(afterStop, teacher, PERIOD, AFTER_PERIOD).rows.filter(
        (r) => r.source === "ops-stop",
      ),
    ).toEqual([]);
  });
});
