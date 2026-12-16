import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { createSeed } from "../../../packages/shared/src/seed";
import type { DemoState } from "../../../packages/shared/src/model";
import { BusinessController } from "./controllers";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  runBusinessTransaction: vi.fn(),
  readState: vi.fn(),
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

vi.mock("./store", () => ({
  database: {},
  getSnapshotEventsByStudent: vi.fn(() => []),
  readAuthoritativeSnapshot: vi.fn(),
  readState: mocks.readState,
  readStateReadOnly: vi.fn(),
  writeState: vi.fn(),
  lockBusiness: vi.fn(),
  runBusinessTransaction: mocks.runBusinessTransaction,
}));

describe("POST /commands access vs validation status mapping (D-07)", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    mocks.readState.mockResolvedValue(state);
    mocks.runBusinessTransaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          appliedCommand: {
            findUnique: vi.fn().mockResolvedValue(null),
          },
        }),
    );
  });

  it("角色无权限执行命令时映射为 ForbiddenException (403) 并保留提示文案", async () => {
    const ops = state.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: ops.id,
      roleId: ops.roleId,
      name: ops.name,
    });

    const rejected = await controller
      .command({} as never, {
        requestId: randomUUID(),
        command: { type: "rules.save", rules: state.rules },
      })
      .catch((err) => err);

    expect(rejected).toBeInstanceOf(ForbiddenException);
    expect((rejected as Error).message).toBe("你没有执行这个操作的权限");
  });

  it("普通业务规则错误（如通过命令接口提交问卷）仍映射为 BadRequestException (400)", async () => {
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
      name: admin.name,
    });

    const rejected = await controller
      .command({} as never, {
        requestId: randomUUID(),
        command: {
          type: "survey.submit",
          token: "tok-1",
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
        },
      })
      .catch((err) => err);

    expect(rejected).toBeInstanceOf(BadRequestException);
    expect((rejected as Error).message).toBe("请通过专属问卷链接提交");
  });
});
