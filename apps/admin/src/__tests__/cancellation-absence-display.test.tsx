// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@crazytalk/ui";
import { createSeed, DEMO_TODAY, type Lesson } from "@crazytalk/shared";
import Lessons from "../pages/operations/Lessons";
import { ScheduleView } from "../../../teacher/src/screens";
import zh from "../../../teacher/src/locales/zh";
import en from "../../../teacher/src/locales/en";

const context = vi.hoisted(() => ({ useDemo: vi.fn() }));
vi.mock("@crazytalk/shared/react", async (original) => ({
  ...(await original<typeof import("@crazytalk/shared/react")>()),
  useDemo: context.useDemo,
}));

beforeEach(() => {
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
});

function lessonFixture(): {
  data: ReturnType<typeof createSeed>;
  lessons: Lesson[];
} {
  const data = createSeed();
  const base = data.lessons[0];
  const student = data.students[0];
  const teacher = data.teachers[0];
  const lessons: Lesson[] = [
    {
      ...base,
      id: "l-within-3h",
      studentId: student.id,
      teacherId: teacher.id,
      date: DEMO_TODAY,
      time: "19:00",
      status: "已取消",
      deducted: true,
      confirmedUnits: 1,
      attendance: "正常",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: `${DEMO_TODAY}T17:00:00+08:00`,
        waived: false,
      },
    },
    {
      ...base,
      id: "l-within-30m-waived",
      studentId: student.id,
      teacherId: teacher.id,
      date: DEMO_TODAY,
      time: "20:00",
      status: "已取消",
      deducted: false,
      attendance: "正常",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: `${DEMO_TODAY}T19:45:00+08:00`,
        waived: true,
      },
    },
    {
      ...base,
      id: "l-over-3h",
      studentId: student.id,
      teacherId: teacher.id,
      date: DEMO_TODAY,
      time: "21:00",
      status: "已取消",
      deducted: false,
      attendance: "正常",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: `${DEMO_TODAY}T16:00:00+08:00`,
        waived: false,
      },
    },
  ];
  data.lessons = lessons;
  return { data, lessons };
}

describe("学员请假缺席与豁免展示（管理端与老师端）", () => {
  it("管理端上课记录在保留已取消状态下，3小时内未豁免标学员缺席、豁免标已豁免", () => {
    const { data } = lessonFixture();
    context.useDemo.mockReturnValue({
      data,
      allData: data,
      can: () => true,
      act: vi.fn(),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/lessons"]}>
            <Routes>
              <Route path="/lessons" element={<Lessons />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const rowWithin3h = within(screen.getByRole("row", { name: "课程 l-within-3h" }));
    expect(rowWithin3h.getByText("已取消")).toBeTruthy();
    expect(rowWithin3h.getByText("学员缺席")).toBeTruthy();

    const rowWaived = within(screen.getByRole("row", { name: "课程 l-within-30m-waived" }));
    expect(rowWaived.getByText("已取消")).toBeTruthy();
    expect(rowWaived.getByText("已豁免")).toBeTruthy();

    const rowOver3h = within(screen.getByRole("row", { name: "课程 l-over-3h" }));
    expect(rowOver3h.getByText("已取消")).toBeTruthy();
    expect(rowOver3h.queryByText("学员缺席")).toBeNull();
    expect(rowOver3h.queryByText("已豁免")).toBeNull();

    fireEvent.click(rowWaived.getByRole("button", { name: /20:00/ }));
    const drawer = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(drawer.getByText("已取消")).toBeTruthy();
    expect(drawer.getAllByText("已豁免").length).toBeGreaterThanOrEqual(1);
    expect(drawer.getByText(/课前 15 分钟取消 · 已豁免学员扣课/)).toBeTruthy();
  });

  it("老师端课表在保留已取消状态下，仅 30 分钟内取消（含豁免）显示独立的学员缺席标签", () => {
    const { data, lessons } = lessonFixture();
    const tZh = (key: keyof typeof zh) => zh[key];
    const findStudent = (id: string) => data.students.find((s) => s.id === id);

    const { rerender } = render(
      <ScheduleView
        lessons={lessons}
        t={tZh}
        language="zh"
        openLesson={vi.fn()}
        findStudent={findStudent}
        dateLabel={(d) => d}
        studentCancelMinutes={30}
      />,
    );

    const row19 = within(screen.getByText("19:00").closest("button")!);
    expect(row19.getByText("已取消")).toBeTruthy();
    expect(row19.queryByText("学员缺席")).toBeNull();

    const row20 = within(screen.getByText("20:00").closest("button")!);
    expect(row20.getByText("已取消")).toBeTruthy();
    expect(row20.getByText("学员缺席")).toBeTruthy();

    const row21 = within(screen.getByText("21:00").closest("button")!);
    expect(row21.getByText("已取消")).toBeTruthy();
    expect(row21.queryByText("学员缺席")).toBeNull();

    const tEn = (key: keyof typeof en) => en[key];
    rerender(
      <ScheduleView
        lessons={lessons}
        t={tEn}
        language="en"
        openLesson={vi.fn()}
        findStudent={findStudent}
        dateLabel={(d) => d}
        studentCancelMinutes={30}
      />,
    );
    const row20En = within(screen.getByText("20:00").closest("button")!);
    expect(row20En.getByText("Cancelled")).toBeTruthy();
    expect(row20En.getByText("Student absent")).toBeTruthy();
  });
});
