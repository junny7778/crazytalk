// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act as testAct, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { configureBusinessClock, resetBusinessClock } from "@crazytalk/shared";
import { demoRepository, DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";

function mountDrawer(lessonId: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter>
            <StudentLessonDrawer
              lessonId={lessonId}
              onClose={() => {}}
            />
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
  resetBusinessClock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("StudentLessonDrawer 20 分钟锁窗 UI 校验", () => {
  it("距开课不足 20 分钟或已开课时隐藏取消与调课，展示锁窗提示并保留异常登记", async () => {
    const fixture = demoRepository.read();
    const student = fixture.students.find((s) => !["停课", "结课", "退费"].includes(s.status))!;
    const lesson = {
      ...fixture.lessons[0],
      id: "ui-lock-lesson-15m",
      studentId: student.id,
      date: "2026-11-10",
      time: "19:00",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
    };
    fixture.lessons = [lesson, ...fixture.lessons];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(fixture));
    demoRepository.refresh();

    // 18:45（距 19:00 开课仅 15 分钟）
    configureBusinessClock(Date.parse("2026-11-10T18:45:00+08:00"));
    mountDrawer(lesson.id);

    expect(screen.queryByRole("button", { name: "取消课程" })).toBeNull();
    expect(screen.queryByRole("button", { name: "调课" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("距开课不足 20 分钟或已开课");
    const incidentBtn = screen.getByRole("button", { name: "异常登记" });
    expect(incidentBtn).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(incidentBtn);
    });
    expect(screen.getByRole("heading", { name: "登记课中异常" })).toBeTruthy();
  });

  it("距开课 >= 3h 正常提供取消课程入口（不提供单节调课）；距开课 25 分钟管理员仍可特批取消", () => {
    const fixture = demoRepository.read();
    const student = fixture.students.find((s) => !["停课", "结课", "退费"].includes(s.status))!;
    const lesson = {
      ...fixture.lessons[0],
      id: "ui-open-lesson-25m",
      studentId: student.id,
      date: "2026-11-10",
      time: "19:00",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
    };
    fixture.lessons = [lesson, ...fixture.lessons];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(fixture));
    demoRepository.refresh();

    // 15:00（距 19:00 开课 4 小时 >= 3h）：取消可用，无单节调课入口
    configureBusinessClock(Date.parse("2026-11-10T15:00:00+08:00"));
    const v1 = mountDrawer(lesson.id);
    expect(screen.getByRole("button", { name: "取消课程" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /调课/ })).toBeNull();
    expect(screen.queryByText(/距开课不足 20 分钟或已开课/)).toBeNull();
    v1.unmount();

    // 18:35（距 19:00 开课 25 分钟，>20m 但 <3h）：无单节调课入口，管理员仍可通过特批取消
    configureBusinessClock(Date.parse("2026-11-10T18:35:00+08:00"));
    mountDrawer(lesson.id);
    expect(screen.queryByRole("button", { name: /调课/ })).toBeNull();
    expect(screen.getByRole("button", { name: "取消课程" })).toBeTruthy();
    expect(screen.queryByText(/距开课不足 20 分钟或已开课/)).toBeNull();
  });
});
