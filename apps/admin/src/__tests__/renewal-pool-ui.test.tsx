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
import StudentDetail from "../pages/StudentDetail";
import Dashboard from "../pages/Dashboard";
import Todos from "../pages/operations/Todos";
import StudentCredits from "../components/StudentCredits";
import { StudentActionModal } from "../components/StudentActions";
import * as exportLib from "../lib/export";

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

    // Open renewal modal directly from row action (and verify 查看 + 速览 exist)
    const row = screen.getByText("续费测试学员甲").closest("tr")!;
    expect(within(row).getByRole("link", { name: "查看" }).getAttribute("href")).toBe(
      `/students/${target.id}?tab=credits`,
    );
    expect(within(row).getByRole("button", { name: "速览" })).toBeTruthy();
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

    const renewedRow = screen.getByText("续费测试学员甲").closest("tr")!;
    expect(within(renewedRow).getByText("已续费")).toBeTruthy();
    expect(within(renewedRow).getByRole("link", { name: "查看" }).getAttribute("href")).toBe(
      `/students/${target.id}?tab=credits`,
    );
    expect(within(renewedRow).getByRole("button", { name: "速览" })).toBeTruthy();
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

    // Drill down from stat card (also check 本月不续费 card & column)
    const kpiRegion = screen.getByRole("region", { name: "续费核心指标" });
    expect(within(kpiRegion).getByText("本月不续费")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(kpiRegion).getByText("月末待续费").closest("button")!);
    });
    expect(await screen.findByRole("region", { name: "续费池汇总" })).toBeTruthy();
    expect(screen.getByText("续费统计学员乙")).toBeTruthy();
  });

  it("续费视图和回访弹窗支持必填原因标记不续费并恢复待续费", async () => {
    const state = demoRepository.read();
    const target = state.students[0]!;
    target.name = "不续费测试学员丁";
    target.chineseName = "不续费测试学员丁";
    isolateStudents(state, [target.id]);
    target.balance = 4;
    const ord = state.orders?.find((o) => o.studentIds.includes(target.id));
    if (ord) ord.balance = 4;
    state.renewals = [
      {
        id: "ren-nr-ui-1",
        poolKey: `student:${target.id}`,
        studentId: target.id,
        studentIds: [target.id],
        cycleNo: 1,
        status: "待续费",
        enteredAt: `${DEMO_TODAY}T09:00:00+08:00`,
        enteredDate: DEMO_TODAY,
        enteredMonth: DEMO_TODAY.slice(0, 7),
        enteredBalance: 4,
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

    mount(<Students />, "/students?mode=renewal");
    const row = screen.getByText("不续费测试学员丁").closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "标记不续费" }));
    });
    const nrDialog = await screen.findByRole("dialog", { name: /标记 .* 为不续费/ });
    await testAct(async () => {
      fireEvent.click(within(nrDialog).getByRole("button", { name: "确认标记不续费" }));
    });
    expect(within(nrDialog).getByText("请填写不续费原因")).toBeTruthy();

    await testAct(async () => {
      fireEvent.change(within(nrDialog).getByLabelText("不续费原因"), {
        target: { value: "寒假暂停学习" },
      });
      fireEvent.click(within(nrDialog).getByRole("button", { name: "确认标记不续费" }));
    });

    await waitFor(() => {
      const updated = demoRepository.read().renewals.find((r) => r.id === "ren-nr-ui-1");
      expect(updated?.status).toBe("不续费");
      expect(updated?.notRenewedReason).toBe("寒假暂停学习");
    });
    const kpiRegion = screen.getByRole("region", { name: "续费池汇总" });
    expect(
      within(kpiRegion)
        .getByText("应续费总数")
        .closest(".renewal-pool-kpi")
        ?.querySelector("strong")?.textContent,
    ).toBe("0");
    expect(
      within(kpiRegion)
        .getByText("续费率")
        .closest(".renewal-pool-kpi")
        ?.querySelector("strong")?.textContent,
    ).toBe("—");

    // Restore back to 待续费 from the same row
    const afterRow = screen.getByText("不续费测试学员丁").closest("tr")!;
    expect(within(afterRow).getByText(/原因：寒假暂停学习/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(afterRow).getByRole("button", { name: "恢复待续费" }));
    });
    await waitFor(() => {
      expect(
        demoRepository.read().renewals.find((r) => r.id === "ren-nr-ui-1")?.status,
      ).toBe("待续费");
    });

    // Mark 不续费 via visit modal linkage (gated on 续费跟进 tag)
    cleanup();
    mount(
      <StudentActionModal
        student={demoRepository.read().students.find((s) => s.id === target.id)!}
        action="visit"
        onClose={() => {}}
      />,
      "/students",
    );
    expect(screen.queryByLabelText("同时将本轮续费标记为「不续费」")).toBeNull();

    const followUpTag = screen.getByLabelText("续费跟进");
    await testAct(async () => {
      fireEvent.click(followUpTag);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByLabelText("同时将本轮续费标记为「不续费」"));
    });
    expect(screen.getByLabelText("不续费原因")).toBeTruthy();

    // Unchecking 续费跟进 resets and hides 不续费 section
    await testAct(async () => {
      fireEvent.click(followUpTag);
    });
    expect(screen.queryByLabelText("同时将本轮续费标记为「不续费」")).toBeNull();

    // Re-checking 续费跟进 shows unchecked 不续费 checkbox
    await testAct(async () => {
      fireEvent.click(followUpTag);
    });
    const visitCheckbox = screen.getByLabelText(
      "同时将本轮续费标记为「不续费」",
    ) as HTMLInputElement;
    expect(visitCheckbox.checked).toBe(false);
    await testAct(async () => {
      fireEvent.click(visitCheckbox);
      fireEvent.click(screen.getByRole("button", { name: "确认保存" }));
    });
    expect(screen.getByText("请填写不续费原因")).toBeTruthy();

    // Fill stars + note + reason and submit atomically
    await testAct(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: /综合评价/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "4 星" }));
    });
    await testAct(async () => {
      fireEvent.change(
        screen.getByPlaceholderText("这次沟通了什么？下一步需要跟进什么？"),
        { target: { value: "家长反馈暂不续费" } },
      );
      fireEvent.change(screen.getByLabelText("不续费原因"), {
        target: { value: "学业安排冲突" },
      });
      fireEvent.click(screen.getByRole("button", { name: "确认保存" }));
    });
    await waitFor(() => {
      const linked = demoRepository.read().renewals.find((r) => r.id === "ren-nr-ui-1");
      expect(linked?.status).toBe("不续费");
      expect(linked?.notRenewedReason).toBe("学业安排冲突");
    });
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
    const summaryNode = screen.getByText("剩余 7 课时，请及时联系学员跟进续费");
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

  it("学员详情页登记回访勾选「续费跟进」支持为未入池学员（余额 >10）提前标记不续费并与续费视图打通", async () => {
    const state = demoRepository.read();
    const target = state.students[0]!;
    target.name = "详情提前不续费学员";
    target.chineseName = "详情提前不续费学员";
    isolateStudents(state, [target.id]);
    target.balance = 18;
    const ord = state.orders?.find((o) => o.studentIds.includes(target.id));
    if (ord) ord.balance = 18;
    state.renewals = [];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(
      <Routes>
        <Route path="/students/:id" element={<StudentDetail />} />
      </Routes>,
      `/students/${target.id}?tab=service`,
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "记录回访" }));
    });
    const dialog = await screen.findByRole("dialog", { name: "记录回访" });
    expect(within(dialog).queryByLabelText("同时将本轮续费标记为「不续费」")).toBeNull();

    await testAct(async () => {
      fireEvent.click(within(dialog).getByLabelText("续费跟进"));
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByLabelText("同时将本轮续费标记为「不续费」"));
      fireEvent.click(within(dialog).getByRole("combobox", { name: /综合评价/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "4 星" }));
    });
    await testAct(async () => {
      fireEvent.change(
        within(dialog).getByPlaceholderText("这次沟通了什么？下一步需要跟进什么？"),
        { target: { value: "回访提前沟通不续费" } },
      );
      fireEvent.change(within(dialog).getByLabelText("不续费原因"), {
        target: { value: "高年级换班不再续" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: "确认保存" }));
    });

    await waitFor(() => {
      const created = demoRepository
        .read()
        .renewals.find((r) => r.studentId === target.id);
      expect(created?.status).toBe("不续费");
      expect(created?.triggerSource).toBe("early_not_renewing");
      expect(created?.notRenewedReason).toBe("高年级换班不再续");
    });

    // Reopening visit modal with 续费跟进 shows already-marked notice instead of duplicate checkbox
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "记录回访" }));
    });
    const dialog2 = await screen.findByRole("dialog", { name: "记录回访" });
    await testAct(async () => {
      fireEvent.click(within(dialog2).getByLabelText("续费跟进"));
    });
    expect(within(dialog2).queryByLabelText("同时将本轮续费标记为「不续费」")).toBeNull();
    expect(within(dialog2).getByText(/本轮已标记为「不续费」/)).toBeTruthy();

    // Visible under 续费视图 -> 不续费
    cleanup();
    mount(<Students />, "/students?mode=renewal&renewalStatus=不续费");
    expect(screen.getByText("详情提前不续费学员")).toBeTruthy();
    expect(screen.getByText(/原因：高年级换班不再续/)).toBeTruthy();
  });

  it("学员中心三个视图各自在表格右上角独立导出对应内容且顶部无冗余导出按钮", async () => {
    const exportSpy = vi.spyOn(exportLib, "downloadTable").mockResolvedValue();
    try {
      const state = demoRepository.read();
      const target = state.students[0]!;
      target.name = "三视图导出学员";
      target.chineseName = "三视图导出学员";
      isolateStudents(state, [target.id]);
      target.balance = 4;
      const order = state.orders?.find((o) => o.studentIds.includes(target.id));
      if (order) order.balance = 4;
      state.renewals = [
        {
          id: "ren-export-1",
          poolKey: `student:${target.id}`,
          studentId: target.id,
          studentIds: [target.id],
          cycleNo: 1,
          status: "待续费",
          enteredAt: `${DEMO_TODAY}T10:00:00+08:00`,
          enteredDate: DEMO_TODAY,
          enteredMonth: DEMO_TODAY.slice(0, 7),
          enteredBalance: 4,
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

      const { container } = mount(<Students />, "/students");
      await screen.findByRole("heading", { name: "学员中心" });

      // 顶部 PageHeader 不再有「导出数据」按钮，中间也不再有孤立白带 .students-table-bar
      expect(screen.queryByRole("button", { name: "导出数据" })).toBeNull();
      expect(container.querySelector(".students-table-bar")).toBeNull();
      const viewBar = container.querySelector(".students-view-bar") as HTMLElement;
      expect(viewBar).toBeTruthy();

      // 1. 标准视图 -> 视图栏右侧：高亮文字导出「导出学员数据」位于「共 X 位学员」与「显示列」最左侧
      const stdExportBtn = within(viewBar).getByRole("button", { name: "导出学员数据" });
      const stdCount = within(viewBar).getByText(/共 \d+ 位学员/);
      const stdColsBtn = within(viewBar).getByRole("button", { name: "显示列" });
      expect(stdExportBtn.className).toContain("data-transfer-button");
      expect(
        stdExportBtn.compareDocumentPosition(stdCount) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        stdCount.compareDocumentPosition(stdColsBtn) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await testAct(async () => {
        fireEvent.click(stdExportBtn);
      });
      await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(1));
      expect(exportSpy.mock.calls[0]?.[0]).toBe("学生信息表");
      expect(exportSpy.mock.calls[0]?.[3]).toBeUndefined();

      // 2. 回访视图 -> 视图栏右侧：「导出回访数据」位于「共 X 位学员」与「显示列」最左侧（《学员回访表》+《回访明细》双 Sheet）
      await testAct(async () => {
        fireEvent.click(within(viewBar).getByRole("button", { name: "回访视图" }));
      });
      const visitExportBtn = within(viewBar).getByRole("button", { name: "导出回访数据" });
      const visitCount = within(viewBar).getByText(/共 \d+ 位学员/);
      const visitColsBtn = within(viewBar).getByRole("button", { name: "显示列" });
      expect(visitExportBtn.className).toContain("data-transfer-button");
      expect(
        visitExportBtn.compareDocumentPosition(visitCount) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        visitCount.compareDocumentPosition(visitColsBtn) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await testAct(async () => {
        fireEvent.click(visitExportBtn);
      });
      await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(2));
      expect(exportSpy.mock.calls[1]?.[0]).toBe("学员回访表");
      expect(exportSpy.mock.calls[1]?.[3]?.[0]?.name).toBe("回访明细");

      // 3. 续费视图 -> 视图栏右侧：高亮文字「导出续费名单」位于「共 1 条记录」最左侧，筛选栏内不再放导出按钮
      await testAct(async () => {
        fireEvent.click(within(viewBar).getByRole("button", { name: "续费视图" }));
      });
      const toolbar = container.querySelector(".toolbar") as HTMLElement;
      expect(within(toolbar).queryByRole("button", { name: "导出续费名单" })).toBeNull();
      const renewalCount = within(viewBar).getByText("共 1 条记录");
      const renewalExportBtn = within(viewBar).getByRole("button", { name: "导出续费名单" });
      expect(renewalExportBtn.className).toContain("data-transfer-button");
      expect(
        renewalExportBtn.compareDocumentPosition(renewalCount) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      await testAct(async () => {
        fireEvent.click(renewalExportBtn);
      });
      await waitFor(() => expect(exportSpy).toHaveBeenCalledTimes(3));
      expect(exportSpy.mock.calls[2]?.[0]).toBe("续费名单_全部月份");
    } finally {
      exportSpy.mockRestore();
    }
  });
});
