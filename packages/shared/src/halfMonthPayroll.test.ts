import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import {
  applyHalfMonthCommand,
  effectiveTeacherOfficeRate,
  halfMonthStatement,
  officeRateOn,
  payDates,
  payrollReadiness,
  rememberLessonPay,
} from "./halfMonthPayroll";
import { transition } from "./domain";
import { canAutoSettleLesson } from "./autoLessonSettlement";
import { defaultPayRules } from "./halfMonthPayrollSchema";
import { stateSchema, type Lesson } from "./model";

const period = "2026-11-1";
const afterPeriod = "2026-11-16T01:00:00+08:00";

function setup(mode: "OP" | "NP" = "NP") {
  const data = createSeed();
  const teacher = data.teachers[0];
  teacher.payMode = mode;
  teacher.rate = 180;
  teacher.availability = [{ day: 1, start: "19:00", end: "22:00" }];
  teacher.availabilityFrom = "2026-11-01";
  data.officePayRates = { [teacher.so]: 60 };
  const original = data.lessons[0];
  const lesson: Lesson = {
    ...original,
    id: "pay-test",
    date: "2026-11-02",
    time: "19:00",
    duration: 25,
    teacherId: teacher.id,
    status: "已完成",
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    classInAttendanceReceived: true,
    requiresScreenshot: false,
    cancellation: undefined,
    incident: undefined,
    fixedOrigin: undefined,
  };
  data.lessons = [];
  data.feedback = [];
  data.actions = [];
  data.orders = [];
  data.credits = [];
  return { data, teacher, lesson };
}

describe("half-month payroll", () => {
  it("splits calendar months and pays recurring OP time even without booked lessons", () => {
    const { data, teacher } = setup("OP");
    expect(payDates(period).at(-1)).toBe("2026-11-15");
    expect(payDates("2028-02-2").at(-1)).toBe("2028-02-29");
    const rows = halfMonthStatement(data, teacher, period).rows;
    expect(
      rows.map(({ date, teacher, office }) => ({ date, teacher, office })),
    ).toEqual([
      { date: "2026-11-02", teacher: 1080, office: 360 },
      { date: "2026-11-09", teacher: 1080, office: 360 },
    ]);
  });

  it("uses OP schedule history and separately reverses pay and applies an absence penalty", () => {
    const { data, teacher, lesson } = setup("OP");
    teacher.payScheduleHistory = [
      { from: "2026-11-01", until: "2026-11-08", slots: teacher.availability },
    ];
    teacher.availabilityFrom = "2026-11-08";
    teacher.availability = [{ day: 1, start: "19:00", end: "19:30" }];
    data.lessons = [
      {
        ...lesson,
        attendance: "老师缺席",
        status: "缺席",
        teacherAttendance: ["缺席"],
      },
    ];
    expect(halfMonthStatement(data, teacher, period).rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "op:2026-11-02:19:00",
          teacher: 1080,
          office: 360,
        }),
        expect.objectContaining({
          key: "op:2026-11-09:19:00",
          teacher: 180,
          office: 60,
        }),
        expect.objectContaining({
          key: "reversal:pay-test",
          teacher: -180,
          office: -60,
        }),
        expect.objectContaining({
          key: "attendance:pay-test",
          teacher: -200,
          office: 0,
        }),
      ]),
    );
  });

  it("requires post-class textbook photo before auto-settlement and payroll when requiresScreenshot is true, and halves qualifying student cancellations", () => {
    const { data, teacher, lesson } = setup();
    const gatedLesson = { ...lesson, requiresScreenshot: true };
    data.lessons = [
      gatedLesson,
      {
        ...gatedLesson,
        id: "in-class-student-absent",
        status: "已完成",
        attendance: "学员缺席",
        teacherAttendance: ["正常"],
        studentAttendance: ["缺席"],
        attendanceFinal: { 老师: true, 学员: true },
        outcome: { code: "in_student_absent", source: "manual" },
      },
      {
        ...gatedLesson,
        id: "pre-cancel-lt-30m",
        status: "已取消",
        cancellation: {
          at: "2026-11-02T18:31:00+08:00",
          kind: "学员请假",
          responsibility: "学员",
          waived: false,
        },
      },
      {
        ...gatedLesson,
        id: "zero",
        status: "已取消",
        cancellation: {
          at: "2026-11-02T18:30:00+08:00",
          kind: "学员请假",
          responsibility: "学员",
          waived: false,
        },
      },
    ];
    const blocked = halfMonthStatement(data, teacher, period);
    expect(blocked.rows).toEqual([
      expect.objectContaining({ source: "pay-test", category: "待核", title: "待老师下课打卡传图" }),
      expect.objectContaining({ source: "in-class-student-absent", teacher: 50, office: 0 }),
    ]);

    const draft = {
      ...gatedLesson,
      status: "待确认" as const,
      deducted: false,
      confirmedUnits: 1,
      attendanceMessages: undefined,
    };
    expect(canAutoSettleLesson(draft, Date.parse(afterPeriod), data.reports)).toBe(false);

    data.reports = [
      {
        id: "rep-pay-test",
        lessonId: "pay-test",
        studentId: gatedLesson.studentId,
        teacherId: gatedLesson.teacherId,
        date: gatedLesson.date,
        material: gatedLesson.material,
        from: "P1",
        to: "P4",
        rating: 5,
        comment: "Great",
        suggestedLevel: "",
        screenshot: "data:image/png;base64,YQ==",
      },
    ];

    const statement = halfMonthStatement(data, teacher, period);
    expect(statement.rows).toEqual([
      expect.objectContaining({ source: "pay-test", teacher: 180, office: 60 }),
      expect.objectContaining({ source: "in-class-student-absent", teacher: 50, office: 0 }),
    ]);
    expect(canAutoSettleLesson(draft, Date.parse(afterPeriod), data.reports)).toBe(true);
    expect(
      canAutoSettleLesson(
        { ...draft, classInAttendanceReceived: undefined },
        Date.parse(afterPeriod),
        data.reports,
      ),
    ).toBe(false);
  });

  it("pays a minor late NP lesson, excludes an absence and applies inclusive cancel boundaries", () => {
    const { data, teacher, lesson } = setup();
    data.lessons = [3, 9, 10].map((minutes) => ({
      ...lesson,
      id: "late-" + minutes,
      incident: {
        reason: "老师迟到",
        minutes,
        at: afterPeriod,
        operator: "TM",
        note: "已核实",
      },
    }));
    data.lessons[1].incident = undefined;
    data.lessons[1].teacherAttendance = ["迟到"];
    data.lessons[1].classInTeacherExceptionMinutes = 9;
    for (const [id, at] of [
      ["24h", "2026-11-01T19:00:00+08:00"],
      ["5d", "2026-10-28T19:00:00+08:00"],
      ["early", "2026-10-28T18:59:00+08:00"],
    ])
      data.lessons.push({
        ...lesson,
        id,
        status: "已取消",
        cancellation: {
          at,
          kind: "老师取消",
          responsibility: "老师",
          waived: false,
        },
      });
    const rows = halfMonthStatement(data, teacher, period).rows;
    expect(
      rows.filter((r) => r.category === "扣款").map((r) => r.teacher),
    ).toEqual([-6, -18, -200, -100, -50]);
    expect(rows.find((r) => r.key === "attendance:late-9")).toMatchObject({
      title: "老师迟到",
      quantity: 9,
      quantityUnit: "分钟",
      teacherUnitPrice: 2,
      teacher: -18,
    });
    expect(rows.filter((r) => r.title === "老师迟到").map((r) => r.detail)).toEqual([
      "3 分钟 × ₱2 / 分钟",
      "9 分钟 × ₱2 / 分钟，单节上限 ₱18",
    ]);
    expect(
      rows.filter((r) => r.category === "底薪").map((r) => r.source),
    ).toEqual(["late-3", "late-9"]);
  });

  it("uses global rules across periods and freezes both amounts on confirmation", () => {
    const { data, teacher, lesson } = setup();
    data.lessons = [lesson];
    applyHalfMonthCommand(
      data,
      {
        type: "halfPay.rules",
        values: { ...defaultPayRules, renewal: 1200 },
      },
      afterPeriod,
    );
    applyHalfMonthCommand(
      data,
      {
        type: "halfPay.adjust",
        teacherId: teacher.id,
        period,
        side: "office",
        amount: -10,
        note: "补扣",
        operator: "财务",
      },
      afterPeriod,
    );
    applyHalfMonthCommand(
      data,
      {
        type: "halfPay.status",
        teacherId: teacher.id,
        period,
        status: "已确认",
      },
      afterPeriod,
    );
    const before = halfMonthStatement(data, teacher, period);
    expect(before.rules.renewal).toBe(1200);
    expect(halfMonthStatement(data, teacher, "2026-12-2").rules.renewal).toBe(1200);
    applyHalfMonthCommand(data, { type: "halfPay.rules", values: defaultPayRules }, afterPeriod);
    expect(before.rows[1]).toMatchObject({
      teacher: 0,
      office: -10,
      category: "人工调整",
    });
    teacher.rate = 300;
    data.lessons = [];
    applyHalfMonthCommand(
      data,
      {
        type: "halfPay.status",
        teacherId: teacher.id,
        period,
        status: "已发放",
      },
      afterPeriod,
    );
    expect(halfMonthStatement(data, teacher, period)).toEqual(before);
    const saved = stateSchema.parse(data).halfMonthPayroll![0];
    expect(saved.status).toBe("已发放");
    expect(saved.snapshot?.rows[0]).toMatchObject({
      quantity: 1, quantityUnit: "课时", teacherUnitPrice: 180, officeUnitPrice: 60, payRatio: 1,
    });
    expect(saved.snapshot?.rows[1].quantity).toBeUndefined();
    expect(() =>
      applyHalfMonthCommand(
        data,
        {
          type: "halfPay.adjust",
          teacherId: teacher.id,
          period,
          side: "teacher",
          amount: 10,
          note: "补发",
        },
        afterPeriod,
      ),
    ).toThrow("已经确认");
  });

  it("keeps empty attendance pending and requires an explicit reviewed outcome", () => {
    const { data, teacher, lesson } = setup();
    data.lessons = [{ ...lesson, status: "待确认", attendance: "无数据" }];
    const confirm = {
      type: "halfPay.status",
      status: "已确认",
      period,
      teacherId: teacher.id,
    } as const;
    expect(() => applyHalfMonthCommand(data, confirm, afterPeriod)).toThrow(
      "先处理",
    );
    expect(() => applyHalfMonthCommand(
      data,
      {
        type: "halfPay.review",
        teacherId: teacher.id,
        period,
        key: "lesson-review:pay-test",
        note: "核对后本期不计薪",
      },
      afterPeriod,
    )).toThrow("业务入口");
    data.halfMonthPayroll![0].decisions = { "lesson-review:pay-test": "旧版备注" };
    expect(() => applyHalfMonthCommand(data, confirm, afterPeriod)).toThrow("先处理");
    expect(halfMonthStatement(data, teacher, period).rows[0]).toMatchObject({
      category: "待核",
      teacher: 0,
    });
  });
});

it("applies attendance threshold, TM praise deduplication and same-day renewal attribution", () => {
  const { data, teacher, lesson } = setup();
  data.lessons = Array.from({ length: 35 }, (_, i) => ({
    ...lesson,
    id: `class-${i}`,
    duration: 50,
    date: i === 34 ? "2026-11-10" : "2026-11-02",
  }));
  const f = createSeed().feedback[0];
  data.feedback = ["a", "b"].map((id) => ({
    ...f,
    id,
    lessonId: "class-34",
    studentId: lesson.studentId,
    teacherId: teacher.id,
    rating: "好评",
    tmResult: "处理成功",
    tmDate: "2026-11-10",
  }));
  data.orders = [
    {
      id: "renewed",
      studentIds: [lesson.studentId],
      units: 10,
      balance: 10,
      kind: "续费",
      date: "2026-11-10",
      channel: "",
      project: "",
    },
  ];
  data.credits = [
    {
      id: "renewal",
      orderId: "renewed",
      purchaseId: "renewed",
      studentId: lesson.studentId,
      date: "2026-11-10",
      type: "续费",
      units: 10,
      balance: 10,
      note: "",
      operator: "财务",
      recordedAt: "2026-11-10T21:00:00+08:00",
    },
  ];
  data.lessons.push({ ...lesson, id: "later-absent", date: "2026-11-10", time: "19:52",
    teacherId: data.teachers[1].id, duration: 25, attendance: "老师缺席", teacherAttendance: ["缺席"] });
  const awards = () =>
    halfMonthStatement(data, teacher, period).rows.filter(
      (r) => r.category === "奖金",
    );
  expect(awards().map((r) => [r.title, r.teacher])).toEqual([
    ["好评奖", 50],
    ["全勤奖", 500],
    ["复购奖", 1000],
  ]);
  data.lessons[0].teacherRescheduleDates = ["2026-11-01"];
  expect(awards().some((r) => r.title === "全勤奖")).toBe(false);
  data.lessons[0].teacherRescheduleDates = [];
  data.lessons[0].duration = 25;
  expect(awards().some((r) => r.title === "全勤奖")).toBe(false);
});

it("moves a serious complaint to manual review and avoids duplicating legacy complaint fines across periods", () => {
  const { data, teacher, lesson } = setup();
  const f = createSeed().feedback[0];
  data.lessons = [lesson];
  data.feedback = [
    {
      ...f,
      id: "verified",
      teacherId: teacher.id,
      lessonId: lesson.id,
      rating: "差评",
      date: "2026-11-04",
      tmDate: "2026-11-17",
      tmResult: "处理成功",
    },
  ];
  data.actions = [
    {
      id: "old",
      teacherId: teacher.id,
      feedbackId: "verified",
      type: "扣款",
      amount: 180,
      status: "已确认",
      reason: "原差评扣款",
      date: "2026-11-04",
    },
  ];
  expect(
    halfMonthStatement(data, teacher, period).rows.some(
      (r) => r.category === "扣款",
    ),
  ).toBe(false);
  expect(halfMonthStatement(data, teacher, "2026-11-2").rows).toEqual([
    expect.objectContaining({ title: "差评扣款", teacher: -180 }),
  ]);
  applyHalfMonthCommand(
    data,
    {
      type: "halfPay.serious",
      teacherId: teacher.id,
      period: "2026-11-2",
      feedbackId: "verified",
    },
    "2026-11-19T08:00:00Z",
  );
  expect(halfMonthStatement(data, teacher, "2026-11-2").rows).toEqual([
    expect.objectContaining({
      title: "严重违规待核",
      category: "待核",
      teacher: 0,
    }),
  ]);
});

it("calculates half-month statements independently of historical monthly settlements", () => {
  const { data, teacher, lesson } = setup();
  data.lessons = [lesson];
  data.settlements = [
    {
      teacherId: teacher.id,
      month: "2026-11",
      so: teacher.so,
      at: afterPeriod,
      lines: [],
    },
  ];
  expect(halfMonthStatement(data, teacher, period).rows).toEqual([
    expect.objectContaining({ source: lesson.id, category: "底薪", teacher: 180 }),
  ]);
  applyHalfMonthCommand(data, { type: "halfPay.status", teacherId: teacher.id, period, status: "已确认" }, afterPeriod);
  expect(data.halfMonthPayroll?.[0].status).toBe("已确认");
});

it("只冲减已计入的 OP 课时，并将周历午夜算作日末", () => {
  const { data, teacher, lesson } = setup("OP");
  teacher.availability = [
    { day: 1, start: "19:00", end: "19:55" },
    { day: 1, start: "23:30", end: "23:59" },
  ];
  data.lessons = [{ ...lesson, time: "19:30", attendance: "老师缺席", teacherAttendance: ["缺席"] }];
  const rows = halfMonthStatement(data, teacher, period).rows.filter(r => r.date === lesson.date);
  expect(rows.map(r => [r.key, r.teacher, r.office])).toEqual([
    ["op:2026-11-02:19:00", 180, 60], ["op:2026-11-02:23:30", 180, 60],
    ["attendance:pay-test", -200, 0],
  ]);
});

it("先核老师考勤再计学员缺席半薪，已核定的正常授课照计底薪", () => {
  const { data, teacher, lesson } = setup();
  data.lessons = [{ ...lesson, status: "待确认", attendance: "学员缺席",
    teacherAttendance: ["待核实"], studentAttendance: ["缺席"] }];
  expect(halfMonthStatement(data, teacher, period, Date.parse(afterPeriod)).rows.map(r => r.category)).toEqual(["待核"]);
  data.lessons = [{ ...lesson, attendance: "老师迟到", teacherAttendance: ["迟到"], studentAttendance: ["待核实"],
    incident: { reason: "老师迟到", minutes: 3, operator: "教务", note: "正常完课", at: afterPeriod } }];
  expect(halfMonthStatement(data, teacher, period).rows.map(r => [r.category, r.teacher, r.office])).toEqual([
    ["扣款", -6, 0], ["底薪", 180, 60],
  ]);
});

it("已入账的好差评改期后不再入账，新差评按原课酬结算", () => {
  const { data, teacher, lesson } = setup();
  const sample = createSeed().feedback[0];
  data.lessons = [lesson];
  data.feedback = (["好评", "差评"] as const).map(rating => ({ ...sample, id: rating, rating,
    teacherId: teacher.id, lessonId: lesson.id, tmResult: "处理成功", tmDate: "2026-11-14" }));
  applyHalfMonthCommand(data, { type: "halfPay.status", teacherId: teacher.id, period, status: "已确认" }, afterPeriod);
  expect(data.halfMonthPayroll?.[0].snapshot?.rows.map(r => r.teacher).sort((a, b) => a - b)).toEqual([-180, 50, 180]);
  data.feedback.forEach(f => { f.tmDate = "2026-11-17"; });
  data.feedback.push({ ...data.feedback[1], id: "new-complaint" });
  teacher.rate = 240;
  expect(halfMonthStatement(data, teacher, "2026-11-2").rows.map(r => [r.key, r.teacher]))
    .toEqual([["complaint:new-complaint", -180]]);
});

it.each([
  ["2026-11-1", "2026-11-14", "2026-11-15"],
  ["2028-02-2", "2028-02-28", "2028-02-29"],
])("北京时间在 %s 最后一天零点可以确认工资单", (period, previous, last) => {
  const { data, teacher } = setup();
  const command = { type: "halfPay.status", status: "已确认", teacherId: teacher.id, period } as const;
  expect(() => applyHalfMonthCommand(data, command, previous + "T23:59:59+08:00")).toThrow();
  applyHalfMonthCommand(data, command, last + "T00:00:00+08:00");
  expect(data.halfMonthPayroll?.[0].status).toBe("已确认");
});

it("最后一天的 OP 保障时段未结束时保留应得金额，结束当刻允许确认", () => {
  const { data, teacher } = setup("OP");
  teacher.availability = [{ day: 0, start: "19:00", end: "20:00" }];
  const command = { type: "halfPay.status", status: "已确认", teacherId: teacher.id, period } as const;
  const beforeEnd = "2026-11-15T19:59:59+08:00";
  const rows = halfMonthStatement(data, teacher, period, Date.parse(beforeEnd)).rows;
  expect(rows).toContainEqual(expect.objectContaining({key: "op:2026-11-15:19:00", teacher: 360, office: 120}));
  expect(rows).toContainEqual(expect.objectContaining({
    category: "等待", title: "固定时段尚未结束", detail: "时段结束后可确认工资单",
  }));
  expect(() => applyHalfMonthCommand(data, command, beforeEnd)).toThrow("等待");
  applyHalfMonthCommand(data, command, "2026-11-15T20:00:00+08:00");
  expect(data.halfMonthPayroll?.[0].status).toBe("已确认");
});

it("缺单价时固定金额扣款仍可即时计算，免扣和零金额规则无扣款", () => {
  const { data, teacher, lesson } = setup();
  teacher.rate = 0;
  const cancel = {
    ...lesson,
    status: "已取消" as const,
    cancellation: {
      kind: "老师取消",
      responsibility: "老师",
      at: "2026-11-02T12:00:00+08:00",
      waived: false,
    },
  };
  data.lessons = [
    {
      ...lesson,
      id: "absent",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      status: "缺席",
    },
    { ...cancel, id: "late-cancel" },
    {
      ...cancel,
      id: "waived",
      cancellation: { ...cancel.cancellation, waived: true },
    },
    {
      ...cancel,
      id: "early",
      cancellation: { ...cancel.cancellation, at: "2026-10-20T12:00:00+08:00" },
    },
  ];
  const rows = () => halfMonthStatement(data, teacher, period).rows;
  expect(
    rows()
      .filter((r) => r.category === "扣款")
      .map((r) => [r.key, r.teacher, r.detail]),
  ).toEqual([
    ["attendance:absent", -200, "1 课时 × ₱200 / 课时"],
    ["attendance:late-cancel", -100, "1 课时 × ₱100 / 课时"],
  ]);
  data.payRuleChanges = [
    {
      at: "2026-10-01T00:00:00+08:00",
      values: { ...defaultPayRules, teacherCancel24hFine: 0 },
    },
  ];
  expect(rows().some((r) => r.key === "attendance:late-cancel")).toBe(false);
  teacher.rate = 180;
  expect(rows().find((r) => r.key === "attendance:absent")).toMatchObject({
    teacher: -200,
    detail: "1 课时 × ₱200 / 课时",
  });
});

it("结算日仅把之前仍缺摘要的课程转为待核，当日课等待到次日零点", () => {
  const { data, teacher, lesson } = setup();
  const draft = {
    ...lesson, status: "待确认" as const,
    attendance: "无数据" as const, classInAttendanceReceived: false,
  };
  data.lessons = [draft, { ...draft, id: "last-day", date: "2026-11-15" }];
  const confirm = { type: "halfPay.status", status: "已确认", teacherId: teacher.id, period } as const;
  for (const [timestamp, waiting, review] of [
    ["2026-11-14T23:59:59+08:00", 2, 0],
    ["2026-11-15T00:00:00+08:00", 1, 1],
    ["2026-11-15T19:15:00+08:00", 1, 1],
    ["2026-11-15T23:59:59+08:00", 1, 1],
    ["2026-11-16T00:00:00+08:00", 0, 2],
  ] as const) {
    const now = Date.parse(timestamp);
    const rows = halfMonthStatement(data, teacher, period, now).rows;
    expect(payrollReadiness(rows, period, now)).toEqual({ waiting, review, canConfirm: false });
    expect(() => applyHalfMonthCommand(data, confirm, timestamp)).toThrow();
  }
});

it("结算日的待确认课程收到完整考勤后，本节结束当刻可关账", () => {
  const { data, teacher, lesson } = setup();
  data.lessons = [{ ...lesson, date: "2026-11-15", status: "待确认", deducted: false }];
  const confirm = { type: "halfPay.status", status: "已确认", teacherId: teacher.id, period } as const;
  const before = "2026-11-15T19:24:59+08:00";
  const end = "2026-11-15T19:25:00+08:00";
  expect(() => applyHalfMonthCommand(data, confirm, before)).toThrow("等待");
  applyHalfMonthCommand(data, confirm, end);
  const frozen = data.halfMonthPayroll?.find(r => r.teacherId === teacher.id)?.snapshot;
  expect(frozen?.rows.map(r => [r.teacher, r.office])).toEqual([[180, 60]]);
});

it("D01 & D04: OP 轻微迟到/早退保留底薪并分开按 10 分钟判定缺席", () => {
  const { data, teacher, lesson } = setup("OP");
  teacher.availability = [{ day: 1, start: "19:00", end: "19:30" }];
  data.lessons = [
    {
      ...lesson,
      id: "minor-split",
      date: "2026-11-02",
      time: "19:00",
      status: "已完成",
      attendance: "正常",
      classInAttendanceReceived: true,
      teacherAttendance: ["迟到", "早退"],
      studentAttendance: ["正常"],
      classInTeacherLateMinutes: 6,
      classInTeacherEarlyMinutes: 4,
      classInTeacherExceptionMinutes: 6,
    },
    {
      ...lesson,
      id: "within-5s",
      date: "2026-11-09",
      time: "19:00",
      status: "已完成",
      attendance: "正常",
      classInAttendanceReceived: true,
      teacherAttendance: ["迟到"],
      studentAttendance: ["正常"],
      classInTeacherLateSeconds: 5,
      classInTeacherLateMinutes: 0,
      classInTeacherEarlySeconds: 0,
      classInTeacherEarlyMinutes: 0,
    },
  ];
  const s1 = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(s1.rows.some((r) => r.key.startsWith("reversal:minor-split"))).toBe(false);
  expect(s1.rows.some((r) => r.key === "attendance:within-5s")).toBe(false);
  expect(s1.rows.find((r) => r.key === "attendance:minor-split")).toMatchObject({
    category: "扣款",
    title: "老师迟到",
    teacher: -12,
  });
  data.lessons.push({
    ...lesson,
    id: "over-10m-late",
    date: "2026-11-16",
    status: "已完成",
    attendance: "正常",
    classInAttendanceReceived: true,
    teacherAttendance: ["缺席"],
    studentAttendance: ["正常"],
    classInTeacherLateSeconds: 601,
  });
  const s2 = halfMonthStatement(data, teacher, "2026-11-2", Date.parse("2026-12-01T00:00:00+08:00"));
  expect(s2.rows.some((r) => r.key === "attendance:over-10m-late" && r.title === "老师缺席" && r.teacher === -200)).toBe(true);
});

it("D05: 仅老师过错、教材/网络取消或 TM 核实差评影响全勤奖，学员取消与换课表不影响", () => {
  const { data, teacher, lesson } = setup("NP");
  data.lessons = [
    {
      ...lesson,
      id: "ok-1",
      date: "2026-11-02",
      status: "已完成",
      attendance: "正常",
      classInAttendanceReceived: true,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    },
    {
      ...lesson,
      id: "stu-cancel",
      date: "2026-11-03",
      status: "已取消",
      cancellation: { kind: "学员取消", at: "2026-11-03T18:45:00+08:00", responsibility: "学员", waived: false },
    },
    {
      ...lesson,
      id: "unverified-bad",
      date: "2026-11-04",
      status: "已完成",
      attendance: "正常",
      classInAttendanceReceived: true,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    },
  ];
  data.feedback.unshift({
    ...data.feedback[0],
    id: "fb-pending",
    teacherId: teacher.id,
    lessonId: "unverified-bad",
    date: "2026-11-04",
    rating: "差评",
    tmResult: "判定无效",
    tmDate: "2026-11-05",
  });
  data.payRuleChanges = [{ at: "2026-10-01T00:00:00+08:00", values: { ...defaultPayRules, attendanceUnits: 2 } }];
  const withAward = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(withAward.rows.some((r) => r.key === "attendance-award" && r.teacher === 500)).toBe(true);

  data.feedback[0].tmResult = "处理成功";
  const withoutAward = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(withoutAward.rows.some((r) => r.key === "attendance-award")).toBe(false);
});

it("D07: OP 请假扣减对应时段且老师取消不重复扣减，waived/超5天取消仍冲减 OP 底薪", () => {
  const { data, teacher, lesson } = setup("OP");
  teacher.availability = [{ day: 1, start: "19:00", end: "20:00" }];
  data.leaves.push({
    id: "leave-op-1",
    teacherId: teacher.id,
    start: "2026-11-02T19:00",
    end: "2026-11-02T19:30",
    reason: "病假",
    status: "已登记",
  });
  data.lessons = [
    {
      ...lesson,
      id: "op-cancel-in-leave",
      date: "2026-11-02",
      time: "19:00",
      duration: 25,
      status: "已取消",
      cancellation: { kind: "老师取消", at: "2026-11-02T10:00:00+08:00", responsibility: "老师", waived: true },
    },
    {
      ...lesson,
      id: "op-cancel-early",
      date: "2026-11-09",
      time: "19:00",
      duration: 25,
      status: "已取消",
      cancellation: { kind: "老师取消", at: "2026-11-01T10:00:00+08:00", responsibility: "老师", waived: false },
    },
    {
      ...lesson,
      id: "op-stu-cancel",
      date: "2026-11-09",
      time: "19:30",
      duration: 25,
      status: "已取消",
      cancellation: { kind: "学员取消", at: "2026-11-09T18:50:00+08:00", responsibility: "学员", waived: false },
    },
  ];
  const statement = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(statement.rows.filter((r) => r.key.startsWith("reversal:leave:2026-11-02:19:00")).map((r) => [r.teacher, r.office])).toEqual([[-180, -60]]);
  expect(statement.rows.some((r) => r.key === "reversal:op-cancel-in-leave")).toBe(false);
  expect(statement.rows.find((r) => r.key === "reversal:op-cancel-early")).toMatchObject({ teacher: -180, office: -60 });
  expect(statement.rows.some((r) => r.key === "reversal:op-stu-cancel")).toBe(false);
});

it("D03: 双方均缺席优先按老师缺席处理，不发 NP 50% 学员缺席课酬", () => {
  const { data, teacher, lesson } = setup("NP");
  data.lessons = [{
    ...lesson,
    id: "both-no-show",
    date: "2026-11-02",
    status: "已完成",
    attendance: "老师缺席",
    teacherAttendance: ["缺席"],
    studentAttendance: ["缺席"],
    classInAttendanceReceived: true,
  }];
  const statement = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(statement.rows.some((r) => r.key === "lesson:both-no-show")).toBe(false);
  expect(statement.rows.find((r) => r.key === "attendance:both-no-show")).toMatchObject({ title: "老师学员缺席", teacher: -200 });
});

it("迟到与轻微早退每分钟扣款独立配置生效", () => {
  const { data, teacher, lesson } = setup("NP");
  applyHalfMonthCommand(
    data,
    {
      type: "halfPay.rules",
      values: { ...defaultPayRules, latePerMinute: 3, earlyLeavePerMinute: 4, earlyLeaveCap: 20 },
    },
    "2026-11-01T00:00:00+08:00",
  );
  data.lessons = [
    {
      ...lesson,
      id: "sep-late",
      date: "2026-11-02",
      status: "已完成",
      attendance: "老师迟到",
      teacherAttendance: ["迟到"],
      studentAttendance: ["正常"],
      classInAttendanceReceived: true,
      classInTeacherLateMinutes: 4,
      outcome: { code: "completed_teacher_late", source: "system", minutes: 4 },
    },
    {
      ...lesson,
      id: "sep-early",
      date: "2026-11-03",
      status: "已完成",
      attendance: "老师早退",
      teacherAttendance: ["早退"],
      studentAttendance: ["正常"],
      classInAttendanceReceived: true,
      classInTeacherEarlyMinutes: 3,
      outcome: { code: "completed_teacher_early", source: "system", minutes: 3 },
    },
  ];
  const statement = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
  expect(statement.rows.find((r) => r.key === "attendance:sep-late")).toMatchObject({
    title: "老师迟到",
    teacher: -12,
    teacherUnitPrice: 3,
  });
  expect(statement.rows.find((r) => r.key === "attendance:sep-early")).toMatchObject({
    title: "老师早退",
    teacher: -12,
    teacherUnitPrice: 4,
  });
});

describe("按老师独立设置 SO 单价与换 SO 继承规则", () => {
  it("同一 SO 下不同老师可设置不同 SO 单价并独立核算与锁定", () => {
    const { data, teacher: teacherA, lesson } = setup("NP");
    const teacherB = data.teachers.find(
      (t) => t.id !== teacherA.id && t.so === teacherA.so,
    )!;
    teacherB.payMode = "NP";
    teacherB.rate = 200;
    data.officePayRates = { [teacherA.so]: 60 };

    // 仅调整 teacherA 的 SO 单价为 80，teacherB 保持继承 SO 默认价 60
    applyHalfMonthCommand(
      data,
      { type: "halfPay.teacherRate", teacherId: teacherA.id, officeRate: 80 },
      "2026-11-01T00:00:00+08:00",
    );
    // teacherB 独立设置为 0（合法）
    applyHalfMonthCommand(
      data,
      { type: "halfPay.teacherRate", teacherId: teacherB.id, officeRate: 0 },
      "2026-11-01T00:00:00+08:00",
    );

    const lessonA: Lesson = { ...lesson, id: "so-split-a", teacherId: teacherA.id, date: "2026-11-02" };
    const lessonB: Lesson = { ...lesson, id: "so-split-b", teacherId: teacherB.id, date: "2026-11-02" };
    data.lessons = [lessonA, lessonB];
    rememberLessonPay(data, lessonA, "2026-11-02T20:00:00+08:00");
    rememberLessonPay(data, lessonB, "2026-11-02T20:00:00+08:00");

    expect(data.lessonPayBasis?.[lessonA.id]?.officeRate).toBe(80);
    expect(data.lessonPayBasis?.[lessonB.id]?.officeRate).toBe(0);

    const stA = halfMonthStatement(data, teacherA, period, Date.parse(afterPeriod));
    const stB = halfMonthStatement(data, teacherB, period, Date.parse(afterPeriod));
    expect(stA.officeRate).toBe(80);
    expect(stA.rows.find((r) => r.key === "lesson:so-split-a")).toMatchObject({
      teacher: 180,
      office: 80,
      officeUnitPrice: 80,
    });
    expect(stB.officeRate).toBe(0);
    expect(stB.rows.find((r) => r.key === "lesson:so-split-b")).toMatchObject({
      teacher: 200,
      office: 0,
      officeUnitPrice: 0,
    });
  });

  it("按老师修改 SO 单价保留历史记录，不溯及修改生效前的日期", () => {
    const { data, teacher, lesson } = setup("NP");
    data.officePayRates = { [teacher.so]: 60 };
    data.officeRateHistory = { [teacher.so]: [{ until: "2026-11-05", rate: 50 }] };

    applyHalfMonthCommand(
      data,
      { type: "halfPay.teacherRate", teacherId: teacher.id, rate: 210, officeRate: 90 },
      "2026-11-10T09:00:00+08:00",
    );

    expect(teacher.rate).toBe(210);
    expect(teacher.officeRate).toBe(90);
    expect(officeRateOn(data, teacher, "2026-11-03")).toBe(50);
    expect(officeRateOn(data, teacher, "2026-11-07")).toBe(60);
    expect(officeRateOn(data, teacher, "2026-11-10")).toBe(90);

    data.lessons = [
      { ...lesson, id: "hist-1", date: "2026-11-03" },
      { ...lesson, id: "hist-2", date: "2026-11-07" },
      { ...lesson, id: "hist-3", date: "2026-11-12" },
    ];
    const st = halfMonthStatement(data, teacher, period, Date.parse(afterPeriod));
    expect(st.rows.find((r) => r.key === "lesson:hist-1")).toMatchObject({ teacher: 180, office: 50 });
    expect(st.rows.find((r) => r.key === "lesson:hist-2")).toMatchObject({ teacher: 180, office: 60 });
    expect(st.rows.find((r) => r.key === "lesson:hist-3")).toMatchObject({ teacher: 210, office: 90 });

    expect(() =>
      applyHalfMonthCommand(
        data,
        { type: "halfPay.teacherRate", teacherId: teacher.id },
        "2026-11-10T10:00:00+08:00",
      ),
    ).toThrow("请至少填写一项课时单价");
  });

  it("老师更换 SO 时保留原来的 SO 单价，不切到新 SO 默认价", () => {
    const { data, teacher } = setup("NP");
    const otherSo = data.catalog.find((c) => c.type === "SO" && c.enabled && c.name !== teacher.so)!.name;
    data.officePayRates = { [teacher.so]: 60, [otherSo]: 95 };
    data.officeRateHistory = { [teacher.so]: [{ until: "2026-11-05", rate: 55 }] };
    delete teacher.officeRate;
    delete teacher.officeRateHistory;

    // 1. 原先继承旧 SO 默认价（60）的老师换 SO，仍保留 60 及旧历史
    const switched1 = transition(data, {
      type: "teacher.save",
      teacher: { ...teacher, so: otherSo },
    }).data;
    const saved1 = switched1.teachers.find((t) => t.id === teacher.id)!;
    expect(saved1.so).toBe(otherSo);
    expect(saved1.officeRate).toBe(60);
    expect(effectiveTeacherOfficeRate(switched1, saved1)).toBe(60);
    expect(officeRateOn(switched1, saved1, "2026-11-03")).toBe(55);

    // 2. 已有自定义 SO 单价（75）的老师换回原 SO，仍保留 75
    applyHalfMonthCommand(
      switched1,
      { type: "halfPay.teacherRate", teacherId: teacher.id, officeRate: 75 },
      "2026-11-10T09:00:00+08:00",
    );
    const switched2 = transition(switched1, {
      type: "teacher.save",
      teacher: { ...saved1, so: teacher.so },
    }).data;
    const saved2 = switched2.teachers.find((t) => t.id === teacher.id)!;
    expect(saved2.so).toBe(teacher.so);
    expect(saved2.officeRate).toBe(75);
    expect(effectiveTeacherOfficeRate(switched2, saved2)).toBe(75);
  });

  it("人工登记老师早退等于 5 分钟时按严重早退不计底薪，与自动考勤阈值一致", () => {
    const { data, teacher, lesson } = setup("NP");
    lesson.outcome = {
      code: "completed_teacher_early",
      source: "manual",
      minutes: 5,
      updatedAt: "2026-11-02T20:00:00+08:00",
      updatedBy: "Admin",
    };
    const statement = halfMonthStatement(
      data,
      teacher,
      period,
      Date.parse(afterPeriod),
    );
    expect(statement.rows.some((row) => row.category === "底薪")).toBe(false);
    expect(statement.rows.some((row) => row.category === "扣款")).toBe(false);
  });
});
