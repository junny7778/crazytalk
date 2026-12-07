import { describe, expect, it } from "vitest";
import { assertCommandAccess } from "./access";
import { generateCompliantPassword, accountPasswordSchema } from "./accountPassword";
import { transition } from "./domain";
import { assignSampleTeams, migrateTmTeacherAccountPermission } from "./organization";
import { createSeed } from "./seed";
import { addDays, DEMO_TODAY } from "./model";
import { processDueTeacherOffboardings } from "./teacherOffboard";

describe("老师端登录账号领域与权限边界", () => {
  it("支持为在职老师开通登录账号，禁止重复开通或修改登录账号，并写入脱敏日志", () => {
    let state = createSeed();
    const teacher = state.teachers[0];

    const created = transition(state, {
      type: "teacher.account.create",
      teacherId: teacher.id,
      login: "  carol.teacher  ",
      operator: "管理员",
    });
    state = created.data;
    expect(created.message).toBe("老师端登录账号已开通");

    const account = state.accounts.find((item) => item.teacherId === teacher.id);
    expect(account).toMatchObject({
      name: teacher.name,
      phone: "carol.teacher",
      roleId: "teacher",
      teacherId: teacher.id,
      scope: "本人",
      enabled: true,
    });
    expect(state.roles.some((role) => role.id === "teacher")).toBe(true);
    expect(state.events[0]).toMatchObject({
      type: "老师账号",
      teacherId: teacher.id,
      content: "开通老师端登录账号（carol.teacher）",
    });

    // Duplicate creation for same teacher is blocked (login cannot be changed)
    expect(() =>
      transition(state, {
        type: "teacher.account.create",
        teacherId: teacher.id,
        login: "carol.new",
      }),
    ).toThrow("不可修改");

    // Duplicate login (case-insensitive) across accounts is blocked
    expect(() =>
      transition(state, {
        type: "teacher.account.create",
        teacherId: state.teachers[1].id,
        login: "CAROL.TEACHER",
      }),
    ).toThrow("已被其他账号使用");

    // Cannot conflict with existing staff login
    expect(() =>
      transition(state, {
        type: "teacher.account.create",
        teacherId: state.teachers[1].id,
        login: state.accounts[0].phone,
      }),
    ).toThrow("已被其他账号使用");
  });

  it("支持停用/重新启用，且离职自动停用并禁止再开通或启用", () => {
    let state = createSeed();
    const teacher = state.teachers[0];
    state = transition(state, {
      type: "teacher.account.create",
      teacherId: teacher.id,
      login: "teacher.carol",
    }).data;

    // Disable
    state = transition(state, {
      type: "teacher.account.status",
      teacherId: teacher.id,
      enabled: false,
    }).data;
    expect(state.accounts.find((a) => a.teacherId === teacher.id)?.enabled).toBe(false);

    // Re-enable while active
    state = transition(state, {
      type: "teacher.account.status",
      teacherId: teacher.id,
      enabled: true,
    }).data;
    expect(state.accounts.find((a) => a.teacherId === teacher.id)?.enabled).toBe(true);

    // Offboard teacher with unstarted lessons enters 待离职 and keeps account enabled until notices complete
    const requested = transition(state, {
      type: "teacher.offboard",
      teacherId: teacher.id,
      reason: "个人原因",
    });
    state = requested.data;
    expect(state.teachers.find((t) => t.id === teacher.id)?.status).toBe("待离职");
    expect(state.accounts.find((a) => a.teacherId === teacher.id)?.enabled).toBe(true);

    // Notify all students -> teacher transitions to 已离职 and account disables
    for (const notice of state.teachers.find((t) => t.id === teacher.id)?.offboarding?.studentNotices ?? []) {
      const notified = transition(state, {
        type: "teacher.offboard.notifyStudent",
        teacherId: teacher.id,
        studentId: notice.studentId,
        notified: true,
      });
      state = notified.data;
    }
    state = processDueTeacherOffboardings(
      state,
      Date.parse(`${addDays(DEMO_TODAY, 1)}T00:05:00+08:00`),
    );
    expect(state.teachers.find((t) => t.id === teacher.id)?.status).toBe("已离职");
    expect(state.accounts.find((a) => a.teacherId === teacher.id)?.enabled).toBe(false);

    // Re-enabling offboarded teacher's account is blocked
    expect(() =>
      transition(state, {
        type: "teacher.account.status",
        teacherId: teacher.id,
        enabled: true,
      }),
    ).toThrow("已离职");

    // Creating account for offboarded teacher without account is blocked (teacher2 has no unstarted lessons or notify them)
    const teacher2 = state.teachers[1];
    state = transition(state, {
      type: "teacher.offboard",
      teacherId: teacher2.id,
      reason: "合同到期",
    }).data;
    for (const notice of state.teachers.find((t) => t.id === teacher2.id)?.offboarding?.studentNotices ?? []) {
      state = transition(state, {
        type: "teacher.offboard.notifyStudent",
        teacherId: teacher2.id,
        studentId: notice.studentId,
        notified: true,
      }).data;
    }
    state = processDueTeacherOffboardings(
      state,
      Date.parse(`${addDays(DEMO_TODAY, 1)}T00:05:00+08:00`),
    );
    expect(() =>
      transition(state, {
        type: "teacher.account.create",
        teacherId: teacher2.id,
        login: "teacher.destiny",
      }),
    ).toThrow("已离职");
  });

  it("老师改名时同步更新关联账号名称", () => {
    let state = createSeed();
    const teacher = state.teachers[0];
    state = transition(state, {
      type: "teacher.account.create",
      teacherId: teacher.id,
      login: "carol.sync",
    }).data;

    state = transition(state, {
      type: "teacher.save",
      teacher: { ...teacher, name: "T. Carol Updated" },
    }).data;

    expect(state.accounts.find((a) => a.teacherId === teacher.id)?.name).toBe(
      "T. Carol Updated",
    );
  });

  it("权限隔离：TM 只能管理本人负责的老师；团队账号与角色管理不能误操作老师账号/角色", () => {
    const state = createSeed();
    const tm = state.accounts.find((a) => a.roleId === "tm")!;
    const ops = state.accounts.find((a) => a.roleId === "ops")!;
    const admin = state.accounts.find((a) => a.roleId === "admin")!;

    state.teachers[0].tmAccountId = tm.id;
    state.teachers[1].tmAccountId = "other-tm";

    const tmIdentity = { accountId: tm.id, roleId: tm.roleId, name: tm.name };
    const opsIdentity = { accountId: ops.id, roleId: ops.roleId, name: ops.name };
    const adminIdentity = {
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    };

    expect(() =>
      assertCommandAccess(state, tmIdentity, {
        type: "teacher.account.create",
        teacherId: state.teachers[0].id,
        login: "tm.ok",
      }),
    ).not.toThrow();

    expect(() =>
      assertCommandAccess(state, tmIdentity, {
        type: "teacher.account.create",
        teacherId: state.teachers[1].id,
        login: "tm.denied",
      }),
    ).toThrow("本人负责的老师");

    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        type: "teacher.account.create",
        teacherId: state.teachers[0].id,
        login: "ops.denied",
      }),
    ).toThrow("权限");

    expect(() =>
      assertCommandAccess(state, adminIdentity, {
        type: "teacher.account.create",
        teacherId: state.teachers[1].id,
        login: "admin.ok",
      }),
    ).not.toThrow();

    // Isolation in account.save & role.save / role.delete
    const withTeacherAcc = transition(state, {
      type: "teacher.account.create",
      teacherId: state.teachers[0].id,
      login: "teacher.isolated",
    }).data;
    const teacherAccount = withTeacherAcc.accounts.find(
      (a) => a.teacherId === state.teachers[0].id,
    )!;

    expect(() =>
      transition(withTeacherAcc, {
        type: "account.save",
        account: { ...teacherAccount, enabled: false },
      }),
    ).toThrow("老师详情页管理");

    expect(() =>
      transition(withTeacherAcc, {
        type: "role.save",
        role: {
          id: "teacher",
          name: "被篡改",
          description: "",
          permissions: ["student.view"],
          scope: "全部",
        },
      }),
    ).toThrow("不能修改");

    expect(() =>
      transition(withTeacherAcc, { type: "role.delete", id: "teacher" }),
    ).toThrow("系统角色不能删除");
  });

  it("assignSampleTeams 保留老师账号 scope='本人'，且迁移会为旧 TM 角色补齐 teacher.account", () => {
    const state = createSeed();
    state.accounts.push({
      id: "ta1",
      name: state.teachers[0].name,
      phone: "teacher.preserve",
      roleId: "teacher",
      teacherId: state.teachers[0].id,
      scope: "本人",
      enabled: true,
    });
    state.roles = state.roles.map((r) =>
      r.id === "tm"
        ? { ...r, permissions: r.permissions.filter((p) => p !== "teacher.account") }
        : r,
    );
    state.importedBatches = [];

    assignSampleTeams(state);
    expect(state.accounts.find((a) => a.id === "ta1")?.scope).toBe("本人");

    expect(migrateTmTeacherAccountPermission(state)).toBe(true);
    expect(
      state.roles.find((r) => r.id === "tm")?.permissions,
    ).toContain("teacher.account");
    expect(migrateTmTeacherAccountPermission(state)).toBe(false);
  });

  it("generateCompliantPassword 生成的随机密码稳定满足系统密码规则", () => {
    for (let i = 0; i < 20; i++) {
      const password = generateCompliantPassword();
      expect(accountPasswordSchema.safeParse(password).success).toBe(true);
    }
  });
});
