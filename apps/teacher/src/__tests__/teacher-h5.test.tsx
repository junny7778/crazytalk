// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act as testAct } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { DEMO_TODAY, demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import TeacherApp from "../App";

function mountTeacher(initialEntry = "/", inRouter = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          {inRouter ? (
            <MemoryRouter initialEntries={[initialEntry]}>
              <TeacherApp />
            </MemoryRouter>
          ) : (
            <TeacherApp />
          )}
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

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

describe("Teacher H5 Portal V2", () => {
  it("顶栏不展示 GMT+8 时区与时钟，支持在嵌入 /teacher 路由下正常运行", () => {
    mountTeacher("/teacher", true);
    expect(document.body.textContent).not.toMatch(/GMT\+8/);
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "中" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "EN" })).toBeTruthy();
  });

  it("今日页面智能上班打卡卡片在开课前 45 分钟完成打卡后即时更新状态", async () => {
    const state = demoRepository.read();
    const firstToday = state.lessons
      .filter((l) => l.teacherId === "t1" && l.date === DEMO_TODAY && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0];
    expect(firstToday).toBeTruthy();

    const startMs = Date.parse(`${firstToday.date}T${firstToday.time}:00+08:00`);
    let now = startMs - 45 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now++);

    mountTeacher("/");
    const clockInBtn = screen.getByRole("button", { name: /立即上班打卡/ });
    await testAct(async () => {
      fireEvent.click(clockInBtn);
    });
    await waitFor(() => {
      expect(screen.getByText("✓ 已准时打卡")).toBeTruthy();
    });
  });

  it("课表仅保留日视图和月历视图，移除周视图和调时入口", () => {
    mountTeacher("/schedule");
    const monthBtn = screen.getByRole("button", { name: "月视图" });
    expect(monthBtn).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /周/ })).toBeNull();
    expect(screen.queryByText(/调时/)).toBeNull();

    fireEvent.click(monthBtn);
    expect(screen.getByRole("button", { name: "日视图" })).toBeTruthy();
    expect(screen.getByText("日")).toBeTruthy();
  });

  it("我的页面移除月度教学报告、宫格无副标题，且子页面符合只读/3Tab/无语言切换规范", async () => {
    mountTeacher("/me");
    expect(screen.queryByText(/月度教学报告|月报/)).toBeNull();

    const grid = within(screen.getByRole("region", { name: "我的" }));
    expect(grid.getByText("可上课时间")).toBeTruthy();
    expect(grid.getByText("我的考勤")).toBeTruthy();
    expect(grid.getByText("我的薪资")).toBeTruthy();
    expect(grid.getByText("Training Kit")).toBeTruthy();
    // No subtitle descriptions
    expect(grid.queryByText(/小时|节|本周|查看/)).toBeNull();

    // Navigate to Account -> must NOT have language switcher
    fireEvent.click(screen.getByRole("button", { name: "账号与设置" }));
    expect(screen.getByText("修改密码")).toBeTruthy();
    expect(screen.getByText("退出登录")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Language" })).toBeNull();
  });

  it("我的考勤包含课程考勤/上班打卡/请假 3 个 Tab，请假只读", () => {
    mountTeacher("/me/attendance");
    expect(screen.getByRole("tab", { name: "课程考勤" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "上班打卡" })).toBeTruthy();
    const leaveTab = screen.getByRole("tab", { name: "请假" });
    fireEvent.click(leaveTab);
    expect(screen.getByText(/暂不支持自助提交请假/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /提交请假/ })).toBeNull();
  });

  it("消息中心移除置顶公告并支持筛选与全部已读", async () => {
    mountTeacher("/messages");
    expect(screen.queryByText(/置顶公告/)).toBeNull();
    expect(screen.getByText("今日课程提醒 · Upcoming Lessons")).toBeTruthy();

    const markAll = screen.getByRole("button", { name: /全部已读/ });
    await testAct(async () => {
      fireEvent.click(markAll);
    });
    expect(demoRepository.read().teacherMessages.filter((m) => m.teacherId === "t1" && !m.readAt)).toHaveLength(0);
  });

  it("Training Kit 在线测验提交后展示判分结果", async () => {
    mountTeacher("/me/training/tk-2");
    expect(screen.getByText("少儿自然拼读课堂互动技巧")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /结合表情与简短日常问候/ }));
    fireEvent.click(screen.getByRole("button", { name: /本节掌握亮点/ }));

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /提交答案/ }));
    });
    await waitFor(() => {
      expect(screen.getByText("测验结果")).toBeTruthy();
      expect(screen.getByText("100")).toBeTruthy();
    });
    expect(demoRepository.read().trainingAttempts.some((a) => a.courseId === "tk-2" && a.passed)).toBe(true);
  });
});
