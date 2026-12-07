// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { businessRequest } from "@crazytalk/shared/react";
import { createSeed } from "../../../../packages/shared/src/seed";
import ClassInSyncManagement from "./ClassInSyncManagement";

vi.mock("@crazytalk/shared/react", () => ({
  businessMode: () => true,
  businessRequest: vi.fn(),
  useDemo: () => ({
    data: createSeed(),
    can: () => true,
    accountId: "acc-1",
  }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("G11: ClassInSyncManagement 未匹配回调告警与状态展示", () => {
  it("存在未关联回调时展示告警横幅，并在列表区分待关联与未匹配已超时", async () => {
    vi.mocked(businessRequest).mockResolvedValue({
      page: 1,
      pageSize: 25,
      totalJobs: 0,
      totalNotices: 2,
      unmatchedNoticeCount: 2,
      jobs: [],
      notices: [
        {
          id: "n-1",
          command: "Attendance",
          error: "待关联外部课节",
          receivedAt: "2026-12-08T10:00:00Z",
          processedAt: null,
          courseId: "c1",
          classId: "cls1",
        },
        {
          id: "n-2",
          command: "End",
          error: "待关联外部课节（超过 24 小时未匹配，已停止重试）",
          receivedAt: "2026-12-06T10:00:00Z",
          processedAt: "2026-12-07T10:00:00Z",
          courseId: "c2",
          classId: "cls2",
        },
      ],
    });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={["/settings?tab=classin"]}>
          <ClassInSyncManagement connected />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("存在 2 条未关联到本系统课节/班级的 ClassIn 回调");
    expect(screen.getByText("待关联")).toBeTruthy();
    expect(screen.getByText("未匹配已超时")).toBeTruthy();
  });
});
