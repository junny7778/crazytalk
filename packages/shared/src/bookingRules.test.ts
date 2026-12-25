import { afterEach, describe, expect, it } from "vitest";
import {
  assertCommandAccess,
  CommandAccessError,
  scopeState,
  type BusinessIdentity,
} from "./access";
import {
  BOOKING_OVERRIDE_PERMISSION,
  evaluateBookingTimeRule,
  evaluateBookingTimeRulesForSlots,
} from "./bookingRules";
import { transition } from "./domain";
import { getFixedSchedulePlans } from "./fixedPlans";
import {
  configureBusinessClock,
  permissionGroups,
  permissionLabels,
  resetBusinessClock,
  staffRoles,
  superAdminRole,
  type DemoState,
  type Lesson,
} from "./model";
import { createSeed } from "./seed";
import { expandStudentCustomFixedRemainingSlots } from "./teacherFixedExpansion";

function makeBaseState(): {
  state: DemoState;
  studentId: string;
  teacherId: string;
  teacherBId: string;
  materialName: string;
  materialId: string;
  adminIdentity: BusinessIdentity;
  opsIdentity: BusinessIdentity;
  opsLeadIdentity: BusinessIdentity;
} {
  const state = createSeed();
  state.lessons = [];
  state.leaves = [];
  state.slotLocks = [];

  const material = state.catalog.find((c) => c.type === "教材" && c.enabled)!;
  const adminAcc = state.accounts.find((a) => a.roleId === "admin" && a.enabled)!;
  adminAcc.classInUid = "900001";

  const opsAcc = state.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
  opsAcc.team = "A队";
  opsAcc.group = "一组";
  opsAcc.scope = "本队";
  opsAcc.classInUid = "900002";

  const opsLeadAcc = {
    id: "acc-ops-lead",
    name: "组长测试",
    phone: "13900008888",
    roleId: "ops_lead",
    team: "A队",
    group: "一组",
    scope: "本队",
    enabled: true,
    classInUid: "900003",
  };
  state.accounts.push(opsLeadAcc);

  const tmAcc = state.accounts.find((a) => a.roleId === "tm" && a.enabled)!;

  const teacherA = state.teachers[0]!;
  teacherA.status = "在职";
  teacherA.trained = true;
  teacherA.offboarding = undefined;
  teacherA.team = "A队";
  teacherA.tmAccountId = tmAcc.id;
  teacherA.classInUid = "800001";
  teacherA.materialIds = [material.id];
  teacherA.availabilityFrom = "";
  teacherA.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "08:00",
    end: "23:30",
  }));

  const teacherB = state.teachers[1]!;
  teacherB.status = "在职";
  teacherB.trained = true;
  teacherB.offboarding = undefined;
  teacherB.team = "A队";
  teacherB.tmAccountId = tmAcc.id;
  teacherB.classInUid = "800002";
  teacherB.materialIds = [material.id];
  teacherB.availabilityFrom = "";
  teacherB.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "08:00",
    end: "23:30",
  }));

  const student = state.students[0]!;
  student.status = "在读";
  student.owner = opsAcc.name;
  student.ownerAccountId = opsAcc.id;
  student.material = material.name;
  student.materialIds = [material.id];
  student.balance = 50;
  state.orders = [
    {
      id: "ord-booking-rules",
      studentIds: [student.id],
      units: 50,
      balance: 50,
      date: "2026-12-01",
      kind: "新购",
      channel: student.channel,
      project: student.project,
    },
  ];
  state.classInAccounts = [
    {
      id: "ci-booking-rules",
      phone: "13800001111",
      uid: "700001",
      studentIds: [student.id],
    },
  ];

  return {
    state,
    studentId: student.id,
    teacherId: teacherA.id,
    teacherBId: teacherB.id,
    materialName: material.name,
    materialId: material.id,
    adminIdentity: {
      accountId: adminAcc.id,
      roleId: "admin",
      name: adminAcc.name,
    },
    opsIdentity: {
      accountId: opsAcc.id,
      roleId: "ops",
      name: opsAcc.name,
    },
    opsLeadIdentity: {
      accountId: opsLeadAcc.id,
      roleId: "ops_lead",
      name: opsLeadAcc.name,
    },
  };
}

function addActiveLesson(
  state: DemoState,
  teacherId: string,
  studentId: string,
  date: string,
  time: string,
  status: Lesson["status"] = "未开始",
) {
  state.lessons.push({
    id: `existing-${teacherId}-${date}-${time}`,
    studentId,
    teacherId,
    date,
    time,
    duration: 25,
    kind: "固定课",
    status,
    attendance: "正常",
    deducted: false,
    sync: "已同步",
    syncReason: "",
    material: state.students.find((s) => s.id === studentId)?.material || "",
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
  });
}

afterEach(() => {
  resetBusinessClock();
});

describe("约课时间规则引擎与权限配置", () => {
  it("新增独立权限 schedule.override_booking_rules，默认仅超级管理员开启", () => {
    const scheduleGroup = permissionGroups.find((g) => g.name === "排班管理");
    expect(scheduleGroup?.keys).toContain(BOOKING_OVERRIDE_PERMISSION);
    expect(permissionLabels[BOOKING_OVERRIDE_PERMISSION]).toBe("突破约课时间限制");
    expect(superAdminRole().permissions).toContain(BOOKING_OVERRIDE_PERMISSION);
    for (const role of staffRoles()) {
      expect(role.permissions).not.toContain(BOOKING_OVERRIDE_PERMISSION);
    }
  });

  it("规则 1：课前 30 分钟（含正好 30 分钟）禁止普通运营约课；管理员在开课前均可特批，已开课/已过时间全员禁止", () => {
    const { state, studentId, teacherId, materialName, adminIdentity, opsIdentity } =
      makeBaseState();

    // 12月24日 22:30:00 约 23:00（正好 30 分钟）
    configureBusinessClock(Date.parse("2026-12-24T22:30:00+08:00"));
    const csCommand = {
      type: "lesson.schedule" as const,
      studentId,
      teacherId,
      slots: [{ date: "2026-12-24", time: "23:00" }],
      duration: 25,
      kind: "临时课" as const,
      material: materialName,
      operator: opsIdentity.name,
      operatorAccountId: opsIdentity.accountId,
    };

    expect(() => assertCommandAccess(state, opsIdentity, csCommand)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, csCommand)).toThrow(/课前 30 分钟内禁止约课/);

    // CS 强行传 overrideBookingRules 仍返回 403
    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        ...csCommand,
        overrideBookingRules: true,
      }),
    ).toThrow(CommandAccessError);

    // 管理员未显式传 overrideBookingRules 时，domain 要求二次确认
    const adminBaseCommand = {
      ...csCommand,
      operator: adminIdentity.name,
      operatorAccountId: adminIdentity.accountId,
    };
    expect(() => assertCommandAccess(state, adminIdentity, adminBaseCommand)).not.toThrow();
    expect(() => transition(state, adminBaseCommand)).toThrow(/请确认特批后再约课/);

    // 管理员显式确认特批 → 成功并记录 bookingRuleMeta + 老师加急站内信
    const adminRes = transition(state, {
      ...adminBaseCommand,
      overrideBookingRules: true,
    });
    const created = adminRes.data.lessons[0]!;
    expect(created.status).toBe("未开始");
    expect(created.bookingRuleMeta?.overrideWithin30m).toBe(true);
    expect(created.bookingRuleMeta?.leadMinutes).toBe(30);
    expect(adminRes.data.events[0]?.content).toContain("管理员特批突破约课限制");
    expect(adminRes.data.teacherMessages[0]?.title).toContain("临近加课");

    // 距离开课 2 分 01 秒（22:57:59 约 23:00）：大于 2 分钟硬红线，管理员可特批
    configureBusinessClock(Date.parse("2026-12-24T22:57:59+08:00"));
    const nearBoundaryRes = transition(state, {
      ...adminBaseCommand,
      overrideBookingRules: true,
    });
    expect(nearBoundaryRes.data.lessons).toHaveLength(1);
    expect(nearBoundaryRes.data.lessons[0]?.bookingRuleMeta?.overrideWithin30m).toBe(true);

    // 距开课 ≤ 2 分钟（ClassIn 要求至少 1 分钟以后，系统预留 2 分钟安全缓冲）：管理员也绝对禁止
    for (const iso of [
      "2026-12-24T22:58:00+08:00",
      "2026-12-24T22:59:59+08:00",
    ]) {
      configureBusinessClock(Date.parse(iso));
      expect(() =>
        transition(state, {
          ...adminBaseCommand,
          overrideBookingRules: true,
        }),
      ).toThrow(/距开课不足 2 分钟，ClassIn 无法建课，不可约课/);
    }

    // 正好到开课时间（23:00:00 约 23:00）与已过去时间（23:01:00）：管理员也绝对禁止
    for (const iso of [
      "2026-12-24T23:00:00+08:00",
      "2026-12-24T23:01:00+08:00",
    ]) {
      configureBusinessClock(Date.parse(iso));
      expect(() =>
        transition(state, {
          ...adminBaseCommand,
          overrideBookingRules: true,
        }),
      ).toThrow(/已到或已过上课时间/);
    }
  });

  it("规则 2：课前 (30 分钟, 2 小时] 需提醒确认，确认后直接约课成功且无需老师确认", () => {
    const { state, studentId, teacherId, materialName, opsIdentity } =
      makeBaseState();
    // 老师 A 当日已有更早课节（18:00），不触发无课日/首节前禁约，专注验证规则 2
    addActiveLesson(state, teacherId, "other-student", "2026-12-24", "18:00", "已完成");

    // 边界 1：22:29:59 约 23:00（30 分 01 秒）→ 属于规则 2
    configureBusinessClock(Date.parse("2026-12-24T22:29:59+08:00"));
    const eval30m1s = evaluateBookingTimeRule(state, {
      teacherId,
      date: "2026-12-24",
      time: "23:00",
      canOverride: false,
    });
    expect(eval30m1s.within30m).toBe(false);
    expect(eval30m1s.nearTerm).toBe(true);
    expect(eval30m1s.blocked).toBe(false);
    expect(eval30m1s.requiresNearTermAck).toBe(true);

    // 边界 2：20:00:00 约 22:00（正好 2 小时）→ 属于规则 2
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const csNearTerm = {
      type: "lesson.schedule" as const,
      studentId,
      teacherId,
      slots: [{ date: "2026-12-24", time: "22:00" }],
      duration: 25,
      kind: "临时课" as const,
      material: materialName,
      operator: opsIdentity.name,
      operatorAccountId: opsIdentity.accountId,
    };
    expect(() => assertCommandAccess(state, opsIdentity, csNearTerm)).not.toThrow();
    expect(() => transition(state, csNearTerm)).toThrow(/距开课不足 2 小时/);

    const okRes = transition(state, {
      ...csNearTerm,
      nearTermAcknowledged: true,
    });
    const lesson = okRes.data.lessons.find(
      (l) => l.studentId === studentId && l.time === "22:00",
    )!;
    expect(lesson.status).toBe("未开始");
    expect(lesson.bookingRuleMeta?.nearTerm).toBe(true);
    expect(lesson.bookingRuleMeta?.leadMinutes).toBe(120);
    expect(okRes.data.events[0]?.content).toContain("临近开课确认");
    expect(okRes.data.teacherMessages[0]?.title).toContain("临近加课");

    // 边界 3：19:59:59 约 22:00（2 小时 01 秒）→ 正常约课，无需确认也不写 bookingRuleMeta
    configureBusinessClock(Date.parse("2026-12-24T19:59:59+08:00"));
    const normalRes = transition(state, csNearTerm);
    const normalLesson = normalRes.data.lessons.find(
      (l) => l.studentId === studentId && l.time === "22:00",
    )!;
    expect(normalLesson.bookingRuleMeta).toBeUndefined();
    expect(normalRes.data.teacherMessages[0]?.title).toBe("新课程安排");
  });

  it("规则 3：前一日 18:00 起（含跨零点后）禁止约当日首节已约课前空时段；当日无已约课的老师全天禁约；管理员与获授权限角色可特批", () => {
    const {
      state,
      studentId,
      teacherId,
      teacherBId,
      materialName,
      adminIdentity,
      opsIdentity,
      opsLeadIdentity,
    } = makeBaseState();

    // 老师 A 在 12月25日 首节有效已约课为 11:00
    addActiveLesson(state, teacherId, "other-student", "2026-12-25", "11:00", "未开始");
    // 老师 B 在 12月25日 仅有一节已取消课（视为当日无有效已约课）
    addActiveLesson(state, teacherBId, "other-student", "2026-12-25", "11:00", "已取消");

    const bookMorningA = {
      type: "lesson.schedule" as const,
      studentId,
      teacherId,
      slots: [{ date: "2026-12-25", time: "10:00" }],
      duration: 25,
      kind: "临时课" as const,
      material: materialName,
      operator: opsIdentity.name,
      operatorAccountId: opsIdentity.accountId,
    };

    // 12月24日 17:59:59 → 尚未到 18:00，老师 A 与无课老师 B 均允许约课
    configureBusinessClock(Date.parse("2026-12-24T17:59:59+08:00"));
    expect(() => assertCommandAccess(state, opsIdentity, bookMorningA)).not.toThrow();
    expect(transition(state, bookMorningA).data.lessons).toHaveLength(3);
    expect(
      transition(state, { ...bookMorningA, teacherId: teacherBId }).data.lessons,
    ).toHaveLength(3);

    // 12月24日 18:00:00（整点）、20:00:00 及跨零点后（12月25日 00:30 与 07:00）
    // → 禁止 CS 约老师 A 11:00 之前，也禁止 CS 约次日无有效课的老师 B 全天任意时段
    for (const iso of [
      "2026-12-24T18:00:00+08:00",
      "2026-12-24T20:00:00+08:00",
      "2026-12-25T00:30:00+08:00",
      "2026-12-25T07:00:00+08:00",
    ]) {
      configureBusinessClock(Date.parse(iso));
      expect(() => assertCommandAccess(state, opsIdentity, bookMorningA)).toThrow(
        CommandAccessError,
      );
      expect(() => transition(state, bookMorningA)).toThrow(/11:00/);

      for (const bTime of ["09:00", "14:00", "22:00"]) {
        const bookB = {
          ...bookMorningA,
          teacherId: teacherBId,
          slots: [{ date: "2026-12-25", time: bTime }],
        };
        expect(() => assertCommandAccess(state, opsIdentity, bookB)).toThrow(
          CommandAccessError,
        );
        expect(() => transition(state, bookB)).toThrow(/当日无已约课的老师全天禁止约课/);
      }
    }

    // 12月24日 20:00:00 约老师 A 11:30（首节课之后）→ 允许
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const afterFirstRes = transition(state, {
      ...bookMorningA,
      slots: [{ date: "2026-12-25", time: "11:30" }],
    });
    expect(afterFirstRes.data.lessons.some((l) => l.time === "11:30")).toBe(true);

    // 12月24日 20:00:00 管理员特批给次日无课的老师 B 约 14:00 → 成功并写入 overrideNoLessonAfterCutoff
    const adminBookBRes = transition(state, {
      ...bookMorningA,
      teacherId: teacherBId,
      slots: [{ date: "2026-12-25", time: "14:00" }],
      operator: adminIdentity.name,
      operatorAccountId: adminIdentity.accountId,
      overrideBookingRules: true,
    });
    const adminBLesson = adminBookBRes.data.lessons.find(
      (l) => l.teacherId === teacherBId && l.time === "14:00",
    )!;
    expect(adminBLesson.bookingRuleMeta?.overrideNoLessonAfterCutoff).toBe(true);
    expect(adminBookBRes.data.teacherMessages[0]?.title).toContain("无课日加课");
    // 特批建完 14:00 后，老师 B 当日首节课变为 14:00：CS 约 10:00 仍被首节前拦截，约 15:00 允许
    expect(() =>
      assertCommandAccess(adminBookBRes.data, opsIdentity, {
        ...bookMorningA,
        teacherId: teacherBId,
        slots: [{ date: "2026-12-25", time: "10:00" }],
      }),
    ).toThrow(CommandAccessError);
    const afterBFirstRes = transition(adminBookBRes.data, {
      ...bookMorningA,
      teacherId: teacherBId,
      slots: [{ date: "2026-12-25", time: "15:00" }],
    });
    expect(
      afterBFirstRes.data.lessons.some(
        (l) => l.teacherId === teacherBId && l.time === "15:00",
      ),
    ).toBe(true);

    // 规则 3 + 规则 2 重叠（12月25日 08:30 约 10:00，距开课 90 分钟且早于 11:00 首节课）
    configureBusinessClock(Date.parse("2026-12-25T08:30:00+08:00"));
    // CS 即使确认临近也仍被规则 3 拦截
    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        ...bookMorningA,
        nearTermAcknowledged: true,
      }),
    ).toThrow(CommandAccessError);

    // 管理员同时确认特批与临近提醒 → 成功
    const overlapAdminRes = transition(state, {
      ...bookMorningA,
      operator: adminIdentity.name,
      operatorAccountId: adminIdentity.accountId,
      overrideBookingRules: true,
      nearTermAcknowledged: true,
    });
    const overlapLesson = overlapAdminRes.data.lessons.find(
      (l) => l.studentId === studentId && l.time === "10:00",
    )!;
    expect(overlapLesson.bookingRuleMeta?.overridePreFirstLesson).toBe(true);
    expect(overlapLesson.bookingRuleMeta?.nearTerm).toBe(true);
    expect(overlapLesson.bookingRuleMeta?.firstLessonTime).toBe("11:00");

    // 默认 CS 组长无突破权限 → 403；在角色权限勾选 schedule.override_booking_rules 后可特批
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const leadCmd = {
      ...bookMorningA,
      operator: opsLeadIdentity.name,
      operatorAccountId: opsLeadIdentity.accountId,
    };
    expect(() => assertCommandAccess(state, opsLeadIdentity, leadCmd)).toThrow(
      CommandAccessError,
    );

    const opsLeadRole = state.roles.find((r) => r.id === "ops_lead")!;
    opsLeadRole.permissions = [...opsLeadRole.permissions, BOOKING_OVERRIDE_PERMISSION];
    expect(() =>
      assertCommandAccess(state, opsLeadIdentity, {
        ...leadCmd,
        overrideBookingRules: true,
      }),
    ).not.toThrow();
    const leadRes = transition(state, {
      ...leadCmd,
      overrideBookingRules: true,
    });
    expect(
      leadRes.data.lessons.some((l) => l.studentId === studentId && l.time === "10:00"),
    ).toBe(true);
  });

  it("锁档 slot.lock、一键排课与按剩余课时约完自动遵循约课时间规则", () => {
    const { state, studentId, teacherId, materialId, materialName, opsIdentity } =
      makeBaseState();
    // 2026-12-25 为周五（day = 5），老师 A 当日首节课 11:00
    addActiveLesson(state, teacherId, "other-student", "2026-12-25", "11:00");
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));

    // slot.lock 同样拦截普通运营
    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        type: "slot.lock",
        studentId,
        slots: [{ teacherId, date: "2026-12-25", time: "09:00" }],
        duration: 25,
        expiresAt: "2026-12-24T20:30:00+08:00",
      }),
    ).toThrow(CommandAccessError);

    // 批量评估确认摘要（老师 A 12月24日已有 18:00 课）
    addActiveLesson(state, teacherId, "other-student", "2026-12-24", "18:00", "已完成");
    const batchSummary = evaluateBookingTimeRulesForSlots(
      state,
      [
        { teacherId, date: "2026-12-24", time: "21:30" },
        { teacherId, date: "2026-12-25", time: "09:00" },
      ],
      { canOverride: false },
    );
    expect(batchSummary.nearTermItems).toHaveLength(1);
    expect(batchSummary.blockedItems).toHaveLength(1);

    // 一键排课自动避开被规则 3 拦截的 2026-12-25 09:00
    const plans = getFixedSchedulePlans(state, studentId, {
      mode: "fixed",
      startDate: "2026-12-25",
      weeks: 2,
      frequency: 1,
      duration: 25,
      materialIds: [materialId],
      windows: [{ day: 5, start: "09:00", end: "09:30" }],
    });
    const planA = plans.find((p) => p.primaryTeacherId === teacherId)!;
    const dec25Slot = planA.slots.find((s) => s.date === "2026-12-25");
    const jan01Slot = planA.slots.find((s) => s.date === "2027-01-01");
    expect(dec25Slot?.teacherId).toBe("");
    expect(jan01Slot?.teacherId).toBe(teacherId);

    // 按剩余课时约完自动跳过 2026-12-25 09:00 并顺延到下一周，且在 skipped 记录原因
    state.orders![0]!.balance = 2;
    state.students[0]!.balance = 2;
    const expanded = expandStudentCustomFixedRemainingSlots(state, {
      studentId,
      baseSlots: [
        {
          date: "2026-12-25",
          time: "09:00",
          teacherId,
          material: materialName,
        },
      ],
      duration: 25,
      unitsPerLesson: 1,
    });
    expect(expanded.skipped).toHaveLength(1);
    expect(expanded.skipped[0]?.date).toBe("2026-12-25");
    expect(expanded.skipped[0]?.reasons[0]).toContain("11:00");
    expect(expanded.slots.map((s) => s.date)).toEqual([
      "2027-01-01",
      "2027-01-08",
    ]);
  });

  it("跨组/本组数据范围同步 teacherFirstLessonTimes、老师/外部账号脱敏 bookingRuleMeta、ClassIn 重试不误拦、同批次空日多节不互拦", () => {
    const {
      state,
      studentId,
      teacherId,
      teacherBId,
      materialName,
      adminIdentity,
      opsIdentity,
    } = makeBaseState();

    // 1) 本组 CS（A队一组）看不到同队二组学员的课，但 scopeState 透出 teacherFirstLessonTimes 保证前端规则 3 与后端一致
    const group1Ops = state.accounts.find((a) => a.id === opsIdentity.accountId)!;
    group1Ops.scope = "本组";
    group1Ops.team = "A队";
    group1Ops.group = "一组";

    const group2Ops = {
      id: "acc-ops-group2",
      name: "二组教务",
      phone: "13900007777",
      roleId: "ops",
      team: "A队",
      group: "二组",
      scope: "本组",
      enabled: true,
    };
    state.accounts.push(group2Ops);
    const group2Student = state.students[1]!;
    group2Student.owner = group2Ops.name;
    group2Student.ownerAccountId = group2Ops.id;
    addActiveLesson(state, teacherId, group2Student.id, "2026-12-25", "11:00");

    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const scopedForGroup1 = scopeState(state, opsIdentity);
    // 二组课节不在 lessons 列表内（无学员信息泄露）
    expect(
      scopedForGroup1.lessons.some((l) => l.studentId === group2Student.id),
    ).toBe(false);
    // 但 teacherFirstLessonTimes 透出最早课时间 11:00，前端规则引擎可精准拦截 10:00
    expect(
      scopedForGroup1.teacherFirstLessonTimes?.[`${teacherId}|2026-12-25`],
    ).toBe("11:00");
    const group1Eval = evaluateBookingTimeRule(scopedForGroup1, {
      teacherId,
      date: "2026-12-25",
      time: "10:00",
      canOverride: false,
    });
    expect(group1Eval.blocked).toBe(true);
    expect(group1Eval.preFirstLesson).toBe(true);
    expect(group1Eval.firstLessonTime).toBe("11:00");

    // 2) 老师端 H5 / 外部账号看不到内部 bookingRuleMeta
    const teacherAccount = {
      id: "acc-teacher-h5",
      name: "Teacher H5",
      phone: "13900006666",
      roleId: "teacher",
      teacherId,
      scope: "本人",
      enabled: true,
    };
    state.accounts.push(teacherAccount);
    const adminRes = transition(state, {
      type: "lesson.schedule",
      studentId,
      teacherId,
      slots: [{ date: "2026-12-25", time: "09:00" }],
      duration: 25,
      kind: "临时课",
      material: materialName,
      operator: adminIdentity.name,
      operatorAccountId: adminIdentity.accountId,
      overrideBookingRules: true,
    });
    const teacherScoped = scopeState(adminRes.data, {
      accountId: teacherAccount.id,
      roleId: "teacher",
      teacherId,
      name: teacherAccount.name,
    });
    const teacherLesson = teacherScoped.lessons.find(
      (l) => l.date === "2026-12-25" && l.time === "09:00",
    )!;
    expect(teacherLesson).toBeTruthy();
    expect(teacherLesson.bookingRuleMeta).toBeUndefined();

    // 3) ClassIn 失败同步重试（skipBookingTimeRules: true）即使此时已过 30 分钟/18:00 阈值也不会误报 403
    configureBusinessClock(Date.parse("2026-12-24T22:45:00+08:00"));
    const retryCmd = {
      type: "lesson.schedule" as const,
      studentId,
      teacherId,
      slots: [{ date: "2026-12-24", time: "23:00" }],
      duration: 25,
      kind: "临时课" as const,
      material: materialName,
    };
    expect(() => assertCommandAccess(state, opsIdentity, retryCmd)).toThrow(
      CommandAccessError,
    );
    expect(() =>
      assertCommandAccess(state, opsIdentity, retryCmd, {
        skipBookingTimeRules: true,
      }),
    ).not.toThrow();

    // 4) 18:00 后次日无课的老师，CS 不可约；管理员特批同批次约 10:00 和 11:00 均生效，之后 CS 再约 09:00 被 10:00 首节锚点拦截、约 12:00 允许
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        type: "lesson.schedule",
        studentId,
        teacherId: teacherBId,
        slots: [
          { date: "2026-12-25", time: "10:00" },
          { date: "2026-12-25", time: "11:00" },
        ],
        duration: 25,
        kind: "临时课",
        material: materialName,
      }),
    ).toThrow(CommandAccessError);
    const batchTwo = transition(state, {
      type: "lesson.schedule",
      studentId,
      teacherId: teacherBId,
      slots: [
        { date: "2026-12-25", time: "10:00" },
        { date: "2026-12-25", time: "11:00" },
      ],
      duration: 25,
      kind: "临时课",
      material: materialName,
      operator: adminIdentity.name,
      operatorAccountId: adminIdentity.accountId,
      overrideBookingRules: true,
    });
    expect(
      batchTwo.data.lessons.filter((l) => l.teacherId === teacherBId),
    ).toHaveLength(2);
    expect(() =>
      transition(batchTwo.data, {
        type: "lesson.schedule",
        studentId,
        teacherId: teacherBId,
        slots: [{ date: "2026-12-25", time: "09:00" }],
        duration: 25,
        kind: "临时课",
        material: materialName,
        operator: opsIdentity.name,
        operatorAccountId: opsIdentity.accountId,
      }),
    ).toThrow(/10:00/);
    const afterBatchOk = transition(batchTwo.data, {
      type: "lesson.schedule",
      studentId,
      teacherId: teacherBId,
      slots: [{ date: "2026-12-25", time: "12:00" }],
      duration: 25,
      kind: "临时课",
      material: materialName,
      operator: opsIdentity.name,
      operatorAccountId: opsIdentity.accountId,
    });
    expect(
      afterBatchOk.data.lessons.some(
        (l) => l.teacherId === teacherBId && l.time === "12:00",
      ),
    ).toBe(true);
  });

  it("建课失败（未建课堂）课节不计入当日首节课，不影响规则 3 判定与非管理员 teacherFirstLessonTimes", () => {
    const { state, teacherId, opsIdentity } = makeBaseState();
    addActiveLesson(state, teacherId, "other-student", "2026-12-25", "11:00", "未开始");
    addActiveLesson(state, teacherId, "other-student", "2026-12-25", "09:30", "未开始");
    Object.assign(state.lessons[state.lessons.length - 1]!, {
      sync: "未同步",
      syncState: "failed",
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInCreateFailed: true,
    });

    const nowMs = Date.parse("2026-12-24T19:00:00+08:00");
    configureBusinessClock(nowMs);

    // 10:00 早于真正首节课 11:00（建课失败的 09:30 被忽略），因此触发 preFirstLesson 且首节显示 11:00
    const singleEval = evaluateBookingTimeRule(state, {
      teacherId,
      date: "2026-12-25",
      time: "10:00",
      nowMs,
      canOverride: false,
    });
    expect(singleEval.preFirstLesson).toBe(true);
    expect(singleEval.firstLessonTime).toBe("11:00");

    const batchEval = evaluateBookingTimeRulesForSlots(
      state,
      [{ teacherId, date: "2026-12-25", time: "10:00" }],
      { nowMs, canOverride: false },
    );
    expect(batchEval.blockedItems).toHaveLength(1);
    expect(batchEval.blockedItems[0]?.evaluation.firstLessonTime).toBe("11:00");

    // 非管理员 scopeState 生成的 teacherFirstLessonTimes 同样忽略建课失败课节
    const scopedOps = scopeState(state, opsIdentity);
    expect(scopedOps.teacherFirstLessonTimes?.[`${teacherId}|2026-12-25`]).toBe("11:00");
  });
});
