import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { assertCommandAccess } from "./access";
import { parseCommand } from "./commandSchema";
import { transition } from "./domain";
import { DEFAULT_ACCOUNT_AVATARS } from "./model";

describe("管理后台账号默认头像权限与状态流转", () => {
  it("非老师端后台账号（含教务/TM/管理员/渠道/SOA）均可自行修改为默认头像", () => {
    const state = createSeed();
    const ops = state.accounts.find((a) => a.id === "u2")!;
    const identity = {
      accountId: ops.id,
      roleId: ops.roleId,
      name: ops.name,
    };

    const cmd = parseCommand({
      type: "account.avatar.update",
      avatar: DEFAULT_ACCOUNT_AVATARS[2],
    });
    expect(() => assertCommandAccess(state, identity, cmd)).not.toThrow();

    const next = transition(state, {
      ...cmd,
      operator: ops.name,
      operatorAccountId: ops.id,
    });
    expect(next.message).toBe("头像已更新");
    expect(next.data.accounts.find((a) => a.id === ops.id)?.avatar).toBe(
      DEFAULT_ACCOUNT_AVATARS[2],
    );
  });

  it("拒绝老师端账号和非白名单头像路径", () => {
    const state = createSeed();
    const teacherAccount = {
      id: "u-teacher-test",
      name: "T. Test",
      phone: "teacher_test",
      roleId: "teacher",
      teacherId: state.teachers[0].id,
      scope: "本人",
      enabled: true,
    };
    state.accounts.push(teacherAccount);

    expect(() =>
      assertCommandAccess(
        state,
        {
          accountId: teacherAccount.id,
          roleId: "teacher",
          teacherId: state.teachers[0].id,
          name: teacherAccount.name,
        },
        { type: "account.avatar.update", avatar: DEFAULT_ACCOUNT_AVATARS[0] },
      ),
    ).toThrow(/老师账号没有执行此操作的权限/);

    expect(() =>
      parseCommand({
        type: "account.avatar.update",
        avatar: "/api/files/custom-upload",
      }),
    ).toThrow();
  });

  it("account.save 保存时可设置并保留已有头像", () => {
    const state = createSeed();
    const ops = state.accounts.find((a) => a.id === "u2")!;

    const withAvatar = transition(state, {
      type: "account.save",
      account: { ...ops, avatar: DEFAULT_ACCOUNT_AVATARS[3] },
    }).data;
    expect(withAvatar.accounts.find((a) => a.id === ops.id)?.avatar).toBe(
      DEFAULT_ACCOUNT_AVATARS[3],
    );

    const savedWithoutField = transition(withAvatar, {
      type: "account.save",
      account: { ...ops, name: "Rita Updated" },
    }).data;
    expect(
      savedWithoutField.accounts.find((a) => a.id === ops.id)?.avatar,
    ).toBe(DEFAULT_ACCOUNT_AVATARS[3]);
  });
});
