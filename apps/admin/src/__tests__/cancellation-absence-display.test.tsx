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
  it("管理端上课记录展示二级取消状态，3小时内取消不误标学员缺席、豁免标已豁免", () => {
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
    expect(rowWithin3h.getByText("课前取消")).toBeTruthy();
    expect(rowWithin3h.getByText("学员3h内取消")).toBeTruthy();
    expect(rowWithin3h.getByText("学员取消")).toBeTruthy();
    expect(rowWithin3h.queryByText("学员缺席")).toBeNull();

    const rowWaived = within(screen.getByRole("row", { name: "课程 l-within-30m-waived" }));
    expect(rowWaived.getByText("课前取消")).toBeTruthy();
    expect(rowWaived.getByText("学员3h内取消")).toBeTruthy();
    expect(rowWaived.getByText("已豁免")).toBeTruthy();

    const rowOver3h = within(screen.getByRole("row", { name: "课程 l-over-3h" }));
    expect(rowOver3h.getByText("课前取消")).toBeTruthy();
    expect(rowOver3h.getByText("学员3h前取消")).toBeTruthy();
    expect(rowOver3h.getByText("学员请假")).toBeTruthy();
    expect(rowOver3h.queryByText("学员缺席")).toBeNull();
    expect(rowOver3h.queryByText("已豁免")).toBeNull();

    fireEvent.click(rowWaived.getByRole("button", { name: /20:00/ }));
    const drawer = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(drawer.getAllByText("学员3h内取消").length).toBeGreaterThanOrEqual(1);
    expect(drawer.getAllByText("已豁免").length).toBeGreaterThanOrEqual(1);
    expect(drawer.getByText(/课前 15 分钟取消 · 已豁免学员扣课/)).toBeTruthy();
  });

  it("老师端课表：课前取消一律显示已取消（不误标学员缺席），仅课中-学员缺席显示学员缺席", () => {
    const { data, lessons } = lessonFixture();
    const inClassAbsent: Lesson = {
      ...lessons[0],
      id: "l-in-class-student-absent",
      date: DEMO_TODAY,
      time: "18:00",
      status: "已完成",
      attendance: "学员缺席",
      studentAttendance: ["缺席"],
      teacherAttendance: ["正常"],
      cancellation: undefined,
      outcome: { code: "in_student_absent", source: "manual" },
    };
    const allLessons = [inClassAbsent, ...lessons];
    const demoState = { ...data, lessons: allLessons, language: "zh" as const };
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

    const row18 = within(screen.getByText("18:00").closest(".th5-slot")!);
    expect(row18.getByText("学员缺席")).toBeTruthy();

    const row19 = within(screen.getByText("19:00").closest(".th5-slot")!);
    expect(row19.getByText("已取消")).toBeTruthy();
    expect(row19.queryByText("学员缺席")).toBeNull();

    const row20 = within(screen.getByText("20:00").closest(".th5-slot")!);
    expect(row20.getByText("已取消")).toBeTruthy();
    expect(row20.queryByText("学员缺席")).toBeNull();

    const row21 = within(screen.getByText("21:00").closest(".th5-slot")!);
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
    const row18En = within(screen.getByText("18:00").closest(".th5-slot")!);
    expect(row18En.getByText("Student absent")).toBeTruthy();
    const row20En = within(screen.getByText("20:00").closest(".th5-slot")!);
    expect(row20En.getByText("Canceled")).toBeTruthy();
    expect(row20En.queryByText("Student absent")).toBeNull();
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
    expect(picker.getByText("3 小时内免扣课时权益剩余 1 / 1 次（已免扣 0 次）")).toBeTruthy();
    expect(picker.getByRole("heading", { name: "10月31日 周六" })).toBeTruthy();
    expect(picker.getByRole("heading", { name: "11月5日 周四" })).toBeTruthy();
    expect(picker.getAllByText("18:00").length).toBe(2);
    expect(picker.getAllByText("Power Up 3").length).toBe(2);
    expect(picker.queryByText(/3h 内|提前 ≥3h|需扣课时/)).toBeNull();
    const cards = picker.getAllByRole("button", { name: /T\. Carol/ });
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain("T. Carol");

    fireEvent.click(cards[0]);
    const formWithin = within(screen.getByRole("dialog", { name: "取消课程" }));
    const infoCard = within(
      formWithin.getByRole("heading", { name: "课程信息" }).closest(".sc-cancel-summary-card")! as HTMLElement,
    );
    expect(infoCard.getByText("学员")).toBeTruthy();
    expect(infoCard.getByText("上课时间")).toBeTruthy();
    expect(infoCard.getByText("教学老师")).toBeTruthy();
    expect(infoCard.getByText("课程教材")).toBeTruthy();
    expect(infoCard.getByText("课程类型")).toBeTruthy();
    expect(infoCard.getByText("课程时长")).toBeTruthy();
    fireEvent.change(formWithin.getByLabelText("实际取消时间"), {
      target: { value: "2026-10-31T16:30" },
    });
    expect(formWithin.getByText(/课前 3 小时内取消 · 使用 1 次新购免扣权益/)).toBeTruthy();
    expect(formWithin.getByText(/免扣权益剩余 1 \/ 1 次.*已免扣 0 次/)).toBeTruthy();
    expect(formWithin.queryByText(/教务组长.*特批免扣/)).toBeNull();
    const waiverNote = formWithin.getByText(/3 小时内取消仅支持免扣取消/);
    expect(waiverNote.closest(".sc-entitlement-card")?.className).toContain(
      "is-within",
    );
    expect(formWithin.getByText("预计扣除 0 课时")).toBeTruthy();
    expect(formWithin.getByText("使用免扣权益")).toBeTruthy();

    fireEvent.click(formWithin.getByRole("button", { name: "更换课程" }));
    const pickerAgain = within(screen.getByRole("dialog", { name: "选择要取消的课程" }));
    fireEvent.click(pickerAgain.getAllByRole("button", { name: /T\. Carol/ })[1]);
    const formOver = within(screen.getByRole("dialog", { name: "取消课程" }));
    fireEvent.change(formOver.getByLabelText("实际取消时间"), {
      target: { value: "2026-11-05T14:00" },
    });
    const overTitle = formOver.getByText(/提前 3 小时以上取消 · 不扣学员课时/);
    expect(overTitle.closest(".sc-entitlement-card")?.className).toContain("is-free");
    expect(formOver.queryByText(/课前 4 小时/)).toBeNull();
    expect(formOver.queryByRole("checkbox")).toBeNull();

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
    const exhaustedTitle = opsForm.getByText(/课前 3 小时内取消 · 不可取消（无可用免扣权益）/);
    expect(exhaustedTitle.closest(".sc-entitlement-card")?.className).toContain(
      "is-exhausted",
    );
    expect(opsForm.getByText(/如需特批免扣取消，请联系教务组长或管理员操作/)).toBeTruthy();
    expect(opsForm.queryByRole("checkbox", { name: /教务组长\/管理员特批免扣/ })).toBeNull();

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
    const leaderCheckbox = leadForm.getByRole("checkbox", { name: /教务组长\/管理员特批免扣/ }) as HTMLInputElement;
    if (!leaderCheckbox.checked) fireEvent.click(leaderCheckbox);
    expect(leadForm.getByText("组长特批免扣")).toBeTruthy();
    expect(
      leadForm.queryByText(/老师与 SO 仍按 50% 计薪/),
    ).toBeNull();

    data.lessons.push(
      {
        ...base,
        id: "override-1",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-10-30",
        time: "19:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: "2026-10-30T18:00:00+08:00",
          waived: true,
          waiverType: "leader_override",
        },
      },
      {
        ...base,
        id: "override-2",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-10-30",
        time: "20:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: "2026-10-30T19:00:00+08:00",
          waived: true,
          waiverType: "leader_override",
        },
      },
    );
    rerender(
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
    const pickerWithOverrides = within(
      screen.getByRole("dialog", { name: "选择要取消的课程" }),
    );
    expect(
      pickerWithOverrides.getByText(
        "3 小时内免扣课时权益剩余 0 / 1 次（累计已免扣 3 次，含组长特批 2 次）",
      ),
    ).toBeTruthy();
  });
});
