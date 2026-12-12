// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  ADMIN_SESSION_COOKIE,
  LEGACY_SESSION_COOKIE,
  TEACHER_SESSION_COOKIE,
  optionalIdentities,
  optionalIdentity,
  passwordHash,
  tokenHash,
} from "./auth";
import { BusinessController } from "./controllers";
import * as store from "./store";

type MockSessionRow = {
  id: string;
  accountId: string;
  csrfToken: string;
  expiresAt: Date;
  account: {
    id: string;
    login: string;
    name: string;
    passwordHash: string;
    enabled: boolean;
    roleId: string;
    teacherId: string | null;
  };
};

describe("双 Cookie 端隔离会话鉴权", () => {
  const adminAccount = {
    id: "acc-admin-1",
    login: "admin01",
    name: "教务管理员",
    passwordHash: "",
    enabled: true,
    roleId: "admin",
    teacherId: null,
  };
  const teacherAccount = {
    id: "acc-teacher-1",
    login: "teacher01",
    name: "Miya",
    passwordHash: "",
    enabled: true,
    roleId: "teacher",
    teacherId: "t1",
  };

  let sessions: Map<string, MockSessionRow>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    adminAccount.passwordHash = await passwordHash("AdminPass123!");
    teacherAccount.passwordHash = await passwordHash("TeacherPass123!");
    sessions = new Map<string, MockSessionRow>([
      [
        tokenHash("adm-tok"),
        {
          id: tokenHash("adm-tok"),
          accountId: adminAccount.id,
          csrfToken: "csrf-admin",
          expiresAt: new Date(Date.now() + 3600_000),
          account: adminAccount,
        },
      ],
      [
        tokenHash("tch-tok"),
        {
          id: tokenHash("tch-tok"),
          accountId: teacherAccount.id,
          csrfToken: "csrf-teacher",
          expiresAt: new Date(Date.now() + 3600_000),
          account: teacherAccount,
        },
      ],
    ]);

    vi.spyOn(store.database.session, "findUnique").mockImplementation(
      (async ({ where }: { where: { id: string } }) =>
        sessions.get(where.id) ?? null) as never,
    );
    vi.spyOn(store.database.session, "deleteMany").mockImplementation(
      (async ({ where }: { where: { id?: string } }) => {
        if (where.id) {
          const existed = sessions.delete(where.id);
          return { count: existed ? 1 : 0 };
        }
        return { count: 0 };
      }) as never,
    );
    vi.spyOn(store.database.session, "create").mockImplementation(
      (async ({
        data,
      }: {
        data: { id: string; accountId: string; csrfToken: string; expiresAt: Date };
      }) => {
        const account =
          data.accountId === teacherAccount.id ? teacherAccount : adminAccount;
        const row: MockSessionRow = { ...data, account };
        sessions.set(data.id, row);
        return row;
      }) as never,
    );
    vi.spyOn(store.database.account, "findUnique").mockImplementation(
      (async ({ where }: { where: { login: string } }) => {
        if (where.login === adminAccount.login) return adminAccount;
        if (where.login === teacherAccount.login) return teacherAccount;
        return null;
      }) as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("同一 Cookie 头同时携带管理端与老师端令牌时，按 X-Portal 严格隔离并支持无头多身份枚举", async () => {
    const cookieHeader = `${ADMIN_SESSION_COOKIE}=adm-tok; ${TEACHER_SESSION_COOKIE}=tch-tok`;

    const adminId = await optionalIdentity({
      headers: { cookie: cookieHeader, "x-portal": "admin" },
    } as unknown as IncomingMessage);
    expect(adminId?.accountId).toBe(adminAccount.id);
    expect(adminId?.roleId).toBe("admin");

    const teacherId = await optionalIdentity({
      headers: { cookie: cookieHeader, "x-portal": "teacher" },
    } as unknown as IncomingMessage);
    expect(teacherId?.accountId).toBe(teacherAccount.id);
    expect(teacherId?.teacherId).toBe("t1");

    const both = await optionalIdentities({
      headers: { cookie: cookieHeader },
    } as unknown as IncomingMessage);
    expect(both.map((item) => item.accountId)).toEqual([
      adminAccount.id,
      teacherAccount.id,
    ]);
  });

  it("旧版 ct_session 仅在角色与 X-Portal 一致时回退，不会把老师端串入管理后台", async () => {
    const reqAdminFromTeacherCookie = {
      headers: {
        cookie: `${LEGACY_SESSION_COOKIE}=tch-tok`,
        "x-portal": "admin",
      },
    } as unknown as IncomingMessage;
    expect(await optionalIdentity(reqAdminFromTeacherCookie)).toBeNull();

    const reqTeacherFromTeacherCookie = {
      headers: {
        cookie: `${LEGACY_SESSION_COOKIE}=tch-tok`,
        "x-portal": "teacher",
      },
    } as unknown as IncomingMessage;
    const matched = await optionalIdentity(reqTeacherFromTeacherCookie);
    expect(matched?.accountId).toBe(teacherAccount.id);
  });

  it("管理端与老师端登录分别下发独立 Cookie，退出一端不影响另一端", async () => {
    const controller = new BusinessController();
    const makeRes = () => {
      const headers = new Map<string, string | string[]>();
      const res = {
        setHeader(name: string, value: string | string[]) {
          headers.set(name.toLowerCase(), value);
          return this;
        },
      } as unknown as ServerResponse;
      return { res, headers };
    };

    const adminLoginRes = makeRes();
    await controller.login(
      { headers: { origin: "http://127.0.0.1:5175" } } as unknown as IncomingMessage,
      adminLoginRes.res,
      { login: adminAccount.login, password: "AdminPass123!", portal: "admin" },
    );
    expect(String(adminLoginRes.headers.get("set-cookie"))).toContain(
      `${ADMIN_SESSION_COOKIE}=`,
    );

    const teacherLoginRes = makeRes();
    await controller.login(
      { headers: { origin: "http://127.0.0.1:5176" } } as unknown as IncomingMessage,
      teacherLoginRes.res,
      { login: teacherAccount.login, password: "TeacherPass123!", portal: "teacher" },
    );
    expect(String(teacherLoginRes.headers.get("set-cookie"))).toContain(
      `${TEACHER_SESSION_COOKIE}=`,
    );

    const logoutRes = makeRes();
    await controller.logout(
      {
        headers: {
          origin: "http://127.0.0.1:5176",
          cookie: `${ADMIN_SESSION_COOKIE}=adm-tok; ${TEACHER_SESSION_COOKIE}=tch-tok`,
          "x-portal": "teacher",
          "x-csrf-token": "csrf-teacher",
        },
      } as unknown as IncomingMessage,
      logoutRes.res,
    );
    const cleared = String(logoutRes.headers.get("set-cookie"));
    expect(cleared).toContain(`${TEACHER_SESSION_COOKIE}=;`);
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).not.toContain(ADMIN_SESSION_COOKIE);
    expect(sessions.has(tokenHash("adm-tok"))).toBe(true);
    expect(sessions.has(tokenHash("tch-tok"))).toBe(false);
  });
});
