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
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import StudentCourses from "../components/StudentCourses";

const reschedule = vi.fn();
function Subject() {
  const { data, setRole } = useDemo();
  return (
    <>
      <button onClick={() => setRole("course-reader",false,"course-reader-account")}>切换只读</button>
      <StudentCourses student={data.students[0]} onReschedule={reschedule} />
    </>
  );
}
function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter>
            <Subject />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}
async function choose(label: string, value: string) {
  const trigger = screen.getByRole("combobox", { name: label });
  await testAct(async () => { trigger.focus(); fireEvent.click(trigger); });
  const option = await screen.findByRole("option", { name: value });
  await testAct(async () => { fireEvent.click(option); });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
}
function course(date: string) {
  return screen.getByRole("button", { name: new RegExp(`查看课程 ${date}`) });
}
beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  reschedule.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const state = demoRepository.read();
  const seed = state.lessons[0];
  const studentId = state.students[0].id;
  state.lessons = [
    {
      ...seed,
      id: "sc-future",
      studentId,
      teacherId: "t1",
      date: "2026-11-02",
      time: "18:00",
      duration: 55,
      material: "未来课教材",
      kind: "临时课",
      status: "未开始",
      attendance: "无数据",
      deducted: false,
      confirmedUnits: undefined,
      note: "",
    },
    {
      ...seed,
      id: "sc-cancelled",
      studentId,
      teacherId: "t2",
      date: "2026-10-30",
      time: "18:00",
      duration: 120,
      material: "长课教材",
      status: "已取消",
      attendance: "无数据",
      deducted: false,
      confirmedUnits: undefined,
      note: "原安排取消",
    },
    {
      ...seed,
      id: "sc-done",
      studentId,
      teacherId: "t1",
      date: "2026-10-28",
      time: "19:00",
      duration: 25,
      material: "短课教材",
      status: "已完成",
      attendance: "正常",
      deducted: true,
      confirmedUnits: 1,
      note: "",
    },
    {
      ...seed,
      id: "sc-pending",
      studentId,
      teacherId: "t1",
      date: "2026-10-31",
      time: "19:00",
      duration: 50,
      status: "待确认",
      attendance: "正常",
      deducted: false,
      confirmedUnits: undefined,
      note: "",
    },
    {
      ...seed,
      id: "sc-other",
      studentId: state.students[1].id,
      date: "2026-10-29",
      time: "20:00",
    },
  ];
  state.reports = [
    {
      id: "sc-report",
      lessonId: "sc-done",
      studentId,
      teacherId: "t1",
      date: "2026-10-28",
      material: "本节教材",
      from: "p.8",
      to: "p.10",
      rating: 0,
      comment: "",
      suggestedLevel: "",
    },
  ];
  state.accounts.push({id:"course-reader-account",name:"课程只读",phone:"",roleId:"course-reader",enabled:true,scope:"全部"});
  state.roles.push({
    id: "course-reader",
    name: "课程只读",
    description: "验收",
    permissions: ["student.view", "lesson.view"],
    scope: "全部",
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("学员课程列表、日历与详情", () => {
  it("各时长日历卡统一只显示时间和老师状态，教材保留在详情并保留时长高度", async () => {
    mount();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "日历" })); });
    const shortCourse = course("2026-10-28");
    expect(shortCourse.style.height).toBe("46px");
    expect(within(shortCourse).getByText("19:00–19:25")).toBeTruthy();
    expect(within(shortCourse).getByText(/T\. Carol · 已完课/)).toBeTruthy();
    expect(within(shortCourse).queryByText("短课教材")).toBeNull();
    const longCourse = course("2026-10-30");
    expect(longCourse.style.height).toBe("236px");
    expect(within(longCourse).queryByText("长课教材")).toBeNull();
    await testAct(async () => { fireEvent.click(shortCourse); });
    const detail = screen.getByRole("dialog", { name: "课程详情" });
    expect(within(detail).getByText("短课教材")).toBeTruthy();
    await testAct(async () => { fireEvent.click(within(detail).getAllByRole("button", { name: "关闭" })[0]); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "下一周" })); });
    const mediumCourse = course("2026-11-02");
    expect(mediumCourse.style.height).toBe("106px");
    expect(within(mediumCourse).queryByText("未来课教材")).toBeNull();
  });
  it("列表及周历复用当前学生的课程，切周关闭详情后保留所在位置，55/120分钟不转换课时", async () => {
    mount();
    expect(within(screen.getByRole("table")).getAllByRole("button")).toHaveLength(4);
    expect(
      screen.queryByRole("button", { name: /查看课程 2026-10-29/ }),
    ).toBeNull();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "日历" })); });
    const week = screen.getByRole("region", { name: "学员课程周历" });
    expect(within(week).getAllByRole("button")).toHaveLength(3);
    expect(
      within(week).getByRole("button", { name: /120分钟 课前-/ }),
    ).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "下一周" })); });
    await testAct(async () => { fireEvent.click(course("2026-11-02")); });
    const detail = screen.getByRole("dialog", { name: "课程详情" });
    expect(within(detail).getByText(/55 分钟/)).toBeTruthy();
    expect(within(detail).getAllByText("待上课").length).toBeGreaterThanOrEqual(1);
    expect(within(detail).queryByText(/已扣 2/)).toBeNull();
    await testAct(async () => { fireEvent.click(within(detail).getAllByRole("button", { name: "关闭" })[0]); });
    expect(screen.getByText("2026-11-02 — 2026-11-08")).toBeTruthy();
    expect(screen.getByRole("region", { name: "学员课程周历" })).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "回到本周" })); });
    expect(screen.getByText("2026-10-26 — 2026-11-01")).toBeTruthy();
  });
  it("周历无结果时收起网格，并区分空周与筛选无结果", async () => {
    mount();
    const click = async (name: string) => {
      await testAct(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });
    };
    await click("日历");
    await choose("课程状态", "课前取消");
    await click("下一周");
    expect(screen.getByText("当前筛选条件下没有课程")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "学员课程周历" })).toBeNull();
    await click("清除筛选");
    expect(screen.getByRole("region", { name: "学员课程周历" })).toBeTruthy();
    await click("下一周");
    expect(screen.getByText("该周暂无课程")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "学员课程周历" })).toBeNull();
  });
  it("日期、老师和状态筛选在列表日历间保持，并能清除和校验日期范围", async () => {
    mount();
    await choose("上课老师", "T. Destiny");
    await choose("课程状态", "课前取消");
    expect(within(screen.getByRole("table")).getAllByRole("button")).toHaveLength(1);
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "日历" })); });
    expect(
      within(screen.getByRole("region", { name: "学员课程周历" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(1);
    expect(screen.queryByLabelText("上课日期（起始）")).toBeNull();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "列表" })); });
    await testAct(async () => { fireEvent.change(screen.getByLabelText("上课日期（结束）"), {
      target: { value: "2026-10-01" },
    }); });
    await testAct(async () => { fireEvent.change(screen.getByLabelText("上课日期（起始）"), {
      target: { value: "2026-11-01" },
    }); });
    expect(screen.getByRole("alert").textContent).toBe(
      "结束日期不能早于开始日期",
    );
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "日历" })); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "学员课程周历" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(1);
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "列表" })); });
    expect(screen.getByRole("alert")).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "清除筛选" })); });
    expect(screen.queryByRole("alert")).toBeNull();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "日历" })); });
    expect(
      within(screen.getByRole("region", { name: "学员课程周历" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(3);
  });
  it("当前进度及逐节记录打开正确课程，未来课仅把选中课次传给原调课流程", async () => {
    mount();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: /查看对应课程/ })); });
    expect(
      screen.getByRole("dialog", { name: "课程详情" }).textContent,
    ).toContain("本节教材");
    expect(screen.getByText("P8 → P10")).toBeTruthy();
    await testAct(async () => { fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", {
        name: "关闭",
      })[0],
    ); });
    await testAct(async () => { fireEvent.click(course("2026-11-02")); });
    await testAct(async () => { fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "调课" }),
    ); });
    expect(reschedule).toHaveBeenCalledWith("sc-future");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("在详情内更正已扣数量并准确退回，必须填写原因且不按分钟数折算", async () => {
    const balance = demoRepository.read().students[0].balance;
    mount();
    await testAct(async () => { fireEvent.click(course("2026-10-28")); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "更正结果" })); });
    await testAct(async () => { fireEvent.change(screen.getByRole("spinbutton", { name: /本节扣课数量/ }), {
      target: { value: "1.5" },
    }); });
    expect(
      screen.getByText(new RegExp(`确认后余额 ${balance - 0.5} 课时`)),
    ).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存更正" })); });
    expect(screen.getByRole("alert")).toBeTruthy();
    await testAct(async () => { fireEvent.change(screen.getByLabelText("更正原因"), {
      target: { value: "核对原台账应为1.5课时" },
    }); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存更正" })); });
    await waitFor(() =>
      expect(demoRepository.read().students[0].balance).toBe(balance - 0.5),
    );
    expect(
      demoRepository.read().lessons.find((l) => l.id === "sc-done")?.confirmedUnits,
    ).toBe(1.5);
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "更正结果" })); });
    await choose("课时处理", "不扣课时");
    await testAct(async () => { fireEvent.change(screen.getByLabelText("更正原因"), {
      target: { value: "核实本节不扣，退回原确认数量" },
    }); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存更正" })); });
    await waitFor(() =>
      expect(demoRepository.read().students[0].balance).toBe(balance + 1),
    );
    expect(demoRepository.read().credits[0].units).toBe(1.5);
  });
  it("人工更正已结束课的出勤与结果，不按出勤自动扣课或变更薪资", async () => {
    const balance = demoRepository.read().students[0].balance;
    const payroll = structuredClone(demoRepository.read().payroll);
    mount();
    await testAct(async () => { fireEvent.click(course("2026-10-28")); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "更正结果" })); });
    await choose("一级状态", "课中异常");
    await choose("二级状态", "课中-学员缺席");
    await testAct(async () => { fireEvent.change(screen.getByLabelText("更正原因"), {
      target: { value: "核实实际为学员缺席，原扣课数量不变" },
    }); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存更正" })); });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((lesson) => lesson.id === "sc-done"),
      ).toMatchObject({
        status: "已完成",
        attendance: "学员缺席",
        deducted: true,
        confirmedUnits: 1,
        outcome: expect.objectContaining({ code: "in_student_absent" }),
      }),
    );
    expect(demoRepository.read().students[0].balance).toBe(balance);
    expect(demoRepository.read().payroll).toEqual(payroll);
    expect(
      within(screen.getByRole("dialog")).getByText("课中-学员缺席"),
    ).toBeTruthy();
  });
  it("取消未来课程要确认原因，取消后余额不变，记录可继续查询", async () => {
    const balance = demoRepository.read().students[0].balance;
    mount();
    await testAct(async () => { fireEvent.click(course("2026-11-02")); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消课程" })); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "确认取消课程" })); });
    expect(screen.getByRole("alert").textContent).toBe("请填写取消原因");
    await choose("取消原因方", "老师");
    await testAct(async () => { fireEvent.change(screen.getByLabelText("取消原因"), {
      target: { value: "老师临时请假" },
    }); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "确认取消课程" })); });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((item) => item.id === "sc-future")
          ?.status,
      ).toBe("已取消"),
    );
    expect(demoRepository.read().students[0].balance).toBe(balance);
    expect(screen.getByRole("dialog").textContent).toContain("老师临时请假");
    expect(screen.queryByRole("button", { name: "取消课程" })).toBeNull();
  });
  it("只读角色可查看课程而没有更正、调课和取消入口", async () => {
    mount();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "切换只读" })); });
    await testAct(async () => { fireEvent.click(course("2026-10-28")); });
    expect(screen.queryByRole("button", { name: "更正结果" })).toBeNull();
    await testAct(async () => { fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", {
        name: "关闭",
      })[0],
    ); });
    await testAct(async () => { fireEvent.click(course("2026-11-02")); });
    expect(screen.queryByRole("button", { name: "调课" })).toBeNull();
    expect(screen.queryByRole("button", { name: "取消课程" })).toBeNull();
  });
  it("填写后关闭会保护未保存内容，可继续编辑或明确放弃", async () => {
    mount();
    await testAct(async () => { fireEvent.click(course("2026-11-02")); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消课程" })); });
    await testAct(async () => { fireEvent.change(screen.getByLabelText("取消原因"), {
      target: { value: "尚未确认的调整" },
    }); });
    await testAct(async () => { fireEvent.click(
      within(screen.getByRole("dialog", { name: "课程详情" })).getByRole(
        "button",
        { name: "关闭" },
      ),
    ); });
    expect(screen.getByRole("dialog", { name: "放弃本次修改？" })).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "继续编辑" })); });
    expect(screen.getByLabelText("取消原因")).toHaveProperty(
      "value",
      "尚未确认的调整",
    );
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "返回详情" })); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "放弃修改" })); });
    expect(screen.getByRole("dialog", { name: "课程详情" })).toBeTruthy();
    expect(screen.queryByLabelText("取消原因")).toBeNull();
    expect(
      demoRepository.read().lessons.find((item) => item.id === "sc-future")
        ?.status,
    ).toBe("未开始");
  });
  it("学员请假取消保留已取消状态，3 小时内未豁免标学员缺席、豁免标已豁免", async () => {
    const state = demoRepository.read();
    const seed = state.lessons[0];
    const studentId = state.students[0].id;
    state.lessons = [
      {
        ...seed,
        id: "sc-leave-over3h",
        studentId,
        teacherId: "t1",
        date: "2026-11-03",
        time: "19:00",
        status: "已取消",
        cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-03T15:00:00+08:00", waived: false },
      },
      {
        ...seed,
        id: "sc-leave-within3h",
        studentId,
        teacherId: "t1",
        date: "2026-11-04",
        time: "19:00",
        status: "已取消",
        deducted: true,
        confirmedUnits: 1,
        cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-04T17:30:00+08:00", waived: false },
      },
      {
        ...seed,
        id: "sc-leave-waived",
        studentId,
        teacherId: "t1",
        date: "2026-11-05",
        time: "19:00",
        status: "已取消",
        cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-05T18:45:00+08:00", waived: true },
      },
    ];
    mount();
    const overRow = course("2026-11-03").closest("tr")!;
    expect(within(overRow).getByText("课前-学员3h前取消")).toBeTruthy();
    expect(within(overRow).queryByText("学员缺席")).toBeNull();
    expect(within(overRow).queryByText("已豁免")).toBeNull();

    const absentRow = course("2026-11-04").closest("tr")!;
    expect(within(absentRow).getByText("课前-学员3h内取消")).toBeTruthy();
    expect(within(absentRow).queryByText("学员缺席")).toBeNull();

    const waivedRow = course("2026-11-05").closest("tr")!;
    expect(within(waivedRow).getByText("课前-学员3h内取消")).toBeTruthy();
    expect(within(waivedRow).getByText("已豁免")).toBeTruthy();

    await testAct(async () => { fireEvent.click(course("2026-11-05")); });
    const dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getAllByText(/课前-学员3h内取消/).length).toBeGreaterThanOrEqual(1);
    expect(dialog.getAllByText("已豁免").length).toBeGreaterThanOrEqual(1);
    expect(dialog.getByText(/课前 15 分钟取消 · 已豁免学员扣课/)).toBeTruthy();
  });
  it("课程详情规整展示课程信息卡、语义异常提示与浅灰缺省备注，无标题副标题重复", async () => {
    const state = demoRepository.read();
    const seed = state.lessons[0];
    const studentId = state.students[0].id;
    state.lessons = [
      {
        ...seed,
        id: "sc-detail-check",
        studentId,
        teacherId: "t1",
        date: "2026-10-30",
        time: "18:00",
        duration: 25,
        kind: "临时课",
        material: "Power Up 3",
        status: "待确认",
        attendance: "正常",
        deducted: false,
        note: "",
        conflict: true,
        incident: {
          reason: "老师网络故障",
          minutes: 6,
          note: "课中网络波动 6 分钟后恢复",
          at: "2026-10-30T18:30:00+08:00",
          operator: "Rita",
        },
      },
    ];
    mount();
    await testAct(async () => { fireEvent.click(course("2026-10-30")); });
    const dialogEl = screen.getByRole("dialog", { name: "课程详情" });
    const dialog = within(dialogEl);

    // 抽屉头部不再重复显示学员与时间副标题
    expect(dialogEl.querySelector("#overlay-description")).toBeNull();

    // 课程信息卡片包含 6 个规整字段且课程类型不混入右上角状态标签
    const cardEl = dialog.getByRole("heading", { name: "课程信息" }).closest(".sc-cancel-summary-card")! as HTMLElement;
    const card = within(cardEl);
    for (const label of ["学员", "老师", "类型", "上课时间", "课程教材", "考勤情况"]) {
      expect(card.getByText(label)).toBeTruthy();
    }
    expect(card.getByText(/2026-10-30 周五 18:00–18:25/)).toBeTruthy();
    const badgeWrap = cardEl.querySelector(".sc-detail-badges")!;
    expect(badgeWrap.textContent).toContain("待确认");
    expect(badgeWrap.textContent).not.toContain("临时课");

    // 冲突（浅红）与异常（浅黄）使用语义提示卡片
    expect(dialog.getByText("排课冲突").closest(".sc-detail-alert")?.className).toContain("is-danger");
    const incidentHead = dialog.getByText(/异常记录 · 老师网络故障（6 分钟）/);
    expect(incidentHead.closest(".sc-detail-alert")?.className).toContain("is-warning");
    expect(dialog.getByText("登记人：Rita")).toBeTruthy();

    // 缺省备注与缺省教材进度同样使用浅灰 muted 样式
    expect(dialog.getByText("尚未上传本节教材进度图").className).toContain("muted");
    expect(dialog.getByText("暂无备注").className).toContain("muted");
  });
  it("待确认课程展示明确待确认原因，异常登记一步定论扣课并结束待确认状态", async () => {
    const state = demoRepository.read();
    const seed = state.lessons[0];
    const studentId = state.students[0].id;
    state.lessons = [
      {
        ...seed,
        id: "sc-pending-reason-test",
        studentId,
        teacherId: "t1",
        date: "2026-10-30",
        time: "19:30",
        duration: 25,
        kind: "固定课",
        material: "Power Up 3",
        status: "待确认",
        attendance: "正常",
        deducted: false,
        classInAttendanceReceived: false,
        requiresScreenshot: false,
      },
    ];
    mount();
    await testAct(async () => { fireEvent.click(course("2026-10-30")); });
    const dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByText("待确认原因")).toBeTruthy();
    expect(
      dialog.getByText("尚未收到 ClassIn 课后考勤回传，收到正常考勤后将自动完课"),
    ).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "异常登记" }));
    });
    await choose("课时处理", "扣课");
    await testAct(async () => {
      fireEvent.change(dialog.getByLabelText("异常核实说明"), {
        target: { value: "家长确认孩子临时未上课，按规则扣课" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "提交异常登记" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === "sc-pending-reason-test"),
      ).toMatchObject({
        status: "已完成",
        deducted: true,
        confirmedUnits: 1,
      }),
    );
    expect(dialog.queryByText("待确认原因")).toBeNull();
  });
  it("刚下课尚未回传 ClassIn 考勤时列表与详情出勤统一显示待回传，不误报待核实异常", async () => {
    const state = demoRepository.read();
    const seed = state.lessons[0];
    const studentId = state.students[0].id;
    state.lessons = [
      {
        ...seed,
        id: "sc-awaiting-receipt",
        studentId,
        teacherId: "t1",
        date: "2026-10-30",
        time: "18:00",
        duration: 25,
        kind: "临时课",
        material: "Power Up 3",
        status: "待确认",
        attendance: "正常",
        deducted: false,
        classInAttendanceReceived: undefined,
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        teacherAttendance: undefined,
        studentAttendance: undefined,
      },
    ];
    mount();
    const row = course("2026-10-30").closest("tr")!;
    expect(within(row).getByText("待回传")).toBeTruthy();

    await testAct(async () => { fireEvent.click(course("2026-10-30")); });
    const dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    const cardEl = dialog.getByRole("heading", { name: "课程信息" }).closest(".sc-cancel-summary-card")! as HTMLElement;
    expect(within(cardEl).getByText("待回传")).toBeTruthy();
    expect(
      dialog.getByText("尚未收到 ClassIn 课后考勤回传，收到正常考勤后将自动完课"),
    ).toBeTruthy();
    expect(dialog.queryByText(/考勤存在异常（待核实）/)).toBeNull();
  });
  it("课程备注统一灰色层级，变更记录按最新置顶的时间轴格式展示操作标签与清洗后时间", async () => {
    const state = demoRepository.read();
    const seed = state.lessons[0];
    const studentId = state.students[0].id;
    state.lessons = [
      {
        ...seed,
        id: "sc-timeline-check",
        studentId,
        teacherId: "t1",
        date: "2026-10-29",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        material: "Power Up 3",
        status: "已完成",
        attendance: "正常",
        deducted: true,
        confirmedUnits: 1,
        note: "家长叮嘱课前复习上一单元词汇",
      },
    ];
    state.events = [
      {
        id: "evt-reschedule",
        type: "调课",
        content: "2026-10-28 18:00 调至 2026-10-29 18:00，学员临时有活动",
        studentId,
        teacherId: "t1",
        date: "2026-10-28",
        operator: "Rita",
        recordedAt: "2026-10-28T10:15:00+08:00",
        relatedType: "lesson",
        relatedId: "sc-timeline-check",
      },
      {
        id: "evt-resolve",
        type: "确认上课",
        content: "2026-10-29 18:00 · 扣课 · 双方考勤正常，按核定课时扣课。",
        studentId,
        teacherId: "t1",
        date: "2026-10-29",
        operator: "系统自动扣课",
        recordedAt: "2026-10-29T18:25:00+08:00",
        relatedType: "lesson",
        relatedId: "sc-timeline-check",
      },
    ];
    mount();
    await testAct(async () => { fireEvent.click(course("2026-10-29")); });
    const dialog = within(screen.getByRole("dialog", { name: "课程详情" }));

    const noteEl = dialog.getByText("家长叮嘱课前复习上一单元词汇");
    expect(noteEl.className).toContain("sc-note-text");

    const timeline = dialog.getByRole("heading", { name: "变更记录" }).parentElement!.querySelector("ol.sc-change-timeline")!;
    expect(timeline).toBeTruthy();
    const items = Array.from(timeline.querySelectorAll("li.sc-change-item"));
    expect(items).toHaveLength(2);
    // 最新记录置顶
    expect(items[0].textContent).toContain("确认上课");
    expect(items[0].querySelector(".sc-change-tag")?.textContent).toBe("扣课");
    expect(items[0].querySelector(".sc-change-time")?.textContent).toBe("2026-10-29 18:25");
    expect(items[0].querySelector(".sc-change-desc")?.textContent).toBe("双方考勤正常，按核定课时扣课。");
    expect(items[0].querySelector(".sc-change-meta")?.textContent).toBe("操作人：系统自动扣课");

    expect(items[1].textContent).toContain("调课");
    expect(items[1].querySelector(".sc-change-tag")?.textContent).toBe("时间调整");
    expect(items[1].querySelector(".sc-change-time")?.textContent).toBe("2026-10-28 10:15");
  });

  it("D-02: 学员详情课表出勤列优先展示 attendanceLabels，teacherAttendance=迟到时不误显为正常", () => {
    const state = demoRepository.read();
    const studentId = state.students[0].id;
    const base = state.lessons[0];
    state.lessons = [
      {
        ...base,
        id: "sc-late-sync",
        studentId,
        teacherId: "t1",
        date: "2026-10-29",
        time: "19:30",
        duration: 25,
        material: "Wonders G1",
        kind: "临时课",
        status: "已完成",
        attendance: "正常",
        teacherAttendance: ["迟到"],
        studentAttendance: ["正常"],
        teacherIn: "19:36",
        teacherOut: "19:55",
        studentIn: "19:29",
        studentOut: "19:55",
        deducted: true,
        confirmedUnits: 1,
      },
    ];
    mount();
    const row = course("2026-10-29").closest("tr")!;
    expect(within(row).getByText("老师迟到")).toBeTruthy();
    expect(within(row).queryByText("正常")).toBeNull();
  });
});
