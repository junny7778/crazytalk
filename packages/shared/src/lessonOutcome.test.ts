import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_NOW } from "./clock";
import { createSeed } from "./seed";
import {
  assertCommandAccess,
  CommandAccessError,
} from "./access";
import { autoSettleLessons, canAutoSettleLesson } from "./autoLessonSettlement";
import {
  findChangeTeacherBlockingLessons,
  findStudentLifecycleBlockingLessons,
  transition,
} from "./domain";
import { halfMonthStatement } from "./halfMonthPayroll";
import {
  LESSON_CANCEL_CATEGORY_META,
  LESSON_OUTCOME_META,
  deriveAttendanceOutcomeCode,
  lessonOutcomeSchema,
  resolveLessonOutcome,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import { getStudentCancelEntitlement } from "./packageBalances";
import { migrateStudentLifecyclePermission } from "./organization";
import {
  configureBusinessClock,
  permissionLabels,
  resetBusinessClock,
  type DemoState,
  type Lesson,
} from "./model";

function setupFixture(): {
  data: DemoState;
  studentId: string;
  teacherId: string;
  template: Lesson;
} {
  const data = createSeed();
  const student = data.students[0];
  const teacher = data.teachers[0];
  student.status = "在读";
  student.balance = 72;
  Object.assign(teacher, {
    payMode: "NP",
    rate: 180,
    startDate: "2026-10-01",
    status: "在职",
  });
  data.officePayRates = { [teacher.so]: 60 };
  data.packageBalanceVersion = 2;
  data.orders = [
    {
      id: "ord-new-72",
      studentIds: [student.id],
      units: 72,
      balance: 72,
      date: "2026-10-01",
      kind: "新购",
      channel: student.channel,
      project: student.project,
    },
  ];
  data.credits = [
    {
      id: "cred-new-72",
      orderId: "ord-new-72",
      purchaseId: "ord-new-72",
      purchaseStudentIds: [student.id],
      studentId: student.id,
      date: "2026-10-01",
      type: "新购",
      units: 72,
      balance: 72,
      note: "新购 72 课时",
      operator: "Rita",
    },
  ];
  data.lessons = [];
  data.leaves = [];
  data.feedback = [];
  data.actions = [];
  data.reports = [];
  data.halfMonthPayroll = [];
  data.payRuleChanges = [];

  const template: Lesson = {
    id: "l-template",
    studentId: student.id,
    teacherId: teacher.id,
    orderId: "ord-new-72",
    date: "2026-10-10",
    time: "19:00",
    duration: 25,
    plannedUnits: 1,
    kind: "固定课",
    material: "Wonders G1",
    status: "待确认",
    attendance: "正常",
    deducted: false,
    sync: "已同步",
    syncReason: "",
    leaveFlag: false,
    conflict: false,
    note: "",
    teacherIn: "19:00",
    teacherOut: "19:25",
    studentIn: "19:00",
    studentOut: "19:25",
    requiresScreenshot: false,
    classInAttendanceReceived: true,
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
  };

  return { data, studentId: student.id, teacherId: teacher.id, template };
}

describe("最终确认单 V3 · 三级课程状态、固定 PHP 薪资、3h 拦截与前置清课规则", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(DEMO_NOW);
    configureBusinessClock(DEMO_NOW);
  });

  afterEach(() => {
    resetBusinessClock();
    vi.restoreAllMocks();
  });

  it("1. 全部 19 个二级码 + 9 个三级业务分类独立解析，旧版存储数据可无损兼容映射", () => {
    const { template } = setupFixture();

    const preTeacher: Lesson = {
      ...template,
      id: "l-pre-t",
      status: "已取消",
      outcome: {
        code: "pre_teacher_cancel_1_5d",
        category: "teacher_schedule_adjust",
        source: "system",
      },
    };
    const r1 = resolveLessonOutcome(preTeacher);
    expect(r1.primary).toBe("课前取消");
    expect(r1.subLabel).toBe("老师取消1-5天");
    expect(r1.category).toBe("teacher_schedule_adjust");
    expect(r1.categoryLabel).toBe("老师课表调整");

    const preStudent: Lesson = {
      ...template,
      id: "l-pre-s",
      status: "已取消",
      outcome: {
        code: "pre_student_cancel_gt_3h",
        category: "student_refund",
        source: "manual",
      },
    };
    const r2 = resolveLessonOutcome(preStudent);
    expect(r2.primary).toBe("课前取消");
    expect(r2.subLabel).toBe("学员3h前取消");
    expect(r2.categoryLabel).toBe("退费");

    // 历史旧码通过 Zod schema 与 resolveLessonOutcome 自动无损兼容
    expect(
      lessonOutcomeSchema.parse({
        code: "in_teacher_late",
        source: "manual",
        minutes: 4,
      }),
    ).toMatchObject({ code: "completed_teacher_late", minutes: 4 });
    expect(
      lessonOutcomeSchema.parse({
        code: "in_student_network",
        source: "manual",
      }),
    ).toMatchObject({ code: "completed_student_network" });
    expect(
      lessonOutcomeSchema.parse({
        code: "pre_change_teacher",
        source: "system",
      }),
    ).toMatchObject({
      code: "pre_student_cancel_gt_3h",
      category: "change_teacher",
    });
    expect(
      lessonOutcomeSchema.parse({
        code: "post_cs_error_student_notified",
        source: "manual",
      }),
    ).toMatchObject({ code: "post_error_student_notified" });

    expect(Object.keys(LESSON_OUTCOME_META)).toHaveLength(19);
    expect(Object.keys(LESSON_CANCEL_CATEGORY_META)).toHaveLength(9);
  });

  it("2. 固定 PHP 金额薪资矩阵（含 50 分钟 2 课时 ×2、NP 学员缺席/操作失误固定 50p 且 SO=0、PAB 全勤影响）", () => {
    const { data, teacherId, template } = setupFixture();
    const t = data.teachers.find((item) => item.id === teacherId)!;

    data.lessons = [
      // 25m 老师取消 24h 内 -> -100 php
      {
        ...template,
        id: "p-tc-24h-25",
        date: "2026-10-02",
        status: "已取消",
        outcome: { code: "pre_teacher_cancel_24h", category: "teacher_leave", source: "system" },
      },
      // 50m (2课时) 老师取消 24h 内 -> -200 php
      {
        ...template,
        id: "p-tc-24h-50",
        date: "2026-10-03",
        duration: 50,
        plannedUnits: 2,
        status: "已取消",
        outcome: { code: "pre_teacher_cancel_24h", category: "teacher_schedule_adjust", source: "system" },
      },
      // 50m 老师取消 1-5 天 -> -100 php (50 * 2)
      {
        ...template,
        id: "p-tc-15d-50",
        date: "2026-10-04",
        duration: 50,
        plannedUnits: 2,
        status: "已取消",
        outcome: { code: "pre_teacher_cancel_1_5d", category: "teacher_leave", source: "system" },
      },
      // 50m 老师缺席 -> -400 php (200 * 2)
      {
        ...template,
        id: "p-tabs-50",
        date: "2026-10-05",
        duration: 50,
        plannedUnits: 2,
        status: "已完成",
        outcome: { code: "in_teacher_absent", source: "manual" },
      },
      // 25m 老师学员缺席 -> -200 php
      {
        ...template,
        id: "p-both-25",
        date: "2026-10-06",
        status: "已完成",
        outcome: { code: "in_both_absent", source: "manual" },
      },
      // 50m 老师网络设备问题 -> -200 php (100 * 2)
      {
        ...template,
        id: "p-tnet-50",
        date: "2026-10-07",
        duration: 50,
        plannedUnits: 2,
        status: "已完成",
        outcome: { code: "in_teacher_network", source: "manual" },
      },
      // 25m 课中-老师早退 (≥5分) -> 不计薪，无额外违约扣款
      {
        ...template,
        id: "p-tearly-in",
        date: "2026-10-08",
        status: "已完成",
        outcome: { code: "in_teacher_early", source: "manual", minutes: 6 },
      },
      // 50m 课中-学员缺席 -> NP +100 php (50 * 2), SO = 0
      {
        ...template,
        id: "p-sabs-50",
        date: "2026-10-09",
        duration: 50,
        plannedUnits: 2,
        status: "已完成",
        outcome: { code: "in_student_absent", source: "manual" },
      },
      // 25m 课后-操作失误-学员已通知 -> NP +50 php, SO = 0
      {
        ...template,
        id: "p-err-stu-25",
        date: "2026-10-10",
        status: "已完成",
        outcome: { code: "post_error_student_notified", source: "manual" },
      },
      // 25m 课后-操作失误-老师已通知 -> 不计薪不扣款
      {
        ...template,
        id: "p-err-tea-25",
        date: "2026-10-11",
        status: "已完成",
        outcome: { code: "post_error_teacher_notified", source: "manual" },
      },
      // 25m 完课-学员迟到 & 完课-学员早退 & 完课-学员设备网络问题 -> 正常计薪 (180 / 60)
      {
        ...template,
        id: "p-slate",
        date: "2026-10-12",
        status: "已完成",
        deducted: true,
        confirmedUnits: 1,
        outcome: { code: "completed_student_late", source: "system" },
      },
      {
        ...template,
        id: "p-searly",
        date: "2026-10-13",
        status: "已完成",
        deducted: true,
        confirmedUnits: 1,
        outcome: { code: "completed_student_early", source: "system" },
      },
      {
        ...template,
        id: "p-snet",
        date: "2026-10-14",
        status: "已完成",
        deducted: true,
        confirmedUnits: 1,
        outcome: { code: "completed_student_network", source: "manual" },
      },
    ];

    const stmt = halfMonthStatement(
      data,
      t,
      "2026-10-1",
      Date.parse("2026-10-16T01:00:00+08:00"),
    );
    const bySrc = (id: string) => stmt.rows.filter((r) => r.source === id);

    expect(bySrc("p-tc-24h-25").map((r) => [r.category, r.teacher])).toEqual([["扣款", -100]]);
    expect(bySrc("p-tc-24h-50").map((r) => [r.category, r.teacher])).toEqual([["扣款", -200]]);
    expect(bySrc("p-tc-15d-50").map((r) => [r.category, r.teacher])).toEqual([["扣款", -100]]);
    expect(bySrc("p-tabs-50").map((r) => [r.category, r.teacher])).toEqual([["扣款", -400]]);
    expect(bySrc("p-both-25").map((r) => [r.category, r.teacher])).toEqual([["扣款", -200]]);
    expect(bySrc("p-tnet-50").map((r) => [r.category, r.teacher])).toEqual([["扣款", -200]]);
    expect(bySrc("p-tearly-in")).toEqual([]); // 不计薪无罚款
    expect(bySrc("p-sabs-50")).toMatchObject([
      { category: "底薪", title: "NP 学员缺席", teacher: 100, office: 0 },
    ]);
    expect(bySrc("p-err-stu-25")).toMatchObject([
      { category: "底薪", title: "NP 操作失误（学员已通知）", teacher: 50, office: 0 },
    ]);
    expect(bySrc("p-err-tea-25")).toEqual([]);
    expect(bySrc("p-slate")).toMatchObject([{ category: "底薪", teacher: 180, office: 60 }]);
    expect(bySrc("p-searly")).toMatchObject([{ category: "底薪", teacher: 180, office: 60 }]);
    expect(bySrc("p-snet")).toMatchObject([{ category: "底薪", teacher: 180, office: 60 }]);

    // 验证「课后-操作失误-老师已通知」会取消全勤奖（PAB），而「操作失误-学员已通知」不影响 PAB
    const pabFixture = setupFixture();
    const pabTeacher = pabFixture.data.teachers[0];
    pabFixture.data.payRuleChanges = [
      { at: "2026-10-01T00:00:00+08:00", values: { ...halfMonthStatement(pabFixture.data, pabTeacher, "2026-10-1").rules, attendanceUnits: 1 } },
    ];
    pabFixture.data.lessons = [
      { ...pabFixture.template, id: "pab-ok", date: "2026-10-02", status: "已完成", deducted: true, confirmedUnits: 1, outcome: { code: "completed", source: "system" } },
      { ...pabFixture.template, id: "pab-stu-err", date: "2026-10-03", status: "已完成", deducted: false, outcome: { code: "post_error_student_notified", source: "manual" } },
    ];
    const withPab = halfMonthStatement(pabFixture.data, pabTeacher, "2026-10-1", Date.parse("2026-10-16T01:00:00+08:00"));
    expect(withPab.rows.some((r) => r.key === "attendance-award")).toBe(true);

    pabFixture.data.lessons.push({
      ...pabFixture.template,
      id: "pab-tea-err",
      date: "2026-10-04",
      status: "已完成",
      deducted: false,
      outcome: { code: "post_error_teacher_notified", source: "manual" },
    });
    const noPab = halfMonthStatement(pabFixture.data, pabTeacher, "2026-10-1", Date.parse("2026-10-16T01:00:00+08:00"));
    expect(noPab.rows.some((r) => r.key === "attendance-award")).toBe(false);
  });

  it("3. 迟到上限 18p、早退 5 分钟分段（<5分上限 10p vs ≥5分课中早退返课时不计薪）、迟到>早退优先级", () => {
    const { data, teacherId, template } = setupFixture();
    const t = data.teachers.find((item) => item.id === teacherId)!;

    data.lessons = [
      // 同时迟到 3 分钟 + 轻微早退 2 分钟（<5分）：迟到 > 早退，仅扣迟到 6p（不叠加早退 4p）
      {
        ...template,
        id: "t-late-and-mild-early",
        date: "2026-10-02",
        status: "待确认",
        classInAttendanceReceived: true,
        teacherAttendance: ["迟到"],
        studentAttendance: ["正常"],
        classInTeacherLateSeconds: 180,
        classInTeacherEarlySeconds: 120,
        classInTeacherLateMinutes: 3,
        classInTeacherEarlyMinutes: 2,
        classInTeacherExceptionMinutes: 3,
      },
      // 完课-老师早退 4分50秒（<300秒，向上取整 5 分钟）：上限 10p，正常计薪
      {
        ...template,
        id: "t-mild-early-cap",
        date: "2026-10-03",
        status: "待确认",
        classInAttendanceReceived: true,
        teacherAttendance: ["早退"],
        studentAttendance: ["正常"],
        classInTeacherLateSeconds: 0,
        classInTeacherEarlySeconds: 290,
        classInTeacherEarlyMinutes: 5,
        classInTeacherExceptionMinutes: 5,
      },
      // 完课-老师迟到 9分50秒（<600秒，向上取整 10 分钟）：上限 18p，正常计薪
      {
        ...template,
        id: "t-late-cap",
        date: "2026-10-04",
        status: "待确认",
        classInAttendanceReceived: true,
        teacherAttendance: ["迟到"],
        studentAttendance: ["正常"],
        classInTeacherLateSeconds: 590,
        classInTeacherEarlySeconds: 0,
        classInTeacherLateMinutes: 10,
        classInTeacherExceptionMinutes: 10,
      },
      // 课中-老师早退 5分00秒（>=300秒）：不计薪，无罚款
      {
        ...template,
        id: "t-severe-early",
        date: "2026-10-05",
        status: "待确认",
        classInAttendanceReceived: true,
        teacherAttendance: ["早退"],
        studentAttendance: ["正常"],
        classInTeacherLateSeconds: 0,
        classInTeacherEarlySeconds: 300,
        classInTeacherEarlyMinutes: 5,
        classInTeacherExceptionMinutes: 5,
      },
    ];

    expect(deriveAttendanceOutcomeCode(data.lessons[0])).toBe("completed_teacher_late");
    expect(deriveAttendanceOutcomeCode(data.lessons[1])).toBe("completed_teacher_early");
    expect(deriveAttendanceOutcomeCode(data.lessons[2])).toBe("completed_teacher_late");
    expect(deriveAttendanceOutcomeCode(data.lessons[3])).toBe("in_teacher_early");

    const stmt = halfMonthStatement(
      data,
      t,
      "2026-10-1",
      Date.parse("2026-10-16T01:00:00+08:00"),
    );
    const bySrc = (id: string) => stmt.rows.filter((r) => r.source === id);
    expect(bySrc("t-late-and-mild-early").map((r) => [r.category, r.title, r.teacher])).toEqual([
      ["扣款", "老师迟到", -6],
      ["底薪", "NP 正常完课", 180],
    ]);
    expect(bySrc("t-mild-early-cap").map((r) => [r.category, r.title, r.teacher])).toEqual([
      ["扣款", "老师早退", -10],
      ["底薪", "NP 正常完课", 180],
    ]);
    expect(bySrc("t-late-cap").map((r) => [r.category, r.title, r.teacher])).toEqual([
      ["扣款", "老师迟到", -18],
      ["底薪", "NP 正常完课", 180],
    ]);
    expect(bySrc("t-severe-early")).toEqual([]);

    // 自动判定：完课-*（含老师迟到/轻微早退/学员迟到/学员早退）自动完结扣课；课中-老师早退(>=5分)系统直接判定不扣课，后续人工可更正
    const autoNow = Date.parse("2026-10-10T00:00:00+08:00");
    expect(canAutoSettleLesson(data.lessons[0], autoNow)).toBe(true);
    expect(canAutoSettleLesson(data.lessons[1], autoNow)).toBe(true);
    expect(canAutoSettleLesson(data.lessons[3], autoNow)).toBe(true);
    const settled = autoSettleLessons(data, autoNow);
    expect(settled.lessons.find((l) => l.id === "t-late-and-mild-early")?.outcome?.code).toBe("completed_teacher_late");
    expect(settled.lessons.find((l) => l.id === "t-mild-early-cap")?.outcome?.code).toBe("completed_teacher_early");
    expect(settled.lessons.find((l) => l.id === "t-severe-early")).toMatchObject({
      status: "已完成",
      deducted: false,
      outcome: expect.objectContaining({
        code: "in_teacher_early",
        source: "system",
        minutes: 5,
      }),
    });

    // 人工后续更正系统自动判定的课中-老师早退 -> 正常完课并补扣课时
    const correctedEarly = transition(settled, {
      type: "lesson.correct",
      id: "t-severe-early",
      outcomeCode: "completed",
      deduct: true,
      units: 1,
      reason: "核实后为系统计时偏差，更正为正常完课",
    }).data;
    expect(correctedEarly.lessons.find((l) => l.id === "t-severe-early")).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1,
      outcome: expect.objectContaining({ code: "completed", source: "manual" }),
    });
  });

  it("4. 老师缺席自动补偿与更正冲回、老师网络问题改为返还 1 课时、三方共用 1 套餐 1 次免扣池", () => {
    const { data, studentId, template } = setupFixture();
    data.lessons = [
      { ...template, id: "l-tnet", date: "2026-10-08", status: "待确认" },
      { ...template, id: "l-both-1", date: "2026-10-09", status: "待确认", teacherAttendance: ["缺席"], studentAttendance: ["缺席"] },
      { ...template, id: "l-sabs-2", date: "2026-10-10", status: "待确认", teacherAttendance: ["正常"], studentAttendance: ["缺席"] },
      { ...template, id: "l-tabs-50", date: "2026-10-11", duration: 50, plannedUnits: 2, status: "待确认" },
    ];

    // 4a. 课中-老师网络设备问题：默认返还学员 1 课时（不扣课）
    let state = transition(data, {
      type: "lesson.resolve",
      ids: ["l-tnet"],
      decision: "不扣",
      outcomeCode: "in_teacher_network",
      reason: "老师端断网",
    }).data;
    expect(state.lessons.find((l) => l.id === "l-tnet")?.deducted).toBe(false);
    expect(state.students[0].balance).toBe(72);

    // 4b. 课中-老师学员缺席：使用新购 1 次免扣权益 -> 不扣课、无补偿，消耗共用额度（剩余 0/1）
    state = transition(state, {
      type: "lesson.resolve",
      ids: ["l-both-1"],
      decision: "不扣",
      outcomeCode: "in_both_absent",
      waiverMode: "entitlement",
      reason: "师生均未进教室，使用套餐免扣",
    }).data;
    expect(state.lessons.find((l) => l.id === "l-both-1")?.outcome).toMatchObject({
      code: "in_both_absent",
      waived: true,
      waiverType: "entitlement",
    });
    expect(state.lessons.find((l) => l.id === "l-both-1")?.outcome?.compensatedUnits).toBeUndefined();
    expect(getStudentCancelEntitlement(state, studentId).remaining).toBe(0);

    // 4c. 同套餐再遇课中-学员缺席：共用额度已用完，无法再次使用 entitlement
    expect(() =>
      transition(state, {
        type: "lesson.resolve",
        ids: ["l-sabs-2"],
        decision: "不扣",
        outcomeCode: "in_student_absent",
        waiverMode: "entitlement",
        reason: "尝试重复使用免扣",
      }),
    ).toThrow("当前学员没有可用的新购免扣权益");

    // 4d. 50 分钟课老师缺席 -> 自动补偿 +2（72 -> 74），更正为老师学员缺席后自动收回补偿 -2（74 -> 72）并默认扣 2 课时（72 -> 70）
    state = transition(state, {
      type: "lesson.resolve",
      ids: ["l-tabs-50"],
      decision: "不扣",
      outcomeCode: "in_teacher_absent",
      reason: "50分钟课老师缺席",
    }).data;
    expect(state.students[0].balance).toBe(74);
    expect(state.lessons.find((l) => l.id === "l-tabs-50")?.outcome?.compensatedUnits).toBe(2);

    state = transition(state, {
      type: "lesson.correct",
      id: "l-tabs-50",
      outcomeCode: "in_both_absent",
      deduct: true,
      units: 2,
      reason: "复核发现学员也缺席，更正为老师学员缺席",
    }).data;
    expect(state.students[0].balance).toBe(70);
    expect(state.lessons.find((l) => l.id === "l-tabs-50")?.outcome?.compensatedUnits).toBeUndefined();
  });

  it("5. 课前 3h 硬拦截：老师 <3h 不可取消、调课 <3h 禁止、学员 <3h 仅权益/组长特批免扣可取消（不可扣课取消）", () => {
    const { data, studentId, teacherId, template } = setupFixture();
    const t = data.teachers.find((item) => item.id === teacherId)!;
    // 确保老师全周可用便于调课校验
    t.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      start: "08:00",
      end: "22:00",
    }));
    const opsAccount =
      data.accounts.find((a) => a.id === data.students[0].ownerAccountId) ??
      data.accounts.find((a) => a.roleId === "ops")!;
    const leadAccount =
      data.accounts.find(
        (a) => a.roleId === "ops_lead" && a.team === opsAccount.team,
      ) ?? data.accounts.find((a) => a.roleId === "ops_lead")!;
    data.students[0].ownerAccountId = opsAccount.id;
    data.students[0].owner = opsAccount.name;
    opsAccount.team = leadAccount.team;
    opsAccount.group = leadAccount.group;
    const opsIdentity = {
      accountId: opsAccount.id,
      roleId: opsAccount.roleId,
      name: opsAccount.name,
      permissions: ["student.reschedule"],
    };
    const leadIdentity = {
      accountId: leadAccount.id,
      roleId: leadAccount.roleId,
      name: leadAccount.name,
      permissions: ["student.reschedule", "lesson.waive_extra"],
    };

    // DEMO_NOW = 2026-10-31T18:00:00+08:00 -> 20:00 距开课 2 小时 (<3h)，22:00 距开课 4 小时 (>=3h)
    data.lessons = [
      { ...template, id: "l-in-2h-a", date: "2026-10-31", time: "20:00", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
      { ...template, id: "l-in-2h-b", date: "2026-10-31", time: "20:30", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
      { ...template, id: "l-in-4h", date: "2026-10-31", time: "22:00", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
    ];

    // 5a. 系统已全面取消单节调课功能（无论学员还是老师、无论距开课多久均拦截）
    expect(() =>
      transition(data, {
        type: "lesson.reschedule",
        id: "l-in-2h-a",
        date: "2026-11-02",
        time: "19:00",
        teacherId,
        responsibility: "学员",
        reason: "3h内尝试调课",
      }),
    ).toThrow("系统已取消单节调课功能，请先取消原课程，再重新排课");
    expect(() =>
      transition(data, {
        type: "lesson.reschedule",
        id: "l-in-4h",
        date: "2026-11-02",
        time: "19:00",
        teacherId,
        responsibility: "老师",
        reason: "常规提前尝试调课",
      }),
    ).toThrow("系统已取消单节调课功能，请先取消原课程，再重新排课");

    // 5b. 3h 内禁止老师取消
    expect(() =>
      transition(data, {
        type: "lesson.cancel",
        id: "l-in-2h-a",
        responsibility: "老师",
        kind: "老师请假/取消",
        outcomeCategory: "teacher_leave",
        reason: "老师临时请假",
      }),
    ).toThrow("距离开课不足 3 小时，老师侧不允许取消课程");

    // 5c. 3h 内禁止 CS 选换老师/换时间/停课/退费取消
    expect(() =>
      transition(data, {
        type: "lesson.cancel",
        id: "l-in-2h-a",
        responsibility: "学员",
        kind: "换老师",
        outcomeCategory: "change_teacher",
        reason: "3h内换老师取消",
      }),
    ).toThrow("距离开课不足 3 小时，不支持因换老师/换时间/停课/退费取消课程");

    // 5d. 3h 内禁止普通 CS 选择「不豁免扣课取消」
    expect(() =>
      transition(data, {
        type: "lesson.cancel",
        id: "l-in-2h-a",
        responsibility: "学员",
        kind: "学员取消",
        waiverMode: "none",
        reason: "尝试3h内直接扣课取消",
      }),
    ).toThrow("不可扣课取消");

    // 5e. 学员有 1 次新购免扣权益 -> 3h 内允许免扣取消并消耗权益（余额不变 72）
    const afterFirst = transition(data, {
      type: "lesson.cancel",
      id: "l-in-2h-a",
      responsibility: "学员",
      kind: "学员取消",
      waiverMode: "entitlement",
      reason: "3h内使用免扣权益取消",
    }).data;
    expect(afterFirst.students[0].balance).toBe(72);
    expect(afterFirst.lessons.find((l) => l.id === "l-in-2h-a")?.outcome).toMatchObject({
      code: "pre_student_cancel_lt_3h",
      category: "student_cancel",
      waived: true,
      waiverType: "entitlement",
    });
    expect(getStudentCancelEntitlement(afterFirst, studentId).remaining).toBe(0);

    // 5f. 权益耗尽后，普通 CS 对第二节 3h 内课程不可取消（access + domain 双重拦截）
    expect(() =>
      assertCommandAccess(afterFirst, opsIdentity, {
        type: "lesson.cancel",
        id: "l-in-2h-b",
        responsibility: "学员",
        kind: "学员取消",
        reason: "无权益尝试取消",
      }),
    ).toThrow(CommandAccessError);
    expect(() =>
      transition(afterFirst, {
        type: "lesson.cancel",
        id: "l-in-2h-b",
        responsibility: "学员",
        kind: "学员取消",
        reason: "无权益尝试取消",
      }),
    ).toThrow("不可取消");

    // 5g. 教务组长（ops_lead）特批免扣取消 -> 允许通过且不扣课时
    expect(() =>
      assertCommandAccess(afterFirst, leadIdentity, {
        type: "lesson.cancel",
        id: "l-in-2h-b",
        responsibility: "学员",
        kind: "学员取消",
        waiverMode: "leader_override",
        reason: "组长特批免扣取消",
      }),
    ).not.toThrow();
    const afterOverride = transition(afterFirst, {
      type: "lesson.cancel",
      id: "l-in-2h-b",
      responsibility: "学员",
      kind: "学员取消",
      waiverMode: "leader_override",
      reason: "组长特批免扣取消",
      operator: leadAccount.name,
    }).data;
    expect(afterOverride.students[0].balance).toBe(72);
    expect(afterOverride.lessons.find((l) => l.id === "l-in-2h-b")?.outcome).toMatchObject({
      code: "pre_student_cancel_lt_3h",
      category: "student_cancel",
      waived: true,
      waiverType: "leader_override",
    });

    // 5h. >=3h 的课允许 CS 以「换老师」免费取消（不耗免扣权益）
    const after4h = transition(afterOverride, {
      type: "lesson.cancel",
      id: "l-in-4h",
      responsibility: "学员",
      kind: "换老师",
      outcomeCategory: "change_teacher",
      reason: "提前4小时换老师取消",
    }).data;
    expect(after4h.lessons.find((l) => l.id === "l-in-4h")?.outcome).toMatchObject({
      code: "pre_student_cancel_gt_3h",
      category: "change_teacher",
    });
  });

  it("6. 换老师 / 停课 / 结课 / 退费前置清课拦截：未取消未开始课程前禁止操作，取消后可正常办理", () => {
    const { data, studentId, teacherId, template } = setupFixture();
    data.students[0].teacherId = teacherId;
    data.lessons = [
      {
        ...template,
        id: "l-future-block",
        date: "2026-11-05",
        time: "19:00",
        status: "未开始",
        classInAttendanceReceived: false,
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
      },
    ];

    expect(findChangeTeacherBlockingLessons(data, studentId, teacherId)).toHaveLength(1);
    expect(findStudentLifecycleBlockingLessons(data, studentId, "停课")).toHaveLength(1);
    expect(findStudentLifecycleBlockingLessons(data, studentId, "结课")).toHaveLength(1);
    expect(findStudentLifecycleBlockingLessons(data, studentId, "退费")).toHaveLength(1);

    expect(() =>
      transition(data, {
        type: "lesson.changeTeacher",
        studentId,
        originalTeacherId: teacherId,
        reason: "换老师",
      }),
    ).toThrow("请先取消相关课程后再办理换老师");

    for (const status of ["停课", "结课", "退费"] as const) {
      expect(() =>
        transition(data, {
          type: "student.lifecycle",
          studentId,
          status,
          reason: `申请${status}`,
        }),
      ).toThrow(`请先取消相关课程后再办理${status}`);
    }

    // 先取消该未开始课程（≥3h，选 换老师），即使 ClassIn 取消同步仍处于 pending，也不应误拦截换老师与停课
    const afterCancel = transition(data, {
      type: "lesson.cancel",
      id: "l-future-block",
      responsibility: "学员",
      kind: "换老师",
      outcomeCategory: "change_teacher",
      reason: "换老师先取消课程",
    }).data;
    const cancelledLesson = afterCancel.lessons.find((l) => l.id === "l-future-block")!;
    cancelledLesson.sync = "处理中";
    cancelledLesson.syncState = "pending";
    expect(findChangeTeacherBlockingLessons(afterCancel, studentId, teacherId)).toHaveLength(0);
    expect(findStudentLifecycleBlockingLessons(afterCancel, studentId, "退费")).toHaveLength(0);
    const afterChangeTeacher = transition(afterCancel, {
      type: "lesson.changeTeacher",
      studentId,
      originalTeacherId: teacherId,
      reason: "换老师",
    }).data;
    expect(afterChangeTeacher.students[0].teacherId).toBe("");

    const afterStop = transition(afterChangeTeacher, {
      type: "student.lifecycle",
      studentId,
      status: "停课",
      reason: "课程已清完，办理停课",
    }).data;
    expect(afterStop.students[0].status).toBe("停课");
  });

  it("7. 老师离职两阶段自动批量取消：按「发起离职申请时间 requestedAt」算提前量归档并按固定 PHP 扣款", () => {
    const { data, studentId, teacherId, template } = setupFixture();
    // DEMO_TODAY = 2026-10-31, DEMO_NOW = 2026-10-31T18:00:00+08:00
    // 发起离职（10-31 18:00），设离职生效日 = 2026-10-31（当天生效日后 11-01/11-03/11-08 均需取消）：
    // - 11-01 10:00 距 10-31 18:00 = 16h (<=24h) -> pre_teacher_cancel_24h (-100 php)
    // - 11-03 19:00 距 10-31 18:00 = 73h (1-5天) -> pre_teacher_cancel_1_5d (-50 php)
    // - 11-08 19:00 距 10-31 18:00 = 8天 (>5天)  -> pre_teacher_leave_gt_5d (0 php)
    data.lessons = [
      { ...template, id: "ob-24h", date: "2026-11-01", time: "10:00", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
      { ...template, id: "ob-15d", date: "2026-11-03", time: "19:00", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
      { ...template, id: "ob-gt5d", date: "2026-11-08", time: "19:00", status: "未开始", classInAttendanceReceived: false, teacherIn: "", teacherOut: "", studentIn: "", studentOut: "" },
    ];

    let state = transition(data, {
      type: "teacher.offboard",
      teacherId,
      effectiveDate: "2026-10-31",
      reason: "紧急个人原因离职",
    }).data;
    expect(state.teachers[0].status).toBe("待离职");

    // CS 勾选通知学员 -> 触发 confirmTeacherOffboard 自动取消生效日后课程
    state = transition(state, {
      type: "teacher.offboard.notifyStudent",
      teacherId,
      studentId,
      notified: true,
    }).data;

    expect(state.lessons.find((l) => l.id === "ob-24h")?.outcome).toMatchObject({
      code: "pre_teacher_cancel_24h",
      category: "teacher_offboard",
    });
    expect(state.lessons.find((l) => l.id === "ob-15d")?.outcome).toMatchObject({
      code: "pre_teacher_cancel_1_5d",
      category: "teacher_offboard",
    });
    expect(state.lessons.find((l) => l.id === "ob-gt5d")?.outcome).toMatchObject({
      code: "pre_teacher_leave_gt_5d",
      category: "teacher_offboard",
    });
    expect(state.lessons.find((l) => l.id === "ob-24h")?.cancellation?.waived).toBe(false);

    // 核验 2026-11-1 半月工资单：ob-24h 扣 -100，ob-15d 扣 -50，ob-gt5d 0 扣款
    const stmt = halfMonthStatement(
      state,
      state.teachers[0],
      "2026-11-1",
      Date.parse("2026-11-16T01:00:00+08:00"),
    );
    expect(stmt.rows.find((r) => r.source === "ob-24h")).toMatchObject({
      category: "扣款",
      title: "老师取消24h内",
      teacher: -100,
    });
    expect(stmt.rows.find((r) => r.source === "ob-15d")).toMatchObject({
      category: "扣款",
      title: "老师取消1-5天",
      teacher: -50,
    });
    expect(stmt.rows.find((r) => r.source === "ob-gt5d")).toBeUndefined();
  });

  it("8. 权限拆分：取消课程与换老师（student.reschedule）、停课/复课/结课（student.lifecycle）与退费（student.refund）独立鉴权并平滑迁移", () => {
    const { data, studentId, teacherId, template } = setupFixture();
    expect(permissionLabels["student.reschedule"]).toBe("取消课程与换老师");
    expect(permissionLabels["student.lifecycle"]).toBe("停课/复课/结课");

    const opsAccount = data.accounts.find((a) => a.roleId === "ops")!;
    data.students[0].ownerAccountId = opsAccount.id;
    data.students[0].owner = opsAccount.name;
    data.lessons = [
      {
        ...template,
        id: "perm-lesson-1",
        date: "2026-11-05",
        time: "19:00",
        status: "未开始",
        classInAttendanceReceived: false,
      },
    ];

    data.roles.push(
      {
        id: "role-only-cancel",
        name: "仅取消与换老师",
        description: "仅取消课程与换老师",
        scope: "全部",
        permissions: ["student.reschedule"],
      },
      {
        id: "role-only-lifecycle",
        name: "仅停复结课",
        description: "仅停课复课结课",
        scope: "全部",
        permissions: ["student.lifecycle"],
      },
      {
        id: "role-only-refund",
        name: "仅退费",
        description: "仅退费停用",
        scope: "全部",
        permissions: ["student.refund"],
      },
    );
    data.accounts.push(
      { ...opsAccount, id: "acc-only-cancel", roleId: "role-only-cancel", scope: "全部" },
      { ...opsAccount, id: "acc-only-lifecycle", roleId: "role-only-lifecycle", scope: "全部" },
      { ...opsAccount, id: "acc-only-refund", roleId: "role-only-refund", scope: "全部" },
    );

    const onlyCancelIdentity = {
      accountId: "acc-only-cancel",
      roleId: "role-only-cancel",
      scope: "全部" as const,
      name: opsAccount.name,
      permissions: ["student.reschedule"],
    };
    const onlyLifecycleIdentity = {
      accountId: "acc-only-lifecycle",
      roleId: "role-only-lifecycle",
      scope: "全部" as const,
      name: opsAccount.name,
      permissions: ["student.lifecycle"],
    };
    const onlyRefundIdentity = {
      accountId: "acc-only-refund",
      roleId: "role-only-refund",
      scope: "全部" as const,
      name: opsAccount.name,
      permissions: ["student.refund"],
    };

    // 仅有 student.reschedule：可取消课程、可换老师，不可办停课/结课/退费
    expect(() =>
      assertCommandAccess(data, onlyCancelIdentity, {
        type: "lesson.cancel",
        id: "perm-lesson-1",
        responsibility: "学员",
        kind: "学员请假",
        reason: "正常请假",
      }),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(data, onlyCancelIdentity, {
        type: "lesson.changeTeacher",
        studentId,
        originalTeacherId: teacherId,
        reason: "换老师",
      }),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(data, onlyCancelIdentity, {
        type: "student.lifecycle",
        studentId,
        status: "停课",
        reason: "申请停课",
      }),
    ).toThrow(CommandAccessError);
    expect(() =>
      assertCommandAccess(data, onlyCancelIdentity, {
        type: "student.lifecycle",
        studentId,
        status: "退费",
        reason: "申请退费",
      }),
    ).toThrow(CommandAccessError);

    // 仅有 student.lifecycle：可办停课/结课/复课，不可取消课程、不可退费
    expect(() =>
      assertCommandAccess(data, onlyLifecycleIdentity, {
        type: "student.lifecycle",
        studentId,
        status: "停课",
        reason: "申请停课",
      }),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(data, onlyLifecycleIdentity, {
        type: "student.lifecycle",
        studentId,
        status: "退费",
        reason: "申请退费",
      }),
    ).toThrow(CommandAccessError);
    expect(() =>
      assertCommandAccess(data, onlyLifecycleIdentity, {
        type: "lesson.cancel",
        id: "perm-lesson-1",
        responsibility: "学员",
        kind: "学员请假",
        reason: "正常请假",
      }),
    ).toThrow(CommandAccessError);

    // 仅有 student.refund：可办退费
    expect(() =>
      assertCommandAccess(data, onlyRefundIdentity, {
        type: "student.lifecycle",
        studentId,
        status: "退费",
        reason: "财务确认退费",
      }),
    ).not.toThrow();

    // 存量老角色平滑迁移：仅执行一次，后续管理员手动取消勾选后不再被重新补回
    const legacy = structuredClone(data);
    legacy.importedBatches = [];
    const opsRole = legacy.roles.find((r) => r.id === "ops")!;
    opsRole.permissions = opsRole.permissions.filter((p) => p !== "student.lifecycle");
    expect(migrateStudentLifecyclePermission(legacy)).toBe(true);
    expect(opsRole.permissions).toContain("student.lifecycle");
    opsRole.permissions = opsRole.permissions.filter((p) => p !== "student.lifecycle");
    expect(migrateStudentLifecyclePermission(legacy)).toBe(false);
    expect(opsRole.permissions).not.toContain("student.lifecycle");
  });
});
