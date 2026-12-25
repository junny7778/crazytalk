import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import {
  checkInWindowStatus,
  findFirstActiveLesson,
  scanMissingCheckInAlerts,
} from "./checkIn";
import {
  canEditReportInPayPeriod,
  lessonAttendanceBlocker,
  requiresPostClassPhoto,
} from "./lessonAttendance";
import { canAutoSettleLesson } from "./autoLessonSettlement";
import { assertCommandAccess, scopeState } from "./access";
import { accountPasswordHintEn, validateAccountPassword } from "./accountPassword";
import { applyHalfMonthCommand } from "./halfMonthPayroll";
import { buildCutoffOptions, isFutureFeedbackPeriod } from "./studentFeedback";

afterEach(() => {
  vi.useRealTimers();
});

describe("老师端 V2 核心业务闭环", () => {
  it("上班打卡 6 状态随首课时间推移，支持动态重算与超时警报闭环", () => {
    vi.useFakeTimers();
    const state = createSeed();
    const teacher = state.teachers[0];
    const student = state.students.find((s) => s.id === "s1")!;
    student.ownerAccountId = "u2";
    teacher.tmAccountId = "u4";
    const date = "2026-11-12";
    state.teacherCheckIns = [];
    state.teacherMessages = [];
    state.lessons = [
      {
        ...state.lessons[0],
        id: "l-early",
        teacherId: teacher.id,
        studentId: student.id,
        date,
        time: "14:00",
        duration: 25,
        status: "未开始",
        cancellation: undefined,
      },
      {
        ...state.lessons[0],
        id: "l-second",
        teacherId: teacher.id,
        studentId: student.id,
        date,
        time: "19:00",
        duration: 25,
        status: "未开始",
        cancellation: undefined,
      },
    ];

    // 1. no_lesson on another date
    expect(
      checkInWindowStatus(state, teacher.id, Date.parse(`${date}T10:00:00+08:00`), "2026-11-13").phase,
    ).toBe("no_lesson");

    // 2. not_open at 12:30 (T_start - 90m)
    const t1230 = Date.parse(`${date}T12:30:00+08:00`);
    expect(checkInWindowStatus(state, teacher.id, t1230, date).phase).toBe("not_open");

    // 3. open at 13:00 (T_start - 60m)
    const t1300 = Date.parse(`${date}T13:00:00+08:00`);
    expect(checkInWindowStatus(state, teacher.id, t1300, date).phase).toBe("open");

    // 4. Cancel 14:00 lesson -> first active lesson becomes 19:00 dynamically -> not_open at 13:35!
    const afterCancel = transition(state, {
      type: "lesson.cancel",
      id: "l-early",
      reason: "学员请假",
      responsibility: "学员",
    }).data;
    expect(findFirstActiveLesson(afterCancel.lessons, teacher.id, date)?.id).toBe("l-second");
    const t1335 = Date.parse(`${date}T13:35:00+08:00`);
    expect(checkInWindowStatus(afterCancel, teacher.id, t1335, date).phase).toBe("not_open");

    // 5. Advance to 18:30 (T_start - 30m of 19:00 lesson) -> overdue_open + alert sent to BOTH Ops (u2) and TM (u4)
    const t1830 = Date.parse(`${date}T18:30:00+08:00`);
    expect(checkInWindowStatus(afterCancel, teacher.id, t1830, date).phase).toBe("overdue_open");
    const alerted = scanMissingCheckInAlerts(afterCancel, t1830);
    const alertRecord = alerted.teacherCheckIns.find(
      (c) => c.teacherId === teacher.id && c.date === date,
    );
    expect(alertRecord).toMatchObject({
      status: "missed",
      firstLessonId: "l-second",
      alertRecipientIds: expect.arrayContaining(["u2", "u4"]),
    });
    expect(alerted.teacherMessages.some((m) => m.relatedId === `checkin-alert:${teacher.id}:${date}:l-second`)).toBe(true);
    // Idempotent second scan
    expect(scanMissingCheckInAlerts(alerted, t1830 + 60_000)).toBe(alerted);

    // 6. Late check-in at 18:45 resolves alert -> status = late & resolvedAt set
    vi.setSystemTime(Date.parse(`${date}T18:45:00+08:00`));
    const checkedIn = transition(alerted, {
      type: "checkin.submit",
      teacherId: teacher.id,
      date,
    }).data;
    expect(
      checkedIn.teacherCheckIns.find((c) => c.teacherId === teacher.id && c.date === date),
    ).toMatchObject({
      status: "late",
      resolvedAt: expect.any(String),
    });
    expect(checkInWindowStatus(checkedIn, teacher.id, Date.parse(`${date}T19:05:00+08:00`), date).phase).toBe("checked_in");

    // 7. After T_end with no check-in -> missed
    const t1926 = Date.parse(`${date}T19:26:00+08:00`);
    expect(checkInWindowStatus(afterCancel, teacher.id, t1926, date).phase).toBe("missed");
  });

  it("双条件完课校验、豁免规则（含短时取消）与半月薪资确认前补传窗口", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-28T10:00:00+08:00"));
    const data = createSeed();
    const teacher = data.teachers[0];
    const student = data.students[0];
    student.balance = 5;
    data.orders = [
      {
        id: "ord-v2",
        studentIds: [student.id],
        units: 5,
        balance: 5,
        date: "2026-10-16",
        kind: "新购",
        channel: student.channel,
        project: student.project,
      },
    ];
    const taught = {
      ...data.lessons[0],
      id: "v2-taught",
      teacherId: teacher.id,
      studentId: student.id,
      orderId: "ord-v2",
      date: "2026-10-20",
      time: "18:00",
      duration: 25,
      status: "待确认" as const,
      attendance: "正常" as const,
      teacherAttendance: ["正常"] as ("正常" | "迟到" | "早退" | "缺席" | "待核实")[],
      studentAttendance: ["正常"] as ("正常" | "迟到" | "早退" | "缺席" | "待核实")[],
      classInAttendanceReceived: true,
      requiresScreenshot: true,
      deducted: false,
      confirmedUnits: 1,
      plannedUnits: 1,
      cancellation: undefined,
      incident: undefined,
    };
    const absentStudent = {
      ...taught,
      id: "v2-stu-absent",
      attendance: "学员缺席" as const,
      studentAttendance: ["缺席"] as ("正常" | "迟到" | "早退" | "缺席" | "待核实")[],
    };
    const shortNoticeCancel = {
      ...taught,
      id: "v2-short-cancel",
      status: "已取消" as const,
      cancellation: {
        kind: "学员取消",
        at: "2026-10-20T17:45:00+08:00",
        responsibility: "学员",
        waived: false,
      },
    };
    data.lessons = [taught, absentStudent, shortNoticeCancel];
    data.reports = [];

    // Exempt rules
    expect(requiresPostClassPhoto(taught)).toBe(true);
    expect(requiresPostClassPhoto(absentStudent)).toBe(false);
    expect(requiresPostClassPhoto(shortNoticeCancel, 30)).toBe(false);

    // Without photo -> blocked in both auto-settlement and payroll
    expect(canAutoSettleLesson(taught, Date.now(), data.reports)).toBe(false);
    expect(lessonAttendanceBlocker(taught, Date.now(), data.reports)?.title).toBe("待老师下课打卡传图");

    // 8 days later (beyond old 24h limit, still in unconfirmed 2026-10-2 payroll period) -> can edit & submit!
    expect(canEditReportInPayPeriod(data, taught)).toBe(true);
    const saved = transition(data, {
      type: "report.save",
      report: {
        lessonId: taught.id,
        studentId: taught.studentId,
        teacherId: taught.teacherId,
        date: taught.date,
        material: taught.material,
        from: "P10",
        to: "",
        rating: 5,
        comment: "Very engaged!",
        suggestedLevel: "",
        screenshot: "data:image/jpeg;base64,YQ==",
      },
    }).data;

    // Immediately auto-settled upon report.save!
    expect(saved.lessons.find((l) => l.id === taught.id)).toMatchObject({
      status: "已完成",
      deducted: true,
    });
    expect(lessonAttendanceBlocker(saved.lessons[0], Date.now(), saved.reports)).toBeUndefined();

    // Once 2026-10-2 payroll is confirmed, editing/supplementing report is blocked
    saved.halfMonthPayroll = [
      {
        teacherId: teacher.id,
        period: "2026-10-2",
        status: "已确认",
        adjustments: [],
      },
    ];
    expect(canEditReportInPayPeriod(saved, saved.lessons[0])).toBe(false);
    expect(() =>
      transition(saved, {
        type: "report.save",
        report: {
          lessonId: taught.id,
          studentId: taught.studentId,
          teacherId: taught.teacherId,
          date: taught.date,
          material: taught.material,
          from: "P10",
          to: "P12",
          rating: 5,
          comment: "Late edit",
          suggestedLevel: "",
          screenshot: "data:image/jpeg;base64,YQ==",
        },
      }),
    ).toThrow("已确认");
  });

  it("Training Kit 服务端判分、答案脱敏与自动同步老师培训状态", () => {
    const state = createSeed();
    const t2 = state.teachers[1];
    t2.trained = false;
    t2.quizScore = null;
    state.accounts.push({
      id: "acc-t2",
      name: t2.name,
      phone: t2.phone,
      roleId: "teacher",
      scope: "本人",
      enabled: true,
    });
    const identity = {
      accountId: "acc-t2",
      roleId: "teacher",
      teacherId: t2.id,
      name: t2.name,
    };

    // scopeState must strip answerIndices from teachers
    const scoped = scopeState(state, identity);
    expect(scoped.trainingCourses.every((c) => c.questions.every((q) => q.answerIndices.length === 0))).toBe(true);

    // Passing both required courses (tk-1, tk-2) sets trained = true & updates quizScore
    let next = transition(state, {
      type: "training.attempt.submit",
      courseId: "tk-1",
      teacherId: t2.id,
      answers: { "q-1-1": [2], "q-1-2": [3] },
    }).data;
    expect(next.teachers.find((t) => t.id === t2.id)?.trained).toBe(false);
    expect(next.trainingAttempts[0]).toMatchObject({ score: 100, passed: true });

    next = transition(next, {
      type: "training.attempt.submit",
      courseId: "tk-2",
      teacherId: t2.id,
      answers: { "q-2-1": [1], "q-2-2": [1] }, // 1/2 wrong -> 50% fail
    }).data;
    expect(next.trainingAttempts[0]).toMatchObject({ score: 50, passed: false });
    expect(next.teachers.find((t) => t.id === t2.id)?.trained).toBe(false);

    next = transition(next, {
      type: "training.attempt.submit",
      courseId: "tk-2",
      teacherId: t2.id,
      answers: { "q-2-1": [1], "q-2-2": [0] }, // pass -> both required passed
    }).data;
    expect(next.teachers.find((t) => t.id === t2.id)).toMatchObject({
      trained: true,
      quizScore: 100,
    });

    // Cross-teacher permission boundary check
    expect(() =>
      assertCommandAccess(next, identity, {
        type: "checkin.submit",
        teacherId: state.teachers[0].id,
      }),
    ).toThrow("本人");
    expect(() =>
      assertCommandAccess(next, identity, {
        type: "training.attempt.submit",
        courseId: "tk-1",
        teacherId: state.teachers[0].id,
        answers: {},
      }),
    ).toThrow("本人");
  });

  it("半月学员反馈校验 80 词硬拦截、只读自动带入、同周期覆盖、权限边界与不阻断薪资确认", () => {
    const base = createSeed();
    const t1 = base.teachers[0];
    const t2 = base.teachers[1];
    const student = base.students[0];

    // 1. < 80 words -> hard reject
    expect(() =>
      transition(base, {
        type: "studentFeedback.save",
        feedback: {
          studentId: student.id,
          teacherId: t1.id,
          period: "2026-10-2",
          content: "Only five words too short.",
        },
      }),
    ).toThrow(/80/);

    // 1b. Future period (> current half-month period) -> hard reject
    expect(buildCutoffOptions("2026-12-24").map((o) => o.period)).toEqual([
      "2026-10-1",
      "2026-10-2",
      "2026-11-1",
      "2026-11-2",
      "2026-12-1",
      "2026-12-2",
    ]);
    expect(buildCutoffOptions("2027-01-10").map((o) => o.period)).toEqual([
      "2026-10-2",
      "2026-11-1",
      "2026-11-2",
      "2026-12-1",
      "2026-12-2",
      "2027-01-1",
    ]);
    expect(isFutureFeedbackPeriod("2026-12-2", "2026-12-10")).toBe(true);
    expect(isFutureFeedbackPeriod("2026-12-1", "2026-12-10")).toBe(false);
    expect(() =>
      transition(base, {
        type: "studentFeedback.save",
        feedback: {
          studentId: student.id,
          teacherId: t1.id,
          period: "2026-11-1",
          content: Array.from({ length: 82 }, (_, i) => `word${i + 1}`).join(" "),
        },
      }),
    ).toThrow(/未来周期/);

    // 2. >= 80 words -> succeeds and populates read-only tutorName / office / cutoffLabel
    const eightyTwo = Array.from({ length: 82 }, (_, i) => `word${i + 1}`).join(" ");
    const savedOnce = transition(base, {
      type: "studentFeedback.save",
      feedback: {
        studentId: student.id,
        teacherId: t1.id,
        period: "2026-10-2",
        content: `  ${eightyTwo}  `,
      },
    }).data;
    const created = savedOnce.studentFeedbacks.find(
      (item) => item.teacherId === t1.id && item.studentId === student.id && item.period === "2026-10-2",
    );
    expect(created).toMatchObject({
      tutorName: t1.name,
      office: t1.so,
      cutoffLabel: "Oct 2026 (End)",
      wordCount: 82,
    });

    // 3. Re-saving the same (teacherId, studentId, period) is rejected to match read-only lock after submission
    const ninety = Array.from({ length: 90 }, (_, i) => `term${i + 1}`).join(" ");
    expect(() =>
      transition(savedOnce, {
        type: "studentFeedback.save",
        feedback: {
          studentId: student.id,
          teacherId: t1.id,
          period: "2026-10-2",
          content: ninety,
        },
      }),
    ).toThrow(/不可重复提交或修改/);
    const savedTwice = savedOnce;
    const matches = savedTwice.studentFeedbacks.filter(
      (item) => item.teacherId === t1.id && item.studentId === student.id && item.period === "2026-10-2",
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe(created!.id);
    expect(matches[0].wordCount).toBe(82);

    // 4. Permission boundary & scopeState isolation
    savedTwice.accounts.push({
      id: "acc-t2-sf",
      name: t2.name,
      phone: t2.phone,
      roleId: "teacher",
      scope: "本人",
      enabled: true,
    });
    const t2Identity = {
      accountId: "acc-t2-sf",
      roleId: "teacher",
      teacherId: t2.id,
      name: t2.name,
    };
    const unrelatedStudent = {
      ...student,
      id: "s-unrelated",
      name: "Unrelated Student",
      teacherId: t1.id,
    };
    savedTwice.students.push(unrelatedStudent);

    expect(() =>
      assertCommandAccess(savedTwice, t2Identity, {
        type: "studentFeedback.save",
        feedback: {
          studentId: student.id,
          teacherId: t1.id,
          period: "2026-10-2",
          content: ninety,
        },
      }),
    ).toThrow("本人");

    expect(() =>
      assertCommandAccess(savedTwice, t2Identity, {
        type: "studentFeedback.save",
        feedback: {
          studentId: unrelatedStudent.id,
          teacherId: t2.id,
          period: "2026-10-2",
          content: ninety,
        },
      }),
    ).toThrow();

    const scopedT2 = scopeState(savedTwice, t2Identity);
    expect(scopedT2.studentFeedbacks.every((item) => item.teacherId === t2.id)).toBe(true);
    expect(scopedT2.studentFeedbacks.some((item) => item.teacherId === t1.id)).toBe(false);

    // 5. Missing bi-monthly student feedback MUST NOT block half-month payroll confirmation
    const cleanPayState = createSeed();
    const payTeacher = cleanPayState.teachers[0];
    payTeacher.payMode = "NP";
    payTeacher.rate = 180;
    cleanPayState.officePayRates = { [payTeacher.so]: 60 };
    cleanPayState.studentFeedbacks = [];
    cleanPayState.lessons = [];
    cleanPayState.feedback = [];
    cleanPayState.actions = [];
    cleanPayState.orders = [];
    cleanPayState.credits = [];
    applyHalfMonthCommand(
      cleanPayState,
      {
        type: "halfPay.status",
        teacherId: payTeacher.id,
        period: "2026-10-1",
        status: "已确认",
      },
      "2026-10-16T01:00:00+08:00",
    );
    const confirmed = cleanPayState.halfMonthPayroll?.find(
      (item) => item.teacherId === payTeacher.id && item.period === "2026-10-1",
    );
    expect(confirmed?.status).toBe("已确认");

    // 6. Half-month payroll status confirmation / payout MUST NOT auto-push teacher messages
    cleanPayState.teacherMessages = [];
    cleanPayState.halfMonthPayroll = [];
    const afterConfirmPay = transition(cleanPayState, {
      type: "halfPay.status",
      teacherId: payTeacher.id,
      period: "2026-10-2",
      status: "已确认",
    }).data;
    expect(afterConfirmPay.teacherMessages).toHaveLength(0);
    const afterPaidPay = transition(afterConfirmPay, {
      type: "halfPay.status",
      teacherId: payTeacher.id,
      period: "2026-10-2",
      status: "已发放",
    }).data;
    expect(afterPaidPay.teacherMessages).toHaveLength(0);
    expect(afterPaidPay.halfMonthPayroll?.find(
      (item) => item.teacherId === payTeacher.id && item.period === "2026-10-2",
    )?.status).toBe("已发放");
  });

  it("同日新增更早课程时就地更新上班打卡提醒而不重复生成，首课结束后文案准确显示已结束", () => {
    const state = createSeed();
    const teacher = state.teachers[0];
    const student = state.students[0];
    const date = "2026-11-02";
    state.teacherCheckIns = [];
    state.teacherMessages = [];
    state.lessons = [
      {
        ...state.lessons[0],
        id: "l-late",
        teacherId: teacher.id,
        studentId: student.id,
        date,
        time: "19:00",
        duration: 25,
        status: "未开始",
      },
    ];

    const t1835 = Date.parse(`${date}T18:35:00+08:00`);
    const firstAlerted = scanMissingCheckInAlerts(state, t1835);
    const sameDayAlerts1 = firstAlerted.teacherMessages.filter((m) =>
      m.relatedId?.startsWith(`checkin-alert:${teacher.id}:${date}:`),
    );
    expect(sameDayAlerts1).toHaveLength(1);
    expect(sameDayAlerts1[0]!.body).toContain("即将开始");

    // 同一天新增更早的一节已结束课 l-earlier -> 应就地覆盖更新且提示「已结束」
    const nextState = structuredClone(firstAlerted);
    nextState.lessons.push({
      ...state.lessons[0],
      id: "l-earlier",
      teacherId: teacher.id,
      studentId: student.id,
      date,
      time: "17:00",
      duration: 25,
      status: "未开始",
    });
    const secondAlerted = scanMissingCheckInAlerts(nextState, t1835);
    const sameDayAlerts2 = secondAlerted.teacherMessages.filter((m) =>
      m.relatedId?.startsWith(`checkin-alert:${teacher.id}:${date}:`),
    );
    expect(sameDayAlerts2).toHaveLength(1);
    expect(sameDayAlerts2[0]!.relatedId).toBe(`checkin-alert:${teacher.id}:${date}:l-earlier`);
    expect(sameDayAlerts2[0]!.body).toContain("17:00-17:25 已结束");
  });

  it("scopeState 脱敏老师端 feedback.tmResult 时仍保留差评薪资规则标识 payrollRuleComplaint，且密码校验支持英文提示", () => {
    const state = createSeed();
    const teacher = state.teachers[0]!;
    const student = state.students[0]!;
    state.accounts.push({
      id: "acc-t1-scope",
      name: teacher.name,
      phone: teacher.phone,
      roleId: "teacher",
      scope: "本人",
      enabled: true,
    });
    state.feedback = [
      {
        ...state.feedback[0]!,
        id: "fb-neg-confirmed",
        studentId: student.id,
        teacherId: teacher.id,
        rating: "差评",
        status: "已完成",
        tmResult: "处理成功",
      },
      {
        ...state.feedback[0]!,
        id: "fb-pos-confirmed",
        studentId: student.id,
        teacherId: teacher.id,
        rating: "好评",
        status: "已完成",
        tmResult: "处理成功",
      },
    ];
    const scoped = scopeState(state, {
      accountId: "acc-t1-scope",
      roleId: "teacher",
      teacherId: teacher.id,
      name: teacher.name,
    });
    const neg = scoped.feedback.find((f) => f.id === "fb-neg-confirmed");
    const pos = scoped.feedback.find((f) => f.id === "fb-pos-confirmed");
    expect(neg?.tmResult).toBe("");
    expect(neg?.payrollRuleComplaint).toBe(true);
    expect(pos?.tmResult).toBe("");
    expect(pos?.payrollRuleComplaint).toBeUndefined();

    expect(validateAccountPassword("short", "en")).toContain("8–16");
    expect(validateAccountPassword("abcdefgh", "en")).toBe(accountPasswordHintEn);
    expect(validateAccountPassword("Abcd1234!", "en")).toBeNull();
  });
});
