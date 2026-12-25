import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { createSeed } from "../../../packages/shared/src/seed";
import { transition } from "../../../packages/shared/src/domain";
import type { DemoState } from "../../../packages/shared/src/model";
import { BusinessController } from "./controllers";
import { computeScopeHash, tryBuildScopedDelta } from "./state-response";
import type { StateChangelogEntry } from "./store";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  readAuthoritativeSnapshot: vi.fn(),
  getSnapshotEventsByStudent: vi.fn(),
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

vi.mock("./store", async () => {
  const actual = await vi.importActual<typeof import("./store")>("./store");
  return {
    ...actual,
    getSnapshotEventsByStudent: mocks.getSnapshotEventsByStudent,
    readAuthoritativeSnapshot: mocks.readAuthoritativeSnapshot,
  };
});

describe("回访汇总 delta 同步与 POST /students/visits/export", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    state.packageBalanceVersion = 2;
    mocks.readAuthoritativeSnapshot.mockResolvedValue({ state });
    mocks.getSnapshotEventsByStudent.mockImplementation(
      (_snapshot: unknown, sid: string) =>
        state.events.filter((e) => e.studentId === sid),
    );
  });

  it("service.add 后 tryBuildScopedDelta 同步推送更新后的 student.visitSummary", () => {
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    const identity = {
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    };
    const next = transition(state, {
      type: "service.add",
      studentId: state.students[1].id,
      month: "2026-10",
      tags: ["首周"],
      stars: 4,
      content: "首周沟通满意",
      operator: "Rita",
    }).data;
    next.revision = state.revision + 1;
    // 确保目标学员引用已变更，从而触发 store.ts L706 的增量持久化与 delta 推送
    expect(next.students[1]).not.toBe(state.students[1]);

    const entry: StateChangelogEntry = {
      revision: next.revision,
      baseRevision: state.revision,
      payrollRevision: 0,
      scopeAffecting: false,
      settingsPatch: {},
      collections: {
        students: {
          prepended: [],
          appended: [],
          updated: [next.students[1]],
          removedIds: [],
        },
        events: {
          prepended: [next.events[0]],
          appended: [],
          updated: [],
          removedIds: [],
        },
      },
    };

    const delta = tryBuildScopedDelta(
      next,
      identity,
      [entry!],
      "zh",
      computeScopeHash(next, identity, "zh"),
      0,
      state.revision,
    );
    expect(delta).toBeTruthy();
    const updatedStudents = delta!.collections.students?.updated as DemoState["students"];
    expect(updatedStudents).toHaveLength(1);
    expect(updatedStudents[0].visitSummary?.["month:2026-10"]).toMatchObject({
      stars: 4,
      tags: ["首周"],
    });
  });

  it("拒绝老师和无导出权限账号请求回访明细导出", async () => {
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-teacher-1",
      roleId: "teacher",
      teacherId: state.teachers[0].id,
      name: state.teachers[0].name,
    });
    await expect(
      controller.exportStudentVisits({} as never, { studentIds: [state.students[0].id] }),
    ).rejects.toThrow(ForbiddenException);

    state.roles.push({
      id: "no-export",
      name: "无导出",
      description: "",
      scope: "全部",
      permissions: ["student.view"],
    });
    state.accounts.push({
      id: "acc-no-export",
      name: "无导出账号",
      phone: "",
      roleId: "no-export",
      scope: "全部",
      enabled: true,
    });
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-no-export",
      roleId: "no-export",
      name: "无导出账号",
    });
    await expect(
      controller.exportStudentVisits({} as never, { studentIds: [state.students[0].id] }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("按权限过滤越权 studentIds 并返回不含 base64 截图的轻量回访明细", async () => {
    const s1 = state.students[0];
    const s2 = state.students[1];
    s1.owner = "Wendy";
    s1.ownerAccountId = "acc-wendy";
    s2.owner = "Other";
    s2.ownerAccountId = "acc-other";
    state.roles.push({
      id: "group-ops",
      name: "组内教务",
      description: "",
      scope: "本组",
      permissions: ["student.view", "student.export"],
    });
    state.accounts.push({
      id: "acc-wendy",
      name: "Wendy",
      phone: "",
      roleId: "group-ops",
      scope: "本组",
      team: "A队",
      group: "1组",
      enabled: true,
    });
    state.events.unshift({
      id: "ev-shot",
      studentId: s1.id,
      teacherId: "",
      date: "2026-10-30",
      type: "回访",
      content: "月度跟进 · 5 星 · 很满意",
      operator: "Wendy",
      visit: {
        stage: "月度回访",
        month: "2026-09",
        tags: ["首月", "续费跟进"],
        stars: 5,
        classStatusStars: 4,
        text: "很满意",
        evidence: "data:image/png;base64,AAA",
        screenshots: [
          { id: "shot1", name: "a.png", dataUrl: "data:image/png;base64,AAA" },
          { id: "shot2", name: "b.png", dataUrl: "data:image/png;base64,BBB" },
        ],
      },
    });
    state.events.unshift({
      id: "ev-other",
      studentId: s2.id,
      teacherId: "",
      date: "2026-10-30",
      type: "回访",
      content: "首三节 · 3 星 · 其他组数据",
      operator: "Other",
      visit: { stage: "首三节", stars: 3, text: "其他组数据", evidence: "" },
    });

    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-wendy",
      roleId: "group-ops",
      name: "Wendy",
    });

    const result = await controller.exportStudentVisits({} as never, {
      studentIds: [s1.id, s2.id, s1.id],
    });
    expect(result.items.every((item) => item.studentId === s1.id)).toBe(true);
    const shotItem = result.items.find((item) => item.id === "ev-shot")!;
    expect(shotItem).toEqual({
      id: "ev-shot",
      studentId: s1.id,
      date: "2026-10-30",
      recordedAt: "",
      stage: "月度回访",
      month: "2026-09",
      tags: ["首月", "续费跟进"],
      stars: 5,
      classStatusStars: 4,
      content: "很满意",
      operator: "Wendy",
      screenshotCount: 2,
    });
    expect("screenshots" in shotItem).toBe(false);
    expect("evidence" in shotItem).toBe(false);
  });

  it("非法入参抛出 BadRequestException", async () => {
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });
    await expect(
      controller.exportStudentVisits({} as never, { studentIds: [""] }),
    ).rejects.toThrow(BadRequestException);
  });
});
