import { act as testAct } from "@testing-library/react";
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { Workbook } from "exceljs";
import { demoRepository, DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
import { readStudentWorkbook } from "../lib/studentWorkbook";
import App from "../App";

const exportCapture = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => {}),
);
vi.mock("../lib/export", () => ({ downloadTable: exportCapture }));

function mount(path = "/students") {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <App />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

async function chooseSelect(label: string, optionText: string) {
  const trigger = screen.getByRole("combobox", { name: label });
  await testAct(async () => {
    fireEvent.click(trigger);
  });
  const listbox = await screen.findByRole("listbox");
  const option = within(listbox).getByRole("option", { name: optionText });
  await testAct(async () => {
    fireEvent.click(option);
  });
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  exportCapture.mockClear();
  const fixture = demoRepository.read();
  // 给第 2 位学员加上老表 6月 2星（换老师后首周）与 10月 3星
  fixture.students[1].roster = {
    key: "k-s2",
    row: 3,
    fields: {
      学生: fixture.students[1].name,
      "6月": "2星（换老师后首周）",
      "10月": "3星",
    },
  };
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(fixture));
  demoRepository.refresh();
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

describe("学员列表月度回访展示、回访标签与双 Sheet 导出", () => {
  it("默认仅展示近3个月度列，支持点击空白格勾选回访标签后按 星级（标签） 展示并查看详情", async () => {
    const { container } = mount("/students");
    await screen.findByRole("heading", { name: "学员中心" });

    const headers = [...container.querySelectorAll(".students-table th")]
      .map((cell) => cell.textContent?.trim())
      .filter(Boolean);
    expect(headers).toEqual(expect.arrayContaining(["8月", "9月", "10月"]));
    expect(headers).not.toContain("首三节");
    expect(headers).not.toContain("首月");
    expect(headers).not.toContain("换师后三节");
    expect(headers).not.toContain("续费跟进");

    const data = demoRepository.read();
    const s1 = data.students[0];
    const s2 = data.students[1];
    const s1Row = screen.getByRole("cell", { name: s1.id }).closest("tr")!;
    const s2Row = screen.getByRole("cell", { name: s2.id }).closest("tr")!;

    // seed 的 ev1 (2026-10-29 月度跟进 4星 无标签) 在 s1 的 10月 列展示 4星
    const s1OctBtn = within(s1Row).getByRole("button", { name: `${s1.name} 10月 4星` });
    expect(s1OctBtn).toBeTruthy();
    expect(s1OctBtn.getAttribute("title")).toBeNull();
    // s2 兼容老表 10月 3星
    const s2OctBtn = within(s2Row).getByRole("button", { name: `${s2.name} 10月 3星` });
    expect(s2OctBtn).toBeTruthy();
    expect(s2OctBtn.getAttribute("title")).toBeNull();

    // 悬停 s2 的 9月 空白格，弹出 UI 规范 Tooltip；点击后打开记录弹窗且气泡立即关闭
    const s2SepEmptyBtn = within(s2Row).getByRole("button", { name: `记录 ${s2.name} 9月回访` });
    expect(s2SepEmptyBtn.getAttribute("title")).toBeNull();
    fireEvent.mouseEnter(s2SepEmptyBtn);
    const emptyTooltip = await screen.findByRole("tooltip");
    expect(emptyTooltip.textContent).toContain("点击记录9月回访");

    // 点击 s2 的 9月 空白格，自动预选 2026-09，手动勾选「首周」标签并录入 4 星
    await testAct(async () => {
      fireEvent.click(s2SepEmptyBtn);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: "记录回访" });
    const monthInput = within(dialog).getByPlaceholderText("选择回访月份") as HTMLInputElement;
    expect(monthInput.value).toBe("2026-09");

    const tagGroup = within(dialog).getByRole("group", { name: "回访标签" });
    expect(within(tagGroup).getByRole("checkbox", { name: "首周" })).toBeTruthy();
    expect(within(tagGroup).getByRole("checkbox", { name: "首月" })).toBeTruthy();
    expect(within(tagGroup).getByRole("checkbox", { name: "每月" })).toBeTruthy();
    expect(within(tagGroup).getByRole("checkbox", { name: "换老师后首周" })).toBeTruthy();
    expect(within(tagGroup).getByRole("checkbox", { name: "续费跟进" })).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(within(tagGroup).getByRole("checkbox", { name: "首周" }));
    });
    const overallSelect = within(dialog).getByRole("combobox", { name: /综合评价/ });
    await testAct(async () => {
      fireEvent.click(overallSelect);
    });
    const listbox = await screen.findByRole("listbox");
    await testAct(async () => {
      fireEvent.click(within(listbox).getByRole("option", { name: "4 星" }));
    });
    await waitFor(() => expect(document.activeElement).toBe(overallSelect));
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("combobox", { name: /上课状态/ }));
    });
    const statusListbox = await screen.findByRole("listbox");
    await testAct(async () => {
      fireEvent.click(within(statusListbox).getByRole("option", { name: "5 星" }));
    });
    await testAct(async () => {
      fireEvent.change(within(dialog).getByRole("textbox", { name: /回访内容/ }), {
        target: { value: "9月首周沟通正常" },
      });
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认保存" }));
    });

    const s2SepVisitBtn = await waitFor(() =>
      within(s2Row).getByRole("button", { name: `${s2.name} 9月 4星（首周）` }),
    );
    expect(s2SepVisitBtn.getAttribute("title")).toBeNull();

    // 悬停系统回访单元格，弹出包含月份标题、综合评价、上课状态、标签、日期和提示的 Tooltip
    fireEvent.mouseEnter(s2SepVisitBtn);
    const visitTooltip = await screen.findByRole("tooltip");
    expect(visitTooltip.textContent).toContain("9月回访");
    expect(visitTooltip.textContent).toContain("综合评价");
    expect(visitTooltip.textContent).toContain("4星");
    expect(visitTooltip.textContent).toContain("上课状态");
    expect(visitTooltip.textContent).toContain("5星");
    expect(visitTooltip.textContent).toContain("首周");
    expect(visitTooltip.textContent).toContain("2026-");
    expect(visitTooltip.textContent).toContain("点击查看回访详情");

    // 点击带标签星级单元格打开回访详情抽屉，展示回访月份和标签，且气泡关闭
    await testAct(async () => {
      fireEvent.click(s2SepVisitBtn);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
    const recordDrawer = await screen.findByRole("dialog", { name: "回访记录" });
    expect(within(recordDrawer).getByText("2026-09")).toBeTruthy();
    expect(within(recordDrawer).getByText("首周")).toBeTruthy();
    expect(within(recordDrawer).getByText("9月首周沟通正常")).toBeTruthy();
  });

  it("支持按月度与回访标签组合筛选、指定历史月份自动亮列及星级排序", async () => {
    const { container } = mount("/students");
    await screen.findByRole("heading", { name: "学员中心" });
    const data = demoRepository.read();
    const s1 = data.students[0];
    const s2 = data.students[1];

    // 1. 选 10月 + 4星 -> 只命中 s1
    await chooseSelect("回访月份筛选", "本月（10月）");
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "回访结果筛选" }));
    });
    const pop = await screen.findByRole("dialog", { name: "选择回访结果" });
    await testAct(async () => {
      fireEvent.click(within(pop).getByRole("checkbox", { name: "4星" }));
    });
    expect(screen.getByRole("cell", { name: s1.id })).toBeTruthy();
    expect(screen.queryByRole("cell", { name: s2.id })).toBeNull();

    await testAct(async () => {
      fireEvent.click(within(pop).getByRole("button", { name: "清空" }));
    });
    await chooseSelect("回访月份筛选", "全部回访月份");

    // 2. 通过指定月份选中历史 2026-06 + 勾选「换老师后首周」标签 -> 自动亮出 6月 列且仅命中 s2
    await chooseSelect("回访月份筛选", "指定月份…");
    await testAct(async () => {
      fireEvent.change(screen.getByPlaceholderText("选择回访月份"), {
        target: { value: "2026-06" },
      });
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "筛选6月回访" }));
    });
    const headerPop = await screen.findByRole("dialog", { name: "6月回访筛选" });
    await testAct(async () => {
      fireEvent.click(within(headerPop).getByRole("checkbox", { name: "换老师后首周" }));
    });

    expect(
      [...container.querySelectorAll(".students-table th .table-sort")].map((el) =>
        el.textContent?.trim(),
      ),
    ).toContain("6月");
    expect(screen.getByRole("cell", { name: s2.id })).toBeTruthy();
    expect(screen.queryByRole("cell", { name: s1.id })).toBeNull();

    // 清除筛选后 6月 临时列自动收起，测试 10月 星级升序（3星 < 4星，未回访置后）
    await testAct(async () => {
      fireEvent.click(within(headerPop).getByRole("button", { name: "清除筛选" }));
    });
    expect(
      [...container.querySelectorAll(".students-table th .table-sort")].map((el) =>
        el.textContent?.trim(),
      ),
    ).not.toContain("6月");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "筛选10月回访" }));
    });
    const octPop = await screen.findByRole("dialog", { name: "10月回访筛选" });
    await testAct(async () => {
      fireEvent.click(within(octPop).getByRole("button", { name: "星级升序" }));
    });
    const bodyRows = [...container.querySelectorAll(".students-table tbody tr")];
    expect(bodyRows[0].textContent).toContain(s2.id);
    expect(bodyRows[1].textContent).toContain(s1.id);
    expect(bodyRows[bodyRows.length - 1].textContent).not.toContain(s1.id);
  });

  it("支持顶部独立视图栏切换（标准视图/回访视图）与月度显示列控制", async () => {
    const { container } = mount("/students");
    await screen.findByRole("heading", { name: "学员中心" });

    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    const viewBar = container.querySelector(".students-view-bar") as HTMLElement;
    const toolbar = container.querySelector(".toolbar") as HTMLElement;
    expect(viewBar).toBeTruthy();
    expect(toolbar).toBeTruthy();
    expect(
      viewBar.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(toolbar).queryByRole("button", { name: "显示列" })).toBeNull();

    const stdBtn = within(viewBar).getByRole("button", { name: "标准视图" });
    const visitViewBtn = within(viewBar).getByRole("button", { name: "回访视图" });
    expect(stdBtn.getAttribute("aria-pressed")).toBe("true");
    expect(stdBtn.className).toContain("is-active");

    await testAct(async () => {
      fireEvent.click(visitViewBtn);
    });
    expect(visitViewBtn.getAttribute("aria-pressed")).toBe("true");
    expect(visitViewBtn.className).toContain("is-active");
    const visitHeaders = [...container.querySelectorAll(".students-table th")]
      .map((cell) => cell.textContent?.trim())
      .filter(Boolean);
    expect(visitHeaders).not.toContain("买单日期");
    expect(visitHeaders).toEqual(
      expect.arrayContaining(["学生名字", "负责教务", "8月", "9月", "10月"]),
    );

    await testAct(async () => {
      fireEvent.click(stdBtn);
    });
    await testAct(async () => {
      fireEvent.click(within(viewBar).getByRole("button", { name: "显示列" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "隐藏回访" }));
    });
    expect(
      [...container.querySelectorAll(".students-table th")].map((el) =>
        el.textContent?.trim(),
      ),
    ).not.toContain("10月");
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "默认近3月" }));
    });
    expect(
      [...container.querySelectorAll(".students-table th")].map((el) =>
        el.textContent?.trim(),
      ),
    ).toEqual(expect.arrayContaining(["8月", "9月", "10月"]));
  });

  it("按当前筛选学员导出双 Sheet：Sheet1 保留 星级（标签） 且可重导入还原，Sheet2 含回访月份与标签", async () => {
    const fixture = demoRepository.read();
    const s1 = fixture.students[0];
    // 给 s1 补一条 9 月带「首周」标签的 1 星回访
    fixture.events.unshift({
      id: "ev-s1-sep",
      studentId: s1.id,
      teacherId: "t1",
      date: "2026-09-10",
      type: "回访",
      content: "2026-09（首周） · 1 星 · 首周反馈需优化",
      operator: "Rita",
      visit: {
        stage: "月度回访",
        month: "2026-09",
        tags: ["首周"],
        stars: 1,
        text: "首周反馈需优化",
        evidence: "data:image/png;base64,AAA",
      },
    });
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(fixture));
    demoRepository.refresh();

    mount("/students?mode=visits&visitCycle=month%3A2026-09&visitValues=1&visitTags=%E9%A6%96%E5%91%A8");
    await screen.findByRole("heading", { name: "学员中心" });

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "导出回访数据" }));
    });
    await waitFor(() => expect(exportCapture).toHaveBeenCalledTimes(1));

    const [name, headers, rows, extras] = exportCapture.mock.calls[0] as [
      string,
      string[],
      (string | number)[][],
      { name: string; headers: string[]; rows: (string | number)[][] }[],
    ];
    expect(name).toBe("学员回访表");
    expect(rows).toHaveLength(1);
    expect(rows[0][0]).toBe(s1.id);
    const sepIdx = headers.indexOf("9月");
    const octIdx = headers.indexOf("10月");
    expect(rows[0][sepIdx]).toBe("1星（首周）");
    expect(rows[0][octIdx]).toBe("4星");

    expect(extras).toHaveLength(1);
    expect(extras[0].name).toBe("回访明细");
    expect(extras[0].headers).toEqual([
      "学员ID",
      "学员姓名",
      "负责教务",
      "上课老师",
      "登记日期",
      "回访月份",
      "回访标签",
      "综合评价",
      "上课状态",
      "回访内容",
      "经办人",
      "截图数",
    ]);
    const sepDetail = extras[0].rows.find((r) => r[5] === "2026-09")!;
    expect(sepDetail[6]).toBe("首周");
    expect(sepDetail[7]).toBe("1星");
    expect(sepDetail[8]).toBe("");

    const book = new Workbook();
    const ws = book.addWorksheet(name);
    ws.addRow(headers);
    rows.forEach((r) => ws.addRow(r));
    const buffer = Uint8Array.from(
      new Uint8Array((await book.xlsx.writeBuffer()) as unknown as ArrayBuffer),
    ).buffer;
    const parsed = await readStudentWorkbook(buffer, demoRepository.read());
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].importStudentId).toBe(s1.id);
    expect(parsed.rows[0].roster?.fields["9月"]).toBe("1星（首周）");
  });

  it("记录回访支持勾选「每月」标签并保存展示、按「每月」筛选", async () => {
    mount("/students");
    await screen.findByRole("heading", { name: "学员中心" });
    const data = demoRepository.read();
    const s1 = data.students[0];
    const s2 = data.students[1];
    const s1Row = screen.getByRole("cell", { name: s1.id }).closest("tr")!;

    await testAct(async () => {
      fireEvent.click(within(s1Row).getByRole("button", { name: `记录 ${s1.name} 8月回访` }));
    });
    const dialog = await screen.findByRole("dialog", { name: "记录回访" });
    const tagGroup = within(dialog).getByRole("group", { name: "回访标签" });
    await testAct(async () => {
      fireEvent.click(within(tagGroup).getByRole("checkbox", { name: "每月" }));
      fireEvent.click(within(dialog).getByRole("combobox", { name: /综合评价/ }));
    });
    const listbox = await screen.findByRole("listbox");
    await testAct(async () => {
      fireEvent.click(within(listbox).getByRole("option", { name: "4 星" }));
    });
    await testAct(async () => {
      fireEvent.change(within(dialog).getByRole("textbox", { name: /回访内容/ }), {
        target: { value: "8月月度常规回访" },
      });
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "确认保存" }));
    });

    await waitFor(() =>
      expect(within(s1Row).getByRole("button", { name: `${s1.name} 8月 4星（每月）` })).toBeTruthy(),
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "筛选8月回访" }));
    });
    const augPop = await screen.findByRole("dialog", { name: "8月回访筛选" });
    await testAct(async () => {
      fireEvent.click(within(augPop).getByRole("checkbox", { name: "每月" }));
    });
    expect(screen.getByRole("cell", { name: s1.id })).toBeTruthy();
    expect(screen.queryByRole("cell", { name: s2.id })).toBeNull();
  });
});
