// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { demoRepository } from "@crazytalk/shared";
import { TeacherPortalProvider } from "../context/TeacherContext";
import { FeedbackPage } from "../pages/FeedbackPage";

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  demoRepository.execute({ type: "language.set", language: "zh" });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.scrollTo = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("Batch 2 G3 Teacher FeedbackPage", () => {
  it("差评且处理成功即使存在历史 50 比索扣款动作，也只显示查看对应薪资而不展示误导性 (₱50)", () => {
    const state = demoRepository.read();
    const teacher = state.teachers[0];
    const student = state.students[0];
    state.feedback = [
      {
        ...state.feedback[0],
        id: "fb-g3-1",
        date: "2026-12-07",
        studentId: student.id,
        teacherId: teacher.id,
        owner: "教务A",
        content: "网络频繁卡顿",
        rating: "差评",
        categories: ["网络异常"],
        followUps: [],
        verdict: "核实确认",
        measures: ["扣款"],
        tmResult: "处理成功",
        tmDate: "2026-12-07",
        status: "已完成",
      },
    ];
    state.actions = [
      {
        id: "act-g3-1",
        teacherId: teacher.id,
        feedbackId: "fb-g3-1",
        date: "2026-12-07",
        type: "扣款",
        amount: 50,
        reason: "历史差评扣款",
        status: "已确认",
      },
    ];

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DemoProvider>
          <MemoryRouter initialEntries={["/me/feedback"]}>
            <TeacherPortalProvider basePath="">
              <FeedbackPage />
            </TeacherPortalProvider>
          </MemoryRouter>
        </DemoProvider>
      </QueryClientProvider>,
    );

    const link = screen.getByRole("button", { name: /查看对应薪资/ });
    expect(link.textContent?.trim()).toBe("查看对应薪资 ›");
    expect(document.body.textContent).not.toContain("₱50");
  });

  it("真实业务模式裁剪 tmResult 后仍展示差评薪资跳转入口，且英文模式正确翻译评分、责权与处理措施", () => {
    demoRepository.execute({ type: "language.set", language: "en" });
    const state = demoRepository.read();
    const teacher = state.teachers[0];
    const student = state.students[0];
    state.feedback = [
      {
        ...state.feedback[0],
        id: "fb-g3-biz-en",
        date: "2026-12-07",
        studentId: student.id,
        teacherId: teacher.id,
        owner: "",
        content: "Audio issue",
        rating: "差评",
        categories: [],
        followUps: [],
        verdict: "老师无责",
        measures: ["提醒"],
        tmResult: "",
        payrollRuleComplaint: true,
        tmDate: "",
        status: "已完成",
      },
    ];
    state.actions = [];

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <DemoProvider>
          <MemoryRouter initialEntries={["/me/feedback"]}>
            <TeacherPortalProvider basePath="">
              <FeedbackPage />
            </TeacherPortalProvider>
          </MemoryRouter>
        </DemoProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("button", { name: /View linked payslip/ })).toBeTruthy();
    expect(document.body.textContent).toContain("Negative");
    expect(document.body.textContent).toContain("No teacher fault · Reminder");
    expect(document.body.textContent).not.toContain("差评");
    expect(document.body.textContent).not.toContain("老师无责");
  });
});
