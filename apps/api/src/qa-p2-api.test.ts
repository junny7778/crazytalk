import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../../../packages/shared/src/seed";
import type { DemoState } from "../../../packages/shared/src/model";
import type { SnapshotView } from "./store";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  readStateReadOnly: vi.fn(),
}));

vi.mock("./auth", () => ({
  LEGACY_SESSION_COOKIE: "ct_session",
  optionalIdentity: vi.fn(),
  requireIdentity: mocks.requireIdentity,
  assertOrigin: vi.fn(),
  passwordHash: vi.fn(),
  passwordMatches: vi.fn(),
  sessionCookieName: vi.fn(() => "ct_admin_session"),
  tokenHash: vi.fn(),
  sessionToken: vi.fn(),
  sessionTokenWithCookie: vi.fn(),
}));

vi.mock("./store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./store")>();
  return {
    ...actual,
    database: {},
    readStateReadOnly: mocks.readStateReadOnly,
  };
});

import { BusinessController } from "./controllers";
import {
  buildScopedSyncResult,
  clearFullStateCache,
  computeScopeHash,
  getOrBuildScopedFullCache,
} from "./state-response";

describe("QA-27: 操作日志日期筛选兼容历史完整 ISO（北京时间 00:00-23:59 不漏当天）", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });
    mocks.readStateReadOnly.mockResolvedValue(state);
  });

  it("to=2026-11-02 能查出 date 为 2026-11-02T03:00:00.000Z 与北京时间零点后 UTC 跨日 ISO 事件", async () => {
    state.events = [
      {
        id: "ev-iso-day",
        studentId: state.students[0]!.id,
        teacherId: state.teachers[0]!.id,
        date: "2026-11-02T03:00:00.000Z", // 北京时间 2026-11-02 11:00
        type: "网络报告待核实",
        content: "网络异常",
        operator: "ClassIn 回调",
      },
      {
        id: "ev-iso-bj-midnight",
        studentId: state.students[0]!.id,
        teacherId: state.teachers[0]!.id,
        date: "2026-11-01T17:30:00.000Z", // 北京时间 2026-11-02 01:30
        type: "ClassIn 课程变更",
        content: "外部变更",
        operator: "ClassIn 同步",
      },
    ];
    const res = await controller.auditLogs(
      {} as never,
      "1",
      "50",
      undefined,
      undefined,
      undefined,
      undefined,
      "2026-11-02",
      "2026-11-02",
    );
    expect(res.items.map((e) => e.id).sort()).toEqual([
      "ev-iso-bj-midnight",
      "ev-iso-day",
    ]);
  });
});

describe("QA-32: fullStateCache TTL 与跨北京时间午夜失效", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearFullStateCache();
  });

  it("跨北京午夜 scopeHash 变化打破 204 Not Modified，且 30 秒 TTL 到期后重建 fullStateCache", () => {
    clearFullStateCache();
    const state = createSeed();
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    const identity = {
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    };
    state.announcements = [
      {
        id: "ann-expire-midnight",
        title: "午夜过期公告",
        body: "仅 10/31 可见",
        pinned: false,
        active: true,
        publishedAt: "2026-10-31T10:00:00+08:00",
        createdBy: admin.name,
        expiresAt: "2026-10-31",
      },
    ];
    const snapshot: SnapshotView = {
      state,
      revision: 42,
      payrollRevision: 7,
      fingerprint: "qa32-fp",
      positions: {} as SnapshotView["positions"],
      at: Date.parse("2026-10-31T23:59:45+08:00"),
    };

    const tBeforeMidnight = Date.parse("2026-10-31T23:59:45+08:00");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(tBeforeMidnight);
    const hashDay1 = computeScopeHash(state, identity, "zh");
    const entry1 = getOrBuildScopedFullCache(snapshot, identity, "zh", hashDay1);
    expect(entry1.expiresAt).toBe(Date.parse("2026-11-01T00:00:00+08:00"));
    expect(entry1.rawJson).toContain("ann-expire-midnight");

    // 同一天 10 秒内命中缓存
    nowSpy.mockReturnValue(tBeforeMidnight + 10_000);
    const entry1Hit = getOrBuildScopedFullCache(snapshot, identity, "zh", hashDay1);
    expect(entry1Hit).toBe(entry1);

    // 跨过北京午夜 00:00:01：scopeHash 必须变化，且不能返回 not-modified
    const tAfterMidnight = Date.parse("2026-11-01T00:00:01+08:00");
    nowSpy.mockReturnValue(tAfterMidnight);
    const hashDay2 = computeScopeHash(state, identity, "zh");
    expect(hashDay2).not.toBe(hashDay1);
    const syncAfterMidnight = buildScopedSyncResult(snapshot, identity, "zh", {
      sinceRevision: snapshot.revision,
      scopeHash: hashDay1,
    });
    expect(syncAfterMidnight.kind).toBe("full");

    // 同一天内超过 30 秒 TTL 后应重新构建缓存（保证 adminTodos 等时间推导字段更新）
    const tDay2Midday = Date.parse("2026-11-01T12:00:00+08:00");
    nowSpy.mockReturnValue(tDay2Midday);
    const entry2 = getOrBuildScopedFullCache(snapshot, identity, "zh", hashDay2);
    nowSpy.mockReturnValue(tDay2Midday + 31_000);
    const entry2Refreshed = getOrBuildScopedFullCache(snapshot, identity, "zh", hashDay2);
    expect(entry2Refreshed).not.toBe(entry2);
  });
});
