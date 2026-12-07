// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";

const routers: ReturnType<typeof createMemoryRouter>[] = [];

function mount(path = "/teachers/t1") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], {
    initialEntries: [path],
  });
  routers.push(router);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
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
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  localStorage.clear();
  demoRepository.reset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  cleanup();
  routers.splice(0).forEach((router) => router.dispose());
  vi.unstubAllGlobals();
});

describe("老师详情页 — 老师端登录账号管理", () => {
  it("支持开通账号（随机密码 + 凭证复制）、重置密码、停用与重新启用，且不允许修改登录账号", async () => {
    mount("/teachers/t1");

    const heading = await screen.findByRole("heading", { name: "老师端登录账号" });
    const panel = heading.closest("section")!;
    expect(within(panel).getByText("未开通")).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "开通账号" }));
    });

    const createDialog = await screen.findByRole("dialog", { name: "开通老师端登录账号" });
    expect(within(createDialog).queryByText(/开通后登录账号不可修改/)).toBeNull();
    expect(within(createDialog).queryByText(/快捷填入/)).toBeNull();
    expect(within(createDialog).queryByRole("button", { name: /使用联系手机|使用老师编号/ })).toBeNull();
    expect(within(createDialog).queryByText(/演示模式下密码仅保存在当前浏览器会话中/)).toBeNull();
    expect(within(createDialog).queryByText("设置初始密码")).toBeNull();
    await testAct(async () => {
      fireEvent.change(within(createDialog).getByLabelText(/登录账号/), {
        target: { value: "carol.portal" },
      });
      fireEvent.click(within(createDialog).getByRole("button", { name: "随机生成密码" }));
    });

    await testAct(async () => {
      fireEvent.click(within(createDialog).getByRole("button", { name: "确认开通" }));
    });

    const receiptDialog = await screen.findByRole("dialog", { name: "老师端登录账号已开通" });
    expect(within(receiptDialog).getByText("carol.portal")).toBeTruthy();
    const copyCredBtn = within(receiptDialog).getByRole("button", { name: "复制账号密码" });
    expect(copyCredBtn.className).toContain("btn-ghost");
    await testAct(async () => {
      fireEvent.click(copyCredBtn);
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("carol.portal"),
    );
    await testAct(async () => {
      fireEvent.click(within(receiptDialog).getByRole("button", { name: "完成" }));
    });

    // After provisioning: status is 已启用, login displayed, NO edit-login button exists
    expect(within(panel).getByText("已启用")).toBeTruthy();
    expect(within(panel).getByText("carol.portal")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: /修改.*账号/ })).toBeNull();
    const disableBtn = within(panel).getByRole("button", { name: "停用账号" });
    const resetBtn = within(panel).getByRole("button", { name: "重置密码" });
    expect(disableBtn.className).toContain("btn-ghost");
    expect(disableBtn.className).toContain("teacher-offboard-action");
    expect(resetBtn.className).toContain("btn-primary");
    expect(
      Boolean(disableBtn.compareDocumentPosition(resetBtn) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Reset password flow
    await testAct(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "重置密码" }));
    });
    const resetDialog = await screen.findByRole("dialog", { name: /重置 .* 的登录密码/ });
    await testAct(async () => {
      fireEvent.click(within(resetDialog).getByRole("button", { name: "随机生成密码" }));
    });
    await testAct(async () => {
      fireEvent.click(within(resetDialog).getByRole("button", { name: "确认重置" }));
    });
    const resetDone = await screen.findByRole("dialog", { name: "老师端登录密码已重置" });
    await testAct(async () => {
      fireEvent.click(within(resetDone).getByRole("button", { name: "完成" }));
    });

    // Disable flow
    await testAct(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "停用账号" }));
    });
    const disableDialog = await screen.findByRole("dialog", { name: "停用老师端登录账号" });
    await testAct(async () => {
      fireEvent.click(within(disableDialog).getByRole("button", { name: "确认停用" }));
    });
    expect(within(panel).getByText("已停用")).toBeTruthy();
    expect(
      demoRepository.read().accounts.find((a) => a.teacherId === "t1")?.enabled,
    ).toBe(false);

    // Re-enable flow
    await testAct(async () => {
      fireEvent.click(within(panel).getByRole("button", { name: "重新启用" }));
    });
    const enableDialog = await screen.findByRole("dialog", { name: "重新启用老师端登录账号" });
    await testAct(async () => {
      fireEvent.click(within(enableDialog).getByRole("button", { name: "确认启用" }));
    });
    expect(within(panel).getByText("已启用")).toBeTruthy();
  });

  it("办理离职后联动停用账号且隐藏管理按钮", async () => {
    const state = demoRepository.read();
    for (const l of state.lessons) {
      if (l.teacherId === "t1" && l.status === "未开始") {
        l.date = "2099-01-02";
      }
    }
    demoRepository.execute({
      type: "teacher.account.create",
      teacherId: "t1",
      login: "carol.offboard",
    });
    mount("/teachers/t1");

    const heading = await screen.findByRole("heading", { name: "老师端登录账号" });
    const panel = heading.closest("section")!;
    expect(within(panel).getByText("已启用")).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "离职" }));
    });
    const offboardDialog = await screen.findByRole("dialog", { name: /办理 .* 离职/ });
    expect(
      within(offboardDialog).getByText(/到期后正式离职并停用老师端账号/),
    ).toBeTruthy();
    await testAct(async () => {
      fireEvent.change(within(offboardDialog).getByLabelText(/离职原因/), {
        target: { value: "个人原因" },
      });
    });
    await testAct(async () => {
      fireEvent.click(within(offboardDialog).getByRole("button", { name: "确认离职" }));
    });

    // Teacher has unstarted lessons -> enters 待离职, account remains enabled until notices complete
    expect(within(panel).getByText("已启用")).toBeTruthy();
    expect(within(panel).getByText(/正式离职生效后将自动停用账号/)).toBeTruthy();

    // Check off all student notices on the Students tab -> transitions to 已离职 and disables account
    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "学员" }));
    });
    const notices =
      demoRepository.read().teachers.find((t) => t.id === "t1")?.offboarding?.studentNotices ?? [];
    for (const notice of notices) {
      await testAct(async () => {
        fireEvent.click(screen.getByRole("checkbox", { name: `老师离职通知 ${notice.studentName}` }));
      });
    }

    expect(within(panel).getByText("已停用")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "重新启用" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "重置密码" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "开通账号" })).toBeNull();
  });

  it("老师列表可选列支持展示「老师端账号」状态，且设置页面隐藏老师账号与老师角色", async () => {
    demoRepository.execute({
      type: "teacher.account.create",
      teacherId: "t1",
      login: "carol.list",
    });
    mount("/teachers");

    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "显示列" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "老师端账号" }));
    });
    expect(screen.getByRole("columnheader", { name: "老师端账号" })).toBeTruthy();

    // Navigate to settings -> accounts & roles: teacher account & teacher role are isolated
    cleanup();
    routers.splice(0).forEach((router) => router.dispose());
    mount("/settings?tab=accounts");
    await screen.findByRole("heading", { name: "团队账号" });
    expect(screen.queryByText(/carol\.list/)).toBeNull();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "角色与权限" }));
    });
    await screen.findByRole("heading", { name: "角色与权限" });
    expect(screen.queryByRole("button", { name: /^老师(?!管理)/ })).toBeNull();
    expect(screen.queryByText("本人教学业务")).toBeNull();
  });
});
