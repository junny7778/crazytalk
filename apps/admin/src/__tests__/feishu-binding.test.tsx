// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as sharedReact from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import App from "../App";
import FeishuBindingModal from "../components/FeishuBindingModal";

function renderAdminApp(initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <sharedReact.DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={initialEntries}>
            <App />
          </MemoryRouter>
        </ToastProvider>
      </sharedReact.DemoProvider>
    </QueryClientProvider>,
  );
}

describe("管理端头像菜单「关联飞书账号」与 OAuth 绑定弹窗", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("头像下拉菜单展示「关联飞书账号」，点击后弹出关联弹窗（演示模式引导）", async () => {
    renderAdminApp();

    const userBtn = screen.getByRole("button", { name: /管理员|Rita|超级管理员/ });
    fireEvent.click(userBtn);

    const bindItem = await screen.findByRole("button", { name: "关联飞书账号" });
    fireEvent.click(bindItem);

    const dialog = await screen.findByRole("dialog", { name: "关联飞书账号" });
    expect(within(dialog).getByText("当前处于本地演示模式")).toBeTruthy();
  });

  it("未绑定态支持点击「前往飞书授权绑定」跳转授权，已绑定态支持测试消息与解绑", async () => {
    vi.spyOn(sharedReact, "businessMode").mockReturnValue(true);
    let currentBound = false;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      writable: true,
      value: {
        ...window.location,
        pathname: "/todos",
        search: "",
        assign: assignMock,
      },
    });

    const reqSpy = vi
      .spyOn(sharedReact, "businessRequest")
      .mockImplementation(async (path: string, method = "GET") => {
        if (path === "/integrations/feishu/me" && method === "GET") {
          return currentBound
            ? {
                configured: true,
                enabled: true,
                oauthRedirectUri: "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
                bound: true,
                binding: {
                  feishuName: "陈教务",
                  avatarUrl: null,
                  openIdMasked: "ou_test••••1234",
                  boundAt: "2026-11-01T10:00:00.000Z",
                },
              }
            : {
                configured: true,
                enabled: true,
                oauthRedirectUri: "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
                bound: false,
                binding: null,
              };
        }
        if (path === "/integrations/feishu/oauth/start" && method === "POST") {
          return {
            authorizeUrl: "https://accounts.feishu.cn/open-apis/authen/v1/authorize?state=abc",
          };
        }
        if (path === "/integrations/feishu/test-message" && method === "POST") {
          return { ok: true, message: "测试消息已发送至您的飞书私聊" };
        }
        if (path === "/integrations/feishu/binding" && method === "DELETE") {
          currentBound = false;
          return { ok: true, message: "已解除飞书账号关联" };
        }
        return {};
      });

    // 1. 未绑定状态
    render(
      <ToastProvider>
        <FeishuBindingModal onClose={() => {}} />
      </ToastProvider>,
    );

    const goAuthBtn = await screen.findByRole("button", { name: "前往飞书绑定" });
    expect(screen.getByTestId("feishu-avatar-placeholder")).toBeTruthy();
    expect(screen.getByText("未绑定")).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" }).classList.contains("icon-button")).toBe(true);
    expect(screen.queryByText("关闭")).toBeNull();
    expect(document.querySelector(".overlay-footer")).toBeNull();

    await testAct(async () => {
      fireEvent.click(goAuthBtn);
    });
    expect(reqSpy).toHaveBeenCalledWith(
      "/integrations/feishu/oauth/start",
      "POST",
      { returnPath: "/todos" },
    );
    expect(assignMock).toHaveBeenCalledWith(
      "https://accounts.feishu.cn/open-apis/authen/v1/authorize?state=abc",
    );

    cleanup();

    // 2. 已绑定状态 -> 展示头像与名称、已绑定状态 -> 发送私聊测试消息 -> 解除绑定
    currentBound = true;
    render(
      <ToastProvider>
        <FeishuBindingModal onClose={() => {}} />
      </ToastProvider>,
    );

    expect(await screen.findByText("陈教务")).toBeTruthy();
    expect(screen.getByText("已绑定")).toBeTruthy();
    expect(screen.getByText("OpenID：ou_test••••1234")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重新授权 / 换绑" })).toBeNull();
    expect(document.querySelector(".overlay-footer")).toBeNull();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "发送私聊测试消息" }));
    });
    expect(reqSpy).toHaveBeenCalledWith("/integrations/feishu/test-message", "POST");
    expect(await screen.findByText("测试消息已发送至您的飞书私聊")).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "解除绑定" }));
    });
    await waitFor(() => {
      expect(screen.getByText("未绑定")).toBeTruthy();
      expect(screen.getByTestId("feishu-avatar-placeholder")).toBeTruthy();
    });
  });
});
