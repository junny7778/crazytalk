import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { assertCommandAccess, scopeState } from "./access";
import { parseCommand } from "./commandSchema";
import { defaultPayRules } from "./halfMonthPayrollSchema";
import { permissionGroups, stateSchema } from "./model";
import { migratePayrollExportPermissions } from "./organization";

describe("业务接口权限边界", () => {
  it("业务角色表缺少超级管理员或仍使用旧定义时，管理员可查看完整系统角色", () => {
    const state = createSeed();
    const account = state.accounts.find((item) => item.roleId === "admin")!;
    const identity = {
      accountId: account.id,
      roleId: account.roleId,
      name: account.name,
    };
    const teacherRole = {
      id: "teacher",
      name: "老师",
      description: "本人教学业务",
      permissions: [],
      scope: "本人",
    };
    const expected = {
      id: "admin",
      name: "超级管理员",
      permissions: permissionGroups.flatMap((group) => group.keys),
      scope: "全部",
    };

    state.roles = [teacherRole];
    expect(scopeState(state, identity).roles).toMatchObject([
      expected,
      teacherRole,
    ]);

    state.roles.push({
      id: "admin",
      name: "管理员",
      description: "系统管理员",
      permissions: [],
      scope: "全部",
    });
    expect(scopeState(state, identity).roles).toMatchObject([
      expected,
      teacherRole,
    ]);
  });

  it("按账号队组拒绝越权操作及重新归属", () => {
    const state = createSeed();
    const account = state.accounts.find((item) => item.id === "u2")!;
    const identity = {
      accountId: account.id,
      roleId: account.roleId,
      name: account.name,
    };
    const student = state.students.find(
      (item) => item.owner === account.name,
    )!;
    const other = state.students.find(
      (item) => item.owner !== account.name,
    )!;
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "credit.add",
        studentId: student.id,
        units: 1,
        kind: "补偿",
        note: "核实补偿",
      }),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "credit.add",
        studentId: other.id,
        units: 1,
        kind: "补偿",
        note: "核实补偿",
      }),
    ).toThrow("数据范围");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "student.details.update",
        id: student.id,
        patch: { owner: other.owner },
        expected: { owner: student.owner },
      }),
    ).toThrow("数据范围");
    expect(
      scopeState(state, identity).students.every(
        (item) => item.owner === account.name,
      ),
    ).toBe(true);
    expect(() => assertCommandAccess(state, identity, {
      type: "student.details.update", id: student.id,
      patch: {project: "乐说"}, expected: {project: student.project},
    })).not.toThrow();
    student.email = "student@example.com";
    const role = state.roles.find((item) => item.id === identity.roleId)!;
    role.permissions = role.permissions.filter(
      (key) => key !== "field.student_phone",
    );
    expect(
      scopeState(state, identity).students.find((item) => item.id === student.id)
        ?.email,
    ).toBe("");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "student.details.update",
        id: student.id,
        patch: { email: "updated@example.com" },
        expected: { email: student.email },
      }),
    ).toThrow("你没有修改学员邮箱的权限");
  });

  it("范围内学员不能借用范围外课程或课时账户", () => {
    const state = createSeed();
    const account = state.accounts.find((item) => item.id === "u2")!;
    const identity = {
      accountId: account.id,
      roleId: account.roleId,
      name: account.name,
    };
    const student = state.students.find(
      (item) => item.owner === account.name,
    )!;
    const other = state.students.find(
      (item) => item.owner !== account.name,
    )!;
    state.orders = [
      {
        id: "foreign",
        studentIds: [other.id],
        units: 72,
        balance: 72,
        date: "2026-11-18",
        kind: "新购",
        channel: other.channel,
        project: other.project,
      },
    ];
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "credit.deduct",
        studentId: student.id,
        orderId: "foreign",
        units: 1,
        reason: "测试",
      }),
    ).toThrow("课时账户");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "student.courseReminder.preview",
        studentId: student.id,
        lessonId: "unknown",
        kind: "before",
      }),
    ).toThrow("课程与学员");
  });

  it("老师只能提交本人课节且不能修改本人薪资资料", () => {
    const state = createSeed();
    const teacher = state.teachers[0];
    state.accounts.push({
      id: "teacher-account",
      name: teacher.name,
      phone: teacher.phone,
      roleId: "teacher",
      scope: "本人负责",
      enabled: true,
    });
    const identity = {
      accountId: "teacher-account",
      name: teacher.name,
      roleId: "teacher",
      teacherId: teacher.id,
    };
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: { ...teacher, so: "other" },
      }),
    ).toThrow("联系 TM");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: { ...teacher, availability: [] },
      }),
    ).toThrow("联系 TM");
    const selfLesson = state.lessons.find((item) => item.teacherId === teacher.id)!;
    const otherTeacher = state.teachers.find((item) => item.id !== teacher.id)!;
    const otherLesson = state.lessons.find((item) => item.teacherId === otherTeacher.id)!;
    // Teacher CAN submit leave.request for self (time_range & lessons) and withdraw own pending leave
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.request",
        leave: {
          teacherId: teacher.id,
          mode: "time_range",
          start: "2026-11-01T10:00",
          end: "2026-11-01T12:00",
          reason: "事假",
        },
      }),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.request",
        leave: {
          teacherId: teacher.id,
          mode: "lessons",
          lessonIds: [selfLesson.id],
          reason: "临时有事取消本节",
        },
      }),
    ).not.toThrow();
    state.leaves.push(
      {
        id: "lv-self",
        teacherId: teacher.id,
        start: "2026-11-01T10:00",
        end: "2026-11-01T12:00",
        reason: "事假",
        status: "待审批",
      },
      {
        id: "lv-other",
        teacherId: otherTeacher.id,
        start: "2026-11-02T10:00",
        end: "2026-11-02T12:00",
        reason: "病假",
        status: "待审批",
      },
    );
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.withdraw",
        id: "lv-self",
      }),
    ).not.toThrow();
    // Teacher CANNOT submit for another teacher, select another teacher's lessons, withdraw another teacher's leave, or review
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.request",
        leave: {
          teacherId: otherTeacher.id,
          start: "2026-11-01T10:00",
          end: "2026-11-01T12:00",
          reason: "代提交",
        },
      }),
    ).toThrow("本人提交");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.request",
        leave: {
          teacherId: teacher.id,
          mode: "lessons",
          lessonIds: [otherLesson.id],
          reason: "跨老师选课",
        },
      }),
    ).toThrow("本人名下的课程");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.withdraw",
        id: "lv-other",
      }),
    ).toThrow("本人");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "leave.review",
        id: "lv-self",
        approve: true,
      }),
    ).toThrow("没有执行此操作的权限");
    const lesson = state.lessons.find((item) => item.teacherId === teacher.id)!;
    const student = state.students.find((item) => item.id === lesson.studentId)!;
    student.email = "student@example.com";
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "report.save",
        report: {
          lessonId: lesson.id,
          studentId: "forged",
          teacherId: teacher.id,
          date: lesson.date,
          material: "Book",
          from: "",
          to: "P1",
          rating: 0,
          comment: "",
          suggestedLevel: "",
        },
      }),
    ).toThrow("本人课程");
    expect(() =>
      scopeState(state, { ...identity, teacherId: undefined }),
    ).toThrow("关联档案");
    state.payRuleChanges = [{ at: "2026-11-10", values: defaultPayRules }];
    state.lessonPayBasis = { [state.lessons[0].id]: { teacherRate: 180, officeRate: 60, rules: defaultPayRules } };
    state.officeRateHistory = { [state.teachers[0].so]: [{ until: "2026-11-10", rate: 60 }] };
    teacher.officeRate = 75;
    teacher.officeRateHistory = [{ until: "2026-11-10", rate: 60 }];
    const visible = scopeState(state, identity);
    expect(visible.payRuleChanges).toBeUndefined();
    expect(visible.lessonPayBasis).toBeUndefined();
    expect(visible.officeRateHistory).toBeUndefined();
    expect(visible.teachers.map((item) => item.id)).toEqual([teacher.id]);
    expect(visible.teachers[0].officeRate).toBeUndefined();
    expect(visible.teachers[0].officeRateHistory).toBeUndefined();
    expect(visible.lessons.every((item) => item.teacherId === teacher.id)).toBe(
      true,
    );
    expect(
      visible.students.every((item) => !item.surveySecret && !item.surveyToken),
    ).toBe(true);
    expect(visible.credits).toEqual([]);
    expect(
      visible.students.every(
        (item) =>
          item.phone === "" &&
          item.email === "" &&
          item.roster === undefined &&
          item.balance === 0 &&
          item.monthlyRecords.length === 0,
      ),
    ).toBe(true);
    expect(
      visible.feedback.every(
        (item) =>
          item.status === "已完成" &&
          item.processNote === "" &&
          item.tmNote === "" &&
          item.followUps.length === 0,
      ),
    ).toBe(true);
    const originalFeedback = state.feedback.find((item) =>
      visible.feedback.some((row) => row.id === item.id),
    );
    if (originalFeedback)
      expect(
        visible.feedback.find((item) => item.id === originalFeedback.id),
      ).toMatchObject({
        content: originalFeedback.content,
        verdict: originalFeedback.verdict,
        measures: originalFeedback.measures,
      });
  });

  it("字段与模块权限在服务端投影生效，且不污染业务原始数据", () => {
    const state = createSeed();
    const account = state.accounts[0];
    account.roleId = "limited";
    Object.assign(account, {scope:"本组", team:"A队", group:"二组"});
    state.students[0].owner = "Rita";
    state.students[0].ownerAccountId = "u2";
    state.roles.push({
      id: "limited",
      name: "资料编辑",
      description: "",
      scope: "全部",
      permissions: [
        "student.view",
        "student.edit",
        "teacher.view",
        "teacher.edit",
        "availability.edit",
        "payroll.view",
      ],
    });
    const identity = {
      accountId: account.id,
      roleId: account.roleId,
      name: account.name,
    };
    const student = state.students[0];
    student.phone = "13812345678";
    student.roster = {
      key: "fixture",
      row: 1,
      fields: {
        手机号码: student.phone,
        投诉记录: "内部投诉",
        学生中文名: student.chineseName,
      },
    };
    state.payRuleChanges = [{ at: "2026-11-10", values: defaultPayRules }];
    state.lessonPayBasis = { [state.lessons[0].id]: { teacherRate: 180, officeRate: 60, rules: defaultPayRules } };
    state.officeRateHistory = { [state.teachers[0].so]: [{ until: "2026-11-10", rate: 60 }] };
    state.teachers[0].officeRate = 75;
    state.teachers[0].officeRateHistory = [{ until: "2026-11-10", rate: 60 }];
    const visible = scopeState(state, identity);
    expect(visible.payRuleChanges).toBeUndefined();
    expect(visible.lessonPayBasis).toBeUndefined();
    expect(visible.officeRateHistory).toBeUndefined();
    expect(stateSchema.safeParse(visible).success).toBe(true);
    expect(visible.students[0].phone).toBe("****5678");
    expect(visible.students[0].roster?.fields["手机号码"]).toBe("****5678");
    expect(visible.students[0].roster?.fields).not.toHaveProperty("投诉记录");
    expect(visible.feedback).toEqual([]);
    expect(visible.teachers.every((teacher) => teacher.rate === 0)).toBe(true);
    expect(
      visible.teachers.every(
        (teacher) =>
          teacher.officeRate === undefined &&
          teacher.officeRateHistory === undefined,
      ),
    ).toBe(true);
    expect(visible.actions.every((action) => action.amount === 0)).toBe(true);
    expect(visible.payTerms).toEqual([]);
    expect(student.phone).toBe("13812345678");
    expect(state.teachers[0].rate).toBeGreaterThan(0);
    expect(state.teachers[0].officeRate).toBe(75);
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "student.details.update",
        id: student.id,
        patch: { phone: "13912345678" },
        expected: { phone: student.phone },
      }),
    ).toThrow("手机号");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: { ...visible.teachers[0], rate: 999 },
      }),
    ).toThrow("单价");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: { ...visible.teachers[0], officeRate: 88 },
      }),
    ).toThrow("SO 单价");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: visible.teachers[0],
      }),
    ).not.toThrow();
  });

  it("无档案查看权限仅返回关联资料，不返回画像和服务记录", () => {
    const state = createSeed(),
      account = state.accounts[0];
    account.roleId = "dictionary";
    Object.assign(account, {scope:"本组", team:"A队", group:"二组"});
    state.students[0].owner = "Rita";
    state.students[0].ownerAccountId = "u2";
    state.roles.push({
      id: "dictionary",
      name: "关联名称",
      description: "",
      scope: "全部",
      permissions: [],
    });
    state.students[0].preferences = "私密偏好";
    const aTeamTeacher = state.teachers.find((t) => t.team === "A队")!;
    aTeamTeacher.notes = "内部老师备注";
    aTeamTeacher.introVideo = "/api/files/private";
    const visible = scopeState(state, {
      accountId: account.id,
      roleId: account.roleId,
      name: account.name,
    });
    expect(stateSchema.safeParse(visible).success).toBe(true);
    expect(visible.students[0]).toMatchObject({
      id: state.students[0].id,
      preferences: "",
      phone: "",
    });
    expect(visible.students[0].surveyOriginal).toBeUndefined();
    expect(visible.teachers.every((t) => t.team === "A队")).toBe(true);
    expect(visible.teachers[0]).toMatchObject({
      id: aTeamTeacher.id,
      phone: "",
      notes: "",
      introVideo: "",
      certificates: "",
    });
    expect([
      ...visible.tasks,
      ...visible.referrals,
      ...visible.reports,
      ...visible.events,
    ]).toEqual([]);
    expect(aTeamTeacher.notes).toBe("内部老师备注");
  });

  it("请求边界剥离伪造操作者及模拟失败参数", () => {
    const command = parseCommand({
      type: "student.lifecycle",
      studentId: "student",
      status: "停课",
      reason: "家长确认",
      operator: "管理员",
      simulateFailure: true,
    });
    expect(command).not.toHaveProperty("operator");
    expect(command).not.toHaveProperty("simulateFailure");
    expect(() =>
      parseCommand({
        type: "credit.deduct",
        studentId: "s",
        units: -1,
        reason: "x",
      }),
    ).toThrow();
    expect(() => parseCommand({ type: "unknown" })).toThrow();
  });
});

it("普通账号授权全部后可跨队读取和操作，角色操作权限仍保留", () => {
 const state=createSeed(), account=state.accounts.find(a=>a.id==="u2")!;
 account.scope="全部";
 const identity={accountId:account.id,roleId:account.roleId,name:account.name};
 expect(scopeState(state,identity).students.map(s=>s.id)).toEqual(state.students.map(s=>s.id));
 const other=state.students.find(s=>s.owner==="Roma")!;
 expect(()=>assertCommandAccess(state,identity,{type:"credit.add",studentId:other.id,units:1,kind:"补偿",note:"跨队授权"})).not.toThrow();
 expect(()=>assertCommandAccess(state,identity,{type:"account.save",account})).toThrow("权限");
});

it("TM 可协同编辑全部老师所属 SO 单价（仅限有 pay_rate.edit 权限时）", () => {
  const data = createSeed();
  const tm = data.accounts.find(account => account.roleId === "tm")!;
  data.roles.find(role => role.id === "tm")!.permissions.push("pay_rate.edit", "payroll.view", "field.pay_amount");
  data.teachers[0].tmAccountId = tm.id;
  data.teachers[0].so = "负责的 SO";
  const identity = { accountId: tm.id, roleId: tm.roleId, name: tm.name };
  const check = (so: string) => assertCommandAccess(data, identity, { type: "halfPay.officeRate", so, rate: 60 });
  expect(() => check(data.teachers[0].so)).not.toThrow();
  data.teachers[1].so = "其他 SO";
  delete data.teachers[1].tmAccountId;
  expect(() => check(data.teachers[1].so)).not.toThrow();
});

it("老师可见本人已确认与已发放半月薪资，且彻底剥离机构费率与待核字段", () => {
  const state = createSeed();
  const teacher = state.teachers[0];
  const otherTeacher = state.teachers[1];
  state.accounts.push({
    id: "teacher-pay-account",
    name: teacher.name,
    phone: teacher.phone,
    roleId: "teacher",
    scope: "本人负责",
    enabled: true,
  });
  const identity = {
    accountId: "teacher-pay-account",
    name: teacher.name,
    roleId: "teacher",
    teacherId: teacher.id,
  };
  state.halfMonthPayroll = [
    {
      teacherId: teacher.id,
      period: "2026-10-1",
      status: "已发放",
      adjustments: [
        { key: "adj-t", side: "teacher", amount: 50, note: "老师补贴", at: "2026-10-16T08:00:00Z", operator: "Rita" },
        { key: "adj-o", side: "office", amount: 120, note: "机构内部调整", at: "2026-10-16T08:00:00Z", operator: "Rita" },
      ],
      verifiedRates: { "2026-10-02": 180 },
      networkPay: { "network-pay:l1": { teacher: 90, office: 30 } },
      decisions: { "network-pay:l1": "正常支付" },
      seriousComplaints: ["f1"],
      snapshot: {
        name: teacher.name,
        so: teacher.so,
        mode: "NP",
        teacherRate: 180,
        officeRate: 60,
        rules: defaultPayRules,
        rows: [
          {
            key: "lesson:l1",
            date: "2026-10-02",
            category: "底薪",
            title: "NP 正常完课",
            detail: "1 课时 × 老师 ₱180 / SO ₱60 × 100%",
            source: "l1",
            teacher: 180,
            office: 60,
            quantity: 1,
            quantityUnit: "课时",
            teacherUnitPrice: 180,
            officeUnitPrice: 60,
            payRatio: 1,
            pendingRates: ["teacher", "office"],
          },
          {
            key: "praise:fb1",
            date: "2026-10-03",
            category: "奖金",
            title: "好评奖",
            detail: "本期该学员首条 TM 确认好评",
            source: "fb1",
            teacher: 50,
            office: 0,
          },
          {
            key: "renewal:ord1",
            date: "2026-10-03",
            category: "奖金",
            title: "复购奖",
            detail: "复购前最后一节完课 L-secret-1",
            source: "ord1",
            teacher: 1000,
            office: 0,
          },
          {
            key: "adj:office-only",
            date: "2026-10-03",
            category: "人工调整",
            title: "机构补差",
            detail: "仅机构",
            source: "manual",
            teacher: 0,
            office: 120,
          },
          {
            key: "adj-t",
            date: "2026-10-04",
            category: "人工调整",
            title: "人工加款",
            detail: "老师补贴 · Rita",
            source: "adj-t",
            teacher: 50,
            office: 0,
          },
          {
            key: "wait:1",
            date: "2026-10-05",
            category: "等待",
            title: "等待确认",
            detail: "",
            source: "l2",
            teacher: 0,
            office: 0,
          },
        ],
      },
    },
    {
      teacherId: teacher.id,
      period: "2026-10-2",
      status: "待确认",
      adjustments: [],
    },
    {
      teacherId: otherTeacher.id,
      period: "2026-10-1",
      status: "已确认",
      adjustments: [],
    },
  ];
  const before = structuredClone(state.halfMonthPayroll);
  const visible = scopeState(state, identity);
  expect(stateSchema.safeParse(visible).success).toBe(true);
  expect(visible.halfMonthPayroll).toHaveLength(1);
  const rec = visible.halfMonthPayroll![0];
  expect(rec.teacherId).toBe(teacher.id);
  expect(rec.period).toBe("2026-10-1");
  expect(rec.adjustments).toHaveLength(1);
  expect(rec.adjustments[0].side).toBe("teacher");
  expect(rec.adjustments[0].operator).toBe("");
  expect(rec.verifiedRates).toBeUndefined();
  expect(rec.networkPay).toBeUndefined();
  expect(rec.decisions).toBeUndefined();
  expect(rec.seriousComplaints).toBeUndefined();
  expect(rec.snapshot?.officeRate).toBeUndefined();
  expect(rec.snapshot?.rows.map((r) => r.key)).toEqual([
    "lesson:l1",
    "praise:fb1",
    "renewal:ord1",
    "adj-t",
  ]);
  expect(rec.snapshot?.rows[0].office).toBe(0);
  expect(rec.snapshot?.rows[0].officeUnitPrice).toBeUndefined();
  expect(rec.snapshot?.rows[0].pendingRates).toEqual(["teacher"]);
  expect(rec.snapshot?.rows[0].detail).toBe("1 课时 × ₱180");
  expect(rec.snapshot?.rows[1].detail).toBe("本期该学员首条确认好评");
  expect(rec.snapshot?.rows[2].detail).toBe("学员续费前最后一节完课");
  expect(rec.snapshot?.rows[3].detail).toBe("老师补贴");
  const serialized = JSON.stringify(rec);
  expect(serialized).not.toContain("SO");
  expect(serialized).not.toContain("₱60");
  expect(serialized).not.toContain("L-secret-1");
  expect(serialized).not.toContain("Rita");
  expect(serialized).not.toContain("TM");
  expect(state.halfMonthPayroll).toEqual(before);
});

it("默认财务与 TM 角色具备薪资导出权限，且 TM 可查看全部老师薪资并幂等迁移旧角色", () => {
  const fresh = createSeed();
  const tmRole = fresh.roles.find((r) => r.id === "tm")!;
  const financeRole = fresh.roles.find((r) => r.id === "finance")!;
  expect(tmRole.permissions).toEqual(
    expect.arrayContaining(["payroll.view", "field.pay_amount", "payroll.export"]),
  );
  expect(financeRole.permissions).toContain("payroll.export");

  const tm = fresh.accounts.find((a) => a.roleId === "tm" && a.enabled)!;
  fresh.teachers[0].tmAccountId = tm.id;
  fresh.teachers[1].tmAccountId = "other-tm";
  fresh.halfMonthPayroll = [
    { teacherId: fresh.teachers[0].id, period: "2026-10-1", status: "已确认", adjustments: [] },
    { teacherId: fresh.teachers[1].id, period: "2026-10-1", status: "已确认", adjustments: [] },
  ];
  const visible = scopeState(fresh, {
    accountId: tm.id,
    roleId: tm.roleId,
    name: tm.name,
  });
  expect(visible.teachers.map((t) => t.id)).toEqual(fresh.teachers.map((t) => t.id));
  expect(visible.halfMonthPayroll?.map((r) => r.teacherId)).toEqual([
    fresh.teachers[0].id,
    fresh.teachers[1].id,
  ]);

  // Legacy data migration backfills TM & Finance idempotently
  const legacy = createSeed();
  legacy.roles.find((r) => r.id === "tm")!.permissions = ["teacher.view", "lesson.view"];
  legacy.roles.find((r) => r.id === "finance")!.permissions = ["payroll.view", "field.pay_amount"];
  legacy.importedBatches = [];
  expect(migratePayrollExportPermissions(legacy)).toBe(true);
  expect(legacy.roles.find((r) => r.id === "tm")!.permissions).toEqual(
    expect.arrayContaining(["payroll.view", "field.pay_amount", "payroll.export"]),
  );
  expect(legacy.roles.find((r) => r.id === "finance")!.permissions).toContain("payroll.export");
  expect(migratePayrollExportPermissions(legacy)).toBe(false);
});

it("D-07: 权限与范围拒绝抛出 CommandAccessError（403），普通业务参数错误仍为普通 Error（400）", async () => {
  const { CommandAccessError } = await import("./access");
  const state = createSeed();
  const ops = state.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
  const opsIdentity = { accountId: ops.id, roleId: ops.roleId, name: ops.name };
  const admin = state.accounts.find((a) => a.roleId === "admin")!;
  const adminIdentity = { accountId: admin.id, roleId: admin.roleId, name: admin.name };

  let deniedErr: unknown;
  try {
    assertCommandAccess(state, opsIdentity, { type: "rules.save", rules: state.rules });
  } catch (e) {
    deniedErr = e;
  }
  expect(deniedErr).toBeInstanceOf(CommandAccessError);
  expect((deniedErr as InstanceType<typeof CommandAccessError>).statusCode).toBe(403);

  let surveyErr: unknown;
  try {
    assertCommandAccess(state, adminIdentity, {
      type: "survey.submit",
      token: "t1",
      answers: {
        chineseName: "测试",
        gender: "男",
        ageGroup: "",
        level: "L1(入门)能自我介绍能说简单句子",
        personality: "活泼外向型（自来熟，不怯场，喜欢表达）",
        interests: [],
        membership: "1-2个月",
        listening: "200小时内",
        experience: "",
        times: "",
        needs: "",
      },
    });
  } catch (e) {
    surveyErr = e;
  }
  expect(surveyErr).toBeInstanceOf(Error);
  expect(surveyErr).not.toBeInstanceOf(CommandAccessError);
});
