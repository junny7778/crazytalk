// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { transferableAbortController } from "node:util";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import Students from "../pages/Students";
import Teachers from "../pages/operations/Teachers";
import Settings from "../pages/operations/Settings";
import { ScheduleTeacherPicker } from "../components/scheduling/ScheduleTeacherPicker";

function renderApp(ui: React.ReactElement, initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

async function chooseSelect(label: string | RegExp, optionText: string) {
  const trigger = screen.getByRole("combobox", { name: label });
  await testAct(async () => {
    fireEvent.click(trigger);
  });
  const opt = await screen.findByRole("option", { name: optionText });
  await testAct(async () => {
    fireEvent.click(opt);
  });
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
}

describe("多对多项目渠道、老师仅归队、TM去队组及筛选改造", () => {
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
  });

  it("老师中心去掉组别列与组别筛选，新增「渠道 + 项目」联动筛选（含历史授课且同人同命中）", async () => {
    const state = demoRepository.read();
    // 构造两位无现有学员的隔离老师与两名特定学员验证历史授课 + 同人匹配
    const sA = {
      ...state.students[0],
      id: "s-hist-a",
      name: "历史学员A",
      chineseName: "历史学员A",
      channel: "许老师",
      project: "K12",
      teacherId: "",
      teacherName: "",
    };
    const sB = {
      ...state.students[1],
      id: "s-hist-b",
      name: "历史学员B",
      chineseName: "历史学员B",
      channel: "ToC",
      project: "K12",
      teacherId: "",
      teacherName: "",
    };
    const sC = {
      ...state.students[2],
      id: "s-hist-c",
      name: "历史学员C",
      chineseName: "历史学员C",
      channel: "许老师",
      project: "14",
      teacherId: "",
      teacherName: "",
    };
    state.students.push(sA, sB, sC);
    const tOnlyHist = { ...state.teachers[0], id: "t-hist-only", name: "T. HistMatch", team: "A队" };
    const tCrossPerson = { ...state.teachers[1], id: "t-cross-person", name: "T. CrossStudent", team: "B队" };
    state.teachers.push(tOnlyHist, tCrossPerson);
    state.lessons.push(
      {
        ...state.lessons[0],
        id: "l-hist-1",
        studentId: sA.id,
        teacherId: tOnlyHist.id,
        status: "已完成",
      },
      // CrossPerson: 在 sB 上命中 K12，在 sC 上命中 许老师，但没有同时命中的同一学员
      {
        ...state.lessons[0],
        id: "l-hist-2",
        studentId: sB.id,
        teacherId: tCrossPerson.id,
        status: "已完成",
      },
      {
        ...state.lessons[0],
        id: "l-hist-3",
        studentId: sC.id,
        teacherId: tCrossPerson.id,
        status: "已完成",
      },
    );

    renderApp(<Teachers />, ["/teachers"]);
    expect(screen.queryByRole("columnheader", { name: "所属组别" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "筛选组别" })).toBeNull();

    // 先选「许老师」，再选「K12」 -> 只有 T. HistMatch 命中同一学员，T. CrossStudent 不得误入
    await chooseSelect("筛选渠道", "许老师");
    await chooseSelect("筛选项目", "K12");

    expect(screen.getByText("T. HistMatch")).toBeTruthy();
    expect(screen.queryByText("T. CrossStudent")).toBeNull();
  });

  it("学员中心工具栏支持渠道与项目联动筛选", async () => {
    renderApp(<Students />, ["/students"]);
    await screen.findByRole("heading", { name: "学员中心" });

    await chooseSelect("渠道筛选", "许老师");
    await chooseSelect("项目筛选", "K12");

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.textContent).toContain("许老师");
      expect(row.textContent).toContain("K12");
    }
  });

  it("设置页新增独立项目无需选渠道、渠道可多选项目，TM 账号隐藏队组与范围选择", async () => {
    vi.stubGlobal(
      "AbortController",
      class {
        constructor() {
          return transferableAbortController();
        }
      },
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter(
                [{ path: "*", element: <Settings /> }],
                { initialEntries: ["/settings?tab=org"] },
              )}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "项目（课程包）" }));
    fireEvent.click(await screen.findByRole("button", { name: "新建项目" }));
    const prDialog = within(await screen.findByRole("dialog", { name: "新增项目" }));
    expect(prDialog.queryByRole("combobox", { name: /渠道/ })).toBeNull();
    fireEvent.change(prDialog.getByRole("textbox", { name: /名称/ }), { target: { value: "少儿自然拼读包" } });
    fireEvent.change(prDialog.getByRole("spinbutton", { name: /月应上课数/ }), { target: { value: "8" } });
    await testAct(async () => {
      fireEvent.click(prDialog.getByRole("button", { name: "保存" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 切换到渠道 Tab，为两个渠道分别勾选这个新项目（多对多）
    fireEvent.click(screen.getByRole("tab", { name: "渠道" }));
    for (const chName of ["许老师", "ToC"]) {
      const chRow = screen.getByText(chName, { exact: true }).closest("tr")!;
      fireEvent.click(within(chRow).getByRole("button", { name: "编辑" }));
      const chDialog = within(await screen.findByRole("dialog", { name: "编辑渠道" }));
      fireEvent.click(chDialog.getByRole("checkbox", { name: "少儿自然拼读包" }));
      await testAct(async () => {
        fireEvent.click(chDialog.getByRole("button", { name: "保存" }));
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    const savedPr = demoRepository.read().catalog.find((c) => c.name === "少儿自然拼读包")!;
    expect(savedPr.channelIds).toEqual(["ch0", "ch1"]);

    // 账号 Tab：编辑 TM 账号隐藏队伍/组别/数据范围
    fireEvent.click(screen.getByRole("button", { name: "团队账号" }));
    const tinaRow = (await screen.findByText("Tina")).closest("tr")!;
    fireEvent.click(within(tinaRow).getByRole("button", { name: "编辑" }));
    const accDialog = within(await screen.findByRole("dialog", { name: "编辑团队账号" }));
    expect(accDialog.queryByRole("combobox", { name: "所属队伍" })).toBeNull();
    expect(accDialog.queryByRole("combobox", { name: "队内组别" })).toBeNull();
    expect(accDialog.getByText(/TM 按直属管辖老师划分/)).toBeTruthy();
  });

  it("排课选师弹窗硬过滤跨队老师，只展示同队老师及所属队伍字段", () => {
    const state = demoRepository.read();
    const student = state.students.find((s) => s.owner === "Rita")!; // A队
    const aTeacher = state.teachers.find((t) => t.team === "A队")!;
    const bTeacher = state.teachers.find((t) => t.team === "B队")!;

    renderApp(
      <ScheduleTeacherPicker
        student={student}
        date="2026-11-23"
        time="19:00"
        duration={25}
        material={student.material}
        editingTeachers={[aTeacher, bTeacher]}
        pastTeachers={[]}
        plannedTeachers={[]}
        onClose={() => {}}
        onChoose={() => {}}
      />,
    );

    const dialog = within(screen.getByRole("dialog", { name: "选择授课老师" }));
    expect(dialog.getByText(aTeacher.name)).toBeTruthy();
    expect(dialog.queryByText(bTeacher.name)).toBeNull();
    expect(dialog.queryByText(/可自选/)).toBeNull();
    expect(dialog.getByText("所属队伍")).toBeTruthy();
  });
});
