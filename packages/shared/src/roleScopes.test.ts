import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { assertCommandAccess, scopeState } from "./access";
import { transition } from "./domain";
import { migrateRolesAndScopesV1 } from "./organization";
import { buildAdminNotifications, buildAdminTodos } from "./adminWork";
import { staffRoles, stateSchema } from "./model";

describe("系统角色与数据范围体系（超级管理员 / CS / TM / 渠道方 / SOA）", () => {
  it("内置角色定义包含 CS / CS组长 / TM / 渠道方 / SOA 并统一默认权限与数据范围", () => {
    const roles = staffRoles();
    expect(roles.map((r) => [r.id, r.name, r.scope])).toEqual([
      ["ops", "CS", "本队"],
      ["ops_lead", "CS组长", "本队"],
      ["tm", "TM", "全部"],
      ["channel", "渠道方", "本渠道"],
      ["soa", "SOA", "本SO"],
    ]);
    expect(roles.find((r) => r.id === "channel")?.permissions).toEqual([
      "student.view",
      "teacher.view",
    ]);
    expect(roles.find((r) => r.id === "soa")?.permissions).toEqual([
      "teacher.view",
      "schedule.teacher.view",
      "lesson.view",
      "feedback.view",
      "payroll.view",
      "field.pay_amount",
    ]);
  });

  it("超级管理员查看全部学员、老师、课节、反馈、薪资与待办", () => {
    const state = createSeed();
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    const visible = scopeState(state, {
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });
    expect(visible.students).toHaveLength(state.students.length);
    expect(visible.teachers).toHaveLength(state.teachers.length);
    expect(visible.lessons).toHaveLength(state.lessons.length);
    expect(visible.adminTodos?.length).toBeGreaterThan(0);
  });

  it("CS 与 CS组长默认本队：仅可见同队学员与同队老师，不含外队或未分配队伍老师", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita A队 二组
    const leadA = state.accounts.find((a) => a.id === "u5")!; // Grace A队 二组
    expect(opsA.scope).toBe("本队");
    expect(leadA.scope).toBe("本队");

    // t8 在 seed 中未分配 team
    expect(state.teachers.some((t) => !t.team)).toBe(true);
    expect(state.teachers.some((t) => t.team === "B队")).toBe(true);

    const visibleOps = scopeState(state, {
      accountId: opsA.id,
      roleId: opsA.roleId,
      name: opsA.name,
    });
    expect(visibleOps.teachers.length).toBeGreaterThan(0);
    expect(visibleOps.teachers.every((t) => t.team === "A队")).toBe(true);
    expect(visibleOps.teachers.some((t) => !t.team || t.team === "B队")).toBe(
      false,
    );

    const visibleLead = scopeState(state, {
      accountId: leadA.id,
      roleId: leadA.roleId,
      name: leadA.name,
    });
    expect(visibleLead.teachers.map((t) => t.id)).toEqual(
      visibleOps.teachers.map((t) => t.id),
    );
  });

  it("TM 不区分队伍与组别，可见全部老师及协同待办，但小铃铛通知仍优先推给直属 TM", () => {
    const state = createSeed();
    const tm = state.accounts.find((a) => a.roleId === "tm" && a.enabled)!;
    const assignedTeacher = state.teachers[0];
    const otherTeacher = state.teachers[1];
    assignedTeacher.tmAccountId = tm.id;
    otherTeacher.tmAccountId = "other-tm";

    state.leaves.push(
      {
        id: "lv-own",
        teacherId: assignedTeacher.id,
        start: "2026-12-15",
        end: "2026-12-15",
        reason: "直属请假",
        status: "待审批",
      },
      {
        id: "lv-other",
        teacherId: otherTeacher.id,
        start: "2026-12-16",
        end: "2026-12-16",
        reason: "其他老师请假",
        status: "待审批",
      },
    );

    const visible = scopeState(state, {
      accountId: tm.id,
      roleId: tm.roleId,
      name: tm.name,
    });
    expect(visible.teachers.map((t) => t.id)).toEqual(
      state.teachers.map((t) => t.id),
    );

    const todos = buildAdminTodos(state, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: () => true,
    });
    const ownTodo = todos.find((t) => t.id === "todo:leave-review:lv-own");
    const otherTodo = todos.find((t) => t.id === "todo:leave-review:lv-other");
    expect(ownTodo?.canAct).toBe(true);
    expect(ownTodo?.mine).toBe(true);
    expect(otherTodo?.canAct).toBe(true);
    expect(otherTodo?.mine).toBe(false);

    const notifs = buildAdminNotifications(state, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: () => true,
    });
    expect(notifs.some((n) => n.id === "leave-review:lv-own")).toBe(true);
    expect(notifs.some((n) => n.id === "leave-review:lv-other")).toBe(false);
  });

  it("渠道方支持绑定多个渠道、仅读所属渠道学员与动态匹配老师，并隐藏待办通知与敏感字段", () => {
    let state = createSeed();
    state = transition(state, {
      type: "account.save",
      account: {
        id: "u-channel-1",
        name: "合作渠道专员",
        phone: "13711112222",
        roleId: "channel",
        channels: ["许老师", "艺动"],
        scope: "本渠道",
        enabled: true,
      },
    }).data;

    const channelAccount = state.accounts.find((a) => a.id === "u-channel-1")!;
    expect(channelAccount.scope).toBe("本渠道");
    expect(channelAccount.channels).toEqual(["许老师", "艺动"]);
    expect(channelAccount.team).toBeUndefined();

    const identity = {
      accountId: channelAccount.id,
      roleId: "channel",
      name: channelAccount.name,
    };

    const allowedStudent = state.students.find((s) => s.channel === "许老师")!;
    const secondChannelStudent = state.students.find(
      (s) => s.channel === "艺动",
    )!;
    const otherChannelStudent = state.students.find(
      (s) => s.channel === "ToC",
    )!;
    // t7 仅在非取消课表内任教许老师渠道学员；t8 仅在已取消课中出现
    const cancelledOnlyTeacher = state.teachers[7];
    for (const s of state.students) {
      if (s.teacherId === cancelledOnlyTeacher.id) s.teacherId = "";
    }
    state.lessons = state.lessons.filter(
      (l) => l.teacherId !== cancelledOnlyTeacher.id,
    );
    state.lessons.push({
      ...state.lessons[0],
      id: "l-cancelled-only",
      studentId: allowedStudent.id,
      teacherId: cancelledOnlyTeacher.id,
      status: "已取消",
    });

    const expectedStudentIds = new Set(
      state.students
        .filter((s) => ["许老师", "艺动"].includes(s.channel))
        .map((s) => s.id),
    );
    const expectedTeacherIds = new Set<string>();
    for (const s of state.students) {
      if (expectedStudentIds.has(s.id) && s.teacherId)
        expectedTeacherIds.add(s.teacherId);
    }
    for (const l of state.lessons) {
      if (
        expectedStudentIds.has(l.studentId) &&
        l.teacherId &&
        l.status !== "已取消"
      ) {
        expectedTeacherIds.add(l.teacherId);
      }
    }

    const visible = scopeState(state, identity);
    expect(stateSchema.safeParse(visible).success).toBe(true);
    expect(new Set(visible.students.map((s) => s.id))).toEqual(
      expectedStudentIds,
    );
    expect(
      visible.students.some((s) => s.id === secondChannelStudent.id),
    ).toBe(true);
    expect(
      visible.students.some((s) => s.id === otherChannelStudent.id),
    ).toBe(false);
    expect(new Set(visible.teachers.map((t) => t.id))).toEqual(
      expectedTeacherIds,
    );
    expect(
      visible.teachers.some((t) => t.id === cancelledOnlyTeacher.id),
    ).toBe(false);
    expect(
      visible.students.find((s) => s.id === allowedStudent.id)?.phone,
    ).toMatch(/^\*\*\*\*/);
    expect(visible.teachers.every((t) => t.rate === 0)).toBe(true);
    expect(visible.adminTodos).toBeUndefined();
    expect(visible.notificationAcks).toBeUndefined();
    expect(
      visible.catalog
        .filter((c) => c.type === "渠道")
        .map((c) => c.name)
        .sort(),
    ).toEqual(["艺动", "许老师"]);
    expect(
      visible.accounts
        .filter((a) => a.id !== channelAccount.id)
        .every((a) => a.phone === ""),
    ).toBe(true);
    expect(
      buildAdminNotifications(state, {
        roleId: "channel",
        accountId: channelAccount.id,
        can: () => true,
      }),
    ).toEqual([]);

    // 纯只读校验：拒绝任何编辑与新增指令
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "student.details.update",
        id: allowedStudent.id,
        patch: { preferences: "尝试修改" },
        expected: { preferences: allowedStudent.preferences },
      }),
    ).toThrow("权限");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: visible.teachers[0],
      }),
    ).toThrow("权限");
  });

  it("SOA 仅查看所属 SO 老师及关联课节、反馈与薪资（含老师薪资+SO结算），隐藏待办并剥离学员隐私", () => {
    let state = createSeed();
    state = transition(state, {
      type: "account.save",
      account: {
        id: "u-soa-1",
        name: "BigBrains 管理员",
        phone: "13722223333",
        roleId: "soa",
        so: "BigBrains",
        scope: "本SO",
        enabled: true,
      },
    }).data;

    const soaAccount = state.accounts.find((a) => a.id === "u-soa-1")!;
    const identity = {
      accountId: soaAccount.id,
      roleId: "soa",
      name: soaAccount.name,
    };

    const bigBrainsIds = new Set(
      state.teachers.filter((t) => t.so === "BigBrains").map((t) => t.id),
    );
    const otherSoTeacher = state.teachers.find((t) => t.so !== "BigBrains")!;
    state.halfMonthPayroll = [
      {
        teacherId: state.teachers.find((t) => t.so === "BigBrains")!.id,
        period: "2026-10-1",
        status: "已确认",
        adjustments: [],
      },
      {
        teacherId: otherSoTeacher.id,
        period: "2026-10-1",
        status: "已确认",
        adjustments: [],
      },
    ];
    state.officePayRates = {
      BigBrains: 60,
      [otherSoTeacher.so]: 75,
    };

    const visible = scopeState(state, identity);
    expect(stateSchema.safeParse(visible).success).toBe(true);
    expect(visible.teachers.length).toBe(bigBrainsIds.size);
    expect(visible.teachers.every((t) => t.so === "BigBrains")).toBe(true);
    expect(
      visible.lessons.every((l) => bigBrainsIds.has(l.teacherId)),
    ).toBe(true);
    expect(
      visible.feedback.every(
        (f) => Boolean(f.teacherId) && bigBrainsIds.has(f.teacherId),
      ),
    ).toBe(true);
    expect(visible.halfMonthPayroll?.map((r) => r.teacherId)).toEqual([
      state.teachers.find((t) => t.so === "BigBrains")!.id,
    ]);
    expect(visible.officePayRates).toEqual({ BigBrains: 60 });
    expect(
      visible.catalog.filter((c) => c.type === "SO").map((c) => c.name),
    ).toEqual(["BigBrains"]);
    expect(
      visible.students.every((s) => s.phone === "" && s.preferences === ""),
    ).toBe(true);
    expect(visible.adminTodos).toBeUndefined();
    expect(
      buildAdminNotifications(state, {
        roleId: "soa",
        accountId: soaAccount.id,
        can: () => true,
      }),
    ).toEqual([]);

    // 纯只读校验：拒绝编辑与调价
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: visible.teachers[0],
      }),
    ).toThrow("权限");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "halfPay.officeRate",
        so: "BigBrains",
        rate: 80,
      }),
    ).toThrow("权限");

    // 即使手动为 SOA 角色开启编辑权限，后端仍严格限制在所属 SO 内
    state.roles
      .find((r) => r.id === "soa")!
      .permissions.push("teacher.edit", "pay_rate.edit");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "halfPay.officeRate",
        so: otherSoTeacher.so,
        rate: 80,
      }),
    ).toThrow("所属 SO");
    expect(() =>
      assertCommandAccess(state, identity, {
        type: "teacher.save",
        teacher: otherSoTeacher,
      }),
    ).toThrow("所属 SO");
  });

  it("migrateRolesAndScopesV1 幂等升级旧角色名称、新增渠道方/SOA，并升级 CS 为本队与 TM 为全部", () => {
    const legacy = createSeed();
    legacy.roles = [
      legacy.roles.find((r) => r.id === "admin")!,
      {
        id: "ops",
        name: "教务",
        description: "old",
        permissions: ["student.view"],
        scope: "本组",
      },
      {
        id: "ops_lead",
        name: "教务组长",
        description: "教务统筹、学员服务与超额免扣特批",
        permissions: ["student.view"],
        scope: "本组",
      },
      {
        id: "tm",
        name: "老师管理（TM）",
        description: "old tm",
        permissions: ["teacher.view"],
        scope: "直属老师",
      },
    ];
    legacy.accounts = [
      legacy.accounts.find((a) => a.roleId === "admin")!,
      {
        id: "u2",
        name: "Rita",
        phone: "13800001234",
        roleId: "ops",
        team: "A队",
        group: "二组",
        scope: "本组",
        enabled: true,
      },
      {
        id: "u-all",
        name: "CS全览",
        phone: "13800001235",
        roleId: "ops",
        scope: "全部",
        enabled: true,
      },
      {
        id: "u4",
        name: "Tina",
        phone: "13700009012",
        roleId: "tm",
        team: "A队",
        group: "二组",
        scope: "直属老师",
        enabled: true,
      },
    ];
    legacy.importedBatches = [];

    expect(migrateRolesAndScopesV1(legacy)).toBe(true);
    expect(legacy.roles.find((r) => r.id === "ops")?.name).toBe("CS");
    expect(legacy.roles.find((r) => r.id === "ops")?.scope).toBe("本队");
    expect(legacy.roles.find((r) => r.id === "ops_lead")?.name).toBe("CS组长");
    expect(legacy.roles.find((r) => r.id === "tm")?.name).toBe("TM");
    expect(legacy.roles.find((r) => r.id === "tm")?.scope).toBe("全部");
    expect(legacy.roles.some((r) => r.id === "channel" && r.name === "渠道方")).toBe(
      true,
    );
    expect(legacy.roles.some((r) => r.id === "soa" && r.name === "SOA")).toBe(
      true,
    );

    expect(legacy.accounts.find((a) => a.id === "u2")?.scope).toBe("本队");
    expect(legacy.accounts.find((a) => a.id === "u-all")?.scope).toBe("全部");
    const tm = legacy.accounts.find((a) => a.id === "u4")!;
    expect(tm.scope).toBe("全部");
    expect(tm.team).toBeUndefined();
    expect(tm.group).toBeUndefined();

    // 幂等校验
    expect(migrateRolesAndScopesV1(legacy)).toBe(false);
  });
});
