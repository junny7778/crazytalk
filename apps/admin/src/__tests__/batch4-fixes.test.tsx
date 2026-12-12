// @vitest-environment jsdom
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";

function mountAdmin(pathName: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[pathName]}>
            <App />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Batch 4 L3/L4/L6/G10/G12/L5 验收", () => {
  it("L3: 反馈处理记录页签角标显示真实记录总数而非仅待确认扣款数", async () => {
    const d = demoRepository.read();
    d.actions = [
      {
        id: "act-l3-1",
        teacherId: d.teachers[0].id,
        feedbackId: d.feedback[0].id,
        date: "2026-12-07",
        type: "提醒",
        amount: 0,
        reason: "教学节奏提醒",
        status: "已确认",
      },
      {
        id: "act-l3-2",
        teacherId: d.teachers[0].id,
        feedbackId: d.feedback[0].id,
        date: "2026-12-07",
        type: "扣款",
        amount: 180,
        reason: "已确认扣款",
        status: "已确认",
      },
    ];

    mountAdmin("/feedback");
    const labelNode = await screen.findByText("处理记录");
    const tab = labelNode.closest("button")!;
    expect(tab.textContent).toContain("2");
  });

  it("L6: Admin 与 Teacher HTML 均声明有效 favicon，无未登录首屏 404", () => {
    const repoRoot = path.resolve(__dirname, "../../../..");
    const adminHtml = readFileSync(path.join(repoRoot, "apps/admin/index.html"), "utf8");
    const teacherHtml = readFileSync(path.join(repoRoot, "apps/teacher/index.html"), "utf8");
    expect(adminHtml).toContain('<link rel="icon"');
    expect(adminHtml).toContain("/brand/logo-symbol.webp");
    expect(existsSync(path.join(repoRoot, "apps/admin/public/brand/logo-symbol.webp"))).toBe(true);
    expect(teacherHtml).toContain('<link rel="icon"');
    expect(teacherHtml).toContain("/brand/logo-symbol.webp");
  });

  it("L4: Toast 浮层定位改至右下角且不拦截空白区域点击", () => {
    const repoRoot = path.resolve(__dirname, "../../../..");
    const uiCss = readFileSync(path.join(repoRoot, "packages/ui/src/styles.css"), "utf8");
    expect(uiCss).toMatch(/\.toast-stack\s*\{[^}]*bottom:\s*24px;[^}]*top:\s*auto;[^}]*pointer-events:\s*none;/s);
    expect(uiCss).toMatch(/\.toast\s*\{[^}]*pointer-events:\s*auto;/s);
  });
});
