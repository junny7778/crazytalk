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
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";

function mount(path = "/") {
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

async function openSelect(combobox: HTMLElement) {
  await testAct(async () => {
    fireEvent.click(combobox);
  });
}

async function selectOption(option: HTMLElement) {
  await testAct(async () => {
    fireEvent.click(option);
  });
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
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
  cleanup();
  vi.unstubAllGlobals();
});

describe("渠道方与 SOA 角色前端权限与隔离", () => {
  it("设置页支持新建渠道方（多选渠道）与 SOA（选择 SO），并在账号表格展示对应范围", async () => {
    mount("/settings?tab=accounts");
    const newAccountBtn = await screen.findByRole("button", {
      name: "新建账号",
    });
    await testAct(async () => {
      fireEvent.click(newAccountBtn);
    });
    const channelModal = within(
      screen.getByRole("dialog", { name: "新建团队账号" }),
    );
    await testAct(async () => {
      fireEvent.change(channelModal.getByLabelText(/^姓名/), {
        target: { value: "渠道专员甲" },
      });
      fireEvent.change(channelModal.getByLabelText(/^登录账号/), {
        target: { value: "channel.alpha" },
      });
      fireEvent.change(channelModal.getByLabelText(/^初始密码/), {
        target: { value: "Channel123!" },
      });
      fireEvent.change(channelModal.getByLabelText(/^确认密码/), {
        target: { value: "Channel123!" },
      });
    });

    await openSelect(channelModal.getByRole("combobox", { name: "角色" }));
    await selectOption(screen.getByRole("option", { name: "渠道方" }));
    expect(channelModal.getByText(/所属渠道（可多选）/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(channelModal.getByRole("checkbox", { name: "许老师" }));
      fireEvent.click(channelModal.getByRole("checkbox", { name: "艺动" }));
    });
    await testAct(async () => {
      fireEvent.click(
        channelModal.getByRole("button", { name: "保存账号" }),
      );
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const savedChannel = demoRepository
      .read()
      .accounts.find((a) => a.name === "渠道专员甲")!;
    expect(savedChannel.roleId).toBe("channel");
    expect(savedChannel.scope).toBe("本渠道");
    expect(savedChannel.channels).toEqual(["许老师", "艺动"]);
    expect(screen.getByText("本渠道（许老师、艺动）")).toBeTruthy();

    // 新建 SOA 账号
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "新建账号" }));
    });
    const soaModal = within(
      screen.getByRole("dialog", { name: "新建团队账号" }),
    );
    await testAct(async () => {
      fireEvent.change(soaModal.getByLabelText(/^姓名/), {
        target: { value: "BigBrains专员" },
      });
      fireEvent.change(soaModal.getByLabelText(/^登录账号/), {
        target: { value: "soa.bb" },
      });
      fireEvent.change(soaModal.getByLabelText(/^初始密码/), {
        target: { value: "SoaPass123!" },
      });
      fireEvent.change(soaModal.getByLabelText(/^确认密码/), {
        target: { value: "SoaPass123!" },
      });
    });
    await openSelect(soaModal.getByRole("combobox", { name: "角色" }));
    await selectOption(screen.getByRole("option", { name: "SOA" }));
    await openSelect(soaModal.getByRole("combobox", { name: "所属 SO" }));
    await selectOption(screen.getByRole("option", { name: "BigBrains" }));
    await testAct(async () => {
      fireEvent.click(soaModal.getByRole("button", { name: "保存账号" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const savedSoa = demoRepository
      .read()
      .accounts.find((a) => a.name === "BigBrains专员")!;
    expect(savedSoa.roleId).toBe("soa");
    expect(savedSoa.scope).toBe("本SO");
    expect(savedSoa.so).toBe("BigBrains");
    expect(screen.getByText("本SO（BigBrains）")).toBeTruthy();
  });

  it("角色权限页勾选/取消「查看按老师排课」不会误删「查看排班」及排课子权限", async () => {
    mount("/settings?tab=roles&role=ops");
    const editPermBtn = await screen.findByRole("button", { name: "编辑权限" });
    await testAct(async () => {
      fireEvent.click(editPermBtn);
    });
    const fullView = screen.getByRole("checkbox", { name: "查看排班" });
    const teacherView = screen.getByRole("checkbox", {
      name: "查看按老师排课",
    });
    const createPerm = screen.getByRole("checkbox", { name: "排课" });
    expect(fullView).toHaveProperty("checked", true);
    expect(teacherView).toHaveProperty("checked", false);

    // 勾选再取消 查看按老师排课，不应连带清空 查看排班 / 排课
    await testAct(async () => {
      fireEvent.click(teacherView);
    });
    expect(teacherView).toHaveProperty("checked", true);
    await testAct(async () => {
      fireEvent.click(teacherView);
    });
    expect(teacherView).toHaveProperty("checked", false);
    expect(fullView).toHaveProperty("checked", true);
    expect(createPerm).toHaveProperty("checked", true);
  });

  it("SOA 账号隐藏待办与小铃铛，进入排课管理仅显示按老师排课且为本 SO 老师（纯只读），薪资页双视图可见", async () => {
    demoRepository.execute({
      type: "account.save",
      account: {
        id: "u-soa-ui",
        name: "BigBrains行政",
        phone: "13988887777",
        roleId: "soa",
        so: "BigBrains",
        scope: "本SO",
        enabled: true,
      },
    });

    mount("/teachers");
    // 通过用户菜单切换到 BigBrains行政 账号
    const userBtn = await screen.findByRole("button", { name: /Rita|管理员/ });
    await testAct(async () => {
      fireEvent.click(userBtn);
    });
    await testAct(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /BigBrains行政 · 本SO/ }),
      );
    });

    // 侧边栏与顶栏：仅老师中心、排课管理、上课记录、反馈、薪资；隐藏待办事项、学员中心、数据看板和小铃铛
    const nav = screen.getByRole("navigation", { name: "" });
    expect(within(nav).queryByRole("link", { name: /待办事项/ })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /学员中心/ })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /数据看板/ })).toBeNull();
    expect(within(nav).getByRole("link", { name: /老师中心/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /排课管理/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /上课记录/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /反馈/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /薪资/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "通知" })).toBeNull();

    // 进入排课管理：仅展示「按老师排课」页签，无「按学员排课」及排课按钮
    await testAct(async () => {
      fireEvent.click(within(nav).getByRole("link", { name: /排课管理/ }));
    });
    await screen.findByRole("tab", { name: "按老师排课" });
    expect(screen.queryByRole("tab", { name: "按学员排课" })).toBeNull();
    expect(screen.queryByRole("button", { name: "为该老师排课" })).toBeNull();
    const roster = screen.getByLabelText("老师列表");
    expect(within(roster).getByText("T. Carol")).toBeTruthy();
    expect(within(roster).queryByText("T. Rhea")).toBeNull();

    // 进入薪资页：老师明细 + SO 汇总双 Tab 可见，无编辑单价操作
    await testAct(async () => {
      fireEvent.click(within(nav).getByRole("link", { name: /薪资/ }));
    });
    await screen.findByRole("tab", { name: "老师明细" });
    expect(screen.getByRole("tab", { name: "SO 汇总" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "单价设置" })).toBeNull();
  });

  it("渠道方账号仅显示学员中心与老师中心，隐藏待办事项与小铃铛", async () => {
    demoRepository.execute({
      type: "account.save",
      account: {
        id: "u-ch-ui",
        name: "许老师渠道账号",
        phone: "13966665555",
        roleId: "channel",
        channels: ["许老师"],
        scope: "本渠道",
        enabled: true,
      },
    });

    mount("/students");
    const userBtn = await screen.findByRole("button", { name: /Rita|管理员/ });
    await testAct(async () => {
      fireEvent.click(userBtn);
    });
    await testAct(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /许老师渠道账号 · 本渠道/ }),
      );
    });

    const nav = screen.getByRole("navigation", { name: "" });
    expect(within(nav).getByRole("link", { name: /学员中心/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /老师中心/ })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: /待办事项/ })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /薪资/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "通知" })).toBeNull();
    expect(screen.queryByRole("button", { name: "新建学员" })).toBeNull();
  });
});
