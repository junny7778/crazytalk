import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenException } from "@nestjs/common";
import { createSeed } from "../../../packages/shared/src/seed";
import {
  DEMO_TODAY,
  type DemoState,
} from "../../../packages/shared/src/model";
import { migratePackageBalances } from "../../../packages/shared/src/packageBalances";
import { undoConfirmation } from "./undo";
import {
  buildScopedSyncResult,
  computeScopeHash,
  tryBuildScopedDelta,
} from "./state-response";
import type { SnapshotView, StateChangelogEntry } from "./store";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  readAuthoritativeSnapshot: vi.fn(),
  getSnapshotEventsByStudent: vi.fn(),
  findReports: vi.fn(),
  findExits: vi.fn(),
}));

vi.mock("./auth", () => ({
  LEGACY_SESSION_COOKIE: "ct_session",
  optionalIdentity: vi.fn(),
  requireIdentity: mocks.requireIdentity,
  assertOrigin: vi.fn(),
  passwordHash: vi.fn(),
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
      classInNetworkReport: { findMany: mocks.findReports },
      classInClassroomExit: { findMany: mocks.findExits },
    },
    getSnapshotEventsByStudent: mocks.getSnapshotEventsByStudent,
    readAuthoritativeSnapshot: mocks.readAuthoritativeSnapshot,
    readState: vi.fn(),
    readStateReadOnly: vi.fn(),
    writeState: vi.fn(),
    lockBusiness: vi.fn(),
    runBusinessTransaction: vi.fn(),
  };
});

import { BusinessController } from "./controllers";

describe("QA-02: undoConfirmation 4 方向课时与补偿精确还原", () => {
  it("原已扣改不扣后撤销会重新扣回课时，且余额不足时拒绝撤销", () => {
    const state = createSeed();
    migratePackageBalances(state);
    const student = state.students[0]!;
    const order = state.orders!.find((o) => o.studentIds.includes(student.id))!;
    order.balance = 5;
    const lesson = state.lessons.find((l) => l.studentId === student.id)!;
    lesson.orderId = order.id;

    const beforeLesson = {
      ...structuredClone(lesson),
      status: "已完成" as const,
      deducted: true,
      confirmedUnits: 2,
    };
    const afterLesson = {
      ...structuredClone(lesson),
      status: "已完成" as const,
      deducted: false,
      confirmedUnits: undefined,
    };
    state.lessons = state.lessons.map((l) =>
      l.id === lesson.id ? structuredClone(afterLesson) : l,
    );

    const undone = undoConfirmation(
      state,
      { before: [beforeLesson], after: [afterLesson], decision: "不扣" },
      "Admin",
    );
    expect(undone.orders!.find((o) => o.id === order.id)!.balance).toBe(3);
    expect(undone.lessons.find((l) => l.id === lesson.id)!.deducted).toBe(true);
    expect(undone.credits[0]!.type).toBe("撤销扣课退回");
    expect(undone.credits[0]!.units).toBe(-2);

    // 余额不足时拒绝撤销，防止静默白送
    const lowState = structuredClone(state);
    lowState.orders!.find((o) => o.id === order.id)!.balance = 1;
    expect(() =>
      undoConfirmation(
        lowState,
        { before: [beforeLesson], after: [afterLesson], decision: "不扣" },
        "Admin",
      ),
    ).toThrow(/余额不足/);
  });

  it("多课包撤销老师缺席自动补偿时按 compensatedCreditId 精准扣回且余额不足拒绝截断", () => {
    const state = createSeed();
    migratePackageBalances(state);
    const student = state.students[0]!;
    const oldOrder = state.orders!.find((o) => o.studentIds.includes(student.id))!;
    oldOrder.balance = 10;
    const newOrder = {
      ...structuredClone(oldOrder),
      id: "ord-qa02-new",
      balance: 2,
    };
    state.orders!.push(newOrder);
    const lesson = state.lessons.find((l) => l.studentId === student.id)!;
    lesson.orderId = undefined;

    const compCreditId = "cred-qa02-comp";
    state.credits.unshift({
      id: compCreditId,
      studentId: student.id,
      date: DEMO_TODAY,
      type: "补偿",
      units: 1,
      balance: 2,
      orderId: newOrder.id,
      lessonId: lesson.id,
      note: "老师缺席自动补偿",
      operator: "Admin",
    });

    const beforeLesson = {
      ...structuredClone(lesson),
      status: "待确认" as const,
      deducted: false,
      outcome: undefined,
    };
    const afterLesson = {
      ...structuredClone(lesson),
      status: "已完成" as const,
      deducted: false,
      outcome: {
        code: "in_teacher_absent" as const,
        source: "manual" as const,
        compensatedCreditId: compCreditId,
        compensatedUnits: 1,
        updatedAt: `${DEMO_TODAY}T10:00:00Z`,
        updatedBy: "Admin",
      },
    };
    state.lessons = state.lessons.map((l) =>
      l.id === lesson.id ? structuredClone(afterLesson) : l,
    );

    const undone = undoConfirmation(
      state,
      { before: [beforeLesson], after: [afterLesson], decision: "不扣" },
      "Admin",
    );
    expect(undone.orders!.find((o) => o.id === oldOrder.id)!.balance).toBe(10);
    expect(undone.orders!.find((o) => o.id === newOrder.id)!.balance).toBe(1);

    // 若新课包余额已不足 1 课时，拒绝撤销而非 Math.max(0, ...)
    const depleted = structuredClone(state);
    depleted.orders!.find((o) => o.id === newOrder.id)!.balance = 0.5;
    expect(() =>
      undoConfirmation(
        depleted,
        { before: [beforeLesson], after: [afterLesson], decision: "不扣" },
        "Admin",
      ),
    ).toThrow(/余额不足/);
  });
});

describe("QA-03 & QA-04: students/:id/events 脱敏与 lessons/:id/network-reports 机构隔离", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    mocks.readAuthoritativeSnapshot.mockResolvedValue({ state });
    mocks.findReports.mockResolvedValue([]);
    mocks.findExits.mockResolvedValue([]);
  });

  it("QA-03: 老师访问 studentEvents 返回 403，渠道方不泄露投诉/锁课，SOA 不泄露财务/回访/他师事件", async () => {
    const stu = state.students[0]!;
    const tA = state.teachers.find((t) => t.so === "BigBrains") ?? state.teachers[0]!;
    const tB = state.teachers.find((t) => t.so !== tA.so)!;
    stu.teacherId = tA.id;
    state.lessons.unshift(
      {
        ...state.lessons[0]!,
        id: "qa03-la",
        studentId: stu.id,
        teacherId: tA.id,
      },
      {
        ...state.lessons[0]!,
        id: "qa03-lb",
        studentId: stu.id,
        teacherId: tB.id,
      },
    );
    const mixedEvents = [
      { id: "ev-pay", studentId: stu.id, teacherId: "", date: DEMO_TODAY, type: "购课", content: "购课 72 课时", operator: "Admin" },
      { id: "ev-visit", studentId: stu.id, teacherId: "", date: DEMO_TODAY, type: "回访", content: "CS回访记录", operator: "Rita" },
      { id: "ev-fb", studentId: stu.id, teacherId: tA.id, date: DEMO_TODAY, type: "新增反馈", relatedType: "feedback" as const, content: "差评投诉", operator: "Rita" },
      { id: "ev-lock", studentId: stu.id, teacherId: tA.id, date: DEMO_TODAY, type: "锁课", content: "内部锁课", operator: "Admin" },
      { id: "ev-ta", studentId: stu.id, teacherId: tA.id, date: DEMO_TODAY, type: "排课", content: "SO A 课节", operator: "Rita" },
      { id: "ev-tb", studentId: stu.id, teacherId: tB.id, date: DEMO_TODAY, type: "排课", content: "SO B 课节", operator: "Rita" },
    ];
    mocks.getSnapshotEventsByStudent.mockReturnValue(mixedEvents);

    // 1. Teacher -> 403
    state.accounts.push({
      id: "acc-qa03-t",
      name: tA.name,
      phone: "13900001111",
      roleId: "teacher",
      teacherId: tA.id,
      scope: "本人",
      enabled: true,
    });
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-qa03-t",
      roleId: "teacher",
      teacherId: tA.id,
      name: tA.name,
    });
    await expect(
      controller.studentEvents({} as never, stu.id),
    ).rejects.toThrow(ForbiddenException);

    // 2. Channel -> no feedback/complaint/slot-lock
    state.accounts.push({
      id: "acc-qa03-ch",
      name: "Channel User",
      phone: "13900002222",
      roleId: "channel",
      scope: "指定渠道",
      channels: [stu.channel],
      enabled: true,
    });
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-qa03-ch",
      roleId: "channel",
      name: "Channel User",
    });
    const chRes = await controller.studentEvents({} as never, stu.id);
    const chIds = chRes.items.map((e) => e.id);
    expect(chIds).not.toContain("ev-fb");
    expect(chIds).not.toContain("ev-lock");

    // 3. SOA -> default has no student.view / audit.view -> empty; even with student.view only own SO teacher events
    state.accounts.push({
      id: "acc-qa03-soa",
      name: "SOA A",
      phone: "13900003333",
      roleId: "soa",
      scope: "所属SO",
      so: tA.so,
      enabled: true,
    });
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-qa03-soa",
      roleId: "soa",
      name: "SOA A",
    });
    const soaDefault = await controller.studentEvents({} as never, stu.id);
    expect(soaDefault.items).toEqual([]);

    const soaRole = state.roles.find((r) => r.id === "soa")!;
    soaRole.permissions.push("student.view");
    const soaWithView = await controller.studentEvents({} as never, stu.id);
    // SOA has feedback.view by default -> sees own SO teacher events (ev-fb, ev-ta), never pay/visit/lock/other-SO
    expect(soaWithView.items.map((e) => e.id)).toEqual(["ev-fb", "ev-ta"]);
    soaRole.permissions = soaRole.permissions.filter((p) => p !== "feedback.view");
    const soaWithoutFeedback = await controller.studentEvents({} as never, stu.id);
    expect(soaWithoutFeedback.items.map((e) => e.id)).toEqual(["ev-ta"]);
  });

  it("QA-04: SOA 可查看本 SO 课节网络诊断，查看他家 SO 同名学员课节返回 403；渠道方返回 403", async () => {
    const stu = state.students[0]!;
    const tA = state.teachers.find((t) => t.so === "BigBrains") ?? state.teachers[0]!;
    const tB = state.teachers.find((t) => t.so !== tA.so)!;
    const lessonA = {
      ...state.lessons[0]!,
      id: "qa04-la",
      studentId: stu.id,
      teacherId: tA.id,
    };
    const lessonB = {
      ...state.lessons[0]!,
      id: "qa04-lb",
      studentId: stu.id,
      teacherId: tB.id,
    };
    state.lessons.unshift(lessonA, lessonB);

    state.accounts.push(
      {
        id: "acc-qa04-soa",
        name: "SOA A",
        phone: "13900004444",
        roleId: "soa",
        scope: "所属SO",
        so: tA.so,
        enabled: true,
      },
      {
        id: "acc-qa04-ch",
        name: "Channel",
        phone: "13900005555",
        roleId: "channel",
        scope: "指定渠道",
        channels: [stu.channel],
        enabled: true,
      },
    );

    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-qa04-soa",
      roleId: "soa",
      name: "SOA A",
    });
    const okRes = await controller.lessonNetworkReports({} as never, lessonA.id);
    expect(okRes.lessonId).toBe(lessonA.id);
    await expect(
      controller.lessonNetworkReports({} as never, lessonB.id),
    ).rejects.toThrow(ForbiddenException);

    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-qa04-ch",
      roleId: "channel",
      name: "Channel",
    });
    await expect(
      controller.lessonNetworkReports({} as never, lessonA.id),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe("QA-05: tryBuildScopedDelta 脱敏与可见性迁移安全回退", () => {
  it("渠道方/无薪资权限教务不泄露 feedback 与 action.amount，不透出 teacherSlotLocks removedIds", () => {
    const state = createSeed();
    const ops = state.accounts.find((a) => a.id === "u2")!; // no field.pay_amount
    const stu = state.students.find((s) => s.ownerAccountId === ops.id) ?? state.students[0]!;
    const t1 = state.teachers.find((t) => t.team === ops.team) ?? state.teachers[0]!;
    state.accounts.push({
      id: "acc-qa05-ch",
      name: "Channel",
      phone: "13900006666",
      roleId: "channel",
      scope: "指定渠道",
      channels: [stu.channel],
      enabled: true,
    });

    const entry: StateChangelogEntry = {
      revision: state.revision + 1,
      baseRevision: state.revision,
      payrollRevision: 1,
      scopeAffecting: false,
      settingsPatch: {},
      collections: {
        feedback: {
          prepended: [
            {
              id: "fb-qa05",
              studentId: stu.id,
              teacherId: t1.id,
              rating: "差评",
              content: "秘密差评",
              status: "处理中",
            },
          ],
          appended: [],
          updated: [],
          removedIds: [],
        },
        actions: {
          prepended: [
            {
              id: "act-qa05",
              teacherId: t1.id,
              type: "扣款",
              amount: 200,
              reason: "测试扣款",
              date: DEMO_TODAY,
            },
          ],
          appended: [],
          updated: [],
          removedIds: [],
        },
        teacherSlotLocks: {
          prepended: [],
          appended: [],
          updated: [],
          removedIds: ["lock-secret-1"],
        },
      },
    };

    const chIdentity = { accountId: "acc-qa05-ch", roleId: "channel", name: "Channel" };
    const chDelta = tryBuildScopedDelta(
      state,
      chIdentity,
      [entry],
      "zh",
      computeScopeHash(state, chIdentity, "zh"),
      1,
      state.revision,
    )!;
    expect(chDelta.collections.feedback).toBeUndefined();
    expect(chDelta.collections.actions).toBeUndefined();
    expect(chDelta.collections.teacherSlotLocks).toBeUndefined();

    const opsIdentity = { accountId: ops.id, roleId: ops.roleId, name: ops.name };
    const opsDelta = tryBuildScopedDelta(
      state,
      opsIdentity,
      [entry],
      "zh",
      computeScopeHash(state, opsIdentity, "zh"),
      1,
      state.revision,
    )!;
    const opsActions = (opsDelta.collections.actions?.prepended ?? []) as Array<{ amount: number }>;
    expect(opsActions[0]?.amount).toBe(0);
  });

  it("反馈由处理中变已完成或公告下线时，老师端 delta 安全回退全量以防丢更新或残留", () => {
    const state = createSeed();
    const t1 = state.teachers[0]!;
    state.accounts.push({
      id: "acc-qa05-t",
      name: t1.name,
      phone: "13900007777",
      roleId: "teacher",
      teacherId: t1.id,
      scope: "本人",
      enabled: true,
    });
    const teacherIdentity = {
      accountId: "acc-qa05-t",
      roleId: "teacher",
      teacherId: t1.id,
      name: t1.name,
    };

    const fbUpdateEntry: StateChangelogEntry = {
      revision: state.revision + 1,
      baseRevision: state.revision,
      payrollRevision: 1,
      scopeAffecting: false,
      settingsPatch: {},
      collections: {
        feedback: {
          prepended: [],
          appended: [],
          updated: [
            {
              id: "fb-updated",
              studentId: state.students[0]!.id,
              teacherId: t1.id,
              status: "已完成",
              rating: "好评",
            },
          ],
          removedIds: [],
        },
      },
    };
    expect(
      tryBuildScopedDelta(
        state,
        teacherIdentity,
        [fbUpdateEntry],
        "zh",
        computeScopeHash(state, teacherIdentity, "zh"),
        1,
        state.revision,
      ),
    ).toBeNull();

    const annUpdateEntry: StateChangelogEntry = {
      revision: state.revision + 1,
      baseRevision: state.revision,
      payrollRevision: 1,
      scopeAffecting: false,
      settingsPatch: {},
      collections: {
        announcements: {
          prepended: [],
          appended: [],
          updated: [{ id: "ann-1", active: false }],
          removedIds: [],
        },
      },
    };
    expect(
      tryBuildScopedDelta(
        state,
        teacherIdentity,
        [annUpdateEntry],
        "zh",
        computeScopeHash(state, teacherIdentity, "zh"),
        1,
        state.revision,
      ),
    ).toBeNull();

    // Ensure full snapshot fallback works cleanly
    const snapshot: SnapshotView = {
      state,
      revision: state.revision,
      payrollRevision: 1,
      fingerprint: "fp-qa05",
      positions: {} as SnapshotView["positions"],
      at: Date.now(),
      eventsByStudentId: new Map(),
    };
    const res = buildScopedSyncResult(snapshot, teacherIdentity, "zh", {});
    expect(res.kind).toBe("full");
  });
});
