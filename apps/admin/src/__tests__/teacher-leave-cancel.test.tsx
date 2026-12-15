import { act as testAct } from "@testing-library/react";
// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import {
  DEMO_STORAGE_KEY,
  demoRepository,
} from "../../../../packages/shared/src/repository";
import App from "../App";

function mount(path = "/teachers/t1?tab=availability") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], {
    initialEntries: [path],
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  vi.spyOn(Date, "now").mockReturnValue(
    Date.parse("2026-12-15T16:21:00+08:00"),
  );
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  vi.unstubAllGlobals();
});

describe("管理后台老师详情「取消请假」交互", () => {
  it("仅对未结束的已通过/已登记请假显示「取消请假」，分钟仅可选 00/30，支持进行中半点提前结束与未开始全量取消", async () => {
    const state = demoRepository.read();
    state.leaves = [
      {
        id: "lv-expired",
        teacherId: "t1",
        mode: "time_range",
        start: "2026-12-10T10:00",
        end: "2026-12-14T20:00",
        reason: "已结束的请假",
        status: "已通过",
      },
      {
        id: "lv-ongoing",
        teacherId: "t1",
        mode: "time_range",
        start: "2026-12-15T10:00",
        end: "2026-12-16T20:00",
        reason: "进行中请假",
        status: "已登记",
        source: "tm",
      },
      {
        id: "lv-future",
        teacherId: "t1",
        mode: "time_range",
        start: "2026-12-20T09:00:00",
        end: "2026-12-20T18:00:00",
        reason: "未来整天请假",
        status: "已通过",
        source: "teacher",
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount("/teachers/t1?tab=availability");
    expect(await screen.findByText("进行中请假")).toBeTruthy();
    expect(screen.getByText("已结束的请假")).toBeTruthy();
    expect(screen.getByText("未来整天请假")).toBeTruthy();
    expect(screen.getByText("2026-12-20 09:00 至 2026-12-20 18:00")).toBeTruthy();
    expect(screen.queryByText("2026-12-20T09:00:00")).toBeNull();

    // 已结束请假不展示「取消请假」按钮；仅进行中和未来两条展示
    const cancelButtons = screen.getAllByRole("button", { name: "取消请假" });
    expect(cancelButtons).toHaveLength(2);

    // 1. 打开未来请假的取消弹窗 -> 默认全量取消，必须填原因才可提交，分钟仅 00/30
    const futureCard = screen.getByText("未来整天请假").closest(".inset")!;
    await testAct(async () => {
      fireEvent.click(
        within(futureCard as HTMLElement).getByRole("button", { name: "取消请假" }),
      );
    });
    const modal = await screen.findByRole("dialog", { name: /取消请假/ });
    const confirmBtn = within(modal).getByRole("button", {
      name: "确认取消请假",
    });
    expect(confirmBtn).toHaveProperty("disabled", true);
    expect(within(modal).getByText(/将全部取消本次请假/)).toBeTruthy();

    // 验证时刻选择器仅支持 00 / 30 分钟
    await testAct(async () => {
      fireEvent.click(
        within(modal).getByRole("button", { name: "取消时刻 选择时间" }),
      );
    });
    const timePopup = screen.getByRole("dialog", { name: "取消时刻" });
    expect(
      within(timePopup)
        .getAllByRole("button", { name: /分$/ })
        .map((b) => b.textContent),
    ).toEqual(["00", "30"]);
    await testAct(async () => {
      fireEvent.click(within(timePopup).getByRole("button", { name: "00 分" }));
    });

    await testAct(async () => {
      fireEvent.change(within(modal).getByRole("textbox", { name: "取消原因" }), {
        target: { value: "老师通知已调班可正常授课" },
      });
    });
    expect(confirmBtn).toHaveProperty("disabled", false);
    await testAct(async () => {
      fireEvent.click(confirmBtn);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const updatedFuture = demoRepository
      .read()
      .leaves.find((l) => l.id === "lv-future")!;
    expect(updatedFuture.status).toBe("已取消");
    expect(updatedFuture.cancelReason).toBe("老师通知已调班可正常授课");
    expect(screen.getByText("已取消")).toBeTruthy();

    // 2. 打开进行中请假（当前 16:21 -> 默认 16:30）-> 提前结束
    const ongoingCard = screen.getByText("进行中请假").closest(".inset")!;
    await testAct(async () => {
      fireEvent.click(
        within(ongoingCard as HTMLElement).getByRole("button", {
          name: "取消请假",
        }),
      );
    });
    const modal2 = await screen.findByRole("dialog", { name: /取消请假/ });
    expect(
      (within(modal2).getByLabelText("取消时刻") as HTMLInputElement).value,
    ).toBe("16:30");
    expect(
      within(modal2).queryByText(/精确到分钟|最早仅支持/),
    ).toBeNull();
    expect(
      within(modal2).queryByText(/不会自动恢复此前已取消/),
    ).toBeNull();
    expect(within(modal2).getByText(/将提前结束本次请假/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.change(
        within(modal2).getByRole("textbox", { name: "取消原因" }),
        { target: { value: "下午已提前康复复课" } },
      );
    });
    await testAct(async () => {
      fireEvent.click(
        within(modal2).getByRole("button", { name: "确认取消请假" }),
      );
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const updatedOngoing = demoRepository
      .read()
      .leaves.find((l) => l.id === "lv-ongoing")!;
    expect(updatedOngoing.status).toBe("已登记");
    expect(updatedOngoing.end).toBe("2026-12-15T16:30");
    expect(updatedOngoing.originalEnd).toBe("2026-12-16T20:00");
    expect(screen.getByText("已提前结束")).toBeTruthy();
    expect(screen.getByText(/（原至 2026-12-16 20:00）/)).toBeTruthy();
  });

  it("非 TM / 无 teacher.leave 权限的 CS 账号不展示「取消请假」按钮", async () => {
    const state = demoRepository.read();
    state.leaves = [
      {
        id: "lv-cs-check",
        teacherId: "t2", // A队老师，Rita 可见
        mode: "time_range",
        start: "2026-12-20T09:00",
        end: "2026-12-20T18:00",
        reason: "CS只读校验",
        status: "已通过",
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount("/teachers/t2?tab=availability");
    const userBtn = await screen.findByRole("button", { name: /Rita|管理员/ });
    await testAct(async () => {
      fireEvent.click(userBtn);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Rita · 本队/ }));
    });
    await screen.findByText("CS只读校验");
    expect(screen.queryByRole("button", { name: "取消请假" })).toBeNull();
  });
});
