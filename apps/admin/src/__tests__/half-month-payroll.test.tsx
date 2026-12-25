// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "@crazytalk/ui";
import { createSeed, defaultPayRules, permissionGroups, permissionLabels, superAdminRole, type Command } from "@crazytalk/shared";
import { halfMonthStatement, transition } from "@crazytalk/shared";
import HalfMonthPayroll from "../pages/operations/HalfMonthPayroll";

const context = vi.hoisted(() => ({ useDemo: vi.fn(), exportCsv: vi.fn() }));
vi.mock("../pages/operations/common", async (original) => ({
  ...(await original<typeof import("../pages/operations/common")>()),
  exportCsv: context.exportCsv,
}));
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
  vi.unstubAllGlobals();
});

function PayrollRoutes() {
  return (
    <Routes>
      <Route path="/payroll" element={<HalfMonthPayroll />} />
      <Route path="/payroll/:period/:teacherId" element={<HalfMonthPayroll />} />
    </Routes>
  );
}

function statementDetail() {
  return within(screen.getByRole("region", { name: "工资单详情" }));
}

function showColumns(detail: ReturnType<typeof statementDetail>, ...columns: string[]) {
  const toggle = detail.getByRole("button", { name: "显示列" });
  fireEvent.click(toggle);
  for (const name of columns) {
    const checkbox = detail.getByRole("checkbox", { name }) as HTMLInputElement;
    if (!checkbox.checked) fireEvent.click(checkbox);
  }
  fireEvent.click(toggle);
}

it("shows one itemized half-month statement from payroll and SO reconciliation", async () => {
  let data = createSeed();
  const teacher = data.teachers[0];
  teacher.payMode = "NP";
  teacher.rate = 180;
  teacher.startDate = "";
  data.teachers = [teacher];
  data.officePayRates = { [teacher.so]: 60 };
  data.payroll = [];
  data.feedback = [];
  data.actions = [];
  data.lessons = [
    {
      ...data.lessons[0],
      id: "classin-lesson",
      teacherId: teacher.id,
      date: "2026-10-28",
      duration: 25,
      attendance: "正常",
      status: "已完成",
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
      classInAttendanceReceived: true,
      requiresScreenshot: true,
    },
  ];
  data.reports = [
    {
      id: "rep-classin-lesson",
      lessonId: "classin-lesson",
      studentId: data.lessons[0].studentId,
      teacherId: teacher.id,
      date: "2026-10-28",
      material: data.lessons[0].material,
      from: "P1",
      to: "P4",
      rating: 5,
      comment: "Completed",
      suggestedLevel: "",
      screenshot: "data:image/png;base64,YQ==",
    },
  ];
  function provider() {
    return {
      data,
      can: () => true,
      act: async (command: Command) => {
        const result = transition(data, command);
        data = result.data;
        view.rerender(tree());
        return result;
      },
    };
  }
  context.useDemo.mockImplementation(provider);
  const client = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  fireEvent.click(screen.getByRole("link", { name: "查看工资单" }));
  let detail = statementDetail();
  expect(
    detail.getByRole("heading", { name: teacher.name + " · 工资单", level: 1 }),
  ).toBeTruthy();
  expect(detail.getByText("应结汇总")).toBeTruthy();
  expect(detail.getByRole("cell", { name: "2026-10-28" })).toBeTruthy();
  expect(
    detail.getByRole("link", { name: "查看上课记录" }).getAttribute("href"),
  ).toBe("/lessons?lesson=classin-lesson");
  expect(detail.getByLabelText("老师应结").textContent).toBe("180");
  expect(detail.getAllByRole("table")).toHaveLength(1);
  expect(detail.getAllByText("完课底薪")).toHaveLength(1);
  showColumns(detail, "说明");
  fireEvent.click(detail.getByRole("button", { name: "人工调整" }));
  const editor = within(screen.getByRole("dialog", { name: "人工调整" }));
  fireEvent.change(editor.getByLabelText(/调整金额/), {
    target: { value: "300" },
  });
  fireEvent.change(editor.getByLabelText("调整原因"), {
    target: { value: "人工补发专项" },
  });
  fireEvent.click(editor.getByRole("button", { name: "添加调整" }));
  expect(await detail.findByText(/人工补发专项/)).toBeTruthy();
  expect(detail.getByLabelText("老师应结").textContent).toBe("480");
  fireEvent.click(detail.getByRole("link", { name: "返回薪资列表" }));
  fireEvent.click(screen.getByRole("tab", { name: "SO 汇总" }));
  fireEvent.click(screen.getByRole("button", { name: "查看老师明细" }));
  fireEvent.click(screen.getByRole("link", { name: "查看工资单" }));
  detail = statementDetail();
  showColumns(detail, "说明");
  expect(detail.getByLabelText("老师应结").textContent).toBe("480");
  expect(detail.getByText(/人工补发专项/)).toBeTruthy();
});

it("exports every matching teacher across pages and includes paid statements in confirmed totals", () => {
  const data = createSeed();
  const base = data.teachers[0];
  data.lessons = [];
  data.actions = [];
  data.feedback = [];
  data.orders = [];
  data.teachers = Array.from({ length: 29 }, (_, i) => ({
    ...base,
    id: "teacher-" + i,
    name: "外教 " + i,
    so: i === 27 ? "B" : "A",
    payMode: "NP",
    startDate: "",
  }));
  data.teachers[28].name = "其他老师";
  data.officePayRates = { A: 60, B: 60 };
  data.halfMonthPayroll = data.teachers
    .filter((_, i) => i !== 26)
    .map((t, i) => ({
      teacherId: t.id,
      period: "2026-10-2",
      adjustments: [
        {
          key: "adj-" + i,
          at: "2026-10-20",
          side: "teacher",
          amount: 10,
          note: "人工补发",
          operator: "教务",
        },
      ],
      status: i === 25 ? "已发放" : "已确认",
    }));
  context.useDemo.mockReturnValue({ data, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("搜索老师"), {
    target: { value: "外教" },
  });
  fireEvent.click(screen.getByLabelText("所属 SO"));
  fireEvent.click(screen.getByRole("option", { name: "A" }));
  fireEvent.click(screen.getByLabelText("确认状态"));
  expect(screen.queryByRole("option", { name: "已发放" })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "已确认" }));
  expect(screen.getAllByRole("link", { name: "查看工资单" })).toHaveLength(
    25,
  );
  expect(
    within(screen.getByText("外教 0").closest("tr")!).getByText("+10"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "导出数据" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /导出全部薪资明细/ }));
  const detailCsvName = context.exportCsv.mock.lastCall![0] as string;
  const csv = context.exportCsv.mock.lastCall![1] as (string | number)[][];
  expect(detailCsvName).toBe("2026-10-2 薪资明细");
  expect(csv[0]).toEqual([
    "结算周期",
    "老师",
    "计薪方式",
    "所属 SO",
    "确认状态",
    "发薪时间",
    "货币单位",
    "计薪日期",
    "上课时间",
    "学员",
    "流水类型",
    "计薪项目",
    "计薪数量",
    "老师单价",
    "SO 单价",
    "计薪比例",
    "老师金额",
    "SO 金额",
    "说明",
    "明细状态",
  ]);
  expect(csv.slice(1)).toHaveLength(26);
  expect(csv.at(-1)?.slice(0, 8)).toEqual([
    "2026/10/16 – 2026/10/31",
    "外教 25",
    "NP",
    "A",
    "已确认",
    "次月 5–7 日",
    "PHP",
    "2026-10-20",
  ]);
  expect(csv.at(-1)?.slice(10, 19)).toEqual([
    "人工调整",
    "人工加款",
    "",
    "",
    "",
    "",
    10,
    0,
    "人工补发 · 教务",
  ]);

  fireEvent.click(screen.getByRole("button", { name: "导出数据" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /导出老师薪资汇总/ }));
  expect(context.exportCsv.mock.lastCall![0]).toBe("2026-10-2 老师薪资汇总");
  const teacherSummaryCsv = context.exportCsv.mock.lastCall![1] as (string | number)[][];
  expect(teacherSummaryCsv[0]).toEqual([
    "结算周期",
    "发薪时间",
    "老师",
    "计薪方式",
    "所属 SO",
    "确认状态",
    "货币单位",
    "底薪",
    "奖金",
    "扣款",
    "人工调整",
    "老师应结",
    "SO 应结",
    "应发总额",
    "待核实项数",
  ]);
  expect(teacherSummaryCsv.slice(1)).toHaveLength(26);
  expect(teacherSummaryCsv[1]).toEqual([
    "2026/10/16 – 2026/10/31",
    "次月 5–7 日",
    "外教 0",
    "NP",
    "A",
    "已确认",
    "PHP",
    0,
    0,
    0,
    10,
    10,
    0,
    10,
    0,
  ]);

  fireEvent.click(screen.getByRole("button", { name: "导出数据" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /导出 SO 结算汇总/ }));
  expect(context.exportCsv.mock.lastCall![0]).toBe("2026-10-2 SO 结算汇总");
  const officeSummaryCsv = context.exportCsv.mock.lastCall![1] as (string | number)[][];
  expect(officeSummaryCsv.slice(1)).toHaveLength(1);
  expect(officeSummaryCsv[1]).toEqual([
    "2026/10/16 – 2026/10/31",
    "次月 5–7 日",
    "A",
    "PHP",
    26,
    260,
    0,
    260,
    0,
    "已确认 26/26",
  ]);
  fireEvent.click(screen.getByLabelText("确认状态"));
  fireEvent.click(screen.getByRole("option", { name: "全部确认状态" }));
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  fireEvent.click(screen.getAllByRole("link", { name: "查看工资单" })[0]);
  expect(
    statementDetail().getByRole("heading", { name: "外教 25 · 工资单", level: 1 }),
  ).toBeTruthy();
  expect(
    statementDetail().queryByRole("button", { name: "标记已发放" }),
  ).toBeNull();
  fireEvent.click(statementDetail().getByRole("link", { name: "返回薪资列表" }));
  expect(
    screen.getByRole("button", { name: "第 2 页" }).getAttribute("aria-current"),
  ).toBe("page");
  expect(screen.getByLabelText("搜索老师")).toHaveProperty("value", "外教");
  expect(screen.getByRole("combobox", { name: "所属 SO" }).textContent).toBe("A");
  expect(screen.getByRole("combobox", { name: "确认状态" }).textContent).toBe("全部确认状态");
  fireEvent.click(screen.getByRole("tab", { name: "SO 汇总" }));
  expect(screen.getByRole("columnheader", { name: "应发总额" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "待核实" })).toBeTruthy();
  const row = within(screen.getByText("27").closest("tr")!);
  expect(row.getAllByText("260")).toHaveLength(2);
  expect(row.getByText("已确认 26/27")).toBeTruthy();
  expect(row.queryByText(/已发放|等待|已齐备/)).toBeNull();
});

it("薪资权限组登记导出权限，只有查看权限的账号可以查看工资单", () => {
  expect(permissionGroups.find(group => group.name === "薪资")?.keys).toContain("payroll.export");
  expect(permissionLabels["payroll.export"]).toBe("导出薪资明细");
  expect(superAdminRole().permissions).toContain("payroll.export");
  context.useDemo.mockReturnValue({
    data: createSeed(), can: (key: string) => ["payroll.view", "field.pay_amount"].includes(key),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider><MemoryRouter initialEntries={["/payroll"]}><PayrollRoutes /></MemoryRouter></ToastProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("结算周期")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "导出数据" })).toBeNull();
  fireEvent.click(screen.getAllByRole("link", { name: "查看工资单" })[0]);
  const detail = statementDetail();
  expect(detail.getByRole("table", { name: "薪资明细" })).toBeTruthy();
  for (const name of ["导出工资单", "人工调整", "确认薪资", "标记已发放", "记录处理结果"]) {
    expect(detail.queryByRole("button", { name })).toBeNull();
  }
});

it("keeps an offboarded OP teacher's fixed pay visible up to the cutoff with no lessons", () => {
  const data = createSeed();
  data.teachers = [
    {
      ...data.teachers[0],
      id: "departed",
      name: "OP 老师",
      status: "已离职",
      startDate: "2026-10-01",
      availabilityFrom: "2026-10-01",
      payMode: "OP",
      rate: 180,
      so: "A",
      payrollEndDate: "2026-10-19",
      availability: [{ day: 1, start: "09:00", end: "09:30" }],
    },
  ];
  data.officePayRates = { A: 60 };
  data.lessons = [];
  context.useDemo.mockReturnValue({ data, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  const row = screen.getByText("OP 老师").closest("tr")!;
  fireEvent.click(within(row).getByRole("link", { name: "查看工资单" }));
  expect(
    statementDetail().getByLabelText("老师应结").textContent,
  ).toBe("180");
  expect(
    statementDetail().getByText("2026-10-19"),
  ).toBeTruthy();
});

it("edits all payroll rules together and opens teacher and SO rates only on demand", async () => {
  const data = createSeed();
  const act = vi.fn().mockResolvedValue({ message: "已保存" });
  context.useDemo.mockReturnValue({ data, act, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("tab", { name: "薪资规则" }));
  expect(screen.queryByLabelText("结算周期")).toBeNull();
  for (const [name, count] of [
    ["底薪与缺席", 2], ["全勤与奖励", 4], ["迟到、早退与取消扣款", 9], ["差评扣款", 1],
  ] as const) {
    const section = within(screen.getByRole("region", { name }));
    expect(section.getByRole("heading", { name })).toBeTruthy();
    expect(section.getByLabelText(`${name}规则说明`)).toBeTruthy();
    expect(section.getAllByRole("spinbutton")).toHaveLength(count);
  }
  expect(screen.getByLabelText("老师迟到每分钟扣款（₱）")).toBeTruthy();
  expect(screen.getByLabelText("老师早退每分钟扣款（₱）")).toBeTruthy();
  fireEvent.mouseEnter(screen.getByLabelText("底薪与缺席规则说明"));
  await waitFor(() => {
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("学员缺席 / 操作失误（学员已通知）");
    expect(tooltip.textContent).toContain("老师缺席 / 师生双缺席");
  });
  fireEvent.mouseLeave(screen.getByLabelText("底薪与缺席规则说明"));
  const fields = screen.getAllByRole("spinbutton") as HTMLInputElement[];
  expect(fields).toHaveLength(16);
  expect(fields.every((input) => input.readOnly)).toBe(true);
  const amount = screen.getByLabelText("复购奖金（₱）") as HTMLInputElement;
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  expect(fields.every((input) => !input.readOnly)).toBe(true);
  fireEvent.change(amount, { target: { value: "1234" } });
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(amount.value).toBe("1000");
  expect(act).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  fireEvent.change(amount, { target: { value: "1234" } });
  fireEvent.change(screen.getByLabelText("差评扣款比例（%）"), { target: { value: "75" } });
  fireEvent.click(screen.getByRole("button", { name: "保存规则" }));
  expect(act).toHaveBeenCalledWith({
    type: "halfPay.rules",
    values: { renewal: 1234, complaintRatio: 0.75 },
  });
  await waitFor(() => expect(amount.readOnly).toBe(true));
  fireEvent.click(screen.getByRole("tab", { name: "课时单价" }));
  expect(screen.queryByRole("tab", { name: "SO 单价" })).toBeNull();
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
    "老师",
    "计薪方式",
    "所属 SO",
    "老师单价（₱）",
    "SO 单价（₱）",
    "总单价（₱）",
    "操作",
  ]);
  fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[0]);
  const modal = screen.getByRole("dialog");
  fireEvent.change(within(modal).getByLabelText("老师单价（₱ / 课时）"), {
    target: { value: "215" },
  });
  fireEvent.change(within(modal).getByLabelText("SO 单价（₱ / 课时）"), {
    target: { value: "85" },
  });
  expect(within(modal).getByText("300 / 课时")).toBeTruthy();
  fireEvent.click(within(modal).getByRole("button", { name: "保存" }));
  expect(act).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "halfPay.teacherRate",
      teacherId: data.teachers[0].id,
      rate: 215,
      officeRate: 85,
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("课时单价页支持同一 SO 下不同老师展示各自 SO 单价与总单价，并独立设置任一项单价", async () => {
  const data = createSeed();
  const t1 = data.teachers[0];
  const t2 = data.teachers.find((t) => t.id !== t1.id && t.so === t1.so)!;
  const t3 = data.teachers.find((t) => t.id !== t1.id && t.id !== t2.id)!;
  t1.rate = 180;
  t1.officeRate = 40;
  t2.rate = 200;
  t2.officeRate = 75;
  t3.rate = 0;
  delete t3.officeRate;
  data.teachers = [t1, t2, t3];
  data.officePayRates = { [t1.so]: 60 };

  const act = vi.fn().mockResolvedValue({ message: "已处理" });
  context.useDemo.mockReturnValue({ data, act, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll?tab=rates"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );

  const row1 = screen.getByText(t1.name).closest("tr")!;
  expect(within(row1).getAllByRole("cell").slice(3, 6).map((c) => c.textContent)).toEqual([
    "180 / 课时",
    "40 / 课时",
    "220 / 课时",
  ]);
  const row2 = screen.getByText(t2.name).closest("tr")!;
  expect(within(row2).getAllByRole("cell").slice(3, 6).map((c) => c.textContent)).toEqual([
    "200 / 课时",
    "75 / 课时",
    "275 / 课时",
  ]);
  const row3 = screen.getByText(t3.name).closest("tr")!;
  expect(within(row3).getAllByRole("cell").slice(3, 6).map((c) => c.textContent)).toEqual([
    "待设置",
    "待设置",
    "—",
  ]);

  // 仅单独设置 t3 的 SO 单价（老师单价留空也可独立保存）
  fireEvent.click(within(row3).getByRole("button", { name: "编辑" }));
  const modal3 = screen.getByRole("dialog");
  fireEvent.change(within(modal3).getByLabelText("SO 单价（₱ / 课时）"), {
    target: { value: "55" },
  });
  expect(within(modal3).getByText("待补齐两项单价后自动合计")).toBeTruthy();
  fireEvent.click(within(modal3).getByRole("button", { name: "保存" }));
  expect(act).toHaveBeenCalledWith({
    type: "halfPay.teacherRate",
    teacherId: t3.id,
    officeRate: 55,
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  // 仅单独修改 t1 的 SO 单价，不重复发送未改动的老师单价
  act.mockClear();
  fireEvent.click(within(row1).getByRole("button", { name: "编辑" }));
  const modal1 = screen.getByRole("dialog");
  fireEvent.change(within(modal1).getByLabelText("SO 单价（₱ / 课时）"), {
    target: { value: "50" },
  });
  expect(within(modal1).getByText("230 / 课时")).toBeTruthy();
  fireEvent.click(within(modal1).getByRole("button", { name: "保存" }));
  expect(act).toHaveBeenCalledWith({
    type: "halfPay.teacherRate",
    teacherId: t1.id,
    officeRate: 50,
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

function openLessonStatement(data: ReturnType<typeof createSeed>) {
  context.useDemo.mockReturnValue({ data, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll/2026-10-2/" + data.teachers[0].id]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return statementDetail();
}

function statementFixture() {
  const data = createSeed();
  const teacher = data.teachers[0];
  data.teachers = [teacher];
  teacher.payMode = "NP";
  teacher.startDate = "";
  teacher.rate = 180;
  data.officePayRates = { [teacher.so]: 60 };
  data.credits = [];
  data.orders = [];
  data.actions = [];
  data.feedback = [];
  const lesson = {
    ...data.lessons[0],
    teacherId: teacher.id,
    studentId: data.students[0].id,
    date: "2026-10-19",
    time: "09:00",
    duration: 25,
    material: "专项课本",
    status: "已完成" as const,
    attendance: "老师迟到" as const,
    incident: {
      reason: "老师迟到",
      minutes: 3,
      note: "",
      at: "",
      operator: "",
    },
  };
  data.lessons = [lesson];
  return { data, teacher, lesson };
}

it("逐课核对课酬、待核单价和扣款，只列该老师当期的课程并支持多选筛选", () => {
  const { data, teacher, lesson } = statementFixture();
  data.officePayRates = {};
  data.lessons.push({
    ...lesson,
    id: "outside",
    date: "2026-10-15",
  });
  const detail = openLessonStatement(data);
  expect(detail.getByText("金额单位：菲律宾比索（PHP / ₱）")).toBeTruthy();
  const meta = within(detail.getByRole("region", { name: "工资单基本信息" }));
  expect(meta.getByText("2026/10/16 – 2026/10/31")).toBeTruthy();
  expect(meta.getByText("次月 5–7 日")).toBeTruthy();
  expect(meta.getByText(teacher.so)).toBeTruthy();
  expect(meta.getByText("NP")).toBeTruthy();
  expect(meta.getByText("按课计薪")).toBeTruthy();
  expect(meta.getByText("180")).toBeTruthy();
  expect(meta.getByText("待设置")).toBeTruthy();
  expect(detail.queryByText(/金额单位.*₱.*180/)).toBeNull();
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  expect(detail.getAllByRole("table")).toHaveLength(1);
  expect(
    table.getAllByRole("columnheader").map((header) => header.textContent),
  ).toEqual([
    "计薪日期",
    "上课时间",
    "学员",
    "流水类型",
    "计薪项目",
    "计薪数量",
    "老师单价",
    "SO 单价",
    "计薪比例",
    "老师金额",
    "SO 金额",
    "说明",
    "明细状态",
    "操作",
  ]);
  expect(table.queryByText("2026-10-15")).toBeNull();
  expect(table.getAllByText("完课底薪")).toHaveLength(1);
  expect(table.getAllByText("老师迟到扣款")).toHaveLength(1);
  const pay = within(table.getByText("完课底薪").closest("tr")!);
  fireEvent.click(pay.getByRole("button", { name: "核实" }));
  const review = within(screen.getByRole("dialog", { name: "核实薪资明细" }));
  expect(review.getByText("未设置 SO 单价")).toBeTruthy();
  expect(review.getByRole("link", { name: "设置 SO 单价" })).toBeTruthy();
  expect(review.queryByRole("button", { name: "保存处理结果" })).toBeNull();
  fireEvent.click(review.getByRole("button", { name: "关闭" }));
  const payCells = pay.getAllByRole("cell").map((cell) => cell.textContent);
  expect(payCells).toEqual([
    lesson.date, lesson.time, data.students[0].name, "底薪", "完课底薪", "1 课时",
    "180", "—", "100%", "+180", "—", "正常完课，SO 单价待设置",
    "待核实", "核实",
  ]);
  expect(detail.getByLabelText("SO 已计算小计").textContent).toBe("待核");
  const fine = within(table.getByText("老师迟到扣款").closest("tr")!);
  expect(fine.getByText("迟到 3 分钟，按分钟扣款")).toBeTruthy();
  expect(fine.getByText("-6")).toBeTruthy();
  expect(fine.getByText("0")).toBeTruthy();
  expect(fine.getByText("已计算")).toBeTruthy();
  expect(
    fine.getByRole("link", { name: "查看上课记录" }).getAttribute("href"),
  ).toBe("/lessons?lesson=" + lesson.id);
  expect(
    detail.getByRole("link", { name: "查看当期上课记录" }).getAttribute("href"),
  ).toBe(
    "/lessons?" +
      new URLSearchParams({
        q: teacher.name,
        from: "2026-10-16",
        to: "2026-10-31",
      }).toString(),
  );
  fireEvent.click(detail.getByRole("button", { name: "显示列" }));
  expect(detail.queryByRole("checkbox", { name: "来源" })).toBeNull();
  expect(detail.getByRole("checkbox", { name: "流水类型" })).toBeTruthy();
  fireEvent.click(detail.getByRole("button", { name: "显示列" }));

  fireEvent.click(detail.getByRole("combobox", { name: "明细状态" }));
  fireEvent.click(screen.getByRole("option", { name: "已计算" }));
  expect(table.queryByText("完课底薪")).toBeNull();
  expect(table.getByText("-6")).toBeTruthy();
  fireEvent.click(screen.getByRole("option", { name: "待核实" }));
  expect(table.getByText("+180")).toBeTruthy();
  expect(table.getByText("-6")).toBeTruthy();
  fireEvent.click(screen.getByRole("option", { name: "已计算" }));
  expect(table.getByText("+180")).toBeTruthy();
  expect(table.queryByText("老师迟到扣款")).toBeNull();
  fireEvent.click(detail.getByRole("button", { name: "重置筛选" }));
  expect(table.getByText("完课底薪")).toBeTruthy();
  expect(table.getByText("老师迟到扣款")).toBeTruthy();

  fireEvent.click(detail.getByRole("combobox", { name: "流水类型" }));
  fireEvent.click(screen.getByRole("option", { name: "扣款" }));
  expect(table.queryByText("完课底薪")).toBeNull();
  expect(table.getByText("老师迟到扣款")).toBeTruthy();
  fireEvent.click(screen.getByRole("option", { name: "底薪" }));
  expect(table.getByText("完课底薪")).toBeTruthy();
  expect(table.getByText("老师迟到扣款")).toBeTruthy();
  expect(detail.getByText(/已筛 2 项 · 老师 \+174 \/ SO 0/)).toBeTruthy();
});

it("没有上课记录且只有配置待核时，同表显示待核依据和待核合计", () => {
  const { data, teacher } = statementFixture();
  teacher.payMode = undefined;
  data.officePayRates = {};
  data.lessons = [];
  const detail = openLessonStatement(data);
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  expect(detail.queryByText("本期没有可查看的上课记录。")).toBeNull();
  expect(detail.getByLabelText("老师已计算小计").textContent).toBe("待核");
  for (const title of ["未设置计薪方式", "未设置 SO 单价"]) {
    const config = within(table.getByText(title).closest("tr")!);
    const cells = config.getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells[3]).toBe("基础配置");
    expect(cells[4]).toBe(title);
    expect(cells.at(-2)).toBe("待核实");
    expect(cells.at(-1)).toBe("核实");
  }
  const mode = within(table.getByText("未设置计薪方式").closest("tr")!);
  fireEvent.click(mode.getByRole("button", { name: "核实" }));
  const review = within(screen.getByRole("dialog", { name: "核实薪资明细" }));
  expect(review.getByText("未设置计薪方式")).toBeTruthy();
  expect(
    review.getByRole("link", { name: "设置计薪方式" }).getAttribute("href"),
  ).toBe("/teachers/" + teacher.id + "?edit=payMode");
});

it("薪资明细超过一页时按状态筛选并回到第一页，且不重复显示计数链接", () => {
  const { data, teacher } = statementFixture();
  data.lessons = [];
  data.officePayRates = {};
  data.halfMonthPayroll = [{
    teacherId: teacher.id,
    period: "2026-10-2",
    status: "待确认",
    adjustments: Array.from({ length: 26 }, (_, index) => ({
      key: "adj-" + index,
      at: "2026-10-20",
      side: "teacher",
      amount: 10,
      note: "专项调整 " + index,
      operator: "教务",
    })),
  }];
  const detail = openLessonStatement(data);
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  const pagination = within(detail.getByRole("navigation", { name: "列表分页" }));
  expect(table.getAllByRole("row")).toHaveLength(26);
  fireEvent.click(pagination.getByRole("button", { name: "下一页" }));
  expect(pagination.getByRole("button", { name: "第 2 页" }).getAttribute("aria-current")).toBe("page");
  expect(table.getAllByRole("row")).toHaveLength(3);
  const filters = within(detail.getByRole("group", { name: "薪资明细筛选" }));
  expect(filters.queryByRole("button", { name: "待核实 1 项" })).toBeNull();
  fireEvent.click(detail.getByRole("button", { name: "仅看待核实" }));
  expect(detail.getByRole("combobox", { name: "明细状态" }).textContent).toBe("待核实");
  expect(pagination.getByRole("button", { name: "第 1 页" }).getAttribute("aria-current")).toBe("page");
  expect(table.getAllByRole("row")).toHaveLength(2);
  expect(table.getByText("未设置 SO 单价")).toBeTruthy();
  expect(table.queryByText(/专项调整/)).toBeNull();
});

it("OP 固定时段直接展示时段与排课学员，不生成不单独计薪或 0 元取消课行", () => {
  const { data, teacher, lesson } = statementFixture();
  teacher.payMode = "OP";
  teacher.availabilityFrom = "2026-10-19";
  teacher.payrollEndDate = "2026-10-19";
  teacher.availability = [
    { day: 1, start: "09:00", end: "10:00" },
    { day: 1, start: "10:00", end: "10:30" },
  ];
  data.lessons = [
    {
      ...lesson,
      id: "09:00",
      time: "09:00",
      studentId: data.students[0].id,
      attendance: "正常",
      incident: undefined,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    },
    {
      ...lesson,
      id: "09:30",
      time: "09:30",
      studentId: data.students[1].id,
      attendance: "正常",
      incident: undefined,
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
    },
    {
      ...lesson,
      id: "10:00-cancelled",
      time: "10:00",
      studentId: data.students[2].id,
      status: "已取消",
      attendance: "无数据",
      cancellation: {
        responsibility: "学员",
        kind: "学员请假",
        at: "2026-10-18T10:00:00+08:00",
        waived: false,
      },
      incident: undefined,
    },
  ];
  const detail = openLessonStatement(data);
  const meta = within(detail.getByRole("region", { name: "工资单基本信息" }));
  expect(meta.getByText("OP")).toBeTruthy();
  expect(meta.getByText("固定时段")).toBeTruthy();
  expect(meta.getByText("180")).toBeTruthy();
  expect(meta.getByText("60")).toBeTruthy();
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  expect(table.queryByText("底薪按固定时段单列")).toBeNull();
  expect(table.queryByText("不单独计薪")).toBeNull();
  expect(table.queryByText("本节无计薪项目")).toBeNull();
  const slotOne = within(table.getByRole("cell", { name: "09:00–10:00" }).closest("tr")!);
  expect(slotOne.getByText("固定时段底薪")).toBeTruthy();
  expect(slotOne.getByText(`${data.students[0].name}、${data.students[1].name}`)).toBeTruthy();
  expect(slotOne.getByText("按每周固定课表保障时段计发")).toBeTruthy();
  expect(slotOne.getByText("+360")).toBeTruthy();
  const slotTwo = within(table.getByRole("cell", { name: "10:00–10:30" }).closest("tr")!);
  expect(slotTwo.getByRole("cell", { name: "—" })).toBeTruthy();
  expect(detail.getByLabelText("老师应结").textContent).toBe("540");
});

it("已确认工资单按冻结课酬显示，后改单价和新排课都不改动原金额", () => {
  const { data, teacher, lesson } = statementFixture();
  const period = "2026-10-2";
  data.halfMonthPayroll = [
    {
      teacherId: teacher.id,
      period,
      adjustments: [],
      status: "已确认",
      snapshot: halfMonthStatement(data, teacher, period),
    },
  ];
  teacher.rate = 320;
  data.officePayRates = { ...data.officePayRates, [teacher.so]: 100 };
  data.lessons.push({ ...lesson, id: "added-later", time: "15:00" });
  const detail = openLessonStatement(data);
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  expect(table.getByText("+180")).toBeTruthy();
  expect(table.queryByText("+320")).toBeNull();
  expect(table.queryByText("15:00")).toBeNull();
  expect(table.queryByText("工资单无单节计薪记录")).toBeNull();
  const pay = within(table.getByText("完课底薪").closest("tr")!);
  for (const value of ["180", "60", "100%"]) {
    expect(pay.getByRole("cell", { name: value })).toBeTruthy();
  }
  expect(pay.getByText("正常完课，全额计薪")).toBeTruthy();
  expect(detail.getByLabelText("老师应结").textContent).toBe("174");
});

it("未设置计薪方式的已完课同时显示已核定的扣款与待核课酬，且不重复造配置行", () => {
  const { data, teacher, lesson } = statementFixture();
  teacher.payMode = undefined;
  data.lessons.push({
    ...lesson,
    id: "pending-class",
    time: "10:00",
    status: "待确认",
  });
  const table = within(
    openLessonStatement(data).getByRole("table", { name: "薪资明细" }),
  );
  expect(
    within(table.getByText("老师迟到扣款").closest("tr")!).getByText("-6"),
  ).toBeTruthy();
  expect(table.queryByText("计薪方式待设置")).toBeNull();
  const coursePay = within(table.getByText("课程结果待核").closest("tr")!);
  expect(
    coursePay
      .getAllByRole("cell")
      .slice(9, 11)
      .map((cell) => cell.textContent),
  ).toEqual(["—", "—"]);
  expect(coursePay.getByText("待核实")).toBeTruthy();
  expect(table.getAllByText("未设置计薪方式")).toHaveLength(1);
});

it("缺单价的老师缺席课程按固定标准 200p 即时计算扣款（不再依赖课时单价）", () => {
  const { data, teacher, lesson } = statementFixture();
  teacher.rate = 0;
  data.lessons = [
    {
      ...lesson,
      status: "缺席",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      incident: undefined,
    },
  ];
  const detail = openLessonStatement(data);
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  const fine = within(table.getByText("老师缺席扣款").closest("tr")!);
  expect(fine.getByText("固定金额")).toBeTruthy();
  expect(fine.getByText("-200")).toBeTruthy();
  expect(fine.getByText("已计算")).toBeTruthy();
  expect(table.queryByText("本节无计薪项目")).toBeNull();
  expect(detail.queryByRole("button", { name: "记录处理结果" })).toBeNull();
});

it("悬停金额展示分两行计薪验算，OP 扣回行比例列显示扣回", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  try {
    const { data, lesson } = statementFixture();
    data.lessons = [
      {
        ...lesson,
        attendance: "正常",
        incident: undefined,
        teacherAttendance: ["正常"],
        studentAttendance: ["正常"],
      },
    ];
    const detail = openLessonStatement(data);
    const table = within(detail.getByRole("table", { name: "薪资明细" }));
    const pay = within(table.getByText("完课底薪").closest("tr")!);
    expect(pay.getByText("正常完课，全额计薪")).toBeTruthy();
    const anchor = pay.getByText("+180").closest(".ct-tooltip-anchor")!;
    fireEvent.mouseEnter(anchor);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("计薪验算");
    expect(tooltip.textContent).toContain("老师：1 课时 × 180 × 100% = +180");
    expect(tooltip.textContent).toContain("SO：1 课时 × 60 × 100% = +60");
    fireEvent.mouseLeave(anchor);

    cleanup();
    const opData = createSeed();
    const opTeacher = opData.teachers[0];
    opTeacher.payMode = "OP";
    opTeacher.rate = 180;
    opTeacher.startDate = "2026-10-19";
    opTeacher.availabilityFrom = "2026-10-19";
    opTeacher.payrollEndDate = "2026-10-19";
    opTeacher.availability = [{ day: 1, start: "09:00", end: "10:00" }];
    opData.teachers = [opTeacher];
    opData.officePayRates = { [opTeacher.so]: 60 };
    opData.lessons = [
      {
        ...opData.lessons[0],
        id: "op-absent",
        teacherId: opTeacher.id,
        date: "2026-10-19",
        time: "09:00",
        duration: 25,
        status: "缺席",
        attendance: "老师缺席",
        teacherAttendance: ["缺席"],
        studentAttendance: ["正常"],
        incident: undefined,
      },
    ];
    opData.feedback = [];
    opData.actions = [];
    opData.orders = [];
    opData.credits = [];
    const opDetail = openLessonStatement(opData);
    const opTable = within(opDetail.getByRole("table", { name: "薪资明细" }));
    const reversal = within(opTable.getByText("固定时段底薪冲减").closest("tr")!);
    expect(reversal.getByText("扣回")).toBeTruthy();
    expect(reversal.queryByText("-100%")).toBeNull();
    expect(reversal.getByText("老师缺席，冲减对应底薪")).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("老师网络设备问题直接按固定 100p 计扣款并展示计算口径，不产生待核阻塞", () => {
  const { data, lesson } = statementFixture();
  data.lessons = [
    {
      ...lesson,
      status: "已完成",
      outcome: { code: "in_teacher_network", source: "manual" },
      incident: { ...lesson.incident, reason: "老师网络设备问题" },
    },
  ];
  const detail = openLessonStatement(data);
  const table = within(detail.getByRole("table", { name: "薪资明细" }));
  const row = within(table.getByText("老师网络设备问题扣款").closest("tr")!);
  expect(row.getByText("-100")).toBeTruthy();
  expect(row.getByText("固定金额")).toBeTruthy();
  expect(table.queryByText("网络取消课酬待核")).toBeNull();
});

it("独立计薪方式列、分类核对分组、二次确认弹窗及 catalog 零教师 SO 单价", async () => {
  const { data, teacher } = statementFixture();
  teacher.payMode = "OP";
  teacher.availabilityFrom = "2026-10-16";
  teacher.availability = [{ day: 1, start: "09:00", end: "10:00" }];
  data.catalog.push({ id: "so-empty", type: "SO", name: "EmptyCatalogSO", enabled: true, detail: "" });
  const act = vi.fn().mockResolvedValue({ message: "已处理" });
  context.useDemo.mockReturnValue({ data, act, can: () => true });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/payroll"]}>
          <PayrollRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  // Separate payMode column & 应发总额 column after 所属 SO -> 老师应结 -> SO 应结
  expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
    "老师",
    "计薪方式",
    "所属 SO",
    "老师应结",
    "SO 应结",
    "应发总额",
    "底薪",
    "奖金",
    "扣款",
    "人工调整",
    "确认状态",
    "操作",
  ]);
  expect(screen.getByText("金额单位：菲律宾比索（PHP / ₱）")).toBeTruthy();
  const row = screen.getByText(teacher.name).closest("tr")!;
  expect(
    within(row).getByRole("link", { name: teacher.name }).getAttribute("href"),
  ).toBe("/teachers/" + encodeURIComponent(teacher.id));
  expect(within(row).getByText("OP")).toBeTruthy();
  expect(within(row).getByText("待确认")).toBeTruthy();
  expect(within(row).queryByText("等待结果")).toBeNull();
  const rowCells = within(row).getAllByRole("cell").map((c) => c.textContent);
  expect(rowCells.slice(3, 10)).toEqual(["714", "240", "954", "720", "0", "-6", "0"]);

  // Catalog SO with 0 teachers remains available in SO filter on unified Rates page
  fireEvent.click(screen.getByRole("tab", { name: "课时单价" }));
  fireEvent.click(screen.getByRole("combobox", { name: "所属 SO" }));
  expect(screen.getByRole("option", { name: "EmptyCatalogSO" })).toBeTruthy();
});

it.each([
  ["2026-10-30T23:59:59+08:00", "等待结果"],
  ["2026-10-31T00:00:00+08:00", "待核实"],
])("未收到最终回传时，工资单在 %s 表现为%s", (at, expected) => {
  const { data, lesson } = statementFixture();
  Object.assign(lesson, {
    status: "待确认", incident: undefined, deducted: false, attendance: "无数据",
    classInAttendanceIssue: undefined, classInAttendanceReceived: false,
  });
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse(at));
  try {
    const detail = openLessonStatement(data);
    const table = within(detail.getByRole("table", { name: "薪资明细" }));
    if (expected === "等待结果") {
      expect(table.queryByText("等待最终考勤")).toBeNull();
      expect(table.queryByText("等待结果")).toBeNull();
      expect(table.queryByText(lesson.time)).toBeNull();
      expect(
        table.getByText("本期暂无已生成或待核实的薪资流水，未开始及等待考勤回传的课程将在完成后自动入账。"),
      ).toBeTruthy();
      expect(detail.getByText(/1 节等待考勤回传（完成后自动入账）/)).toBeTruthy();
      expect(detail.queryByRole("button", { name: "仅看等待结果" })).toBeNull();
      expect(
        (detail.getByRole("button", { name: "确认薪资" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      fireEvent.click(detail.getByRole("combobox", { name: "明细状态" }));
      expect(screen.queryByRole("option", { name: "等待结果" })).toBeNull();
    } else {
      const row = within(table.getByRole("cell", { name: lesson.time }).closest("tr")!);
      expect(row.getByRole("cell", { name: "待核实" })).toBeTruthy();
      fireEvent.click(row.getByRole("button", { name: "核实" }));
      const review = within(screen.getByRole("dialog", { name: "核实薪资明细" }));
      expect(review.getAllByText(/数据缺失/).length).toBeGreaterThan(0);
    }
  } finally {
    now.mockRestore();
  }
});

it("未开始和正在上课课程不进工资单明细表，顶部汇总等待数量并拦截确认", () => {
  const { data, lesson } = statementFixture();
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-31T10:10:00+08:00"));
  data.lessons = [
    {
      ...lesson,
      id: "done",
      date: "2026-10-31",
      time: "09:00",
      duration: 25,
      status: "已完成",
      attendance: "正常",
      teacherAttendance: ["正常"],
      studentAttendance: ["正常"],
      classInAttendanceReceived: true,
      incident: undefined,
    },
    {
      ...lesson,
      id: "ongoing",
      date: "2026-10-31",
      time: "10:00",
      duration: 25,
      status: "未开始",
      attendance: "无数据",
      classInAttendanceReceived: false,
      incident: undefined,
    },
    {
      ...lesson,
      id: "upcoming",
      date: "2026-10-31",
      time: "20:00",
      duration: 25,
      status: "未开始",
      attendance: "无数据",
      classInAttendanceReceived: false,
      incident: undefined,
    },
  ];
  try {
    const detail = openLessonStatement(data);
    const table = within(detail.getByRole("table", { name: "薪资明细" }));
    expect(table.getAllByRole("row")).toHaveLength(2);
    expect(table.getByText("完课底薪")).toBeTruthy();
    expect(table.queryByText("课程尚未开始")).toBeNull();
    expect(table.queryByText("正在上课")).toBeNull();
    expect(table.queryByText("等待结果")).toBeNull();
    fireEvent.click(detail.getByRole("combobox", { name: "计薪项目" }));
    expect(screen.queryByRole("option", { name: "课程尚未开始" })).toBeNull();
    expect(screen.queryByRole("option", { name: "正在上课" })).toBeNull();
    expect(
      detail.getByText(/有 1 节课程尚未开始、1 节课程正在上课（完成后自动入账）/),
    ).toBeTruthy();
    expect(detail.getByLabelText("老师已计算小计").textContent).toBe("180");
    expect(
      (detail.getByRole("button", { name: "确认薪资" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  } finally {
    now.mockRestore();
  }
});

it("OP 未来未结束固定时段不展示「固定时段尚未结束」占位行，顶部汇总并禁用确认", () => {
  const { data, teacher } = statementFixture();
  teacher.payMode = "OP";
  teacher.availabilityFrom = "2026-10-19";
  teacher.payrollEndDate = "2026-10-19";
  teacher.availability = [{ day: 1, start: "09:00", end: "10:00" }];
  data.lessons = [];
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-18T10:00:00+08:00"));
  try {
    const detail = openLessonStatement(data);
    const table = within(detail.getByRole("table", { name: "薪资明细" }));
    expect(table.getByText("固定时段底薪")).toBeTruthy();
    expect(table.queryByText("固定时段尚未结束")).toBeNull();
    expect(table.queryByText("等待结果")).toBeNull();
    expect(detail.getByText(/1 个固定时段尚未结束（完成后自动入账）/)).toBeTruthy();
    expect(
      (detail.getByRole("button", { name: "确认薪资" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  } finally {
    now.mockRestore();
  }
});

it("工资单详情页支持在待确认与已确认状态导出单人完整明细 CSV，且排除等待项与旧混淆算式", () => {
  const { data, teacher, lesson } = statementFixture();
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-31T18:00:00+08:00"));
  data.lessons = [
    lesson,
    {
      ...lesson,
      id: "upcoming-wait",
      date: "2026-10-31",
      time: "20:00",
      duration: 25,
      status: "未开始",
      attendance: "无数据",
      classInAttendanceReceived: false,
      incident: undefined,
    },
  ];
  try {
    context.exportCsv.mockClear();
    const detail = openLessonStatement(data);
    fireEvent.click(detail.getByRole("button", { name: "导出工资单" }));
    expect(context.exportCsv.mock.lastCall![0]).toBe(`2026-10-2 ${teacher.name} 工资单`);
    const rows = context.exportCsv.mock.lastCall![1] as (string | number)[][];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveLength(20);
    expect(rows[1].slice(0, 7)).toEqual([
      "2026/10/16 – 2026/10/31",
      teacher.name,
      "NP",
      teacher.so,
      "待确认",
      "次月 5–7 日",
      "PHP",
    ]);
    expect(rows[1][11]).toBe("老师迟到扣款");
    expect(rows[1][16]).toBe(-6);
    expect(rows[2][11]).toBe("完课底薪");
    expect(rows[2][13]).toBe(180);
    expect(rows[2][14]).toBe(60);
    expect(rows[2][15]).toBe("100%");
    expect(rows[2][16]).toBe(180);
    expect(rows[2][17]).toBe(60);
    expect(String(rows[2][18])).not.toContain("/ SO");
    expect(JSON.stringify(rows)).not.toContain("课程尚未开始");

    // Also verify confirmed statement exports cleanly
    cleanup();
    const confirmedData = structuredClone(data);
    confirmedData.lessons = [lesson];
    confirmedData.halfMonthPayroll = [
      {
        teacherId: teacher.id,
        period: "2026-10-2",
        status: "已确认",
        adjustments: [],
        snapshot: halfMonthStatement(confirmedData, teacher, "2026-10-2", Date.parse("2026-10-31T18:00:00+08:00")),
      },
    ];
    context.exportCsv.mockClear();
    const confirmedDetail = openLessonStatement(confirmedData);
    fireEvent.click(confirmedDetail.getByRole("button", { name: "导出工资单" }));
    const confirmedRows = context.exportCsv.mock.lastCall![1] as (string | number)[][];
    expect(confirmedRows).toHaveLength(3);
    expect(confirmedRows[1][4]).toBe("已确认");
  } finally {
    now.mockRestore();
  }
});

it("固定金额扣款与 NP 学员缺席不误标锁定价，且兼容历史 50% 比例快照说明", () => {
  const now = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-10-31T18:00:00+08:00"));
  const { data, teacher, lesson } = statementFixture();
  teacher.payMode = "NP";
  teacher.rate = 180;
  teacher.officeRate = 60;
  data.halfMonthPayroll = [];
  data.lessons = [
    {
      ...lesson,
      id: "fix-absent",
      teacherId: teacher.id,
      date: "2026-10-28",
      time: "19:00",
      duration: 25,
      plannedUnits: 1,
      status: "缺席",
      attendance: "老师缺席",
      teacherIn: "",
      teacherOut: "",
      studentIn: "19:00",
      studentOut: "19:25",
      teacherAttendance: ["缺席"],
      studentAttendance: ["正常"],
      classInAttendanceReceived: true,
      incident: undefined,
      outcome: { code: "in_teacher_absent", source: "manual" },
    },
    {
      ...lesson,
      id: "fix-stu-absent",
      teacherId: teacher.id,
      date: "2026-10-29",
      time: "19:00",
      duration: 25,
      plannedUnits: 1,
      status: "缺席",
      attendance: "学员缺席",
      teacherIn: "19:00",
      teacherOut: "19:25",
      studentIn: "",
      studentOut: "",
      teacherAttendance: ["正常"],
      studentAttendance: ["缺席"],
      classInAttendanceReceived: true,
      incident: undefined,
      outcome: { code: "in_student_absent", source: "manual" },
    },
  ];
  try {
    const detail = openLessonStatement(data);
    // Neither fixed-amount penalty (200 vs rate 180) nor fixed NP student absent (50 vs 180, SO 0 vs 60) should be tagged "锁定价"
    expect(detail.queryByText("锁定价")).toBeNull();
    expect(detail.queryByText(/部分明细按课程确认或发生时锁定的历史单价计薪/)).toBeNull();
    expect(detail.getByText(/课中-学员缺席，NP 固定计薪 ₱50\/课时（SO 不计薪）/)).toBeTruthy();
    expect(detail.getByText("老师缺席扣款")).toBeTruthy();
    expect(detail.getByText("学员缺席课酬")).toBeTruthy();

    // Historical confirmed snapshot with legacy 50% student-absent ratio must NOT claim "NP 固定计薪...（SO 不计薪）"
    cleanup();
    const { data: legacyData, teacher: legacyTeacher } = statementFixture();
    legacyTeacher.payMode = "NP";
    legacyTeacher.rate = 250;
    legacyTeacher.officeRate = 60;
    legacyData.halfMonthPayroll = [
      {
        teacherId: legacyTeacher.id,
        period: "2026-10-2",
        status: "已确认",
        adjustments: [],
        snapshot: {
          name: legacyTeacher.name,
          so: legacyTeacher.so,
          mode: "NP",
          teacherRate: 250,
          officeRate: 60,
          rules: defaultPayRules,
          rows: [
            {
              category: "底薪",
              key: "lesson:legacy-stu-absent",
              date: "2026-10-29",
              title: "NP 学员缺席",
              detail: "1 课时 × 老师 ₱250 / SO ₱60 × 50%",
              source: "legacy-stu-absent",
              teacher: 125,
              office: 30,
              quantity: 1,
              quantityUnit: "课时",
              teacherUnitPrice: 250,
              officeUnitPrice: 60,
              payRatio: 0.5,
            },
          ],
        },
      },
    ];
    const legacyDetail = openLessonStatement(legacyData);
    expect(legacyDetail.getByText(/按历史口径 50% 计薪/)).toBeTruthy();
    expect(legacyDetail.queryByText(/SO 不计薪/)).toBeNull();
  } finally {
    now.mockRestore();
  }
});
