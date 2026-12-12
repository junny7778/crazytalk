// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createSeed } from "./seed";
import {
  clearBusinessSyncSnapshot,
  executeBusinessCommand,
  setBusinessIdentity,
} from "./businessClient";
import { BusinessProvider, type BusinessLoginProps } from "./businessReact";

const timeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");

function simulateLegacyBrowserApis() {
  Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true, writable: true });
  Object.defineProperty(AbortSignal, "any", { value: undefined, configurable: true, writable: true });
  vi.stubGlobal("crypto", {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    subtle: webcrypto.subtle,
  });
}

function restoreAbortSignal() {
  if (timeoutDescriptor) Object.defineProperty(AbortSignal, "timeout", timeoutDescriptor);
  else delete (AbortSignal as unknown as Record<string, unknown>).timeout;

  if (anyDescriptor) Object.defineProperty(AbortSignal, "any", anyDescriptor);
  else delete (AbortSignal as unknown as Record<string, unknown>).any;
}

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

function StubLoginPage({ error }: BusinessLoginProps) {
  return (
    <div data-testid="login-page">
      <h1>登录页面</h1>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function StubFailureScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <div data-testid="failure-screen">
      <span>数据加载失败</span>
      <button type="button" onClick={onRetry}>
        重新加载
      </button>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  clearBusinessSyncSnapshot();
  simulateLegacyBrowserApis();
});

afterEach(() => {
  cleanup();
  clearBusinessSyncSnapshot();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  restoreAbortSignal();
});

describe("Legacy browser compatibility (without AbortSignal.timeout/any or crypto.randomUUID)", () => {
  it("unauthenticated admin portal probes /api/session with UUID X-Request-Id and renders login page instead of hanging on loading", async () => {
    let requestIdHeader = "";
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/session") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        requestIdHeader = headers["X-Request-Id"] ?? "";
        return jsonResponse({ authenticated: false, identity: null });
      }
      throw new Error("unexpected fetch: " + url);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <BusinessProvider
        portal="admin"
        loadingScreen={<div data-testid="loading-screen">正在加载业务数据…</div>}
        failureScreen={StubFailureScreen}
        loginPage={StubLoginPage}
      >
        <div data-testid="workspace">已登录工作台</div>
      </BusinessProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("login-page")).toBeTruthy());
    expect(screen.queryByTestId("loading-screen")).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(requestIdHeader).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it("authenticated teacher portal loads workspace and handles focus refresh without AbortSignal.any", async () => {
    const data = createSeed();
    const teacherIdentity = {
      accountId: "t-acc-1",
      roleId: "teacher",
      teacherId: data.teachers[0].id,
      name: data.teachers[0].name,
      csrfToken: "csrf-teacher",
    };

    const fetcher = vi.fn(async (url: string) => {
      if (url === "/api/session") {
        return jsonResponse({ authenticated: true, identity: teacherIdentity });
      }
      if (url === "/api/state") {
        return jsonResponse({ mode: "full", scopeHash: "scope-t1", payrollRevision: data.revision, data });
      }
      if (url.startsWith("/api/state?sinceRevision=")) {
        return new Response(null, { status: 204 });
      }
      throw new Error("unexpected fetch: " + url);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <BusinessProvider
        portal="teacher"
        loadingScreen={<div data-testid="loading-screen">正在加载业务数据…</div>}
        failureScreen={StubFailureScreen}
        loginPage={StubLoginPage}
      >
        <div data-testid="teacher-workspace">老师端首页</div>
      </BusinessProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("teacher-workspace")).toBeTruthy());

    fireEvent(window, new Event("focus"));
    await waitFor(() =>
      expect(fetcher.mock.calls.some(([url]) => String(url).startsWith("/api/state?sinceRevision="))).toBe(true),
    );
  });

  it("network failure transitions to failureScreen and clicking retry recovers to loginPage", async () => {
    let shouldFail = true;
    const fetcher = vi.fn(async (url: string) => {
      if (url === "/api/session") {
        if (shouldFail) throw new TypeError("Failed to fetch");
        return jsonResponse({ authenticated: false, identity: null });
      }
      throw new Error("unexpected fetch: " + url);
    });
    vi.stubGlobal("fetch", fetcher);

    render(
      <BusinessProvider
        portal="teacher"
        loadingScreen={<div data-testid="loading-screen">正在加载业务数据…</div>}
        failureScreen={StubFailureScreen}
        loginPage={StubLoginPage}
      >
        <div data-testid="teacher-workspace">老师端首页</div>
      </BusinessProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("failure-screen")).toBeTruthy());

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(screen.getByTestId("login-page")).toBeTruthy());
  });

  it("executeBusinessCommand and waitForBusinessOperation succeed without AbortSignal.timeout or crypto.randomUUID", async () => {
    const data = createSeed();
    setBusinessIdentity({
      accountId: "u-legacy",
      roleId: "admin",
      name: "Admin",
      csrfToken: "csrf-token",
    });

    let commandRequestId = "";
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/commands") {
        commandRequestId = JSON.parse(String(init?.body)).requestId;
        return jsonResponse({ message: "本地已保存", operationId: "op-1", data });
      }
      if (url.startsWith("/api/commands/op-1")) {
        return jsonResponse({ status: "completed", message: "课程已取消", data });
      }
      throw new Error("unexpected fetch: " + url);
    });
    vi.stubGlobal("fetch", fetcher);

    const result = await executeBusinessCommand({
      type: "lesson.cancel",
      id: data.lessons[0].id,
      reason: "测试兼容",
      responsibility: "平台",
    });

    expect(result.message).toBe("课程已取消");
    expect(commandRequestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });
});
