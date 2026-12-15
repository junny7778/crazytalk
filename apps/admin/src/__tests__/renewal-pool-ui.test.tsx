// @vitest-environment jsdom
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { DEMO_TODAY, type DemoState } from "@crazytalk/shared";
import {
  DEMO_STORAGE_KEY,
  demoRepository,
} from "../../../../packages/shared/src/repository";
import Students from "../pages/Students";
import Dashboard from "../pages/Dashboard";
import Todos from "../pages/operations/Todos";
import StudentCredits from "../components/StudentCredits";

function mount(node: React.ReactElement, path = "/") {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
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
  vi.unstubAllGlobals();
});

function isolateStudents(state: DemoState, keepIds: string[]) {
  const keepSet = new Set(keepIds);
  state.lessons = [];
  for (const student of state.students) {
    if (!keepSet.has(student.id)) student.balance = 25;
  }
  for (const order of state.orders ?? []) {
    if (!order.studentIds.some((id) => keepSet.has(id))) {
      order.balance = 25;
    }
  }
}

describe("待续费池与续费统计 UI 验收", () => {
  it("学员中心续费视图支持查看待续费池并直接通过单一续费时间框完成续费", async () => {
    const state = demoRepository.read();
    const target = state.students[0]!;
    target.name = "续费测试学员甲";
    target.chineseName = "续费测试学员甲";
    isolateStudents(state, [target.id]);
    const order = state.orders!.find((o) => o.studentIds.includes(target.id))!;
    order.balance = 5;
    target.balance = 5;
    state.renewals = [
      {
        id: "ren-ui-1",
        poolKey: `order:${order.id}`,
        studentId: target.id,
        studentIds: [target.id],
        orderId: order.id,
        cycleNo: 1,
        status: "待续费",
        enteredAt: "2026-10-30T10:00:00+08:00",
        enteredDate: "2026-10-30",
        enteredMonth: "2026-10",
        enteredBalance: 5,
        triggerSource: "lesson_deduct",
        owner: target.owner || "Rita",
        ownerAccountId: target.ownerAccountId || "u2",
        team: "A队",
        group: "二组",
        channel: target.channel,
        project: target.project,
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(<Students />, "/students");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "续费视图" }));
    });

    expect(screen.getByRole("region", { name: "续费池汇总" })).toBeTruthy();
    expect(screen.getByText("应续费总数")).toBeTruthy();
    expect(screen.queryByText("累计续费基数")).toBeNull();
    expect(screen.queryByRole("group", { name: "续费状态切换" })).toBeNull();

    const statusSelect = screen.getByRole("combobox", { name: "续费状态筛选" });
    const monthSelect = screen.getByRole("combobox", { name: "续费统计月份" });
    expect(statusSelect.textContent).toContain("全部记录");
    expect(
      statusSelect.compareDocumentPosition(monthSelect) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("续费测试学员甲")).toBeTruthy();

    // Open renewal modal directly from row action
    const row = screen.getByText("续费测试学员甲").closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "登记续费" }));
    });

    // Only single merged 续费时间 field is rendered
    expect(screen.queryByLabelText("业务日期")).toBeNull();
    expect(screen.queryByLabelText("实际续费时间")).toBeNull();
    const timeInput = screen.getByLabelText("续费时间") as HTMLInputElement;
    expect(timeInput.value).toContain(DEMO_TODAY);

    await testAct(async () => {
      fireEvent.change(screen.getByLabelText("续费课时数"), {
        target: { value: "24" },
      });
      fireEvent.change(timeInput, { target: { value: "2026-10-31T16:45" } });
    });

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认加 24 课时" }));
    });

    await waitFor(() => {
      const updated = demoRepository.read().renewals.find((r) => r.id === "ren-ui-1");
      expect(updated?.status).toBe("已续费");
      expect(updated?.renewedDate).toBe("2026-10-31");
      expect(updated?.renewedUnits).toBe(24);
    });
  });

  it("数据看板支持切换续费统计 Tab、切换队伍/组别/教务维度，并下钻到学员中心续费视图", async () => {
    const state = demoRepository.read();
    const s1 = state.students.find((s) => s.owner === "Rita")!;
    const s2 = state.students.find((s) => s.owner === "Roma")!;
    s1.name = "续费统计学员甲";
    s1.chineseName = "续费统计学员甲";
    s2.name = "续费统计学员乙";
    s2.chineseName = "续费统计学员乙";
    isolateStudents(state, [s1.id, s2.id]);
    s1.balance = 72;
    const ord1 = state.orders?.find((o) => o.studentIds.includes(s1.id));
    if (ord1) ord1.balance = 72;
    s2.balance = 6;
    const ord2 = state.orders?.find((o) => o.studentIds.includes(s2.id));
    if (ord2) ord2.balance = 6;
    const curMonth = DEMO_TODAY.slice(0, 7);
    state.renewals = [
      {
        id: "ren-stat-1",
        poolKey: `student:${s1.id}`,
        studentId: s1.id,
        studentIds: [s1.id],
        cycleNo: 1,
        status: "已续费",
        enteredAt: `${DEMO_TODAY}T09:00:00+08:00`,
        enteredDate: DEMO_TODAY,
        enteredMonth: curMonth,
        enteredBalance: 4,
        triggerSource: "lesson_deduct",
        renewedAt: `${DEMO_TODAY}T14:00:00+08:00`,
        renewedDate: DEMO_TODAY,
        renewedMonth: curMonth,
        renewedUnits: 72,
        renewedAmount: 6000,
        owner: "Rita",
        ownerAccountId: "u2",
        team: "A队",
        group: "二组",
        channel: s1.channel,
        project: s1.project,
      },
      {
        id: "ren-stat-2",
        poolKey: `student:${s2.id}`,
        studentId: s2.id,
        studentIds: [s2.id],
        cycleNo: 1,
        status: "待续费",
        enteredAt: `${DEMO_TODAY}T09:00:00+08:00`,
        enteredDate: DEMO_TODAY,
        enteredMonth: curMonth,
        enteredBalance: 6,
        triggerSource: "lesson_deduct",
        owner: "Roma",
        ownerAccountId: "u3",
        team: "B队",
        group: "一组",
        channel: s2.channel,
        project: s2.project,
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/students" element={<Students />} />
      </Routes>,
      "/",
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "续费统计" }));
    });

    expect(screen.getByRole("region", { name: "续费核心指标" })).toBeTruthy();
    expect(screen.getByText("50")).toBeTruthy();

    // Expand A队 to reveal 二组 & switch to 按教务
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /A队/ }));
    });
    expect(screen.getByRole("button", { name: /二组/ })).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "按教务" }));
    });
    expect(screen.getByText("Rita")).toBeTruthy();
    expect(screen.getByText("Roma")).toBeTruthy();

    // Drill down from stat card
    const kpiRegion = screen.getByRole("region", { name: "续费核心指标" });
    await testAct(async () => {
      fireEvent.click(within(kpiRegion).getByText("月末待续费").closest("button")!);
    });
    expect(await screen.findByRole("region", { name: "续费池汇总" })).toBeTruthy();
    expect(screen.getByText("续费统计学员乙")).toBeTruthy();
  });

  it("待办中心展示待续费跟进并设为自动闭环，学员详情展示待续费提示与周期记录", () => {
    const state = demoRepository.read();
    const s = state.students[0]!;
    s.name = "待办续费学员丙";
    s.chineseName = "待办续费学员丙";
    isolateStudents(state, [s.id]);
    s.balance = 7;
    const ord = state.orders?.find((o) => o.studentIds.includes(s.id));
    if (ord) ord.balance = 7;
    state.renewals = [
      {
        id: "ren-todo-1",
        poolKey: `student:${s.id}`,
        studentId: s.id,
        studentIds: [s.id],
        cycleNo: 1,
        status: "待续费",
        enteredAt: `${DEMO_TODAY}T10:00:00+08:00`,
        enteredDate: DEMO_TODAY,
        enteredMonth: DEMO_TODAY.slice(0, 7),
        enteredBalance: 7,
        triggerSource: "lesson_deduct",
        owner: s.owner || "Rita",
        ownerAccountId: s.ownerAccountId || "u2",
        team: "A队",
        group: "二组",
        channel: s.channel,
        project: s.project,
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(<Todos />, "/todos?kind=renewal_due");
    const summaryNode = screen.getByText(/剩余 7 课时.*入池/);
    expect(summaryNode).toBeTruthy();
    // Auto completion mode: should offer 去续费 and NO manual 完成 button on that row
    const todoRow = summaryNode.closest("tr")!;
    expect(within(todoRow).getByText(/待办续费学员丙/)).toBeTruthy();
    expect(within(todoRow).getByRole("button", { name: "去续费" })).toBeTruthy();
    expect(within(todoRow).queryByRole("button", { name: "完成" })).toBeNull();

    cleanup();
    mount(
      <StudentCredits student={s} onAction={() => {}} onOpen={() => {}} />,
      `/students/${s.id}?tab=credits`,
    );
    expect(screen.getByText(/当前处于/)).toBeTruthy();
    expect(screen.getByText("第 1 轮")).toBeTruthy();
  });
});
