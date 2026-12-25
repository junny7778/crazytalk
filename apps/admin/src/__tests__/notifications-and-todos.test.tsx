// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import { DEMO_TODAY, addDays, demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import App from "../App";

function AccountSwitcher() {
  const { data, setRole } = useDemo();
  const admin = data.accounts.find((a) => a.id === "u1")!;
  const opsA = data.accounts.find((a) => a.id === "u2")!;
  const opsB = data.accounts.find((a) => a.id === "u3")!;
  const tm = data.accounts.find((a) => a.id === "u4")!;
  return (
    <div>
      <button type="button" onClick={() => setRole(admin.roleId, false, admin.id)}>
        切换管理员
      </button>
      <button type="button" onClick={() => setRole(opsA.roleId, false, opsA.id)}>
        切换Rita
      </button>
      <button type="button" onClick={() => setRole(opsB.roleId, false, opsB.id)}>
        切换Roma
      </button>
      <button type="button" onClick={() => setRole(tm.roleId, false, tm.id)}>
        切换Tina
      </button>
      <button type="button" onClick={() => setRole("finance", false)}>
        切换财务
      </button>
      <button type="button" onClick={() => setRole("ops", true)}>
        预览教务
      </button>
    </div>
  );
}

function renderApp(initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={initialEntries}>
            <AccountSwitcher />
            <App />
          </MemoryRouter>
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
  vi.restoreAllMocks();
  cleanup();
});

describe("通知「我已知晓」与全局「待办事项」页面", () => {
  it("通知支持单条「我已知晓」与「全部标为已知晓」，全局首位点击生效并同步到所有账号视图", async () => {
    const initial = demoRepository.read();
    for (const fb of initial.feedback) {
      if (fb.status !== "已完成") {
        demoRepository.execute({
          type: "feedback.customer",
          id: fb.id,
          progress: "已完成",
          result: "处理成功",
          note: "前置完成用于隔离打卡单条知晓测试",
        });
      }
    }
    renderApp(["/todos"]);

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });

    const bell = screen.getByRole("button", { name: "通知" });
    expect(bell.querySelector("i")).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(bell);
    });
    const drawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(drawer).getByText("老师未上班打卡提醒")).toBeTruthy();

    // Rita 点击我已知晓 -> 移入已知晓并消除 Rita 的红点
    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "我已知晓" }));
    });
    await waitFor(() => {
      expect(within(drawer).getByText("暂无待确认的通知")).toBeTruthy();
      expect(bell.querySelector("i")).toBeNull();
    });

    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("tab", { name: /已知晓/ }));
    });
    expect(within(drawer).getByText(/我已知晓/)).toBeTruthy();

    // 关闭抽屉 -> 待办列表「知晓人」列实时出现 Rita 且不再显示「我已知晓」按钮
    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: /关闭/ }));
    });
    const checkinRow = screen.getByText("T. Destiny").closest("tr")!;
    expect(within(checkinRow.querySelector(".todos-acks-cell") as HTMLElement).getByText("Rita")).toBeTruthy();
    expect(within(checkinRow).queryByRole("button", { name: "我已知晓" })).toBeNull();

    // 切换为同样在提醒接收列表中的 TM (Tina) -> 该条已全局知晓，红点消失，抽屉「已知晓」展示「已知晓：Rita」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Tina" }));
    });
    expect(bell.querySelector("i")).toBeNull();
    expect(within(screen.getByText("T. Destiny").closest("tr")!).queryByRole("button", { name: "我已知晓" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const tinaDrawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(tinaDrawer).getByText("暂无待确认的通知")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(tinaDrawer).getByRole("tab", { name: /已知晓/ }));
    });
    expect(within(tinaDrawer).getByText("老师未上班打卡提醒")).toBeTruthy();
    expect(within(tinaDrawer).getByText(/已知晓：Rita/)).toBeTruthy();
    expect(within(tinaDrawer).queryByRole("button", { name: "我已知晓" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(within(tinaDrawer).getByRole("button", { name: /关闭/ }));
    });

    // 切为管理员验证「全部标为已知晓」可批量确认其余待知晓通知，且保留 Rita 首位知晓记录
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换管理员" }));
    });
    expect(bell.querySelector("i")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const adminDrawer = await screen.findByRole("dialog", { name: "通知" });
    await testAct(async () => {
      fireEvent.click(within(adminDrawer).getByRole("button", { name: "全部标为已知晓" }));
    });
    await waitFor(() => {
      expect(bell.querySelector("i")).toBeNull();
    });
    await testAct(async () => {
      fireEvent.click(within(adminDrawer).getByRole("button", { name: /关闭/ }));
    });
    expect(within(screen.getByText("T. Destiny").closest("tr")!.querySelector(".todos-acks-cell") as HTMLElement).getByText("Rita")).toBeTruthy();
  });

  it("8列原子化结构按Tab动态切列；跨组教务可直接代办离职通知与完成待办并记录代办标识", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const tm = data.accounts.find((a) => a.id === "u4")!; // Tina
    const t1 = data.teachers.find((t) => t.id === "t1")!;
    t1.tmAccountId = tm.id;

    const studentA = data.students[0];
    studentA.owner = opsA.name;
    studentA.ownerAccountId = opsA.id;
    const sample = data.lessons[0];
    data.lessons = [
      {
        ...sample,
        id: "todo-ui-future-lesson",
        studentId: studentA.id,
        teacherId: t1.id,
        date: "2099-03-01",
        time: "19:00",
        status: "未开始",
        deducted: false,
      },
    ];
    const effectiveDate = addDays(DEMO_TODAY, 6);
    demoRepository.execute({
      type: "teacher.offboard",
      teacherId: t1.id,
      effectiveDate,
      reason: "个人安排",
    });
    demoRepository.execute({
      type: "task.add",
      studentId: studentA.id,
      title: "跨组代办回访任务",
      owner: opsA.name,
    });

    renderApp(["/todos"]);

    // 切换到另一组教务 Roma
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Roma" }));
    });

    expect(await screen.findByRole("heading", { name: "待办事项" })).toBeTruthy();

    // 校验「待处理」Tab 8 列原子化表头（无冗余「状态与处理记录」列）
    const table = screen.getByRole("table");
    const pendingHeaders = within(table).getAllByRole("columnheader").map((th) => th.textContent?.trim());
    expect(pendingHeaders).toEqual([
      "类型",
      "学员",
      "老师",
      "事项说明",
      "负责人",
      "知晓人",
      "产生时间",
      "操作",
    ]);

    // 跨组学员为纯文本（不可直接点入其他组档案）
    const manualRow = screen.getByText("跨组代办回访任务").closest("tr")!;
    expect(within(manualRow).queryByRole("link", { name: studentA.name })).toBeNull();
    expect(within(manualRow).getByText(studentA.name)).toBeTruthy();

    // 离职通知行显示原子化生效日摘要与轻量「确认已通知」按钮
    const offboardRow = screen.getByText("离职通知").closest("tr")!;
    expect(within(offboardRow).getByText(new RegExp(`生效日 ${effectiveDate.slice(5)} · 1 节未结束课`))).toBeTruthy();

    // 1. Roma 直接确认已通知（代办）
    await testAct(async () => {
      fireEvent.click(within(offboardRow).getByRole("button", { name: "确认已通知" }));
    });
    const confirmDialog = await screen.findByRole("dialog", { name: "确认已通知学员老师离职" });
    expect(within(confirmDialog).getByText(/由你协助代办确认/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(confirmDialog).getByRole("button", { name: "确认已通知" }));
    });

    // 2. Roma 直接点击「完成」标记 Rita 的手动回访待办为已完成
    await testAct(async () => {
      fireEvent.click(within(manualRow).getByRole("button", { name: "完成" }));
    });
    const completeDialog = await screen.findByRole("dialog", { name: "标记待办已完成" });
    await testAct(async () => {
      fireEvent.change(within(completeDialog).getByRole("textbox"), {
        target: { value: "值班教务 Roma 已完成回访" },
      });
      fireEvent.click(within(completeDialog).getByRole("button", { name: "确认完成" }));
    });

    // 切换到「已完成」Tab，校验动态切列为 原负责人 / 实际处理人 / 处理说明
    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /已完成/ }));
    });
    const doneHeaders = within(screen.getByRole("table")).getAllByRole("columnheader").map((th) => th.textContent?.trim());
    expect(doneHeaders).toEqual([
      "类型",
      "学员",
      "老师",
      "事项说明",
      "原负责人",
      "实际处理人",
      "知晓人",
      "处理说明",
    ]);

    const doneRow = await screen.findByText("跨组代办回访任务");
    const doneTr = doneRow.closest("tr")!;
    expect(within(doneTr).getByText("代办")).toBeTruthy();
    expect(within(doneTr).getByText("Roma")).toBeTruthy();
    expect(within(doneTr).getByText("Rita")).toBeTruthy();
    expect(within(doneTr).getByText("值班教务 Roma 已完成回访")).toBeTruthy();
  });

  it("支持搜索筛选、StatCard 快捷筛选、TM 权限隔离与角色预览只读保护", async () => {
    const data = demoRepository.read();
    const tm = data.accounts.find((a) => a.id === "u4")!;
    const lesson = data.lessons.find(
      (l) => l.status === "待确认" && !l.attendanceFinal?.老师,
    )!;
    lesson.date = "2099-01-15";
    lesson.time = "17:50";
    lesson.duration = 25;
    lesson.status = "未开始";
    lesson.teacherIn = "";
    const teacher = data.teachers.find((t) => t.id === lesson.teacherId)!;
    teacher.tmAccountId = tm.id;
    demoRepository.execute({
      type: "lesson.attendance",
      id: lesson.id,
      person: "老师",
      result: "未到堂",
      at: "2099-01-15T17:52:00+08:00",
    });

    renderApp(["/todos"]);

    // 1. 切换为 TM (Tina)：可处理「老师未到堂」，不能处理教务专属待办（显示跨组只读）
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Tina" }));
    });
    const teacherAbsenceRow = (await screen.findByText("老师未到堂")).closest("tr")!;
    expect(within(teacherAbsenceRow).getByRole("button", { name: "完成" })).toBeTruthy();

    // 2. 搜索过滤 + 重置筛选
    const searchInput = screen.getByPlaceholderText("搜索学员、老师或内容");
    await testAct(async () => {
      fireEvent.change(searchInput, { target: { value: "回访学习情况" } });
    });
    expect(screen.getByText("回访学习情况")).toBeTruthy();
    expect(screen.queryByText("老师未到堂")).toBeNull();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    });
    expect(screen.getByText("老师未到堂")).toBeTruthy();

    // 3. 角色预览模式下禁用操作按钮
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "预览教务" }));
    });
    const manualRow = screen.getByText("回访学习情况").closest("tr")!;
    const completeBtn = within(manualRow).getByRole("button", { name: "完成" }) as HTMLButtonElement;
    expect(completeBtn.disabled).toBe(true);
  });

  it("值班教务或原负责人在待办表「知晓人」列点「我已知晓」后仅记录首位点击人，已完成列保持只读真实轨迹", async () => {
    const initial = demoRepository.read();
    for (const fb of initial.feedback) {
      if (fb.status !== "已完成") {
        demoRepository.execute({
          type: "feedback.customer",
          id: fb.id,
          progress: "已完成",
          result: "处理成功",
          note: "前置完成",
        });
      }
    }
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const studentA = data.students.find((s) => s.ownerAccountId === opsA.id || s.owner === opsA.name) ?? data.students[0];
    demoRepository.execute({
      type: "task.add",
      studentId: studentA.id,
      title: "跨组代办回访任务",
      owner: opsA.name,
    });
    demoRepository.execute({
      type: "task.add",
      studentId: studentA.id,
      title: "直接完成不补造知晓任务",
      owner: opsA.name,
    });

    renderApp(["/todos"]);

    // 1. 切换为值班/跨组教务 Roma：通知铃铛无 Rita 的打卡提醒，但可在待办页直接对两条待办点「我已知晓」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Roma" }));
    });
    const bell = screen.getByRole("button", { name: "通知" });
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const romaDrawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(romaDrawer).queryByText("老师未上班打卡提醒")).toBeNull();
    await testAct(async () => {
      fireEvent.click(within(romaDrawer).getByRole("button", { name: /关闭/ }));
    });

    const checkinRowRoma = (await screen.findByText("T. Destiny")).closest("tr")!;
    const manualRowRoma = screen.getByText("跨组代办回访任务").closest("tr")!;

    await testAct(async () => {
      fireEvent.click(within(checkinRowRoma).getByRole("button", { name: "我已知晓" }));
    });
    await waitFor(() => {
      expect(within(checkinRowRoma).queryByRole("button", { name: "我已知晓" })).toBeNull();
      expect(within(checkinRowRoma).getByText("Roma")).toBeTruthy();
    });

    await testAct(async () => {
      fireEvent.click(within(manualRowRoma).getByRole("button", { name: "我已知晓" }));
    });
    await waitFor(() => {
      expect(within(manualRowRoma).queryByRole("button", { name: "我已知晓" })).toBeNull();
      expect(within(manualRowRoma).getByText("Roma")).toBeTruthy();
    });

    // 直接完成「直接完成不补造知晓任务」（不点我已知晓）-> 保持真实轨迹，不伪造知晓人
    const directDoneRow = screen.getByText("直接完成不补造知晓任务").closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(directDoneRow).getByRole("button", { name: "完成" }));
    });
    const completeDialog = await screen.findByRole("dialog", { name: "标记待办已完成" });
    await testAct(async () => {
      fireEvent.change(within(completeDialog).getByRole("textbox"), {
        target: { value: "已直接电话沟通处理" },
      });
      fireEvent.click(within(completeDialog).getByRole("button", { name: "确认完成" }));
    });

    // 2. 切换为原负责人 Rita：Roma 已首位确认，同一行仅显示知晓人 Roma 且不再显示「我已知晓」按钮，铃铛同步移入「已知晓」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    expect(bell.querySelector("i")).toBeNull();

    const checkinRowRita = screen.getByText("T. Destiny").closest("tr")!;
    expect(within(checkinRowRita).getByText("Roma")).toBeTruthy();
    expect(within(checkinRowRita).queryByRole("button", { name: "我已知晓" })).toBeNull();

    await testAct(async () => {
      fireEvent.click(bell);
    });
    const ritaDrawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(ritaDrawer).getByText("暂无待确认的通知")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(ritaDrawer).getByRole("tab", { name: /已知晓/ }));
    });
    expect(within(ritaDrawer).getByText("老师未上班打卡提醒")).toBeTruthy();
    expect(within(ritaDrawer).getByText(/已知晓：Roma/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(ritaDrawer).getByRole("button", { name: /关闭/ }));
    });

    // 3. 预览模式禁用未确认行上的「我已知晓」按钮
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "预览教务" }));
    });
    const unackedSeedRow = screen.getByText("回访学习情况").closest("tr")!;
    const previewAckBtn = within(unackedSeedRow).getByRole("button", {
      name: "我已知晓",
    }) as HTMLButtonElement;
    expect(previewAckBtn.disabled).toBe(true);

    // 4. 「已完成」Tab 保持纯只读，无「我已知晓」按钮，直接完成的事项不伪造知晓记录
    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /已完成/ }));
    });
    const doneTable = screen.getByRole("table");
    expect(within(doneTable).queryByRole("button", { name: "我已知晓" })).toBeNull();
    const directDoneResultTr = (await screen.findByText("直接完成不补造知晓任务")).closest("tr")!;
    const directDoneCells = within(directDoneResultTr).getAllByRole("cell");
    // 已完成 8 列中第 7 列（索引 6）为「知晓人」
    expect(directDoneCells[6].textContent?.trim()).toBe("—");
  });

  it("统计卡片口径与筛选项一致并清空前置条件；同步异常按单条知晓、仅记录首位点击人、待分配TM文案与财务权限校验", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const opsB = data.accounts.find((a) => a.id === "u3")!; // Roma
    const tm = data.accounts.find((a) => a.id === "u4")!; // Tina
    const lesson = data.lessons.find(
      (l) => l.status === "待确认" && !l.attendanceFinal?.老师,
    )!;
    const teacher = data.teachers.find((t) => t.id === lesson.teacherId)!;
    const assignedLesson = data.lessons.find(
      (l) => l.id !== lesson.id && l.teacherId !== lesson.teacherId && l.status === "待确认",
    )!;
    const assignedTeacher = data.teachers.find((t) => t.id === assignedLesson.teacherId)!;
    // 在执行 execute 前设置好两位老师的直属 TM（一位未分配、一位已分配）
    lesson.date = "2099-01-15";
    lesson.time = "17:45";
    lesson.duration = 25;
    lesson.status = "未开始";
    lesson.teacherIn = "";
    assignedLesson.date = "2099-01-15";
    assignedLesson.time = "17:50";
    assignedLesson.duration = 25;
    assignedLesson.status = "未开始";
    assignedLesson.teacherIn = "";
    teacher.tmAccountId = undefined;
    assignedTeacher.tmAccountId = tm.id;
    demoRepository.execute({
      type: "lesson.attendance",
      id: lesson.id,
      person: "老师",
      result: "未到堂",
      at: "2099-01-15T17:47:00+08:00",
    });
    demoRepository.execute({
      type: "lesson.attendance",
      id: assignedLesson.id,
      person: "老师",
      result: "未到堂",
      at: "2099-01-15T17:52:00+08:00",
    });
    // 为 TM 专属待办「请假审批」准备一条未分配 TM 和一条有直属 TM 的待审批请假
    demoRepository.execute({
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "time_range",
        start: "2099-05-01T18:00",
        end: "2099-05-01T20:00",
        reason: "未分配TM老师请假审批",
      },
    });
    demoRepository.execute({
      type: "leave.request",
      leave: {
        teacherId: assignedTeacher.id,
        mode: "time_range",
        start: "2099-05-02T18:00",
        end: "2099-05-02T20:00",
        reason: "有直属TM老师请假审批",
      },
    });
    // 为同一条未打卡待办写入 3 人知晓记录，校验仅保留首位点击人
    demoRepository.execute({
      type: "notification.ack",
      id: "checkin:chk-seed-alert-t2",
      operator: "管理员",
      operatorAccountId: "u1",
    });
    demoRepository.execute({
      type: "notification.ack",
      id: "checkin:chk-seed-alert-t2",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    });
    demoRepository.execute({
      type: "notification.ack",
      id: "checkin:chk-seed-alert-t2",
      operator: opsB.name,
      operatorAccountId: opsB.id,
    });

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Roma" }));
    });

    const summary = await screen.findByLabelText("待办概览");
    const opsCard = within(summary).getByText("教务侧待办").closest(".stat-card")!;
    const tmCard = within(summary).getByText("TM 侧待办").closest(".stat-card")!;
    const opsExpected = Number(opsCard.querySelector(".stat-value")?.textContent?.trim() || 0);
    const tmExpected = Number(tmCard.querySelector(".stat-value")?.textContent?.trim() || 0);
    expect(opsExpected).toBeGreaterThan(1);
    expect(tmExpected).toBeGreaterThan(1);

    // 先输入搜索词干扰，再点击「教务侧待办」-> 自动清空搜索词并严格匹配卡片数字
    const searchInput = screen.getByPlaceholderText("搜索学员、老师或内容");
    await testAct(async () => {
      fireEvent.change(searchInput, { target: { value: "不存在关键词" } });
    });
    expect(screen.getByText(/显示 0 \/ 共/)).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(opsCard);
    });
    expect(screen.getByText(new RegExp(`显示 ${opsExpected} / 共`))).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(tmCard);
    });
    expect(screen.getByText(new RegExp(`显示 ${tmExpected} / 共`))).toBeTruthy();

    // 切回全量验证：连续多次 ack 仅保留首位点击人「管理员」，且其他人也不再展示「我已知晓」按钮
    await testAct(async () => {
      fireEvent.click(within(summary).getByText("全局待处理").closest(".stat-card")!);
    });
    const ackedCheckinRow = screen
      .getAllByText("T. Destiny")
      .map((el) => el.closest("tr")!)
      .find((tr) => within(tr).queryByText("未上班打卡"))!;
    expect(within(ackedCheckinRow).getByText("管理员")).toBeTruthy();
    expect(within(ackedCheckinRow).queryByRole("button", { name: "我已知晓" })).toBeNull();
    expect(screen.queryByText("管理员 等 3 人")).toBeNull();

    // 教务视角下「老师未到堂」已开放协同，可直接点「完成」
    const teaAbsRows = screen.getAllByText("老师未到堂").map((el) => el.closest("tr")!);
    expect(within(teaAbsRows[0]).getByRole("button", { name: "完成" })).toBeTruthy();

    // 无直属 TM 与有直属 TM 的 TM 专属待办（「请假审批」）分别展示「待分配 TM」与「仅直属 TM 处理」
    const leaveReviewRows = screen.getAllByText("请假审批").map((el) => el.closest("tr")!);
    const actionTexts = leaveReviewRows.map(
      (tr) => tr.querySelector(".todos-actions")?.textContent?.trim(),
    );
    expect(actionTexts).toContain("待分配 TM");
    expect(actionTexts).toContain("仅直属 TM 处理");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    expect(await screen.findByText("仅直属 TM 处理")).toBeTruthy();

    // 切为管理员：/todos 不再展示「同步异常」也不含「同步异常/管理员」筛选项；铃铛通知仍保留「课程同步需要处理」并支持「我已知晓」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换管理员" }));
    });
    expect(screen.queryByText("同步异常")).toBeNull();
    expect(screen.queryByText("可用时间冲突")).toBeNull();
    const adminKindTrigger = screen.getByLabelText("待办类型筛选");
    await testAct(async () => {
      fireEvent.click(adminKindTrigger);
    });
    expect(screen.queryByRole("option", { name: "同步异常" })).toBeNull();
    expect(screen.queryByRole("option", { name: "可用时间冲突" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(adminKindTrigger);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });
    const adminRoleTrigger = screen.getByLabelText("负责角色筛选");
    await testAct(async () => {
      fireEvent.click(adminRoleTrigger);
    });
    expect(screen.queryByRole("option", { name: "管理员" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(adminRoleTrigger);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    const bell = screen.getByRole("button", { name: "通知" });
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const adminDrawer = await screen.findByRole("dialog", { name: "通知" });
    const syncCard = within(adminDrawer)
      .getByText("课程同步需要处理")
      .closest(".notif-card") as HTMLElement;
    expect(within(syncCard).getByRole("button", { name: "去同步管理" })).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(syncCard).getByRole("button", { name: "我已知晓" }));
    });
    await waitFor(() => {
      expect(within(adminDrawer).queryByText("课程同步需要处理")).toBeNull();
    });
    await testAct(async () => {
      fireEvent.click(within(adminDrawer).getByRole("tab", { name: /已知晓/ }));
    });
    const ackedSyncCard = within(adminDrawer)
      .getByText("课程同步需要处理")
      .closest(".notif-card") as HTMLElement;
    expect(within(ackedSyncCard).queryByRole("button", { name: "我已知晓" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(within(adminDrawer).getByRole("button", { name: /关闭/ }));
    });

    // 切为财务角色：可阅读 /todos，且通知铃铛红点与抽屉为空（不泄露打卡/老师变动通知）
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换财务" }));
    });
    expect(await screen.findByRole("heading", { name: "待办事项" })).toBeTruthy();
    expect(bell.querySelector("i")).toBeNull();
  });

  it("待办类型筛选支持按取消课核实与兜底其他跟进精准过滤，退费不再产生待办", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const studentA = data.students.find((s) => s.ownerAccountId === opsA.id || s.owner === opsA.name) ?? data.students[0];
    const lesson = data.lessons.find((l) => l.studentId === studentA.id && l.status === "未开始") ?? data.lessons[0];

    // 取消课核实（真实 sourceType: "lesson"）
    demoRepository.execute({
      type: "lesson.cancel",
      id: lesson.id,
      reason: "测试取消课核实",
      responsibility: "平台",
    });
    // V3：退费前先取消其余未开始课程
    for (const other of demoRepository
      .read()
      .lessons.filter((l) => l.studentId === studentA.id && l.status === "未开始")) {
      demoRepository.execute({
        type: "lesson.cancel",
        id: other.id,
        responsibility: "学员",
        kind: "退费",
        outcomeCategory: "student_refund",
        reason: "退费前取消未开始课程",
      });
    }
    // 退费操作不再产生「退费停用」待办
    demoRepository.execute({
      type: "student.lifecycle",
      studentId: studentA.id,
      status: "退费",
      reason: "测试退费不生成待办",
    });

    renderApp(["/todos"]);
    expect(await screen.findByRole("heading", { name: "待办事项" })).toBeTruthy();
    expect(screen.queryByText(/退款停用：/)).toBeNull();

    // 通知抽屉中应同步展示「取消课核实」与「退费停用」通知卡片
    const notifBell = screen.getByRole("button", { name: "通知" });
    await testAct(async () => {
      fireEvent.click(notifBell);
    });
    const drawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(drawer).getByText("取消课核实")).toBeTruthy();
    expect(within(drawer).getByText("退费停用")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: /关闭/ }));
    });

    // 1. 类型多选：从「全部类型」点选「取消课核实」-> 仅展示取消课核实；再勾「其他跟进」-> 同时展示两类；点「全部类型」或全取消勾选回退全量
    const kindTrigger = screen.getByLabelText("待办类型筛选");
    await testAct(async () => {
      fireEvent.click(kindTrigger);
    });
    expect(screen.queryByRole("option", { name: "退费停用" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "取消课核实" }));
    });
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    expect(screen.queryByText("回访学习情况")).toBeNull();
    expect(kindTrigger.textContent).toBe("取消课核实");

    // 多选叠加「其他跟进」：两条同时保留展示，且触发器显示多选文案
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "其他跟进" }));
    });
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    expect(screen.getByText("回访学习情况")).toBeTruthy();
    expect(kindTrigger.textContent).toContain("取消课核实");
    expect(kindTrigger.textContent).toContain("其他跟进");

    // 取消勾选「取消课核实」-> 仅剩「其他跟进」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "取消课核实" }));
    });
    expect(screen.getByText("回访学习情况")).toBeTruthy();
    expect(screen.queryByText("核实取消课程课时")).toBeNull();

    // 再点回「全部类型」-> 重置为全部数据
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "全部类型" }));
    });
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    expect(screen.getByText("回访学习情况")).toBeTruthy();
    expect(kindTrigger.textContent).toBe("全部类型");

    // 单选「取消课核实」后再次点取消勾选，空选自动回落到「全部类型」
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "取消课核实" }));
    });
    expect(screen.queryByText("回访学习情况")).toBeNull();
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "取消课核实" }));
    });
    expect(kindTrigger.textContent).toBe("全部类型");
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    expect(screen.getByText("回访学习情况")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(kindTrigger);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    // 2. 角色多选：支持仅勾 TM 侧、叠加教务侧恢复合集、点「全部角色」回全部
    demoRepository.execute({
      type: "leave.request",
      leave: {
        teacherId: data.teachers[0].id,
        mode: "time_range",
        start: "2099-06-01T18:00",
        end: "2099-06-01T20:00",
        reason: "测试多选角色TM审批",
      },
    });
    const findByFactSummary = (text: string) =>
      screen.getByText(
        (_content, node) =>
          Boolean(node?.classList.contains("todos-fact-title")) &&
          node?.textContent === text,
      );

    const roleTrigger = screen.getByLabelText("负责角色筛选");
    await testAct(async () => {
      fireEvent.click(roleTrigger);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "TM 侧（含协同）" }));
    });
    expect(findByFactSummary("请假 2 小时（06-01 18:00–20:00）· 无已排课")).toBeTruthy();
    expect(screen.queryByText("核实取消课程课时")).toBeNull();

    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "教务侧（含协同）" }));
    });
    expect(findByFactSummary("请假 2 小时（06-01 18:00–20:00）· 无已排课")).toBeTruthy();
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    expect(roleTrigger.textContent).toContain("教务侧（含协同）");
    expect(roleTrigger.textContent).toContain("TM 侧（含协同）");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "全部角色" }));
    });
    expect(roleTrigger.textContent).toBe("全部角色");
    expect(findByFactSummary("请假 2 小时（06-01 18:00–20:00）· 无已排课")).toBeTruthy();
    expect(screen.getByText("核实取消课程课时")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(roleTrigger);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    // 点击顶部「TM 侧待办」统计卡片 -> 负责角色筛选自动联动为「TM 侧（含协同）」
    const summary = screen.getByLabelText("待办概览");
    await testAct(async () => {
      fireEvent.click(within(summary).getByText("TM 侧待办").closest(".stat-card")!);
    });
    expect(roleTrigger.textContent).toBe("TM 侧（含协同）");
    expect(screen.queryByText("核实取消课程课时")).toBeNull();
  });

  it("点击「受影响课程」仅展示精确受影响课次，并可一键切换查看该学员全部课程", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const student = data.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = data.teachers[0];
    const sample = data.lessons[0];
    data.lessons = [
      {
        ...sample,
        id: "l-leave-impacted",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2099-04-10",
        time: "19:00",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
      {
        ...sample,
        id: "l-leave-unrelated",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2099-04-20",
        time: "20:00",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
    ];
    demoRepository.execute({
      type: "teacher.leave",
      teacherId: teacher.id,
      start: "2099-04-10",
      end: "2099-04-10",
      reason: "个人事务",
    });

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });

    const leaveRow = (await screen.findByText("04-10 请假 · 涉及 1 节已排课")).closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(leaveRow).getByRole("button", { name: "受影响课程" }));
    });

    // 进入上课记录页：顶部提示受影响课程（1 节），列表中只显示 l-leave-impacted，不含 l-leave-unrelated
    expect(await screen.findByText(/受影响课程（1 节）/)).toBeTruthy();
    expect(screen.getByRole("row", { name: "课程 l-leave-impacted" })).toBeTruthy();
    expect(screen.queryByRole("row", { name: "课程 l-leave-unrelated" })).toBeNull();

    // 点击「查看该学员全部课程」恢复显示该学员全部 2 节课
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "查看该学员全部课程" }));
    });
    expect(await screen.findByRole("row", { name: "课程 l-leave-unrelated" })).toBeTruthy();
    expect(screen.getByRole("row", { name: "课程 l-leave-impacted" })).toBeTruthy();
  });

  it("老师提交请假/取消课后在 TM 通知与待办列表显示「去审批」，审批通过（Option B）后保留原课未开始并生成 CS 通知待办", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const tm = data.accounts.find((a) => a.id === "u4")!; // Tina
    const t1 = data.teachers.find((t) => t.id === "t1")!;
    t1.tmAccountId = tm.id;

    const studentA = data.students[0];
    studentA.owner = opsA.name;
    studentA.ownerAccountId = opsA.id;
    const sample = data.lessons[0];
    data.lessons = [
      {
        ...sample,
        id: "leave-review-ui-lesson",
        studentId: studentA.id,
        teacherId: t1.id,
        date: "2099-03-10",
        time: "19:00",
        duration: 25,
        status: "未开始",
        deducted: false,
        leaveFlag: false,
      },
    ];
    demoRepository.execute({
      type: "leave.request",
      leave: {
        teacherId: t1.id,
        mode: "lessons",
        lessonIds: ["leave-review-ui-lesson"],
        reason: "家中有事申请取消本节",
      },
    });

    renderApp(["/todos"]);

    // 切换到直属 TM (Tina)
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Tina" }));
    });

    // 1. 通知铃铛包含「老师提交取消课申请」
    const bell = screen.getByRole("button", { name: "通知" });
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const drawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(drawer).getByText("老师提交取消课申请")).toBeTruthy();
    expect(within(drawer).getByText(/申请取消 1 节课/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: /关闭/ }));
    });

    // 2. 待办列表中仅展示「申请取消 1 节课」，不混入手填原因 -> 打开审批弹窗后可查看详情 -> 勾选豁免并审批通过
    expect(screen.queryByText(/家中有事申请取消本节/)).toBeNull();
    const reviewRow = screen.getByText("申请取消 1 节课").closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(reviewRow).getByRole("button", { name: "去审批" }));
    });
    const modal = await screen.findByRole("dialog", { name: "审批老师取消课申请" });
    expect(within(modal).getByText("家中有事申请取消本节")).toBeTruthy();
    expect(within(modal).getByText(new RegExp(studentA.name))).toBeTruthy();
    fireEvent.click(within(modal).getByRole("checkbox", { name: /特殊情况豁免老师取消扣款/ }));
    fireEvent.change(within(modal).getByPlaceholderText(/同意请假/), {
      target: { value: "情况属实予以豁免" },
    });
    await testAct(async () => {
      fireEvent.click(within(modal).getByRole("button", { name: "审批通过" }));
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "审批老师取消课申请" })).toBeNull();
    });

    // 3. 校验 Option B（课程仍为「未开始」且标记 leaveFlag），且生成了 CS「老师请假」待办
    const after = demoRepository.read();
    const targetLesson = after.lessons.find((l) => l.id === "leave-review-ui-lesson")!;
    expect(targetLesson.status).toBe("未开始");
    expect(targetLesson.leaveFlag).toBe(true);
    expect(after.leaves[0]?.status).toBe("已通过");
    expect(after.leaves[0]?.waiveCancelPenalty).toBe(true);
    expect(after.leaves[0]?.reviewNote).toBe("情况属实予以豁免");
    const csRow = screen.getByText(/涉及 1 节已排课/).closest("tr")!;
    expect(within(csRow).getByText("老师请假")).toBeTruthy();
    expect(within(csRow).getByText(studentA.name)).toBeTruthy();
  });

  it("支持 24h 内请假/课中网络异常筛选、跳转网络明细页签与标记完成，以及 legacy ?kind=teacher_leave 兼容", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${DEMO_TODAY}T17:55:00+08:00`));
    try {
      const data = demoRepository.read();
      const opsA = data.accounts.find((a) => a.id === "u2")!;
      const tm = data.accounts.find((a) => a.id === "u4")!;
      const t1 = data.teachers[0]!;
      t1.tmAccountId = tm.id;
      const studentA = data.students.find((s) => s.ownerAccountId === opsA.id)!;
      const sample = data.lessons[0]!;

      data.lessons = [
        {
          ...sample,
          id: "ui-net-lesson",
          studentId: studentA.id,
          teacherId: t1.id,
          date: DEMO_TODAY,
          time: "17:45",
          duration: 25,
          status: "未开始",
          networkAlertAt: `${DEMO_TODAY}T17:52:00+08:00`,
          networkAlertSides: ["老师", "学员"],
        },
        {
          ...sample,
          id: "ui-urgent-leave-lesson",
          studentId: studentA.id,
          teacherId: t1.id,
          date: DEMO_TODAY,
          time: "20:00",
          duration: 25,
          status: "未开始",
          leaveFlag: false,
        },
        {
          ...sample,
          id: "ui-adv-leave-lesson",
          studentId: studentA.id,
          teacherId: t1.id,
          date: addDays(DEMO_TODAY, 4),
          time: "20:00",
          duration: 25,
          status: "未开始",
          leaveFlag: false,
        },
      ];
      demoRepository.execute({
        type: "teacher.leave",
        teacherId: t1.id,
        mode: "lessons",
        lessonIds: ["ui-urgent-leave-lesson"],
        reason: "24h内突发状况",
      });
      demoRepository.execute({
        type: "teacher.leave",
        teacherId: t1.id,
        mode: "lessons",
        lessonIds: ["ui-adv-leave-lesson"],
        reason: "提前安排请假",
      });

      // 1. 访问 ?kind=teacher_leave 兼容展开两个请假筛选项
      const firstView = renderApp(["/todos?kind=teacher_leave"]);
      await testAct(async () => {
        fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
      });
      const kindTrigger = screen.getByLabelText("待办类型筛选");
      expect(kindTrigger.textContent).toContain("24h内临时请假");
      expect(kindTrigger.textContent).toContain("老师请假（24h外）");
      expect(screen.getByText("24h内临时请假")).toBeTruthy();
      expect(screen.getByText("老师请假")).toBeTruthy();
      firstView.unmount();

      // 2. 筛选「课中网络异常」-> 点「网络明细」直达课程网络页签
      const netView = renderApp(["/todos?kind=in_class_network"]);
      await testAct(async () => {
        fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
      });
      const netRow = (await screen.findByText(/老师、学员网络波动\/断线/)).closest("tr")!;
      await testAct(async () => {
        fireEvent.click(within(netRow).getByRole("button", { name: "网络明细" }));
      });
      const networkTab = await screen.findByRole("tab", { name: "网络情况" });
      expect(networkTab.getAttribute("aria-selected")).toBe("true");
      netView.unmount();

      // 3. 在待办页标记「课中网络异常」为已完成 -> 触发 lesson.networkAlert.resolve 并移出待处理
      renderApp(["/todos?kind=in_class_network"]);
      await testAct(async () => {
        fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
      });
      const resolveRow = (await screen.findByText(/老师、学员网络波动\/断线/)).closest("tr")!;
      await testAct(async () => {
        fireEvent.click(within(resolveRow).getByRole("button", { name: "完成" }));
      });
      const completeDialog = await screen.findByRole("dialog", { name: "标记待办已完成" });
      await testAct(async () => {
        fireEvent.click(within(completeDialog).getByRole("button", { name: "确认完成" }));
      });
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "标记待办已完成" })).toBeNull();
      });
      expect(screen.queryByText(/老师、学员网络波动\/断线/)).toBeNull();
      expect(
        demoRepository.read().lessons.find((l) => l.id === "ui-net-lesson")?.networkHandled,
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("学员中心与档案页展示 14 天红黄预警标及筛选，且教务完成预警待办后红黄标仍保留", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!;
    const flaggedStudent = data.students.find((s) => s.ownerAccountId === opsA.id && s.status === "在读")!;
    const cleanStudent = data.students.find((s) => s.id !== flaggedStudent.id && s.ownerAccountId === opsA.id && s.status === "在读")!;
    flaggedStudent.name = "风险预警测试生";
    cleanStudent.name = "正常无预警测试生";
    const sample = data.lessons[0]!;

    // 给 flaggedStudent 造 4 次 >3h 学员取消 + 2 次实课缺席 + 1 次 <3h 未豁免取消(=3 次缺席)
    data.lessons = [
      ...[1, 2, 3, 4].map((n) => ({
        ...sample,
        id: `ui-risk-c-${n}`,
        studentId: flaggedStudent.id,
        date: addDays(DEMO_TODAY, -n),
        time: "18:00",
        status: "已取消" as const,
        attendance: "正常" as const,
        cancellation: {
          kind: "学员请假",
          responsibility: "学员" as const,
          at: `${addDays(DEMO_TODAY, -n - 1)}T10:00:00+08:00`,
          waived: false,
        },
      })),
      {
        ...sample,
        id: "ui-risk-a-1",
        studentId: flaggedStudent.id,
        date: addDays(DEMO_TODAY, -6),
        time: "19:00",
        status: "缺席" as const,
        attendance: "学员缺席" as const,
        studentAttendance: ["缺席"],
        teacherAttendance: ["正常"],
      },
      {
        ...sample,
        id: "ui-risk-a-2",
        studentId: flaggedStudent.id,
        date: addDays(DEMO_TODAY, -5),
        time: "19:00",
        status: "已完成" as const,
        attendance: "学员缺席" as const,
        studentAttendance: ["缺席"],
        teacherAttendance: ["正常"],
      },
      {
        ...sample,
        id: "ui-risk-a-3h",
        studentId: flaggedStudent.id,
        date: DEMO_TODAY,
        time: "18:00",
        status: "已取消" as const,
        attendance: "正常" as const,
        cancellation: {
          kind: "学员请假",
          responsibility: "学员" as const,
          at: `${DEMO_TODAY}T16:30:00+08:00`,
          waived: false,
        },
      },
    ];
    // 触发一次 student.lifecycle / lesson.incident 之外？直接在待办里通过写入同源 risk 任务并完成后校验持久显示
    data.tasks = [
      {
        id: "ui-risk-task-cancel",
        studentId: flaggedStudent.id,
        title: `学员请假频繁预警：${flaggedStudent.name}`,
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: "",
        note: "近 14 天学员原因取消 4 次（预警黄标），请及时回访跟进。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T09:00:00+08:00`,
        sourceType: "risk",
        sourceId: `student-risk:cancel:${flaggedStudent.id}:ui-risk-c-1`,
        lessonIds: ["ui-risk-c-4", "ui-risk-c-3", "ui-risk-c-2", "ui-risk-c-1"],
      },
      {
        id: "ui-risk-task-absence",
        studentId: flaggedStudent.id,
        title: `学员缺席频繁高危：${flaggedStudent.name}`,
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: "",
        note: "近 14 天学员缺席 3 次（高危红标），请及时回访跟进。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T09:05:00+08:00`,
        sourceType: "risk",
        sourceId: `student-risk:absence:${flaggedStudent.id}:ui-risk-a-3h`,
        lessonIds: ["ui-risk-a-1", "ui-risk-a-2", "ui-risk-a-3h"],
      },
    ];

    // 1. 先在待办页完成红标待办
    const todosView = renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    expect(screen.getByText("缺席频繁")).toBeTruthy();
    expect(screen.getByText("请假频繁")).toBeTruthy();
    const absenceRow = screen.getByText(/近 14 天学员缺席 3 次/).closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(absenceRow).getByRole("button", { name: "完成" }));
    });
    const completeDialog = await screen.findByRole("dialog", { name: "标记待办已完成" });
    await testAct(async () => {
      fireEvent.click(within(completeDialog).getByRole("button", { name: "确认完成" }));
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "标记待办已完成" })).toBeNull();
    });
    todosView.unmount();

    // 2. 即使红标跟进待办已完成，在学员列表中仍继续保留红黄标，并可用「预警标签筛选」过滤
    const studentsView = renderApp(["/students"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    const flaggedRow = (await screen.findByRole("link", { name: flaggedStudent.name })).closest("tr")!;
    expect(within(flaggedRow).getByText("高危红标")).toBeTruthy();
    expect(within(flaggedRow).getByText("预警黄标")).toBeTruthy();
    expect(screen.getByRole("link", { name: cleanStudent.name })).toBeTruthy();

    const riskSelect = screen.getByLabelText("预警标签筛选");
    await testAct(async () => {
      fireEvent.click(riskSelect);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "高危红标（缺席频繁）" }));
    });
    expect(screen.getByRole("link", { name: flaggedStudent.name })).toBeTruthy();
    expect(screen.queryByRole("link", { name: cleanStudent.name })).toBeNull();
    studentsView.unmount();

    // 3. 进入学员详情页，同样继续保留高危红标与预警黄标
    renderApp([`/students/${flaggedStudent.id}`]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    expect(await screen.findByText(/高危红标 · 近14天缺席 3 次/)).toBeTruthy();
    expect(screen.getByText(/预警黄标 · 近14天请假 4 次/)).toBeTruthy();
  });

  it("负责人列统一采用 [角色] 人名 结构，组别收进悬停提示并明确展示待分配", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(`${DEMO_TODAY}T17:55:00+08:00`));
    try {
      const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const tm = data.accounts.find((a) => a.id === "u4")!; // Tina
    const tAssigned = data.teachers[0]!;
    tAssigned.tmAccountId = tm.id;
    const tUnassigned = data.teachers[1]!;
    delete tUnassigned.tmAccountId;
    const studentA = data.students.find((s) => s.ownerAccountId === opsA.id)!;
    const sample = data.lessons[0]!;

      data.lessons = [
        {
          ...sample,
          id: "owner-col-coop-assigned",
          studentId: studentA.id,
          teacherId: tAssigned.id,
          date: DEMO_TODAY,
          time: "17:45",
          duration: 25,
          status: "未开始",
          teacherIn: "",
          studentIn: "",
          classInAttendanceReceived: false,
          attendanceFinal: undefined,
          attendanceHandled: undefined,
          attendanceMessages: { 老师: `${DEMO_TODAY}T17:50:00+08:00` },
        },
        {
          ...sample,
          id: "owner-col-coop-unassigned-tm",
          studentId: studentA.id,
          teacherId: tUnassigned.id,
          date: DEMO_TODAY,
          time: "18:30",
          duration: 25,
          status: "未开始",
          teacherIn: "",
          studentIn: "",
          classInAttendanceReceived: false,
          attendanceFinal: undefined,
          attendanceHandled: undefined,
          attendanceMessages: { 老师: `${DEMO_TODAY}T18:35:00+08:00` },
        },
        {
          ...sample,
          id: "owner-col-ops-only",
          studentId: studentA.id,
          teacherId: tAssigned.id,
          date: addDays(DEMO_TODAY, 3),
          time: "20:00",
          duration: 25,
          status: "未开始",
          teacherIn: "",
          studentIn: "",
          classInAttendanceReceived: false,
          attendanceFinal: undefined,
          attendanceHandled: undefined,
        },
      ];
    data.tasks = [
      {
        id: "owner-col-task-ops",
        studentId: studentA.id,
        teacherId: tAssigned.id,
        title: "通知学员老师请假",
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: addDays(DEMO_TODAY, 3),
        note: "负责人单教务展示校验",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T10:00:00+08:00`,
        sourceType: "teacher",
        sourceId: `leave:owner-test:${addDays(DEMO_TODAY, 3)}`,
        lessonIds: ["owner-col-ops-only"],
      },
    ];
    data.leaves = [
      {
        id: "owner-col-tm-assigned",
        teacherId: tAssigned.id,
        mode: "time_range",
        start: `${addDays(DEMO_TODAY, 4)}T18:00`,
        end: `${addDays(DEMO_TODAY, 4)}T19:00`,
        reason: "校验有直属TM展示",
        status: "待审批",
        source: "teacher",
        submittedAt: `${DEMO_TODAY}T11:00:00+08:00`,
      },
      {
        id: "owner-col-tm-unassigned",
        teacherId: tUnassigned.id,
        mode: "time_range",
        start: `${addDays(DEMO_TODAY, 5)}T18:00`,
        end: `${addDays(DEMO_TODAY, 5)}T19:00`,
        reason: "校验无直属TM展示",
        status: "待审批",
        source: "teacher",
        submittedAt: `${DEMO_TODAY}T11:05:00+08:00`,
      },
    ];
    data.teacherCheckIns = [];

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换管理员" }));
    });

    // 1. 协同待办（教务 + TM）：两行对齐，悬停教务行立即按 UI 规范气泡展示组别，无 TM 时显式展示待分配
    const coopAssignedRow = (await screen.findByText(/17:45 开课未进教室/)).closest("tr")!;
    const coopLines = Array.from(coopAssignedRow.querySelectorAll(".todos-owner-line"));
    expect(coopLines).toHaveLength(2);
    expect(coopLines[0]?.textContent).toBe(`教务${opsA.name}`);
    expect(coopLines[0]?.getAttribute("title")).toBeNull();
    expect(coopLines[1]?.textContent).toBe(`TM${tm.name}`);

    fireEvent.mouseEnter(coopLines[0]!);
    const coopTooltip = screen.getByRole("tooltip");
    expect(coopTooltip.textContent).not.toContain("队伍 / 组别");
    expect(coopTooltip.textContent).toContain("A队");
    fireEvent.mouseLeave(coopLines[0]!);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    fireEvent.mouseEnter(coopLines[1]!);
    expect(screen.queryByRole("tooltip")).toBeNull();

    const coopUnassignedRow = screen.getByText(/18:30 开课未进教室/).closest("tr")!;
    const coopUnassignedLines = Array.from(coopUnassignedRow.querySelectorAll(".todos-owner-line"));
    expect(coopUnassignedLines).toHaveLength(2);
    expect(coopUnassignedLines[1]?.textContent).toBe("TM待分配");
    expect(coopUnassignedLines[1]?.querySelector(".is-unassigned")).toBeTruthy();

    // 2. 仅 TM 待办：单行展示「TM + 人名 / 待分配」，不出现「待分配 TM」重复字样，且悬停不弹气泡
    const tmAssignedRow = screen
      .getByText(
        (_content, node) =>
          Boolean(node?.classList.contains("todos-fact-title")) &&
          node?.textContent ===
            `请假 1 小时（${addDays(DEMO_TODAY, 4).slice(5)} 18:00–19:00）· 无已排课`,
      )
      .closest("tr")!;
    const tmAssignedLines = Array.from(tmAssignedRow.querySelectorAll(".todos-owner-line"));
    expect(tmAssignedLines).toHaveLength(1);
    expect(tmAssignedLines[0]?.textContent).toBe(`TM${tm.name}`);
    fireEvent.mouseEnter(tmAssignedLines[0]!);
    expect(screen.queryByRole("tooltip")).toBeNull();

    const tmUnassignedRow = screen
      .getByText(
        (_content, node) =>
          Boolean(node?.classList.contains("todos-fact-title")) &&
          node?.textContent ===
            `请假 1 小时（${addDays(DEMO_TODAY, 5).slice(5)} 18:00–19:00）· 无已排课`,
      )
      .closest("tr")!;
    const tmUnassignedLines = Array.from(tmUnassignedRow.querySelectorAll(".todos-owner-line"));
    expect(tmUnassignedLines).toHaveLength(1);
    expect(tmUnassignedLines[0]?.textContent).toBe("TM待分配");
    expect(tmUnassignedRow.querySelector(".todos-owner-cell")?.textContent).not.toContain("待分配 TM");

    // 3. 仅教务待办：单行展示「教务 + 人名」，悬停立即以 @crazytalk/ui Tooltip 展示队伍/组别
    const opsOnlyRow = screen.getByText(/涉及 1 节已排课/).closest("tr")!;
    const opsLines = Array.from(opsOnlyRow.querySelectorAll(".todos-owner-line"));
    expect(opsLines).toHaveLength(1);
    expect(opsLines[0]?.textContent).toBe(`教务${opsA.name}`);
    expect(opsLines[0]?.getAttribute("title")).toBeNull();

    fireEvent.mouseEnter(opsLines[0]!);
    const opsTooltip = screen.getByRole("tooltip");
    expect(opsTooltip.textContent).not.toContain("队伍 / 组别");
    expect(opsTooltip.textContent).toContain("A队");
    fireEvent.mouseLeave(opsLines[0]!);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("事项说明与处理说明移除原生 title 并限制最多两行，仅在实际截断时弹出 UI 规范气泡", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const student = data.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = data.teachers[0]!;
    const sample = data.lessons[0]!;

    const leaveDate = addDays(DEMO_TODAY, 3);
    const regularSummary = `请假 2 小时（${leaveDate.slice(5)} 18:00–20:00）· 无已排课`;
    const regularReason =
      "家人临时体检陪护需请假两小时，请教务提前协调该时段学员改期或安排其他同级外教代课";
    const taskOtherTitle = "核实取消课程课时";
    const taskOtherSummary =
      `${DEMO_TODAY} 19:00：平台原因，需要核对教师端网络日志与补课权益归属后再确认是否扣减课时`;
    const completedResult =
      "已与家长电话沟通确认原因并完成补课预约，后续两周保持原定周六 10:00 固定时段上课。";

    data.lessons = [sample];
    data.leaves = [
      {
        id: "clamp-test-leave-review",
        teacherId: teacher.id,
        mode: "time_range",
        start: `${leaveDate}T18:00`,
        end: `${leaveDate}T20:00`,
        reason: regularReason,
        status: "待审批",
        source: "teacher",
        submittedAt: `${DEMO_TODAY}T10:00:00+08:00`,
      },
    ];
    data.teacherCheckIns = [];
    data.tasks = [
      {
        id: "clamp-test-task-other",
        studentId: student.id,
        teacherId: teacher.id,
        title: taskOtherTitle,
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: DEMO_TODAY,
        note: taskOtherSummary,
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T09:00:00+08:00`,
        sourceType: "lesson",
        sourceId: sample.id,
        lessonIds: [sample.id],
      },
      {
        id: "clamp-test-completed",
        studentId: student.id,
        teacherId: teacher.id,
        title: "已完成跟进事项",
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: "",
        note: "已完成待办的事项说明",
        status: "已完成",
        result: completedResult,
        completedAt: `${DEMO_TODAY}T11:30:00+08:00`,
        completedBy: opsA.name,
        completedByAccountId: opsA.id,
        createdAt: `${DEMO_TODAY}T08:00:00+08:00`,
        sourceType: "teacher",
        sourceId: `leave:clamp-done:${addDays(DEMO_TODAY, 2)}`,
        lessonIds: [sample.id],
      },
    ];

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换管理员" }));
    });

    const regularRow = (
      await screen.findByText(
        (_content, node) =>
          Boolean(node?.classList.contains("todos-fact-title")) &&
          node?.textContent === regularSummary,
      )
    ).closest("tr")!;
    const taskOtherRow = screen.getByText(taskOtherTitle).closest("tr")!;

    // 1. 不再使用浏览器原生 title
    const regularTitleEl = regularRow.querySelector(".todos-fact-title") as HTMLElement;
    const otherTitleEl = taskOtherRow.querySelector(".todos-fact-title") as HTMLElement;
    const otherNoteEl = taskOtherRow.querySelector(".todos-note-ellipsis") as HTMLElement;
    expect(regularTitleEl.getAttribute("title")).toBeNull();
    expect(otherTitleEl.classList.contains("is-single-line")).toBe(true);
    expect(otherTitleEl.getAttribute("title")).toBeNull();
    expect(otherNoteEl.getAttribute("title")).toBeNull();

    // 2. 未截断时，悬停不弹出任何 Tooltip
    const regularAnchor = regularTitleEl.closest(".ct-tooltip-anchor") as HTMLElement;
    fireEvent.mouseEnter(regularAnchor);
    await new Promise((r) => setTimeout(r, 160));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseLeave(regularAnchor);

    // 3. 模拟常规待办 2 行纵向截断 -> 悬停弹出 @crazytalk/ui Tooltip
    Object.defineProperty(regularTitleEl, "scrollHeight", { value: 64, configurable: true });
    Object.defineProperty(regularTitleEl, "clientHeight", { value: 40, configurable: true });
    fireEvent.mouseEnter(regularAnchor);
    const regularTooltip = await screen.findByRole("tooltip");
    expect(regularTooltip.classList.contains("ct-tooltip-content")).toBe(true);
    expect(regularTooltip.textContent).toContain("事项说明");
    expect(regularTooltip.textContent).toContain(regularSummary);
    fireEvent.mouseLeave(regularAnchor);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // 4. 模拟 task_other 次行横向截断 -> 悬停弹出含标题与完整说明的 UI 规范 Tooltip
    const otherAnchor = otherNoteEl.closest(".ct-tooltip-anchor") as HTMLElement;
    fireEvent.mouseEnter(otherAnchor);
    await new Promise((r) => setTimeout(r, 160));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseLeave(otherAnchor);

    Object.defineProperty(otherNoteEl, "scrollWidth", { value: 320, configurable: true });
    Object.defineProperty(otherNoteEl, "clientWidth", { value: 180, configurable: true });
    fireEvent.mouseEnter(otherAnchor);
    const otherTooltip = await screen.findByRole("tooltip");
    expect(otherTooltip.textContent).toContain("事项说明");
    expect(otherTooltip.textContent).toContain(taskOtherTitle);
    expect(otherTooltip.textContent).toContain(taskOtherSummary);
    fireEvent.mouseLeave(otherAnchor);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // 5. 切到「已完成」页签：检查「处理说明」列无原生 title，且仅截断时弹出「处理说明」Tooltip
    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /已完成/ }));
    });
    const resultTextEl = (await screen.findByText(completedResult)) as HTMLElement;
    expect(resultTextEl.classList.contains("todos-result-text")).toBe(true);
    expect(resultTextEl.getAttribute("title")).toBeNull();

    const resultAnchor = resultTextEl.closest(".ct-tooltip-anchor") as HTMLElement;
    fireEvent.mouseEnter(resultAnchor);
    await new Promise((r) => setTimeout(r, 160));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseLeave(resultAnchor);

    Object.defineProperty(resultTextEl, "scrollHeight", { value: 56, configurable: true });
    Object.defineProperty(resultTextEl, "clientHeight", { value: 36, configurable: true });
    fireEvent.mouseEnter(resultAnchor);
    const resultTooltip = await screen.findByRole("tooltip");
    expect(resultTooltip.classList.contains("ct-tooltip-content")).toBe(true);
    expect(resultTooltip.textContent).toContain("处理说明");
    expect(resultTooltip.textContent).toContain(completedResult);
    fireEvent.mouseLeave(resultAnchor);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("ClassIn 外部取消待办在列表直接提供「去核实」弹窗闭环，管理端指定类型取消不生成核实待办", async () => {
    const data = demoRepository.read();
    const opsA = data.accounts.find((a) => a.id === "u2")!; // Rita
    const student = data.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = data.teachers[0]!;
    const sample = data.lessons[0]!;
    data.lessons = [
      {
        ...sample,
        id: "ext-cancel-verify-lesson",
        studentId: student.id,
        teacherId: teacher.id,
        date: addDays(DEMO_TODAY, 4),
        time: "19:00",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
      {
        ...sample,
        id: "manual-platform-cancel-lesson",
        studentId: student.id,
        teacherId: teacher.id,
        date: addDays(DEMO_TODAY, 5),
        time: "19:30",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
    ];
    data.tasks = [];
    data.leaves = [];
    data.teacherCheckIns = [];

    // 1. 管理端手动以「平台 + 误操作」取消 -> 不产生「取消课核实」待办
    demoRepository.execute({
      type: "lesson.cancel",
      id: "manual-platform-cancel-lesson",
      responsibility: "平台",
      kind: "误操作",
      reason: "误排取消校验",
    });
    expect(demoRepository.read().tasks.some((t) => t.sourceType === "lesson")).toBe(false);

    // 2. ClassIn 外部取消（无 kind）-> 产生待核实待办，列表直接展示「去核实」并闭环
    demoRepository.execute({
      type: "lesson.cancel",
      id: "ext-cancel-verify-lesson",
      responsibility: "平台",
      reason: "ClassIn 外部取消，扣课责任待核实",
      operator: "ClassIn 同步",
    });

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });

    const verifyRow = (await screen.findByText("核实取消课程课时")).closest("tr")!;
    expect(within(verifyRow).queryByRole("button", { name: "完成" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(within(verifyRow).getByRole("button", { name: "去核实" }));
    });

    const modal = await screen.findByRole("dialog", { name: "核实外部取消" });
    expect(within(modal).getByText(student.name)).toBeTruthy();
    fireEvent.change(
      within(modal).getByPlaceholderText(/与学员及老师核对确认/),
      { target: { value: "已电话联系家长，确认学员临时有事提前4小时取消" } },
    );
    await testAct(async () => {
      fireEvent.click(within(modal).getByRole("button", { name: "确认核实" }));
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "核实外部取消" })).toBeNull();
    });
    expect(screen.queryByText("核实取消课程课时")).toBeNull();

    // 切换到「已完成」可见核实结果，且课程已写入 cancellation
    await testAct(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /已完成/ }));
    });
    expect(await screen.findByText(/学员（学员请假）：已电话联系家长/)).toBeTruthy();
    expect(
      demoRepository.read().lessons.find((l) => l.id === "ext-cancel-verify-lesson")
        ?.cancellation,
    ).toMatchObject({
      responsibility: "学员",
      kind: "学员请假",
    });
  });

  it("ClassIn 1–2星与CS发起反馈进入教务和TM小铃铛及协同待办，完成结单后移出未完成待办并关闭铃铛提示", async () => {
    const data = demoRepository.read();
    for (const fb of data.feedback) {
      if (fb.status !== "已完成") {
        demoRepository.execute({
          type: "feedback.customer",
          id: fb.id,
          progress: "已完成",
          result: "处理成功",
          note: "清理 seed 反馈",
        });
      }
    }
    const afterCleanup = demoRepository.read();
    const opsA = afterCleanup.accounts.find((a) => a.id === "u2")!; // Rita
    const tm = afterCleanup.accounts.find((a) => a.id === "u4")!; // Tina
    const student = afterCleanup.students.find((s) => s.ownerAccountId === opsA.id || s.owner === opsA.name)!;
    const teacher = afterCleanup.teachers.find((t) => t.id === "t1")!;
    teacher.tmAccountId = tm.id;
    afterCleanup.teacherCheckIns = [];
    afterCleanup.tasks = [];
    afterCleanup.leaves = [];

    demoRepository.execute({
      type: "feedback.create",
      feedback: {
        studentId: student.id,
        teacherId: teacher.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: opsA.name,
        source: student.project,
        teacherName: teacher.name,
        so: teacher.so,
        stage: "",
        grade: "一星",
        categories: [],
        rating: "差评",
        content: "ClassIn 一星评价：老师设备杂音",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: false,
      classInScore: 1,
      classInComment: "ClassIn 一星评价：老师设备杂音",
    });

    demoRepository.execute({
      type: "feedback.create",
      feedback: {
        studentId: student.id,
        teacherId: teacher.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: opsA.name,
        source: student.project,
        teacherName: teacher.name,
        so: teacher.so,
        stage: "",
        grade: "五星",
        categories: [],
        rating: "好评",
        content: "ClassIn 五星自动归档",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: true,
      classInScore: 5,
      classInComment: "ClassIn 五星自动归档",
    });

    renderApp(["/todos"]);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Rita" }));
    });
    expect(await screen.findByText(/ClassIn 一星评价：老师设备杂音/)).toBeTruthy();
    expect(screen.queryByText(/ClassIn 五星自动归档/)).toBeNull();

    // Rita 铃铛可见 1 星评价通知
    const bell = screen.getByRole("button", { name: "通知" });
    expect(bell.querySelector("i")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(bell);
    });
    const ritaDrawer = await screen.findByRole("dialog", { name: "通知" });
    expect(within(ritaDrawer).getByText(/ClassIn 一星评价：/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(ritaDrawer).getByRole("button", { name: /关闭/ }));
    });

    // Tina (TM) 铃铛与待办页同样可见
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "切换Tina" }));
    });
    expect(bell.querySelector("i")).toBeTruthy();
    const row = screen.getByText(/ClassIn 一星评价：老师设备杂音/).closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "完成" }));
    });
    const modal = await screen.findByRole("dialog", { name: "标记待办已完成" });
    await testAct(async () => {
      fireEvent.change(within(modal).getByRole("textbox"), {
        target: { value: "已核实设备并跟进学员无异议" },
      });
      fireEvent.click(within(modal).getByRole("button", { name: "确认完成" }));
    });
    await waitFor(() => {
      expect(screen.queryByText(/ClassIn 一星评价：老师设备杂音/)).toBeNull();
    });
    expect(bell.querySelector("i")).toBeNull();
  });
});
