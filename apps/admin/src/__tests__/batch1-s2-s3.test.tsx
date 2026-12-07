// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";

function mountApp(path: string, node?: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>{node ?? <App />}</MemoryRouter>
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

describe("Batch 1 S2 & S3 UI: 异常课时展示、真实变更记录与超时未开始人工兜底", () => {
  it("S2: 异常登记后的课时结果正确显示已扣课时并展示真实变更记录", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-10T12:00:00+08:00"));
    const data = demoRepository.read();
    const lesson = data.lessons.find((l) => l.status === "未开始")!;
    Object.assign(lesson, {
      date: "2025-01-06",
      time: "19:00",
      duration: 25,
      deducted: true,
      confirmedUnits: 1,
      incident: {
        reason: "老师迟到",
        minutes: 6,
        note: "人工核定迟到后扣课",
        at: "2025-01-06T20:00:00+08:00",
        operator: "教务A",
      },
    });
    data.events.unshift({
      id: "evt-s2-real",
      studentId: lesson.studentId,
      teacherId: lesson.teacherId,
      date: "2025-01-06T20:00:00+08:00",
      type: "考勤核实",
      content: "老师迟到 · 人工核定迟到后扣课",
      operator: "教务A",
      relatedType: "lesson",
      relatedId: lesson.id,
    });

    mountApp(`/lessons?student=${lesson.studentId}&from=2025-01-06&to=2025-01-06`);
    const row = await screen.findByRole("row", { name: `课程 ${lesson.id}` });
    fireEvent.click(within(row).getByRole("button", { name: "详情" }));

    const detail = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(detail.getByText("课时结果").nextElementSibling?.textContent).toBe("已扣 1 课时");
    expect(detail.getByRole("button", { name: "核实" })).toBeTruthy();
    expect(within(detail.getByRole("list")).getByText(/人工核定迟到后扣课/)).toBeTruthy();
  });

  it("S3: 超时未开始课节在课程详情提供人工核定按钮", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-10T12:00:00+08:00"));
    const data = demoRepository.read();
    const lesson = data.lessons.find((l) => l.status === "未开始")!;
    Object.assign(lesson, {
      date: "2026-11-10",
      time: "10:00",
      duration: 25,
      deducted: false,
      teacherIn: undefined,
      studentIn: undefined,
      teacherOut: undefined,
      studentOut: undefined,
      classInAttendanceReceived: false,
      classInAttendanceIssue: undefined,
    });
    delete lesson.incident;

    mountApp(`/lessons?student=${lesson.studentId}&from=2026-11-10&to=2026-11-10`);
    const row = await screen.findByRole("row", { name: `课程 ${lesson.id}` });
    fireEvent.click(within(row).getByRole("button", { name: "详情" }));

    const detail = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(detail.getByRole("button", { name: "人工核定" })).toBeTruthy();
  });

  it("S3: StudentLessonDrawer 对已结束但仍未开始的课节提供人工确认完课并可完成结课", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-10T12:00:00+08:00"));
    const data = demoRepository.read();
    const lesson = data.lessons.find((l) => l.status === "未开始")!;
    lesson.date = "2025-01-06";
    lesson.time = "19:00";
    lesson.duration = 25;

    mountApp("/students", <StudentLessonDrawer lessonId={lesson.id} onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "人工确认完课" }));
    fireEvent.change(screen.getByLabelText(/确认说明/), {
      target: { value: "人工确认已正常完课" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认课程结果" }));

    await waitFor(() => {
      const saved = demoRepository.read().lessons.find((l) => l.id === lesson.id)!;
      expect(saved.status).toBe("已完成");
      expect(saved.deducted).toBe(true);
    });
  });
});
