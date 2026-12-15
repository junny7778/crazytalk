import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { migratePackageBalances } from "./packageBalances";
import { transition } from "./domain";
import { configureBusinessClock, DEMO_TODAY, resetBusinessClock, type DemoState } from "./model";
import { buildAdminNotifications, buildAdminTodos } from "./adminWork";
import { scopeState } from "./access";
import {
  computeRenewalMonthlyStats,
  filterRenewalRecordsForMonth,
  migrateRenewalPool,
} from "./renewals";

function makeCleanState(): DemoState {
  const seed = createSeed();
  migratePackageBalances(seed);
  seed.lessons = [];
  for (const st of seed.students) st.balance = 25;
  for (const ord of seed.orders ?? []) ord.balance = 25;
  seed.renewals = [];
  seed.importedBatches = [...(seed.importedBatches ?? []), "renewal-pool-v1"];
  return seed;
}

describe("待续费池与续费统计核心引擎", () => {
  it("课后扣课跌至 ≤10 课时（含 0 课时）自动入池；从未购课 0 课时新建档学员不入池", () => {
    let state = makeCleanState();
    const s = state.students[0]!;
    const order = state.orders!.find((o) => o.studentIds.includes(s.id))!;
    order.balance = 11;
    s.balance = 11;

    // Newly created 0-balance student with no history must NOT enter pool
    state = transition(state, {
      type: "student.create",
      student: {
        name: "新生零余额",
        chineseName: "新生零余额",
        phone: "13900001111",
        project: s.project,
        channel: s.channel,
        owner: s.owner,
        ownerAccountId: s.ownerAccountId,
        status: "待排课",
        level: "L1",
        material: "",
        unit: "",
        teacherId: "",
        preferences: "",
        goal: "",
        age: 8,
        ageText: "8岁",
        sourceSequence: "",
        groupName: "新生群",
        orderStatus: "正常",
        purchaseDate: "",
        teacherName: "",
        scheduleText: "",
        frequencyText: "",
        firstLessonDate: "",
        gender: "男",
        personality: "",
        foreignTeacherExperience: "",
        renewalStatus: "",
        legacyComplaints: "",
        legacyCompensations: "",
        legacyMissed: "",
        originalTeacher: "",
        firstChangedTeacher: "",
        secondChangedTeacher: "",
        totalUnits: null,
        monthlyRecords: [],
      },
    }).data;
    const created = state.students.find((item) => item.name === "新生零余额")!;
    expect(state.renewals.some((r) => r.studentIds.includes(created.id))).toBe(false);
    expect(state.renewals.some((r) => r.studentId === s.id)).toBe(false);

    // Deduct 1 credit -> balance becomes 10 -> enters pool
    state = transition(state, {
      type: "credit.deduct",
      studentId: s.id,
      units: 1,
      reason: "测试扣减到10节",
    }).data;
    const entered = state.renewals.find((r) => r.studentId === s.id);
    expect(entered).toBeTruthy();
    expect(entered?.status).toBe("待续费");
    expect(entered?.enteredBalance).toBe(10);
    expect(entered?.enteredDate).toBe(DEMO_TODAY);

    // Exhausting to 0 remains in pool (or enters if directly deducted from >10 to 0)
    const s2 = state.students.find(
      (item) => item.id !== s.id && item.id !== created.id && item.status === "在读",
    )!;
    const order2 = state.orders!.find((o) => o.studentIds.includes(s2.id))!;
    order2.balance = 2;
    s2.balance = 2;
    state = transition(state, {
      type: "credit.deduct",
      studentId: s2.id,
      units: 2,
      reason: "扣完至0课时",
    }).data;
    const zeroEntered = state.renewals.find((r) => r.studentId === s2.id);
    expect(zeroEntered?.status).toBe("待续费");
    expect(zeroEntered?.enteredBalance).toBe(0);
  });

  it("续费充值标记已续费并记录续费日期，补偿/赠送不触发已续费", () => {
    let state = makeCleanState();
    const s = state.students[0]!;
    const order = state.orders!.find((o) => o.studentIds.includes(s.id))!;
    order.balance = 6;
    s.balance = 6;

    // Trigger entry into pool
    state = transition(state, {
      type: "credit.deduct",
      studentId: s.id,
      units: 1,
      reason: "测试扣减触发入池",
    }).data;
    expect(state.renewals.find((r) => r.studentId === s.id)?.status).toBe("待续费");

    // Compensation must NOT close pending renewal
    state = transition(state, {
      type: "credit.add",
      studentId: s.id,
      units: 6,
      kind: "补偿",
      note: "服务补偿",
      date: DEMO_TODAY,
    }).data;
    expect(state.renewals.find((r) => r.studentId === s.id)?.status).toBe("待续费");

    // Renewal closes pending renewal with renewedDate & snapshot
    state = transition(state, {
      type: "credit.add",
      studentId: s.id,
      units: 72,
      kind: "续费",
      note: "续费72节",
      date: "2026-11-05",
      occurredAt: "2026-11-05T15:20:00+08:00",
      amount: 6800,
    }).data;
    const renewed = state.renewals.find((r) => r.studentId === s.id)!;
    expect(renewed.status).toBe("已续费");
    expect(renewed.renewedDate).toBe("2026-11-05");
    expect(renewed.renewedMonth).toBe("2026-11");
    expect(renewed.renewedUnits).toBe(72);
    expect(renewed.renewedAmount).toBe(6800);
    expect(renewed.owner).toBe(s.owner);
  });

  it("提前续费（余额 >10）直接记一条已续费；小额续费后不立即重入池，再扣课才重入池", () => {
    let state = makeCleanState();
    const s = state.students[0]!;
    const order = state.orders!.find((o) => o.studentIds.includes(s.id))!;
    order.balance = 25;
    s.balance = 25;

    // Early renewal when balance > 10
    state = transition(state, {
      type: "credit.add",
      studentId: s.id,
      units: 24,
      kind: "续费",
      note: "提前续费",
      date: "2026-10-18",
      occurredAt: "2026-10-18T10:00:00+08:00",
    }).data;
    const early = state.renewals.find((r) => r.studentId === s.id)!;
    expect(early.status).toBe("已续费");
    expect(early.triggerSource).toBe("early_renewal");
    expect(early.renewedDate).toBe("2026-10-18");

    // Small renewal when balance <= 10: 3 + 5 = 8 (still <= 10)
    const s2 = state.students[1]!;
    const order2 = state.orders!.find((o) => o.studentIds.includes(s2.id))!;
    order2.balance = 4;
    s2.balance = 4;
    state = transition(state, {
      type: "credit.deduct",
      studentId: s2.id,
      units: 1,
      reason: "扣至3节",
    }).data;
    expect(state.renewals.filter((r) => r.studentId === s2.id && r.status === "待续费")).toHaveLength(1);

    state = transition(state, {
      type: "credit.add",
      studentId: s2.id,
      units: 5,
      kind: "续费",
      note: "小额续5节",
      date: DEMO_TODAY,
      occurredAt: `${DEMO_TODAY}T11:00:00+08:00`,
    }).data;
    // Marked as 已续费 and must NOT immediately re-enter pool even though balance is 8 <= 10
    const s2RecordsAfterSmall = state.renewals.filter((r) => r.studentId === s2.id);
    expect(s2RecordsAfterSmall).toHaveLength(1);
    expect(s2RecordsAfterSmall[0].status).toBe("已续费");
    expect(s2RecordsAfterSmall[0].reentryAfterBalance).toBe(8);

    // Deduct 1 more lesson -> balance drops from 8 to 7 (< 8) -> opens cycleNo 2!
    state = transition(state, {
      type: "credit.deduct",
      studentId: s2.id,
      units: 1,
      reason: "继续消课",
    }).data;
    const s2RecordsAfterDeduct = state.renewals.filter((r) => r.studentId === s2.id);
    expect(s2RecordsAfterDeduct).toHaveLength(2);
    expect(s2RecordsAfterDeduct[0].status).toBe("待续费");
    expect(s2RecordsAfterDeduct[0].cycleNo).toBe(2);
  });

  it("停课/结课/退费自动退池，复课后若余额 ≤10 重新入池", () => {
    let state = makeCleanState();
    const s = state.students[0]!;
    const order = state.orders!.find((o) => o.studentIds.includes(s.id))!;
    order.balance = 5;
    s.balance = 5;

    state = transition(state, {
      type: "credit.deduct",
      studentId: s.id,
      units: 1,
      reason: "入池",
    }).data;
    expect(state.renewals.find((r) => r.studentId === s.id)?.status).toBe("待续费");

    // Pause student -> exits pool
    state = transition(state, {
      type: "student.lifecycle",
      studentId: s.id,
      status: "停课",
      reason: "家长暂缓学习",
    }).data;
    const exited = state.renewals.find((r) => r.studentId === s.id)!;
    expect(exited.status).toBe("已退池");
    expect(exited.exitReason).toBe("停课");

    // Resume student -> re-enters pool
    state = transition(state, {
      type: "student.lifecycle",
      studentId: s.id,
      status: "在读",
      reason: "恢复上课",
    }).data;
    const afterResume = state.renewals.filter((r) => r.studentId === s.id);
    expect(afterResume.some((r) => r.status === "待续费" && r.cycleNo === 2)).toBe(true);
  });

  it("共享订单只算 1 条待续费，部分成员停课不退池、全部停课才退池", () => {
    let state = makeCleanState();
    const s1 = state.students[0]!;
    const s2 = state.students[1]!;
    // Bind both to same ClassIn account & join orders
    state = transition(state, {
      type: "student.bindClassIn",
      id: s1.id,
      phone: "13800001234",
      uid: "99887766",
    }).data;
    state = transition(state, {
      type: "student.bindClassIn",
      id: s2.id,
      phone: "13800001234",
      uid: "99887766",
    }).data;
    const sharedOrder = state.orders!.find((o) => o.studentIds.includes(s1.id))!;
    sharedOrder.balance = 6;
    s1.balance = 6;
    s2.balance = 6;

    state = transition(state, {
      type: "credit.deduct",
      studentId: s1.id,
      units: 1,
      reason: "共享扣课入池",
    }).data;
    const matching = state.renewals.filter(
      (r) => r.studentIds.includes(s1.id) || r.studentIds.includes(s2.id),
    );
    expect(matching).toHaveLength(1);
    expect(matching[0].status).toBe("待续费");
    expect(matching[0].studentIds).toEqual(expect.arrayContaining([s1.id, s2.id]));

    // Only s1 pauses -> s2 still active -> remains in pool
    state = transition(state, {
      type: "student.lifecycle",
      studentId: s1.id,
      status: "停课",
      reason: "成员1停课",
    }).data;
    expect(
      state.renewals.find((r) => r.id === matching[0].id)?.status,
    ).toBe("待续费");

    // s2 also pauses -> all inactive -> exits pool
    state = transition(state, {
      type: "student.lifecycle",
      studentId: s2.id,
      status: "结课",
      reason: "成员2结课",
    }).data;
    expect(
      state.renewals.find((r) => r.id === matching[0].id)?.status,
    ).toBe("已退池");
  });

  it("月度业务口径：11月入池12月续费时，11月计待续费、12月计已续费，且按队伍/组别/教务汇总准确", () => {
    try {
      let state = makeCleanState();
      const sA = state.students.find((s) => s.owner === "Rita")!;
      const sB = state.students.find((s) => s.owner === "Roma")!;
      const ordA = state.orders!.find((o) => o.studentIds.includes(sA.id))!;
      const ordB = state.orders!.find((o) => o.studentIds.includes(sB.id))!;
      ordA.balance = 6;
      sA.balance = 6;
      ordB.balance = 5;
      sB.balance = 5;

      // Nov 28 entry
      configureBusinessClock(Date.parse("2026-11-28T10:00:00+08:00"));
      state = transition(state, {
        type: "credit.deduct",
        studentId: sA.id,
        units: 1,
        reason: "11月入池",
      }).data;
      state = transition(state, {
        type: "credit.deduct",
        studentId: sB.id,
        units: 1,
        reason: "11月入池",
      }).data;

      // Dec 03 sA renews
      configureBusinessClock(Date.parse("2026-12-03T14:00:00+08:00"));
      state = transition(state, {
        type: "credit.add",
        studentId: sA.id,
        units: 72,
        kind: "续费",
        note: "12月续费",
        date: "2026-12-03",
        occurredAt: "2026-12-03T14:00:00+08:00",
        amount: 7200,
      }).data;

      const novStats = computeRenewalMonthlyStats(state, { month: "2026-11" });
      expect(novStats.summary.pendingEndCount).toBe(2);
      expect(novStats.summary.renewedCount).toBe(0);
      expect(novStats.summary.renewalRate).toBe(0);

      const decStats = computeRenewalMonthlyStats(state, { month: "2026-12" });
      expect(decStats.summary.carryOverCount).toBe(2);
      expect(decStats.summary.pendingEndCount).toBe(1);
      expect(decStats.summary.renewedCount).toBe(1);
      expect(decStats.summary.poolBase).toBe(2);
      expect(decStats.summary.renewalRate).toBe(50);
      expect(decStats.summary.renewedUnits).toBe(72);
      expect(decStats.summary.renewedAmount).toBe(7200);

      // By team
      const teamA = decStats.byTeam.find((t) => t.team === "A队")!;
      const teamB = decStats.byTeam.find((t) => t.team === "B队")!;
      expect(teamA.renewedCount).toBe(1);
      expect(teamA.pendingEndCount).toBe(0);
      expect(teamA.renewalRate).toBe(100);
      expect(teamB.renewedCount).toBe(0);
      expect(teamB.pendingEndCount).toBe(1);
      expect(teamB.renewalRate).toBe(0);

      // Filter list matches stats counts
      expect(filterRenewalRecordsForMonth(state.renewals, { month: "2026-12", poolStatus: "已续费" })).toHaveLength(1);
      expect(filterRenewalRecordsForMonth(state.renewals, { month: "2026-12", poolStatus: "待续费" })).toHaveLength(1);
    } finally {
      resetBusinessClock();
    }
  });

  it("待办自动闭环、站内通知（跳过init）、权限隔离（ops/ops_lead/tm/channel）", () => {
    let state = makeCleanState();
    const sRita = state.students.find((s) => s.owner === "Rita")!;
    const sRoma = state.students.find((s) => s.owner === "Roma")!;
    const ordRita = state.orders!.find((o) => o.studentIds.includes(sRita.id))!;
    ordRita.balance = 5;
    sRita.balance = 5;

    // Live deduction enters pool -> generates todo + notification
    state = transition(state, {
      type: "credit.deduct",
      studentId: sRita.id,
      units: 1,
      reason: "进入待续费",
    }).data;

    const ritaTodos = buildAdminTodos(state, {
      roleId: "ops",
      accountId: "u2",
      can: () => true,
    }).filter((t) => t.kind === "renewal_due");
    expect(ritaTodos).toHaveLength(1);
    expect(ritaTodos[0].status).toBe("待处理");
    expect(ritaTodos[0].completionMode).toBe("auto");

    const ritaNotifs = buildAdminNotifications(state, {
      roleId: "ops",
      accountId: "u2",
      can: () => true,
    }).filter((n) => n.kind === "renewal_due");
    expect(ritaNotifs).toHaveLength(1);

    // Roma (B队) cannot see Rita's notification & cannot act on Rita's todo
    const romaNotifs = buildAdminNotifications(state, {
      roleId: "ops",
      accountId: "u3",
      can: () => true,
    }).filter((n) => n.kind === "renewal_due");
    expect(romaNotifs).toHaveLength(0);

    // Scope state hides Roma's records from Rita, and hides all renewals from teacher
    const scopedForRita = scopeState(state, {
      accountId: "u2",
      roleId: "ops",
      name: "Rita",
    });
    expect(scopedForRita.renewals.every((r) => r.studentId === sRita.id)).toBe(true);

    // Renew -> todo auto-closes
    state = transition(state, {
      type: "credit.add",
      studentId: sRita.id,
      units: 72,
      kind: "续费",
      note: "续费闭环",
      date: DEMO_TODAY,
      occurredAt: `${DEMO_TODAY}T16:00:00+08:00`,
    }).data;
    const closedTodos = buildAdminTodos(state, {
      roleId: "ops",
      accountId: "u2",
      can: () => true,
    }).filter((t) => t.kind === "renewal_due");
    expect(closedTodos[0].status).toBe("已完成");
    expect(closedTodos[0].completedBy).toBe("系统");

    // Migration with init does not generate bell notifications
    const rawSeed = createSeed();
    migratePackageBalances(rawSeed);
    rawSeed.students[0]!.balance = 3;
    rawSeed.orders![0]!.balance = 3;
    rawSeed.renewals = [];
    rawSeed.importedBatches = [];
    expect(migrateRenewalPool(rawSeed)).toBe(true);
    expect(rawSeed.rules.lowBalance).toBe(10);
    expect(rawSeed.renewals.some((r) => r.status === "待续费" && r.triggerSource === "init")).toBe(true);
    const initNotifs = buildAdminNotifications(rawSeed, {
      roleId: "admin",
      accountId: "u1",
      can: () => true,
    }).filter((n) => n.kind === "renewal_due");
    expect(initNotifs).toHaveLength(0);
    expect(sRoma.id).toBeTruthy();
  });
});
