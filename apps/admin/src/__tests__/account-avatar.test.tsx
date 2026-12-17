// @vitest-environment jsdom
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transferableAbortController } from "node:util";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { DEFAULT_ACCOUNT_AVATARS } from "../../../../packages/shared/src/model";
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";

function mount(path = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter([{ path: "*", element: <App /> }], {
              initialEntries: [path],
            })}
          />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("管理后台账号默认头像修改", () => {
  it("右上角账号菜单支持从 4 个默认头像中修改并同步更新顶栏与看板头像（不提供上传）", async () => {
    const view = mount("/");
    await screen.findByRole("heading", { name: /好，Rita/ });
    const userBtn = await screen.findByRole("button", { name: /Rita/ });
    await testAct(async () => {
      fireEvent.click(userBtn);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "修改头像" }));
    });

    const dialog = await screen.findByRole("dialog", { name: "修改头像" });
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    expect(within(dialog).queryByText(/上传/)).toBeNull();

    const targetAvatar = DEFAULT_ACCOUNT_AVATARS[3];
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "默认头像 4" }));
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "保存头像" }));
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "修改头像" })).toBeNull();
    });

    expect(demoRepository.read().accounts.find((a) => a.id === "u2")?.avatar).toBe(
      targetAvatar,
    );
    expect(userBtn.querySelector("img")?.getAttribute("src")).toBe(targetAvatar);
    expect(
      view.container.querySelector(".dashboard-welcome .avatar img")?.getAttribute("src"),
    ).toBe(targetAvatar);
  });

  it("系统设置团队账号列表显示头像且新建/编辑弹窗支持 4 选 1 默认头像", async () => {
    mount("/settings?tab=accounts");
    const table = await screen.findByRole("table");
    const ritaRow = within(table).getByText("Rita").closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(ritaRow).getByRole("button", { name: "编辑" }));
    });

    const dialog = await screen.findByRole("dialog", { name: "编辑团队账号" });
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "默认头像 2" }));
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "保存账号" }));
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "编辑团队账号" })).toBeNull();
    });

    expect(demoRepository.read().accounts.find((a) => a.id === "u2")?.avatar).toBe(
      DEFAULT_ACCOUNT_AVATARS[1],
    );
    const updatedRow = within(screen.getByRole("table")).getByText("Rita").closest("tr")!;
    expect(updatedRow.querySelector(".avatar img")?.getAttribute("src")).toBe(
      DEFAULT_ACCOUNT_AVATARS[1],
    );
  });
});
