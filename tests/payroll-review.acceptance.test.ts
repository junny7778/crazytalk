import { describe, expect, it, vi } from "vitest";
import { createSeed } from "../packages/shared/src/seed";
import { parseCommand } from "../packages/shared/src/commandSchema";
import { transition } from "../packages/shared/src/domain";
import { assertCommandAccess } from "../packages/shared/src/access";
import { halfMonthStatement } from "../packages/shared/src/halfMonthPayroll";
import { defaultPayRules } from "../packages/shared/src/halfMonthPayrollSchema";
import type { Lesson } from "../packages/shared/src/model";

const period = "2025-01-1";
function fixture() {
  let data = createSeed();
  const [a, b] = data.teachers;
  for (const t of [a, b]) Object.assign(t, { payMode: "NP", rate: 180 });
  data.officePayRates = { [a.so]: 60, [b.so]: 60 };
  const studentId = data.students[0].id;
  const course: Lesson = {
    ...data.lessons[0],
    id: "verified",
    teacherId: a.id,
    studentId,
    orderId: "purchase",
    date: "2025-01-06",
    time: "19:00",
    duration: 25,
    plannedUnits: 1,
    confirmedUnits: 1,
    status: "待确认",
    attendance: "无数据",
    teacherAttendance: ["待核实"],
    studentAttendance: ["待核实"],
    classInAttendanceReceived: false,
    deducted: false,
    incident: undefined,
    cancellation: undefined,
  };
  data.lessons = [course];
  data.feedback = [];
  data.actions = [];
  data.credits = [];
  data.settlements = [];
  data.packageBalanceVersion = 2;
  data.orders = [
    {
      id: "purchase",
      studentIds: [studentId],
      units: 10,
      balance: 10,
      project: "",
      channel: "",
      kind: "购课",
      date: "2025-01-01",
    },
  ];
  const send = (command: unknown) => {
    data = transition(data, parseCommand(command)).data;
  };
  const resolve = (conclusion: string, fields: object = {}) =>
    send({
      type: "lesson.resolve",
      ids: [course.id],
      reason: "教务核对原始记录",
      decision: "不扣",
      conclusion,
      ...fields,
    });
  const rows = (id = a.id, p = period) =>
    halfMonthStatement(data, data.teachers.find((t) => t.id === id)!, p).rows;
  const confirm = (id = a.id) =>
    send({ type: "halfPay.status", status: "已确认", period, teacherId: id });
  return { state: () => data, a, b, course, resolve, rows, send, confirm };
}
describe("核定结果贯通学员账和双方工资单", () => {
  it.each([
    ["老师24小时内取消", "2025-01-05T19:00:00+08:00", "已取消", -100],
    ["学员提前3小时取消", "2025-01-06T16:00:00+08:00", "已取消", 0],
    ["教材错误或重复", undefined, "已完成", 0],
  ] as const)("%s", (conclusion, cancelledAt, expectedStatus, fine) => {
    const f = fixture();
    f.resolve(conclusion, { cancelledAt });
    expect(f.state().lessons[0]).toMatchObject({
      status: expectedStatus,
      deducted: false,
    });
    expect(f.state().orders![0].balance).toBe(10);
    expect(f.rows().map((r) => [r.teacher, r.office])).toEqual(
      fine ? [[fine, 0]] : [],
    );
  });
  it("更正迟到为正常，移除原扣款", () => {
    const f = fixture();
    f.resolve("老师迟到", { decision: "扣课", minutes: 3, units: 1 });
    expect(f.rows().find((r) => r.category === "扣款")?.teacher).toBe(-6);
    f.send({
      type: "lesson.correct",
      id: f.course.id,
      deduct: true,
      units: 1,
      attendance: "正常",
      result: "已完成",
      reason: "核对出勤时间",
    });
    expect(f.rows().map((r) => [r.teacher, r.office])).toEqual([[180, 60]]);
    expect(f.state().orders![0].balance).toBe(9);
  });
  it.each([
    ["扣课", 2, 360, 120, 8], ["不扣", undefined, 270, 90, 10],
  ] as const)("55 分钟正常完课，学员%s，老师和 SO 仍按本节课时计酬", (decision, units, teacher, office, balance) => {
    const f = fixture();
    Object.assign(f.course, {duration:55, plannedUnits:1.5, confirmedUnits:undefined});
    f.resolve("正常上课", {decision, units});
    expect(f.rows().filter(r=>r.source===f.course.id).map(r=>[r.teacher, r.office])).toEqual([[teacher, office]]);
    expect(f.state().orders![0].balance).toBe(balance);
  });
  it("核定后由 NP 转 OP，已核定课程保留按课计薪", () => {
    const f = fixture();
    f.resolve("正常上课", {decision:"扣课", units:1});
    const teacher = f.state().teachers[0];
    f.send({type:"teacher.save", teacher:{...teacher,payMode:"OP"}});
    expect(f.rows().filter(r=>r.source===f.course.id).map(r=>[r.teacher,r.office])).toEqual([[180,60]]);
  });
  it("网络恢复后正常完课", () => {
    const f = fixture();
    f.resolve("老师网络设备问题", {
      networkOutcome: "正常完课",
      decision: "扣课",
      units: 1,
    });
    expect(f.state().lessons[0]).toMatchObject({
      status: "已完成",
      deducted: true,
    });
    expect(f.rows().map((r) => [r.teacher, r.office])).toEqual([[180, 60]]);
  });
  it("老师网络设备问题：默认返还 1 课时，NP 不计底薪且扣固定 100p；学员设备网络问题正常计薪", () => {
    const f = fixture();
    f.resolve("老师网络设备问题", {
      outcomeCode: "in_teacher_network",
      decision: "不扣",
    });
    expect(f.state().lessons[0]).toMatchObject({
      status: "已完成",
      deducted: false,
      outcome: expect.objectContaining({ code: "in_teacher_network" }),
    });
    expect(f.state().orders![0].balance).toBe(10);
    expect(f.rows().map((r) => [r.title, r.teacher, r.office])).toEqual([
      ["老师网络设备问题", -100, 0],
    ]);
    f.confirm();

    const f2 = fixture();
    f2.resolve("学员设备网络问题", {
      outcomeCode: "completed_student_network",
      decision: "扣课",
      units: 1,
    });
    expect(f2.state().lessons[0]).toMatchObject({
      status: "已完成",
      deducted: true,
      outcome: expect.objectContaining({ code: "completed_student_network" }),
    });
    expect(f2.rows().map((r) => [r.teacher, r.office])).toEqual([[180, 60]]);
    f2.confirm();
  });
  it("同一半月两节学员缺席课，改全局固定金额规则只影响之后核定的课（SO 固定不计薪）", () => {
    const f = fixture();
    f.state().lessons.push({ ...f.course, id: "new-lesson", date: "2025-01-07" });
    f.resolve("学员缺席", { decision: "缺席", units: 1 });
    f.send({ type: "halfPay.teacherRate", teacherId: f.a.id, rate: 240 });
    f.send({ type: "halfPay.officeRate", so: f.a.so, rate: 80 });
    f.send({ type: "halfPay.rules", values: { ...defaultPayRules, studentAbsentNpPay: 75 } });
    f.resolve("学员缺席", { ids: ["new-lesson"], decision: "缺席", units: 1 });
    expect(f.rows().map(r => [r.source, r.teacher, r.office])).toEqual([
      [f.course.id, 50, 0], ["new-lesson", 75, 0],
    ]);
  });
  it("跨期工资单冻结学员缺席固定课酬 50 后差评只扣 50", () => {
    const f = fixture();
    f.resolve("学员缺席", { decision: "缺席", units: 1 });
    expect(f.rows().map((r) => [r.teacher, r.office])).toEqual([[50, 0]]);
    f.confirm();
    f.send({ type: "halfPay.teacherRate", teacherId: f.a.id, rate: 300 });
    f.state().feedback.push({
      ...createSeed().feedback[0],
      id: "complaint",
      lessonId: f.course.id,
      teacherId: f.a.id,
      rating: "差评",
      tmResult: "处理成功",
      date: "2025-01-07",
      tmDate: "2025-01-16",
    });
    expect(
      f.rows(f.a.id, "2025-01-2").map((r) => [r.teacher, r.office]),
    ).toEqual([[-50, 0]]);
  });
});

function renewalFixture() {
  const f = fixture();
  f.resolve("正常上课", { decision: "扣课", units: 1 });
  const state = f.state();
  state.lessons.push({
    ...f.course,
    id: "second",
    teacherId: f.b.id,
    date: "2025-01-07",
  });
  state.orders!.push({
    ...state.orders![0],
    id: "renew",
    kind: "续费",
    date: "2025-01-07",
  });
  state.credits.push({
    id: "entry",
    purchaseId: "renew",
    orderId: "renew",
    studentId: f.course.studentId,
    type: "续费",
    date: "2025-01-07",
    recordedAt: "2025-01-07T20:00:00+08:00",
    units: 10,
    balance: 10,
    note: "",
    operator: "验收",
  });
  return f;
}
it("两名候选老师都等待最近课程核定，仅最后授课者领到复购奖", () => {
  const f = renewalFixture();
  for (const t of [f.a, f.b]) {
    expect(
      f.rows(t.id).some((r) => r.category === "等待" && r.source === "renew"),
    ).toBe(true);
    expect(() => f.confirm(t.id)).toThrow();
  }
  f.resolve("正常上课", { ids: ["second"], decision: "扣课", units: 1 });
  f.confirm(f.b.id);
  f.confirm(f.a.id);
  expect(
    [f.a, f.b].map((t) =>
      f
        .rows(t.id)
        .filter((r) => r.key === "renewal:renew")
        .map((r) => r.teacher),
    ),
  ).toEqual([[], [1000]]);
});
it("原老师发放后最近课程由缺席更正为完课，不再自动发第二笔", () => {
  const f = renewalFixture();
  f.resolve("老师缺席", { ids: ["second"] });
  f.confirm();
  f.send({
    type: "halfPay.status",
    teacherId: f.a.id,
    period,
    status: "已发放",
  });
  f.send({
    type: "lesson.correct",
    id: "second",
    attendance: "正常",
    result: "已完成",
    deduct: true,
    units: 1,
    reason: "已核实完课",
  });
  expect(
    f
      .rows()
      .filter((r) => r.key === "renewal:renew")
      .map((r) => r.teacher),
  ).toEqual([1000]);
  expect(f.rows(f.b.id).filter((r) => r.category === "奖金")).toEqual([]);
  expect(f.rows(f.b.id)).toContainEqual(
    expect.objectContaining({
      category: "待核",
      source: "renew",
      detail: expect.stringContaining(f.a.name),
    }),
  );
});

it("上期仍开放，差评先在下期结算也只扣原课半薪", () => {
  const f = fixture();
  f.resolve("学员缺席", { decision: "缺席", units: 1 });
  f.send({ type: "halfPay.teacherRate", teacherId: f.a.id, rate: 300 });
  f.state().feedback.push({
    ...createSeed().feedback[0],
    id: "later",
    lessonId: f.course.id,
    teacherId: f.a.id,
    rating: "差评",
    tmResult: "处理成功",
    date: "2025-01-07",
    tmDate: "2025-01-16",
  });
  f.send({
    type: "halfPay.status",
    teacherId: f.a.id,
    period: "2025-01-2",
    status: "已确认",
  });
  expect(f.rows(f.a.id, "2025-01-2").map((r) => r.teacher)).toEqual([-50]);
  f.confirm();
  expect(f.rows().map((r) => r.teacher)).toEqual([50]);
});
it("未核定原课程时差评没有可扣金额，不能用备注确认", () => {
  const f = fixture();
  f.state().feedback.push({
    ...createSeed().feedback[0],
    id: "pending",
    lessonId: f.course.id,
    teacherId: f.a.id,
    rating: "差评",
    tmResult: "处理成功",
    date: "2025-01-07",
    tmDate: "2025-01-10",
  });
  expect(f.rows()).toContainEqual(
    expect.objectContaining({
      key: "complaint-fee:pending",
      category: "等待",
      dependsOn: ["lesson-review:" + f.course.id],
      teacher: 0,
    }),
  );
  expect(f.rows().filter((r) => r.category === "待核").map(r => r.key)).toEqual(["lesson-review:" + f.course.id]);
  expect(f.rows().filter((r) => r.category === "扣款")).toEqual([]);
  expect(() =>
    f.send({
      type: "halfPay.review",
      teacherId: f.a.id,
      period,
      key: "complaint-fee:pending",
      note: "已核",
    }),
  ).toThrow();
  expect(() => f.confirm()).toThrow();
});
it("两份工资单均已锁定，归属更正在下份账单处理一次", () => {
  const f = renewalFixture();
  f.resolve("老师缺席", { ids: ["second"] });
  f.confirm();
  f.confirm(f.b.id);
  f.send({
    type: "lesson.correct",
    id: "second",
    attendance: "正常",
    result: "已完成",
    deduct: true,
    units: 1,
    reason: "核实出勤",
  });
  const next = "2025-01-2";
  const key = "renewal-correction:renew";
  expect(f.rows(f.b.id, next)).toContainEqual(
    expect.objectContaining({
      key,
      source: "renew",
      teacher: 0,
      category: "待核",
      detail: expect.stringContaining("1000"),
    }),
  );
  expect(f.rows(f.b.id, next).filter((r) => r.category === "奖金")).toEqual([]);
  f.send({
    type: "halfPay.review",
    teacherId: f.b.id,
    period: next,
    key,
    note: "已完成跨老师调账核对",
  });
  f.send({
    type: "halfPay.status",
    teacherId: f.b.id,
    period: next,
    status: "已确认",
  });
  expect(
    f.rows(f.b.id, "2025-02-1").filter((r) => r.source === "renew"),
  ).toEqual([]);
});

it("历史正常完课单价缺失，先补当日单价再核次期差评", () => {
  const f = fixture();
  f.resolve("正常上课", { decision: "扣课", units: 1 });
  delete f.state().lessonPayBasis?.[f.course.id];
  f.state().teachers[0].payRateHistory = [{ until: "2025-01-08", rate: 0 }];
  f.state().feedback.push({
    ...createSeed().feedback[0],
    id: "rate",
    lessonId: f.course.id,
    teacherId: f.a.id,
    rating: "差评",
    tmResult: "处理成功",
    date: "2025-01-07",
    tmDate: "2025-01-16",
  });
  const key = "historical-rate:" + f.course.date;
  const review = {
    type: "halfPay.review",
    teacherId: f.a.id,
    period,
    key,
    note: "查原始合同确认当日单价",
  };
  expect(f.rows()).toContainEqual(
    expect.objectContaining({ key, category: "待核" }),
  );
  expect(f.rows(f.a.id, "2025-01-2")).toContainEqual(
    expect.objectContaining({ key: "complaint-fee:rate", category: "等待", dependsOn: [key] }),
  );
  expect(() => f.send(review)).toThrow();
  expect(() => f.send({ ...review, historicalRate: 0 })).toThrow();
  f.send({ ...review, historicalRate: 180 });
  expect(
    f
      .rows()
      .filter((r) => r.category === "底薪")
      .map((r) => r.teacher),
  ).toEqual([180]);
  expect(f.rows(f.a.id, "2025-01-2").map((r) => r.teacher)).toEqual([-180]);
});

it("学员早于三小时取消覆盖原来的缺席考勤", () => {
  const f = fixture();
  Object.assign(f.state().lessons[0], {
    attendance: "学员缺席",
    studentAttendance: ["缺席"],
  });
  f.resolve("学员取消", { cancelledAt: "2025-01-06T15:00:00+08:00" });
  expect(f.state().lessons[0]).toMatchObject({
    status: "已取消",
    deducted: false,
  });
  expect(f.state().orders![0].balance).toBe(10);
  expect(f.rows().filter((r) => r.teacher !== 0 || r.office !== 0)).toEqual([]);
});

it("OP 老师网络设备问题冲减本节底薪并另扣固定 100p 违约金", () => {
  const f = fixture();
  Object.assign(f.a, {
    payMode: "OP",
    availability: [{ day: 1, start: "19:00", end: "20:00" }],
    availabilityFrom: "2025-01-01",
  });
  f.resolve("老师网络设备问题", { outcomeCode: "in_teacher_network", decision: "不扣" });
  const rows = () => f.rows().filter((r) => r.date === f.course.date);
  expect(rows()).toContainEqual(
    expect.objectContaining({
      key: "reversal:verified",
      teacher: -180,
      office: -60,
    }),
  );
  expect(rows()).toContainEqual(
    expect.objectContaining({
      key: "attendance:verified",
      title: "老师网络设备问题",
      teacher: -100,
      office: 0,
    }),
  );
  f.confirm();
  // 2 OP slots (360/120) - 1 reversed (-180/-60) - fixed 100p fine (-100/0) = (80, 60)
  expect(
    rows().reduce(([t, o], r) => [t + r.teacher, o + r.office], [0, 0]),
  ).toEqual([80, 60]);
});

it("好评与续费保留事件当时的规则，全勤采用周期末的规则", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2025-01-08T12:00:00+08:00"));
    const f = fixture();
    f.resolve("正常上课", { decision: "扣课", units: 1 });
    f.send({ type: "halfPay.rules", values: { praise: 75, renewal: 800, attendanceUnits: 1 } });
    f.state().feedback.push({
      ...createSeed().feedback[0], id: "praise", teacherId: f.a.id,
      studentId: f.course.studentId, date: "2025-01-07", rating: "好评", tmResult: "",
    });
    f.send({ type: "feedback.tm", id: "praise", date: "2025-01-08", result: "处理成功", jointVerdict: "", note: "核实" });
    f.send({ type: "credit.add", studentId: f.course.studentId, orderId: "purchase",
      purchaseId: "renew", kind: "续费", date: "2025-01-08", units: 72, note: "" });
    f.send({ type: "halfPay.rules", values: { praise: 100, renewal: 900, attendanceAward: 650 } });
    expect(f.rows().some(row => row.key === "attendance-award")).toBe(false);
    vi.setSystemTime(new Date("2025-01-16T00:00:00+08:00"));
    f.send({ type: "halfPay.rules", values: { attendanceAward: 999 } });
    expect(f.rows().filter(row => row.category === "奖金").map(row => [row.key, row.teacher])).toEqual([
      ["praise:praise", 75], ["attendance-award", 650], ["renewal:renew", 800],
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("存在明确的考勤冲突时，上传截图或不填结论都不能绕过核实", () => {
  const f = fixture();
  Object.assign(f.course, {
    attendance: "正常", classInAttendanceReceived: true,
    classInAttendanceIssue: "老师的出勤时长与进出记录不完整或矛盾",
    teacherAttendance: ["待核实"], studentAttendance: ["正常"],
  });
  f.send({ type: "report.save", report: {
    lessonId: f.course.id, teacherId: f.a.id, studentId: f.course.studentId, date: f.course.date,
    material: "Book", from: "", to: "2", comment: "", rating: 0, suggestedLevel: "",
    screenshot: "data:image/png;base64,YQ==",
  } });
  expect(f.rows().map(r => r.category)).toEqual(["待核"]);
  expect(f.state().orders![0].balance).toBe(10);
  expect(() => f.send({ type: "lesson.resolve", ids: [f.course.id], reason: "批量确认", decision: "扣课", units: 1 })).toThrow();
  expect(() => f.confirm()).toThrow();
  f.resolve("正常上课", { decision: "扣课", units: 1 });
  expect(f.rows().map(r => [r.teacher, r.office])).toEqual([[180, 60]]);
  f.confirm();
});

it("D08: OP 课表生效日期与最多两份活跃课表，OP 老师端只读且禁止超范围排课", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2025-01-05T10:00:00+08:00"));
    const f = fixture();
    const t = f.state().teachers.find((item) => item.id === f.a.id)!;
    f.send({
      type: "teacher.save",
      teacher: { ...t, payMode: "OP", availability: [{ day: 1, start: "19:00", end: "20:00" }], availabilityFrom: "2025-01-01" },
    });
    let opAccount = f.state().accounts.find((acc) => acc.roleId === "teacher" && acc.teacherId === t.id);
    if (!opAccount) {
      opAccount = {
        id: "acc-op",
        account: "op1",
        name: t.name,
        roleId: "teacher",
        teacherId: t.id,
        enabled: true,
      };
      f.state().accounts.push(opAccount);
    }
    expect(() =>
      assertCommandAccess(f.state(), { accountId: opAccount.id, roleId: "teacher", teacherId: t.id }, {
        type: "teacher.save",
        teacher: { ...f.state().teachers.find((item) => item.id === f.a.id)!, availability: [] },
      }),
    ).toThrow("联系 TM");

    // Locked payroll period blocks setting effective date inside confirmed statement
    (f.state().halfMonthPayroll ??= []).push({
      teacherId: t.id,
      period: "2025-01-2",
      status: "已确认",
      adjustments: [],
    });
    expect(() =>
      f.send({
        type: "teacher.save",
        teacher: { ...f.state().teachers.find((item) => item.id === f.a.id)!, availability: [{ day: 2, start: "18:00", end: "19:00" }] },
        scheduleEffectiveDate: "2025-01-20",
      }),
    ).toThrow("已确认或已发放");

    // Pending future schedule leaves current intact and applies from 2025-01-13
    const current = f.state().teachers.find((item) => item.id === f.a.id)!;
    f.send({
      type: "teacher.save",
      teacher: { ...current, availability: [{ day: 2, start: "18:00", end: "19:00" }] },
      scheduleEffectiveDate: "2025-01-13",
    });
    const afterPending = f.state().teachers.find((item) => item.id === f.a.id)!;
    expect(afterPending.availability).toEqual([{ day: 1, start: "19:00", end: "20:00" }]);
    expect(afterPending.pendingSchedule).toEqual({
      effectiveDate: "2025-01-13",
      slots: [{ day: 2, start: "18:00", end: "19:00" }],
    });
    const rows = halfMonthStatement(f.state(), afterPending, "2025-01-1", Date.parse("2025-01-16T01:00:00+08:00")).rows;
    expect(rows.some((r) => r.key === "op:2025-01-06:19:00")).toBe(true);
    expect(rows.some((r) => r.key === "op:2025-01-13:19:00")).toBe(false);
    expect(rows.some((r) => r.key === "op:2025-01-14:18:00")).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("D09 & D13: 好评需 TM 审核、差评可登记抵消而不撤扣款、catalog SO 零教师可设单价与续费 occurredAt", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2025-01-08T12:00:00+08:00"));
    const f = fixture();
    const sId = f.course.studentId;
    f.send({
      type: "feedback.create",
      feedback: {
        studentId: sId,
        teacherId: f.a.id,
        lessonId: f.course.id,
        rating: "好评",
        category: "教学态度",
        content: "家长非常满意",
      },
    });
    const praiseFb = f.state().feedback[0];
    expect(praiseFb.status).toBe("等待判定");
    expect(f.state().tasks[0].title).toBe("审核学员好评");
    expect(() =>
      f.send({ type: "feedback.tm", id: praiseFb.id, jointVerdict: "", result: "处理成功", date: "", note: "ok" }),
    ).toThrow("TM 处理日期");
    f.send({ type: "feedback.tm", id: praiseFb.id, jointVerdict: "", result: "处理成功", date: "2025-01-08", note: "审核通过" });
    expect(f.state().feedback[0].status).toBe("已完成");

    // Complaint offset
    f.send({
      type: "feedback.create",
      feedback: {
        studentId: sId,
        teacherId: f.a.id,
        lessonId: f.course.id,
        rating: "差评",
        category: "课堂节奏",
        content: "节奏偏快",
      },
    });
    const badFb = f.state().feedback[0];
    f.send({ type: "feedback.tm", id: badFb.id, jointVerdict: "", result: "处理成功", date: "2025-01-08", note: "核实成立" });
    f.send({
      type: "feedback.offset",
      id: badFb.id,
      method: "学员好评抵消",
      referenceId: praiseFb.id,
      note: "已提交好评申诉",
    });
    expect(f.state().feedback.find((item) => item.id === badFb.id)?.offsets).toHaveLength(1);

    // Catalog SO with 0 teachers allowed in halfPay.officeRate
    f.state().catalog.push({ id: "so-zero", type: "SO", name: "EmptySO", enabled: true });
    f.send({ type: "halfPay.officeRate", so: "EmptySO", rate: 45 });
    expect(f.state().officePayRates?.EmptySO).toBe(45);

    // Renewal with occurredAt picks the prior finished lesson accurately
    const earlyLesson: Lesson = {
      ...f.course,
      id: "l-early",
      teacherId: f.b.id,
      date: "2025-01-06",
      time: "18:00",
      status: "已完成",
      attendance: "正常",
      deducted: true,
      confirmedUnits: 1,
      classInAttendanceReceived: true,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    };
    const laterLesson: Lesson = {
      ...f.course,
      id: "l-later",
      teacherId: f.a.id,
      date: "2025-01-06",
      time: "20:00",
      status: "已完成",
      attendance: "正常",
      deducted: true,
      confirmedUnits: 1,
      classInAttendanceReceived: true,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    };
    f.state().lessons.push(earlyLesson, laterLesson);
    f.send({
      type: "credit.add",
      studentId: sId,
      orderId: "purchase",
      purchaseId: "renew-occurred",
      kind: "续费",
      date: "2025-01-06",
      occurredAt: "2025-01-06T19:00:00+08:00",
      units: 72,
      note: "补录",
    });
    const bRows = halfMonthStatement(f.state(), f.b, period, Date.parse("2025-01-16T01:00:00+08:00")).rows;
    expect(bRows.some((r) => r.key === "renewal:renew-occurred")).toBe(true);
    const aRows = halfMonthStatement(f.state(), f.a, period, Date.parse("2025-01-16T01:00:00+08:00")).rows;
    expect(aRows.some((r) => r.key === "renewal:renew-occurred")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
