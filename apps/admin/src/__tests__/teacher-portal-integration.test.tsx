// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act as testAct } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import App from "../App";
import StudentCourses from "../components/StudentCourses";
import Teachers from "../pages/operations/Teachers";

function renderWithProviders(ui: React.ReactElement, initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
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
  vi.restoreAllMocks();
  cleanup();
});

describe("管理端与老师端联动集成测试", () => {
  it("顶部通知抽屉展示未打卡老师提醒，超时补打完成后自动消除", async () => {
    const state = demoRepository.read();
    const firstT2 = state.lessons
      .filter((l) => l.teacherId === "t2" && l.date === "2026-10-31" && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0];
    const startMs = Date.parse(`2026-10-31T${firstT2.time}:00+08:00`);
    let now = startMs - 15 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now++);

    renderWithProviders(<App />, ["/"]);
    const bell = screen.getByRole("button", { name: "通知" });
    fireEvent.click(bell);
    const drawer = within(screen.getByRole("dialog", { name: "通知" }));
    expect(drawer.getByText("老师未上班打卡提醒")).toBeTruthy();
    expect(drawer.getByText(/T\. Destiny/)).toBeTruthy();

    // Mark t2 check-in resolved via domain execution -> notification disappears
    await testAct(async () => {
      demoRepository.execute({
        type: "checkin.submit",
        teacherId: "t2",
        date: "2026-10-31",
      });
    });

    await waitFor(() => {
      expect(drawer.queryByText("老师未上班打卡提醒")).toBeNull();
    });
  });

  it("学员中心以教材进度图片为主展示，并支持点击弹窗放大查看", () => {
    const data = demoRepository.read();
    const student = data.students[0];
    const lesson = data.lessons.find((l) => l.studentId === student.id)!;
    demoRepository.execute({
      type: "report.save",
      report: {
        lessonId: lesson.id,
        studentId: student.id,
        teacherId: lesson.teacherId,
        date: lesson.date,
        material: lesson.material,
        from: "P1",
        to: "P6",
        rating: 5,
        comment: "Good progress",
        suggestedLevel: "",
        screenshot: "data:image/png;base64,YQ==",
      },
    });

    renderWithProviders(<StudentCourses student={demoRepository.read().students[0]} />);
    const mainPhoto = screen.getByRole("img", { name: "最新教材进度图" });
    fireEvent.click(mainPhoto);
    expect(screen.getByRole("dialog", { name: "教材进度图片" })).toBeTruthy();
  });

  it("老师中心支持管理公告、发送站内消息以及配置 Training Kit", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/teachers" element={<Teachers />} />
      </Routes>,
      ["/teachers"],
    );

    // 1. Announcements & Messages tab
    fireEvent.click(screen.getByRole("tab", { name: "公告与消息" }));
    fireEvent.change(screen.getByPlaceholderText("例如：请核对本周排课变更"), {
      target: { value: "排课系统维护通知" },
    });
    fireEvent.change(screen.getByPlaceholderText("输入发送给老师的通知内容"), {
      target: { value: "今晚 23:00 进行例行维护" },
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /发送站内消息/ }));
    });
    expect(
      demoRepository.read().teacherMessages.some((m) => m.title === "排课系统维护通知"),
    ).toBe(true);

    // 2. Training Kit tab
    fireEvent.click(screen.getByRole("tab", { name: "Training Kit" }));
    expect(screen.getByText("Training Kit 课程与测验管理")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /新增培训课程/ }));
    const modal = within(screen.getByRole("dialog", { name: "新增培训课程" }));
    fireEvent.change(modal.getByRole("textbox", { name: /课程名称/ }), {
      target: { value: "语音语调专项提升" },
    });
    await testAct(async () => {
      fireEvent.click(modal.getByRole("button", { name: "保存培训课程" }));
    });
    expect(
      demoRepository.read().trainingCourses.some((c) => c.title === "语音语调专项提升"),
    ).toBe(true);
  });

  it("管理端学员课程与教材进度展示「学习情况反馈」面板，支持半月周期、字数与一键复制", async () => {
    const state = demoRepository.read();
    const sf = state.studentFeedbacks[0];
    expect(sf).toBeTruthy();
    const targetStudent = state.students.find((s) => s.id === sf.studentId)!;
    expect(targetStudent).toBeTruthy();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderWithProviders(<StudentCourses student={targetStudent} />);

    // Title must be 「学习情况反馈」, not 「老师半月学员反馈」
    expect(screen.getByRole("heading", { name: "学习情况反馈" })).toBeTruthy();
    expect(screen.queryByText(/老师半月学员反馈/)).toBeNull();

    // Verify seeded bi-monthly feedback sf-seed-1 metadata, text & word count
    expect(screen.getByText("2026年10月（月末截止）")).toBeTruthy();
    expect(screen.getByText("Oct 2026 (End)")).toBeTruthy();
    expect(screen.getByText("104 words")).toBeTruthy();
    expect(screen.getByText(/Li Muqing has shown consistent enthusiasm/)).toBeTruthy();

    // Copy button works
    fireEvent.click(screen.getByRole("button", { name: "复制反馈" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("Li Muqing has shown consistent enthusiasm");
  });
});
