// @vitest-environment jsdom
import { act as testAct } from "@testing-library/react";
import { transferableAbortController } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { defaultPayRules } from "@crazytalk/shared";
import { demoRepository, DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
import App from "../App";
import ClassInSyncManagement from "../components/ClassInSyncManagement";
import * as businessReact from "@crazytalk/shared/react";
import * as common from "../pages/operations/common";

const routers: ReturnType<typeof createMemoryRouter>[] = [];
function mount(path = "/") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], {
    initialEntries: [path],
  });
  routers.push(router);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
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
  routers.splice(0).forEach((r) => r.dispose());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DEF-004..011 管理端专项修复验证", () => {
  it("DEF-004: 等待判定的差评经 TM 处理后不自动结单，需确认学员无异议后手动结单，且提示语无「判定无效」", async () => {
    const record = demoRepository
      .read()
      .feedback.find((f) => f.rating === "差评" && f.status === "等待判定")!;
    mount(`/feedback/${record.id}`);
    const openBtn = await screen.findByRole("button", { name: "更新 TM 判定" });
    await testAct(async () => {
      fireEvent.click(openBtn);
    });
    const dialog = screen.getByRole("dialog", { name: "更新 TM 判定" });
    expect(dialog.textContent).not.toContain("判定无效");
    expect(dialog.textContent).toContain("不会自动结单");
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("combobox", { name: "TM处理结果" }));
    });
    expect(screen.getByRole("option", { name: "无需处理" })).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "处理成功" }));
    });
    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "保存 TM 判定" }));
    });
    const afterTm = demoRepository
      .read()
      .feedback.find((f) => f.id === record.id)!;
    expect(afterTm.status).toBe("处理中");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认结单" }));
    });
    const closeDialog = await screen.findByRole("dialog", { name: "确认结单" });
    await testAct(async () => {
      fireEvent.click(within(closeDialog).getByRole("button", { name: "确认结单" }));
    });
    const updated = demoRepository
      .read()
      .feedback.find((f) => f.id === record.id)!;
    expect(updated.status).toBe("已完成");
  });

  it("DEF-005: 看板老师利用率避免浮点溢出且按真实字典动态分组", async () => {
    const state = structuredClone(demoRepository.read());
    state.catalog = [
      { id: "ch1", type: "渠道", name: "直客", detail: "", enabled: true },
      { id: "prj1", type: "项目", name: "K12", detail: "", enabled: true, parentId: "ch1", channelIds: ["ch1"] },
      { id: "so1", type: "SO", name: "BigBrain", detail: "", enabled: true },
    ];
    state.students.forEach((s) => {
      s.channel = "直客";
      s.project = "K12";
    });
    state.teachers = [
      {
        ...state.teachers[0],
        so: "BigBrain",
        availability: [
          { day: 1, start: "22:00", end: "23:59" },
          { day: 2, start: "22:00", end: "23:59" },
          { day: 3, start: "19:00", end: "21:55" },
          { day: 4, start: "16:35", end: "17:00" },
        ],
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount("/?tab=utilization");
    expect(await screen.findByText(/BigBrain|K12/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+\.\d+/);
    expect(document.body.textContent).toContain("13");
    expect(document.body.textContent).not.toContain("BigBrains");
    expect(document.body.textContent).not.toContain("乐说");
    await testAct(async () => {
      const combos = screen.getAllByRole("combobox");
      const groupCombo = combos.find((el) => el.textContent === "项目")!;
      fireEvent.click(groupCombo);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "SO" }));
    });
    expect(screen.getByText(/BigBrain/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("BigBrains");
  });

  it("DEF-006: ClassIn 同步日志将 UTC ISO 时间按北京时间展示", async () => {
    vi.spyOn(businessReact, "businessMode").mockReturnValue(true);
    vi.spyOn(businessReact, "businessRequest").mockResolvedValue({
      jobs: [
        {
          id: "job-utc",
          lessonId: "l-1",
          studentId: "s-1",
          createdAt: "2026-12-05T15:57:35.000Z",
          operation: "create",
          status: "completed",
          error: "",
          step: "class",
          courseId: "317186745",
          attempts: 1,
        },
      ],
      notices: [
        {
          id: "notice-utc",
          command: "Attendance",
          error: "",
          receivedAt: "2026-12-05T16:05:10.000Z",
          courseId: "317186745",
          classId: "1190135291",
        },
      ],
    });
    const router = createMemoryRouter([{ path: "*", element: <ClassInSyncManagement connected /> }], {
      initialEntries: ["/settings?tab=classin"],
    });
    routers.push(router);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("2026-12-05 23:57:35")).toBeTruthy();
    expect(await screen.findByText("2026-12-06 00:05:10")).toBeTruthy();
  });

  it("DEF-007: 团队账号列表对手机号、邮箱、用户名采用正确脱敏格式", async () => {
    const state = structuredClone(demoRepository.read());
    state.accounts.push(
      { id: "acc-email", name: "RitaEmail", phone: "Rita668@qq.com", roleId: "ops", scope: "全部", enabled: true },
      { id: "acc-user", name: "StageAdmin", phone: "stage-admin", roleId: "admin", scope: "全部", enabled: true },
    );
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount("/settings?tab=accounts");
    expect(await screen.findByText("Rit***@qq.com")).toBeTruthy();
    expect(await screen.findByText("sta***in")).toBeTruthy();
  });

  it("DEF-008: 反馈列表 CSV 导出不包含重复的学员 ID 列", async () => {
    const spy = vi.spyOn(common, "exportCsv").mockImplementation(() => {});
    mount("/feedback");
    const btn = await screen.findByRole("button", { name: "导出数据" });
    await testAct(async () => {
      fireEvent.click(btn);
    });
    expect(spy).toHaveBeenCalled();
    const rows = spy.mock.lastCall![1] as (string | number)[][];
    const headers = rows[0];
    expect(headers.filter((h) => h === "学员 ID")).toHaveLength(1);
    expect(rows[1]).toHaveLength(headers.length);
  });

  it("DEF-009: 历史锁定单价与当前单价不一致时显示「锁定价」提示标记", async () => {
    const state = structuredClone(demoRepository.read());
    const t = state.teachers[0];
    t.payMode = "NP";
    t.rate = 120;
    const lesson = state.lessons[0];
    lesson.teacherId = t.id;
    lesson.date = "2026-10-28";
    lesson.duration = 25;
    lesson.status = "已完成";
    lesson.attendance = "正常";
    lesson.teacherAttendance = ["正常"];
    lesson.studentAttendance = ["正常"];
    lesson.classInAttendanceReceived = true;
    state.lessonPayBasis = {
      [lesson.id]: {
        at: "2026-10-28T10:00:00+08:00",
        so: t.so,
        teacherRate: 180,
        mode: "NP",
        officeRate: 60,
        rules: defaultPayRules,
      },
    };
    state.officePayRates = { [t.so]: 30 };
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(`/payroll/2026-10-2/${encodeURIComponent(t.id)}`);
    expect(await screen.findByText(/部分明细按课程确认或发生时锁定的历史单价计薪/)).toBeTruthy();
    expect(screen.getAllByText("锁定价").length).toBeGreaterThanOrEqual(2);
  });

  it("DEF-011: 空基础档案环境首页展示初始化引导，且支持直达设置对应子页签", async () => {
    const state = structuredClone(demoRepository.read());
    state.catalog = state.catalog.filter((c) => c.type === "老师标签");
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount("/");
    const region = await screen.findByRole("region", { name: "基础档案初始化引导" });
    const soBtn = within(region).getByRole("button", { name: /所属 SO：待配置/ });
    await testAct(async () => {
      fireEvent.click(soBtn);
    });
    expect(await screen.findByRole("tab", { name: "SO", selected: true })).toBeTruthy();
  });
});
