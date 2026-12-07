import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNMATCHED_WEBHOOK_MAX_AGE_MS, processMappedClassInEvents } from "./webhook-replay";

const mocks = vi.hoisted(() => ({
  count: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  applyClassInEvent: vi.fn(),
}));

vi.mock("../store", () => ({
  database: {
    classInWebhook: {
      count: mocks.count,
    },
  },
  lockBusiness: vi.fn(),
  runBusinessTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      classInWebhook: {
        findMany: mocks.findMany,
        update: mocks.update,
      },
    }),
}));

vi.mock("./webhook-events", () => ({
  applyClassInEvent: mocks.applyClassInEvent,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("G11: 未匹配 ClassIn 回调超时终止重放", () => {
  it("24 小时内未匹配回调保持 pending，超过 24 小时标记超时并停止重试，已匹配回调正常完结", async () => {
    const nowMs = Date.parse("2026-12-08T12:00:00Z");
    const rows = [
      {
        id: "wh-recent",
        receivedAt: new Date(nowMs - 2 * 60 * 60 * 1000),
        payload: { Cmd: "Attendance", ClassID: "recent" },
      },
      {
        id: "wh-stale",
        receivedAt: new Date(nowMs - UNMATCHED_WEBHOOK_MAX_AGE_MS - 60_000),
        payload: { Cmd: "Attendance", ClassID: "stale" },
      },
      {
        id: "wh-matched",
        receivedAt: new Date(nowMs - 10 * 60 * 1000),
        payload: { Cmd: "Attendance", ClassID: "matched" },
      },
    ];

    mocks.count.mockResolvedValue(3);
    mocks.findMany.mockResolvedValue(rows);
    mocks.applyClassInEvent
      .mockResolvedValueOnce("待关联外部课节")
      .mockResolvedValueOnce("待关联外部课节")
      .mockResolvedValueOnce(null);

    await processMappedClassInEvents(nowMs);

    expect(mocks.update).toHaveBeenCalledTimes(3);
    expect(mocks.update).toHaveBeenNthCalledWith(1, {
      where: { id: "wh-recent" },
      data: { error: "待关联外部课节", processedAt: null },
    });
    expect(mocks.update).toHaveBeenNthCalledWith(2, {
      where: { id: "wh-stale" },
      data: {
        error: "待关联外部课节（超过 24 小时未匹配，已停止重试）",
        processedAt: new Date(nowMs),
      },
    });
    expect(mocks.update).toHaveBeenNthCalledWith(3, {
      where: { id: "wh-matched" },
      data: { error: null, processedAt: new Date(nowMs) },
    });
  });
});
