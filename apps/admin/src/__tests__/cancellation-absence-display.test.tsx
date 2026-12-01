// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@crazytalk/ui";
import { createSeed, DEMO_TODAY, type Lesson } from "@crazytalk/shared";
import Lessons from "../pages/operations/Lessons";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import TeacherApp from "../../../teacher/src/App";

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
    const demoState = { ...data, lessons, language: "zh" as const };
    context.useDemo.mockReturnValue({
      data: demoState,
      can: () => false,
      act: vi.fn(),
      roleId: "teacher",
      teacherId: data.teachers[0].id,
      setRole: vi.fn(),
      preview: false,
      scope: "本人",
      reset: vi.fn(),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/schedule"]}>
            <TeacherApp />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const row19 = within(screen.getByText("19:00").closest(".th5-timeline-row")!);
    expect(row19.getByText("已取消")).toBeTruthy();
    expect(row19.queryByText("学员缺席")).toBeNull();

    const row20 = within(screen.getByText("20:00").closest(".th5-timeline-row")!);
    expect(row20.getByText("已取消")).toBeTruthy();
    expect(row20.getByText("学员缺席")).toBeTruthy();

    const row21 = within(screen.getByText("21:00").closest(".th5-timeline-row")!);
    expect(row21.getByText("已取消")).toBeTruthy();
    expect(row21.queryByText("学员缺席")).toBeNull();

    context.useDemo.mockReturnValue({
      data: { ...demoState, language: "en" as const },
      can: () => false,
      act: vi.fn(),
      roleId: "teacher",
      teacherId: data.teachers[0].id,
      setRole: vi.fn(),
      preview: false,
      scope: "本人",
      reset: vi.fn(),
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/schedule"]}>
            <TeacherApp />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    const row20En = within(screen.getByText("20:00").closest(".th5-timeline-row")!);
    expect(row20En.getByText("Cancelled")).toBeTruthy();
    expect(row20En.getByText("Student Absent")).toBeTruthy();
  });

  it("单侧边抽屉选课不含3小时标签，支持更换课程与分级免扣权限交互", () => {
    const data = createSeed();
    const student = data.students[0];
    const teacher = data.teachers[0];
    const base = data.lessons[0];
    data.orders = [
      {
        id: "ord-new-72",
        studentIds: [student.id],
        units: 72,
        balance: 72,
        date: "2026-10-20",
        kind: "新购",
        channel: student.channel,
        project: student.project,
      },
    ];
    data.credits = [
      {
        id: "cred-new-72",
        orderId: "ord-new-72",
        purchaseId: "ord-new-72",
        purchaseStudentIds: [student.id],
        studentId: student.id,
        date: "2026-10-20",
        type: "新购",
        units: 72,
        balance: 72,
        note: "新购",
        operator: "Rita",
      },
    ];
    data.lessons = [
      {
        ...base,
        id: "pick-within",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-10-31",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        material: "Power Up 3",
        status: "未开始",
      },
      {
        ...base,
        id: "pick-over",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-05",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        material: "Power Up 3",
        status: "未开始",
      },
    ];

    const act = vi.fn();
    let hasExtraWaive = false;
    context.useDemo.mockImplementation(() => ({
      data,
      allData: data,
      can: (perm: string) => perm !== "lesson.waive_extra" || hasExtraWaive,
      act,
    }));

    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter>
            <StudentLessonDrawer
              lessonId={null}
              studentId={student.id}
              candidateLessonIds={["pick-within", "pick-over"]}
              cancelDirectly
              onClose={vi.fn()}
            />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const picker = within(screen.getByRole("dialog", { name: "选择要取消的课程" }));
    expect(picker.getByText(/3 小时内新购免扣权益剩余 1 \/ 1 次/)).toBeTruthy();
    expect(picker.queryByText(/3h 内|提前 ≥3h|需扣课时/)).toBeNull();
    const cards = picker.getAllByRole("button", { name: /T\. Carol/ });
    expect(cards).toHaveLength(2);

    fireEvent.click(cards[0]);
    const formWithin = within(screen.getByRole("dialog", { name: "取消课程" }));
    expect(formWithin.getByText(/课前 3 小时内请假/)).toBeTruthy();
    expect(formWithin.getByText(/使用 1 次新购免扣权益/)).toBeTruthy();

    fireEvent.change(formWithin.getByLabelText("实际取消时间"), {
      target: { value: "2026-10-31T16:30" },
    });
    fireEvent.click(formWithin.getByRole("radio", { name: /使用 1 次新购免扣权益/ }));
    expect(formWithin.getByText("预计扣除 0 课时")).toBeTruthy();
    expect(formWithin.getByText("使用新购免扣权益")).toBeTruthy();

    fireEvent.click(formWithin.getByRole("button", { name: "更换课程" }));
    const pickerAgain = within(screen.getByRole("dialog", { name: "选择要取消的课程" }));
    fireEvent.click(pickerAgain.getAllByRole("button", { name: /T\. Carol/ })[1]);
    const formOver = within(screen.getByRole("dialog", { name: "取消课程" }));
    fireEvent.change(formOver.getByLabelText("实际取消时间"), {
      target: { value: "2026-11-05T14:00" },
    });
    expect(formOver.getByText(/提前 3 小时以上请假 · 不扣学员课时/)).toBeTruthy();
    expect(formOver.queryByRole("radiogroup")).toBeNull();

    data.lessons.push({
      ...base,
      id: "used-up",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-29",
      time: "19:00",
      status: "已取消",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: "2026-10-29T18:00:00+08:00",
        waived: true,
        waiverType: "entitlement",
      },
    });
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter>
            <StudentLessonDrawer
              lessonId="pick-within"
              studentId={student.id}
              cancelDirectly
              onClose={vi.fn()}
            />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    const opsForm = within(screen.getByRole("dialog", { name: "取消课程" }));
    fireEvent.change(opsForm.getByLabelText("实际取消时间"), {
      target: { value: "2026-10-31T17:40" },
    });
    expect(opsForm.getByText(/新购免扣权益已用完/)).toBeTruthy();
    expect(opsForm.getByText(/请联系教务组长或管理员操作/)).toBeTruthy();
    expect(opsForm.queryByRole("radio", { name: /教务组长特批免扣/ })).toBeNull();

    hasExtraWaive = true;
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter>
            <StudentLessonDrawer
              lessonId="pick-within"
              studentId={student.id}
              cancelDirectly
              onClose={vi.fn()}
            />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    const leadForm = within(screen.getByRole("dialog", { name: "取消课程" }));
    fireEvent.click(leadForm.getByRole("radio", { name: /教务组长特批免扣课时/ }));
    expect(leadForm.getByText("组长特批免扣")).toBeTruthy();
    expect(leadForm.getByText(/课前 30 分钟内取消，NP 老师与 SO 仍按 50% 计薪/)).toBeTruthy();
  });
});
