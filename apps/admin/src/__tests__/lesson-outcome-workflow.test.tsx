// @vitest-environment jsdom
import { act as testAct } from "@testing-library/react";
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
import { useEffect } from "react";
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import {
  DEMO_TODAY,
  configureBusinessClock,
  halfMonthStatement,
  resetBusinessClock,
  type DemoState,
  type Lesson,
} from "@crazytalk/shared";
import {
  DEMO_STORAGE_KEY,
  demoRepository,
} from "../../../../packages/shared/src/repository";
import App from "../App";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import { StudentActionModal } from "../components/StudentActions";
import StudentCredits from "../components/StudentCredits";
import { VerifyExternalCancelModal } from "../components/VerifyExternalCancelModal";

function mountNode(path: string, node?: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>{node ?? <App />}</MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

async function choose(
  scope: ReturnType<typeof within> | typeof screen,
  label: string | RegExp,
  optionName: string,
) {
  const trigger = scope.getByRole("combobox", { name: label });
  await testAct(async () => {
    trigger.focus();
    fireEvent.click(trigger);
  });
  const option = await screen.findByRole("option", { name: optionName });
  await testAct(async () => {
    fireEvent.click(option);
  });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
}

function saveState(mutator: (data: DemoState) => void) {
  const data = structuredClone(demoRepository.read());
  mutator(data);
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(data));
  demoRepository.refresh();
  return demoRepository.read();
}

function makeBaseFixture(data: DemoState) {
  const student = data.students[0];
  const teacher = data.teachers[0];
  student.status = "在读";
  student.balance = 72;
  Object.assign(teacher, {
    payMode: "NP",
    rate: 180,
    startDate: "2026-10-01",
  });
  data.officePayRates = { [teacher.so]: 60 };
  data.packageBalanceVersion = 2;
  data.orders = [
    {
      id: "ord-workflow-72",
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
      id: "cred-workflow-72",
      orderId: "ord-workflow-72",
      purchaseId: "ord-workflow-72",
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
  data.feedback = [];
  data.actions = [];
  data.reports = [];
  data.leaves = [];
  data.halfMonthPayroll = [];
  const template: Lesson = {
    ...data.lessons[0],
    studentId: student.id,
    teacherId: teacher.id,
    orderId: "ord-workflow-72",
    duration: 25,
    plannedUnits: 1,
    confirmedUnits: undefined,
    deducted: false,
    requiresScreenshot: false,
    incident: undefined,
    cancellation: undefined,
    outcome: undefined,
    classInAttendanceIssue: undefined,
  };
  return { student, teacher, template };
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
  resetBusinessClock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("二级课程状态体系 · 管理端全链路 UI 专项测试", () => {
  it("1. 上课记录支持一级+二级联动筛选，正确展示二级徽章、已豁免、自动补偿与 CSV 导出", async () => {
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse(`${DEMO_TODAY}T18:00:00+08:00`),
    );
    let studentId = "";
    saveState((data) => {
      const { student, template } = makeBaseFixture(data);
      studentId = student.id;
      data.lessons = [
        {
          ...template,
          id: "ui-completed",
          date: "2026-10-28",
          time: "19:00",
          status: "已完成",
          attendance: "正常",
          deducted: true,
          confirmedUnits: 1,
          outcome: { code: "completed", source: "manual" },
        },
        {
          ...template,
          id: "ui-cancel-1-5d",
          date: "2026-10-29",
          time: "19:00",
          status: "已取消",
          outcome: {
            code: "pre_teacher_cancel_1_5d",
            source: "manual",
            cancelledAt: "2026-10-27T19:00:00+08:00",
          },
          cancellation: {
            responsibility: "老师",
            kind: "老师取消",
            at: "2026-10-27T19:00:00+08:00",
            waived: false,
          },
        },
        {
          ...template,
          id: "ui-cancel-waived",
          date: "2026-10-29",
          time: "20:00",
          status: "已取消",
          outcome: {
            code: "pre_student_cancel_lt_3h",
            source: "manual",
            waived: true,
            waiverType: "entitlement",
          },
          cancellation: {
            responsibility: "学员",
            kind: "学员请假",
            at: "2026-10-29T18:30:00+08:00",
            waived: true,
            waiverType: "entitlement",
          },
        },
        {
          ...template,
          id: "ui-teacher-absent-50m",
          date: "2026-10-30",
          time: "19:00",
          duration: 50,
          plannedUnits: 2,
          status: "已完成",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
          studentAttendance: ["正常"],
          deducted: false,
          outcome: {
            code: "in_teacher_absent",
            source: "manual",
            compensatedCreditId: "comp-1",
            compensatedUnits: 2,
          },
        },
        {
          ...template,
          id: "ui-teacher-early",
          date: "2026-10-30",
          time: "20:00",
          status: "已完成",
          attendance: "老师早退",
          teacherAttendance: ["早退"],
          studentAttendance: ["正常"],
          deducted: true,
          confirmedUnits: 1,
          outcome: { code: "completed_teacher_early", source: "manual", minutes: 4 },
        },
        {
          ...template,
          id: "ui-cs-stu",
          date: "2026-10-30",
          time: "21:00",
          status: "已完成",
          attendance: "正常",
          deducted: false,
          outcome: {
            code: "post_error_student_notified",
            source: "manual",
          },
        },
        {
          ...template,
          id: "ui-change-teacher",
          date: "2026-10-31",
          time: "10:00",
          status: "已取消",
          outcome: {
            code: "pre_student_cancel_gt_3h",
            category: "change_teacher",
            source: "system",
          },
          cancellation: {
            responsibility: "学员",
            kind: "换老师",
            at: "2026-10-25T10:00:00+08:00",
            waived: false,
          },
        },
      ];
    });

    mountNode(`/lessons?student=${studentId}`);
    await screen.findByRole("table");

    // 1a. 独立三列（一级状态 / 二级状态 / 业务分类）与已豁免、早退分钟数、补偿徽章均准确渲染
    const rowAbsentEl = screen.getByRole("row", {
      name: "课程 ui-teacher-absent-50m",
    });
    const rowAbsent = within(rowAbsentEl);
    const absentCells = within(rowAbsentEl).getAllByRole("cell");
    expect(within(absentCells[6]).getByText("课中异常")).toBeTruthy();
    expect(within(absentCells[7]).getByText("老师缺席")).toBeTruthy();
    expect(within(absentCells[8]).getByText("—")).toBeTruthy();
    expect(rowAbsent.getByText("补偿 +2")).toBeTruthy();

    const rowEarly = within(
      screen.getByRole("row", { name: "课程 ui-teacher-early" }),
    );
    expect(rowEarly.getByText("完课")).toBeTruthy();
    expect(rowEarly.getByText("老师早退（4分）")).toBeTruthy();

    const rowWaived = within(
      screen.getByRole("row", { name: "课程 ui-cancel-waived" }),
    );
    expect(rowWaived.getByText("课前取消")).toBeTruthy();
    expect(rowWaived.getByText("学员3h内取消")).toBeTruthy();
    expect(rowWaived.getByText("学员取消")).toBeTruthy();
    expect(rowWaived.getByText("已豁免")).toBeTruthy();
    expect(rowWaived.queryByText("学员缺席")).toBeNull();

    const rowCs = within(
      screen.getByRole("row", { name: "课程 ui-cs-stu" }),
    );
    expect(rowCs.getByText("课后异常")).toBeTruthy();
    expect(rowCs.getByText("操作失误-学员已通知")).toBeTruthy();

    const rowChangeTeacher = within(
      screen.getByRole("row", { name: "课程 ui-change-teacher" }),
    );
    expect(rowChangeTeacher.getByText("课前取消")).toBeTruthy();
    expect(rowChangeTeacher.getByText("学员3h前取消")).toBeTruthy();
    expect(rowChangeTeacher.getByText("换老师")).toBeTruthy();

    // 1b. 一级筛选「课前取消」-> 只剩 3 条课前取消记录（含三级业务分类 换老师）
    await choose(screen, "一级状态", "课前取消");
    expect(screen.getByText("共 3 节课")).toBeTruthy();
    expect(
      screen.getByRole("row", { name: "课程 ui-change-teacher" }),
    ).toBeTruthy();

    // 1c. 三级联动筛选「业务分类 = 换老师」-> 只剩 1 条
    await choose(screen, "业务分类", "换老师");
    expect(screen.getByText("共 1 节课")).toBeTruthy();
    expect(
      screen.getByRole("row", { name: "课程 ui-change-teacher" }),
    ).toBeTruthy();

    // 1d. 清除业务分类后联动二级筛选「老师取消1-5天」-> 只剩 1 条
    await choose(screen, "业务分类", "全部业务分类");
    await choose(screen, "二级状态", "老师取消1-5天");
    expect(screen.getByText("共 1 节课")).toBeTruthy();
    expect(
      screen.getByRole("row", { name: "课程 ui-cancel-1-5d" }),
    ).toBeTruthy();

    // 1e. 切换一级到「课后异常」-> 自动清空不匹配的二级筛选，展示课后异常
    await choose(screen, "一级状态", "课后异常");
    expect(screen.getByText("共 1 节课")).toBeTruthy();
    expect(screen.getByRole("row", { name: "课程 ui-cs-stu" })).toBeTruthy();

    // 1f. 导出 CSV 包含一级状态、二级状态、业务分类与自动补偿列
    await choose(screen, "一级状态", "全部一级状态");
    const createObjUrl = vi.fn((_blob: Blob) => "blob:csv-test");
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjUrl;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await testAct(async () => {
        fireEvent.click(screen.getByRole("button", { name: "导出筛选结果" }));
      });
      const csv = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(createObjUrl.mock.calls[0][0]);
      });
      expect(csv).toContain("一级状态");
      expect(csv).toContain("二级状态");
      expect(csv).toContain("业务分类");
      expect(csv).toContain("自动补偿");
      expect(csv).toContain("老师缺席");
      expect(csv).toContain("换老师");
      expect(csv).toContain("+2");
      expect(csv).toContain("操作失误-学员已通知");
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("2. 课前取消(1-5天-0.5x) + 外部取消核实(耗尽共用免扣) + 课中异常登记(共享额度耗尽与50分+2自动补偿)", async () => {
    let teacherCancelId = "";
    let extCancelId = "";
    let inClassStudentAbsentId = "";
    let inClassTeacherAbsentId = "";
    let studentId = "";
    let teacherId = "";

    saveState((data) => {
      const { student, teacher, template } = makeBaseFixture(data);
      studentId = student.id;
      teacherId = teacher.id;
      teacherCancelId = "w-tc-1-5d";
      extCancelId = "w-ext-cancel";
      inClassStudentAbsentId = "w-in-stu-abs";
      inClassTeacherAbsentId = "w-in-tea-abs";
      data.lessons = [
        {
          ...template,
          id: teacherCancelId,
          date: "2026-11-10",
          time: "19:00",
          status: "未开始",
          attendance: "无数据",
          teacherAttendance: undefined,
          studentAttendance: undefined,
          classInAttendanceReceived: false,
          teacherIn: "",
          teacherOut: "",
          studentIn: "",
          studentOut: "",
        },
        {
          ...template,
          id: extCancelId,
          date: "2026-11-05",
          time: "19:00",
          status: "已取消",
          note: "平台原因：ClassIn 外部取消，扣课责任待核实",
          attendance: "无数据",
          teacherAttendance: undefined,
          studentAttendance: undefined,
          classInAttendanceReceived: false,
        },
        {
          ...template,
          id: inClassStudentAbsentId,
          date: "2026-11-08",
          time: "19:00",
          status: "未开始",
          attendance: "无数据",
          teacherAttendance: undefined,
          studentAttendance: undefined,
          classInAttendanceReceived: false,
        },
        {
          ...template,
          id: inClassTeacherAbsentId,
          date: "2026-11-08",
          time: "20:00",
          duration: 50,
          plannedUnits: 2,
          status: "未开始",
          attendance: "无数据",
          teacherAttendance: undefined,
          studentAttendance: undefined,
          classInAttendanceReceived: false,
        },
      ];
    });

    // 2a. 入口 1：课前取消 — 老师提前 3 天取消 -> 实时预览 课前-老师取消1-5天 (-0.5x)，提交后工资单计 -90
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-07T19:00:00+08:00"),
    );
    configureBusinessClock(Date.parse("2026-11-07T19:00:00+08:00"));
    const v1 = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={teacherCancelId} onClose={() => {}} />,
    );
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "取消课程" }));
    });
    const cancelDialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    await choose(cancelDialog, "取消发起方", "TM / 老师发起");
    await testAct(async () => {
      fireEvent.change(cancelDialog.getByLabelText("实际取消时间"), {
        target: { value: "2026-11-07T19:00" },
      });
    });
    expect(cancelDialog.getByText(/二级：老师取消1-5天/)).toBeTruthy();
    expect(cancelDialog.getByText(/业务分类：老师请假\/取消/)).toBeTruthy();
    expect(cancelDialog.queryByText(/学员端：|老师端：/)).toBeNull();
    await testAct(async () => {
      fireEvent.change(cancelDialog.getByLabelText("取消原因"), {
        target: { value: "老师提前3天请假" },
      });
      fireEvent.click(cancelDialog.getByRole("button", { name: "确认取消课程" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === teacherCancelId)
          ?.outcome,
      ).toMatchObject({
        code: "pre_teacher_cancel_1_5d",
        category: "teacher_leave",
      }),
    );
    const tcRows = halfMonthStatement(
      demoRepository.read(),
      demoRepository.read().teachers.find((t) => t.id === teacherId)!,
      "2026-11-1",
      Date.parse("2026-11-16T01:00:00+08:00"),
    ).rows.filter((r) => r.source === teacherCancelId);
    expect(tcRows.map((r) => [r.title, r.teacher])).toEqual([
      ["老师取消1-5天", -50],
    ]);
    v1.unmount();

    // 2b. 入口 2：核实外部取消 — 学员 3h 内取消并勾选使用 1 次新购免扣权益
    const v2 = mountNode(
      "/students",
      <VerifyExternalCancelModal
        lesson={
          demoRepository.read().lessons.find((l) => l.id === extCancelId)!
        }
        onClose={() => {}}
      />,
    );
    const extDialog = within(
      screen.getByRole("dialog", { name: "核实外部取消" }),
    );
    await testAct(async () => {
      fireEvent.change(extDialog.getByLabelText("实际取消时间"), {
        target: { value: "2026-11-05T18:00" },
      });
    });
    expect(extDialog.getByText(/二级：学员3h内取消/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(
        extDialog.getByRole("checkbox", { name: /使用 1 次新购免扣权益/ }),
      );
      fireEvent.change(extDialog.getByLabelText("核实说明"), {
        target: { value: "外部取消核实为学员临时请假并免扣" },
      });
      fireEvent.click(extDialog.getByRole("button", { name: "确认核实" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === extCancelId)?.outcome,
      ).toMatchObject({
        code: "pre_student_cancel_lt_3h",
        waived: true,
        waiverType: "entitlement",
      }),
    );
    expect(demoRepository.read().students[0].balance).toBe(72);
    v2.unmount();

    // 2c. 入口 3：异常登记（20 分钟锁窗）— 课中-学员缺席看到共用免扣权益已用完（剩余 0 / 1）
    configureBusinessClock(Date.parse("2026-11-08T18:50:00+08:00"));
    const v3 = mountNode(
      "/students",
      <StudentLessonDrawer
        lessonId={inClassStudentAbsentId}
        onClose={() => {}}
      />,
    );
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "异常登记" }));
    });
    const incDialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(incDialog.getByText(/免扣课时权益已用完/)).toBeTruthy();
    expect(incDialog.getByText(/当前剩余 0 \/ 1 次/)).toBeTruthy();
    v3.unmount();

    // 2d. 入口 3：异常登记 50 分钟课 课中-老师缺席 -> 预览并自动补偿 +2 课时（72 -> 74）
    configureBusinessClock(Date.parse("2026-11-08T19:50:00+08:00"));
    const v4 = mountNode(
      "/students",
      <StudentLessonDrawer
        lessonId={inClassTeacherAbsentId}
        onClose={() => {}}
      />,
    );
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "异常登记" }));
    });
    const incTeacherDialog = within(
      screen.getByRole("dialog", { name: "课程详情" }),
    );
    await choose(incTeacherDialog, "异常类型", "课中-老师缺席");
    expect(incTeacherDialog.getByText(/将自动补偿 \+2 课时/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.change(incTeacherDialog.getByLabelText("异常核实说明"), {
        target: { value: "50分钟课老师开课后未到堂" },
      });
      fireEvent.click(
        incTeacherDialog.getByRole("button", { name: "提交异常登记" }),
      );
    });
    await waitFor(() =>
      expect(
        demoRepository
          .read()
          .lessons.find((l) => l.id === inClassTeacherAbsentId)?.outcome,
      ).toMatchObject({
        code: "in_teacher_absent",
        compensatedUnits: 2,
      }),
    );
    expect(demoRepository.read().students[0].balance).toBe(74);
    v4.unmount();

    // 2e. 学员课时页展示「免扣权益（3h内取消/缺席共用）」与剩余 0 / 1 次
    const v5 = mountNode(
      `/students/${studentId}`,
      <StudentCredits
        student={demoRepository.read().students[0]}
        onAction={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("免扣权益（3h内取消/缺席共用）")).toBeTruthy();
    expect(screen.getByText(/剩余 0 \/ 1 次（已免扣 1 次）/)).toBeTruthy();
    v5.unmount();
  });

  it("3. 核实课后异常(CS操作失误双场景) + 已取消课程更正结果 + 已锁工资单更正提示与补偿自动收回", async () => {
    let csStuId = "";
    let csTeaId = "";
    let cancelledId = "";
    let lockedAbsentId = "";
    let teacherId = "";

    saveState((data) => {
      const { teacher, template } = makeBaseFixture(data);
      teacherId = teacher.id;
      csStuId = "w-cs-stu";
      csTeaId = "w-cs-tea";
      cancelledId = "w-cancelled-correct";
      lockedAbsentId = "w-locked-absent";
      data.lessons = [
        {
          ...template,
          id: csStuId,
          date: "2026-11-02",
          time: "19:00",
          status: "待确认",
          attendance: "无数据",
          classInAttendanceReceived: false,
        },
        {
          ...template,
          id: csTeaId,
          date: "2026-11-02",
          time: "20:00",
          status: "待确认",
          attendance: "无数据",
          classInAttendanceReceived: false,
        },
        {
          ...template,
          id: cancelledId,
          date: "2026-11-03",
          time: "19:00",
          status: "已取消",
          outcome: {
            code: "pre_teacher_cancel_24h",
            source: "manual",
            cancelledAt: "2026-11-03T10:00:00+08:00",
          },
          cancellation: {
            responsibility: "老师",
            kind: "老师取消",
            at: "2026-11-03T10:00:00+08:00",
            waived: false,
          },
        },
        {
          ...template,
          id: lockedAbsentId,
          date: "2026-10-10",
          time: "19:00",
          status: "已完成",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
          studentAttendance: ["正常"],
          deducted: false,
          outcome: {
            code: "in_teacher_absent",
            source: "manual",
            compensatedCreditId: "seed-comp-locked",
            compensatedUnits: 1,
          },
        },
      ];
      data.halfMonthPayroll = [
        {
          teacherId: teacher.id,
          period: "2026-10-1",
          status: "已确认",
          adjustments: [],
        },
      ];
    });

    // 3a. 入口 4：核实 课后-操作失误-学员已通知 -> 学员不扣课，老师 NP 固定 +50 / SO 0
    const v1 = mountNode(`/lessons?lesson=${csStuId}`);
    const d1 = within(await screen.findByRole("dialog", { name: "课程详情" }));
    await testAct(async () => {
      fireEvent.click(d1.getByRole("button", { name: "核实" }));
    });
    const r1 = within(screen.getByRole("dialog", { name: "核实上课记录" }));
    await choose(r1, "一级状态", "课后异常");
    await choose(r1, /核实结论/, "操作失误-学员已通知");
    await testAct(async () => {
      fireEvent.change(r1.getByRole("textbox", { name: /核实依据/ }), {
        target: { value: "学员提前通知但CS漏取消，老师空等" },
      });
      fireEvent.click(r1.getByRole("button", { name: "确认核实" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === csStuId)?.outcome
          ?.code,
      ).toBe("post_error_student_notified"),
    );
    v1.unmount();

    // 3b. 入口 4：核实 课后-操作失误-老师已通知 -> 学员不扣课，老师不计薪不扣款，无 PAB
    const v2 = mountNode(`/lessons?lesson=${csTeaId}`);
    const d2 = within(await screen.findByRole("dialog", { name: "课程详情" }));
    await testAct(async () => {
      fireEvent.click(d2.getByRole("button", { name: "核实" }));
    });
    const r2 = within(screen.getByRole("dialog", { name: "核实上课记录" }));
    await choose(r2, "一级状态", "课后异常");
    await choose(r2, /核实结论/, "操作失误-老师已通知");
    await testAct(async () => {
      fireEvent.change(r2.getByRole("textbox", { name: /核实依据/ }), {
        target: { value: "老师已请假但CS漏操作" },
      });
      fireEvent.click(r2.getByRole("button", { name: "确认核实" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === csTeaId)?.outcome
          ?.code,
      ).toBe("post_error_teacher_notified"),
    );
    v2.unmount();

    // 3c. 入口 5：已取消课程支持打开「更正结果」改为 老师请假>5天 + 业务分类 老师课表调整 -> 消除原 24h 内扣款
    const v3 = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={cancelledId} onClose={() => {}} />,
    );
    const d3 = within(screen.getByRole("dialog", { name: "课程详情" }));
    await testAct(async () => {
      fireEvent.click(d3.getByRole("button", { name: "更正结果" }));
    });
    await choose(d3, "二级状态", "老师请假>5天");
    await choose(d3, "业务分类", "老师课表调整");
    await testAct(async () => {
      fireEvent.change(d3.getByLabelText("更正原因"), {
        target: { value: "核实老师已提前6天调课表，消除误扣" },
      });
      fireEvent.click(d3.getByRole("button", { name: "保存更正" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === cancelledId)?.outcome,
      ).toMatchObject({
        code: "pre_teacher_leave_gt_5d",
        category: "teacher_schedule_adjust",
      }),
    );
    v3.unmount();

    // 核对 2026-11-1 薪资明细：操作失误-学员已通知(+50/0)、操作失误-老师已通知(无)、更正后>5天请假(无扣款)
    const novRows = halfMonthStatement(
      demoRepository.read(),
      demoRepository.read().teachers.find((t) => t.id === teacherId)!,
      "2026-11-1",
      Date.parse("2026-11-16T01:00:00+08:00"),
    ).rows;
    expect(novRows.find((r) => r.source === csStuId)).toMatchObject({
      title: "NP 操作失误（学员已通知）",
      teacher: 50,
      office: 0,
    });
    expect(novRows.find((r) => r.source === csTeaId)).toBeUndefined();
    expect(novRows.find((r) => r.source === cancelledId)).toBeUndefined();

    // 3d. 入口 5：已锁半月工资单(2026-10-1)下的老师缺席课程更正为已完课 -> 展示锁定提示，自动收回原补偿 -1 并扣回本节 -1（72 -> 70）
    const v4 = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={lockedAbsentId} onClose={() => {}} />,
    );
    const d4 = within(screen.getByRole("dialog", { name: "课程详情" }));
    await testAct(async () => {
      fireEvent.click(d4.getByRole("button", { name: "更正结果" }));
    });
    expect(
      d4.getByText(/该课所属半月工资单（2026-10-1）已确认锁定/),
    ).toBeTruthy();
    await choose(d4, "一级状态", "完课");
    expect(d4.getByText(/将自动收回原补偿 -1 课时/)).toBeTruthy();
    await testAct(async () => {
      fireEvent.change(d4.getByLabelText("更正原因"), {
        target: { value: "原考勤误判，更正为已完课" },
      });
      fireEvent.click(d4.getByRole("button", { name: "保存更正" }));
    });
    await waitFor(() =>
      expect(
        demoRepository.read().lessons.find((l) => l.id === lockedAbsentId),
      ).toMatchObject({
        status: "已完成",
        deducted: true,
        outcome: expect.objectContaining({ code: "completed" }),
      }),
    );
    expect(
      demoRepository.read().lessons.find((l) => l.id === lockedAbsentId)
        ?.outcome?.compensatedUnits,
    ).toBeUndefined();
    expect(demoRepository.read().students[0].balance).toBe(70);
    v4.unmount();
  });

  it("4. 课前 3h 硬拦截（不可调课/无权益不可取消）与 换老师/停课 前置清课强拦截 UI 核验", async () => {
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse(`${DEMO_TODAY}T18:00:00+08:00`),
    );
    configureBusinessClock(Date.parse(`${DEMO_TODAY}T18:00:00+08:00`));
    let studentId = "";
    let teacherId = "";
    let opsAccountId = "";
    const in2hLessonId = "ui-in-2h-blocked";
    const futureLessonId = "ui-future-block-action";

    saveState((data) => {
      const { student, teacher, template } = makeBaseFixture(data);
      studentId = student.id;
      teacherId = teacher.id;
      student.teacherId = teacher.id;
      // 模拟普通 CS 身份（归属该学员）且本套餐 1 次免扣权益已用尽
      const opsAccount =
        data.accounts.find((a) => a.id === student.ownerAccountId && a.roleId === "ops") ??
        data.accounts.find((a) => a.roleId === "ops")!;
      student.ownerAccountId = opsAccount.id;
      student.owner = opsAccount.name;
      opsAccountId = opsAccount.id;
      data.lessons = [
        {
          ...template,
          id: "ui-used-waiver-before",
          date: "2026-10-25",
          time: "19:00",
          status: "已取消",
          outcome: {
            code: "pre_student_cancel_lt_3h",
            category: "student_cancel",
            source: "manual",
            waived: true,
            waiverType: "entitlement",
          },
          cancellation: {
            responsibility: "学员",
            kind: "学员取消",
            at: "2026-10-25T17:30:00+08:00",
            waived: true,
            waiverType: "entitlement",
          },
        },
        {
          ...template,
          id: in2hLessonId,
          date: DEMO_TODAY,
          time: "20:00",
          status: "未开始",
          attendance: "正常",
          classInAttendanceReceived: false,
          teacherIn: "",
          teacherOut: "",
          studentIn: "",
          studentOut: "",
        },
        {
          ...template,
          id: futureLessonId,
          date: "2026-11-05",
          time: "19:00",
          status: "未开始",
          attendance: "正常",
          classInAttendanceReceived: false,
          teacherIn: "",
          teacherOut: "",
          studentIn: "",
          studentOut: "",
        },
      ];
    });

    function AsOps({ children }: { children: React.ReactNode }) {
      const { setRole } = useDemo();
      useEffect(() => {
        setRole("ops", false, opsAccountId);
      }, [setRole]);
      return <>{children}</>;
    }

    // 4a. 距开课不足 3h 且无权益、非组长：详情抽屉不提供调课入口，「不可取消」禁用并给出明确提示
    const v1 = mountNode(
      `/students/${studentId}`,
      <AsOps>
        <StudentLessonDrawer lessonId={in2hLessonId} onClose={() => {}} />
      </AsOps>,
    );
    const d1 = within(screen.getByRole("dialog", { name: "课程详情" }));
    await waitFor(() => {
      expect(d1.queryByRole("button", { name: /调课/ })).toBeNull();
      const cancelBtn = d1.getByRole("button", { name: "不可取消" });
      expect((cancelBtn as HTMLButtonElement).disabled).toBe(true);
    });
    expect(d1.getByText(/距离开课不足 3 小时且无可用免扣权益，不可取消/)).toBeTruthy();
    v1.unmount();

    // 4b. 学员仍有未开始课程时，「换老师」与「停课」弹窗直接拦截，列出未取消课程且禁用确认按钮
    const currentStudent = demoRepository
      .read()
      .students.find((s) => s.id === studentId)!;
    const v2 = mountNode(
      `/students/${studentId}`,
      <StudentActionModal
        action="changeTeacher"
        student={currentStudent}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/暂不可办理换老师/)).toBeTruthy();
    expect(screen.getByText(/距开课不足 3h/)).toBeTruthy();
    expect(screen.getByText(/≥3h 可去取消/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "确认保存" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    v2.unmount();

    const v3 = mountNode(
      `/students/${studentId}`,
      <StudentActionModal
        action="停课"
        student={currentStudent}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/仍有 2 节未开始课程未取消，请先取消后再办理停课/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /确认/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    v3.unmount();
    expect(teacherId).toBeTruthy();
  });
});
