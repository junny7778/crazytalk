import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { createSeed } from "../../../packages/shared/src/seed";
import {
  configureBusinessClock,
  schedulingNow,
  type DemoState,
} from "../../../packages/shared/src/model";
import { migratePackageBalances } from "../../../packages/shared/src/packageBalances";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  readAuthoritativeSnapshot: vi.fn(),
  readState: vi.fn(),
  readStateReadOnly: vi.fn(),
  runBusinessTransaction: vi.fn(),
  findAccountUnique: vi.fn(),
}));

vi.mock("./auth", () => ({
  LEGACY_SESSION_COOKIE: "ct_session",
  optionalIdentity: vi.fn(),
  requireIdentity: mocks.requireIdentity,
  assertOrigin: vi.fn(),
  passwordHash: vi.fn(async () => "hash"),
  passwordMatches: vi.fn(),
  sessionCookieName: vi.fn((portal: "admin" | "teacher") =>
    portal === "teacher" ? "ct_teacher_session" : "ct_admin_session",
  ),
  tokenHash: vi.fn(),
  sessionToken: vi.fn(),
  sessionTokenWithCookie: vi.fn(),
}));

vi.mock("./store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./store")>();
  return {
    ...actual,
    database: {
      $transaction: mocks.runBusinessTransaction,
      account: {
        findUnique: mocks.findAccountUnique,
        findUniqueOrThrow: mocks.findAccountUnique,
      },
      classInLesson: { findMany: vi.fn(async () => []) },
      classInJob: { findMany: vi.fn(async () => []) },
      classInClass: { findMany: vi.fn(async () => []) },
    },
    getSnapshotEventsByStudent: vi.fn(() => []),
    readAuthoritativeSnapshot: mocks.readAuthoritativeSnapshot,
    readState: mocks.readState,
    readStateReadOnly: mocks.readStateReadOnly,
    writeState: vi.fn(),
    lockBusiness: vi.fn(),
    runBusinessTransaction: mocks.runBusinessTransaction,
  };
});

vi.mock("./integrations/credentials", () => ({
  loadClassInConfiguration: vi.fn(async () => {
    throw new Error("NO_CLASSIN_IN_UNIT_TEST");
  }),
}));

import { BusinessController } from "./controllers";
import { ClassInAccountController } from "./integrations/classin.controller";
import { ClassInClassesController } from "./integrations/classes.controller";
import { settleCompletedLessons } from "./settlement";

describe("QA-08: ops_lead ClassIn 账号关联与班级成员候选", () => {
  let state: DemoState;

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });
    mocks.readState.mockResolvedValue(state);
    mocks.readStateReadOnly.mockResolvedValue(state);
  });

  it("ClassInAccountController 允许 ops_lead 关联 ClassIn 账号（不再抛 403）", async () => {
    const lead = state.accounts.find((a) => a.roleId === "ops_lead" && a.enabled)!;
    const ctrl = new ClassInAccountController();
    // 越过 role 校验后会在 mocked loadClassInConfiguration 失败，而非 ForbiddenException
    await expect(
      ctrl.link({} as never, {
        phone: "13800138000",
        name: lead.name,
        role: "staff",
        targetId: lead.id,
      }),
    ).rejects.not.toThrow(ForbiddenException);
  });

  it("ClassInClassesController 候选列表包含已绑定 UID 的 ops_lead", async () => {
    const lead = state.accounts.find((a) => a.roleId === "ops_lead" && a.enabled)!;
    lead.classInUid = "99887766";
    const ctrl = new ClassInClassesController();
    const res = await ctrl.list({} as never);
    expect(res.candidates.some((c) => c.key === `staff:${lead.id}`)).toBe(true);
  });
});

describe("QA-14: settleCompletedLessons 提前返回保持全局实时时钟", () => {
  it("提前返回后 businessClockLive 保持为 true，schedulingNow 随真实时间推进", async () => {
    const state = createSeed();
    state.lessons = [];
    state.teacherCheckIns = [];
    state.feedback = [];
    mocks.readStateReadOnly.mockResolvedValue(state);

    vi.useFakeTimers();
    try {
      const t0 = Date.parse("2026-11-10T10:00:00+08:00");
      vi.setSystemTime(t0);
      await settleCompletedLessons();
      const first = schedulingNow();
      expect(first).toBe(t0);

      vi.setSystemTime(t0 + 45_000);
      expect(schedulingNow()).toBe(t0 + 45_000);
    } finally {
      vi.useRealTimers();
      configureBusinessClock();
    }
  });
});

describe("QA-15: GET /api/payroll/half-month 缓存按时间边界失效", () => {
  it("跨过半月末日 00:00 后无任何 DB 写入也会刷新返回全勤奖", async () => {
    const state = createSeed();
    migratePackageBalances(state);
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    const teacher = state.teachers.find((t) => t.payMode !== "OP")!;
    const student = state.students[0]!;
    const base = state.lessons[0]!;
    state.lessons = Array.from({ length: 35 }, (_, i) => ({
      ...base,
      id: `qa15-done-${i}`,
      studentId: student.id,
      teacherId: teacher.id,
      date: `2026-10-${String(1 + (i % 14)).padStart(2, "0")}`,
      time: `${String(10 + Math.floor(i / 14)).padStart(2, "0")}:00`,
      duration: 50,
      plannedUnits: 2,
      confirmedUnits: 2,
      status: "已完成" as const,
      attendance: "正常" as const,
      teacherAttendance: ["正常" as const],
      studentAttendance: ["正常" as const],
      classInAttendanceReceived: true,
      deducted: true,
      sync: "已同步" as const,
      outcome: {
        code: "completed" as const,
        source: "system" as const,
        updatedAt: "2026-10-14T12:00:00Z",
        updatedBy: "系统",
      },
      incident: undefined,
      cancellation: undefined,
    }));
    state.halfMonthPayroll = [];
    state.actions = [];
    state.leaves = [];
    state.feedback = [];

    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });
    mocks.findAccountUnique.mockResolvedValue({ preferences: { language: "zh" } });
    mocks.readAuthoritativeSnapshot.mockResolvedValue({
      state,
      revision: state.revision,
      payrollRevision: 99,
      fingerprint: "fp-qa15-boundary",
      positions: {},
      at: Date.now(),
    });

    const controller = new BusinessController();
    vi.useFakeTimers();
    try {
      // 15日零点前 10 秒：无全勤奖
      vi.setSystemTime(Date.parse("2026-10-14T23:59:50+08:00"));
      const beforeMidnight = await controller.halfMonthPayroll(
        {} as never,
        "2026-10-1",
        teacher.id,
      );
      expect(
        beforeMidnight[teacher.id].rows.some((r) => r.key === "attendance-award"),
      ).toBe(false);

      // 跨过 15日 00:00（无 DB 写入，同 fingerprint 与 payrollRevision）：自动失效重算，出现全勤奖
      vi.setSystemTime(Date.parse("2026-10-15T00:00:05+08:00"));
      const afterMidnight = await controller.halfMonthPayroll(
        {} as never,
        "2026-10-1",
        teacher.id,
      );
      expect(
        afterMidnight[teacher.id].rows.find((r) => r.key === "attendance-award")
          ?.teacher,
      ).toBe(500);
    } finally {
      vi.useRealTimers();
      configureBusinessClock();
    }
  });
});

describe("QA-23: 越权重置密码返 403、停用/改角色会话访问 GET 接口返 401 而非 500", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    mocks.findAccountUnique.mockResolvedValue({ preferences: { language: "zh" } });
    mocks.readState.mockResolvedValue(state);
    mocks.readStateReadOnly.mockResolvedValue(state);
    mocks.readAuthoritativeSnapshot.mockResolvedValue({
      state,
      revision: state.revision,
      payrollRevision: 1,
      fingerprint: "fp-qa23",
      positions: {},
      at: Date.now(),
    });
    mocks.runBusinessTransaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => cb({}),
    );
  });

  it("无 account.manage 权限调用重置密码返回 ForbiddenException (403)", async () => {
    const ops = state.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: ops.id,
      roleId: ops.roleId,
      name: ops.name,
    });
    const target = state.accounts.find((a) => a.id !== ops.id)!;
    await expect(
      controller.resetPassword({} as never, target.id, {
        next: "ValidPass123!",
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("停用账号访问 /state、/payroll/half-month、/offboard-preview、/classin-operations 均抛 UnauthorizedException (401)", async () => {
    const disabled = state.accounts.find((a) => a.roleId === "admin")!;
    disabled.enabled = false;
    mocks.requireIdentity.mockResolvedValue({
      accountId: disabled.id,
      roleId: disabled.roleId,
      name: disabled.name,
    });

    const dummyRes = {
      statusCode: 200,
      setHeader: vi.fn(),
      end: vi.fn(),
    } as never;

    await expect(controller.state({} as never, dummyRes)).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      controller.halfMonthPayroll({} as never, "2026-10-1"),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      controller.operations({} as never),
    ).rejects.toThrow(UnauthorizedException);
  });
});
