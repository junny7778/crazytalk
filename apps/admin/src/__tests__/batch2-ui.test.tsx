// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { feedbackCategoryOptions, getFixedSchedulePlans, type ScheduleIntent } from "@crazytalk/shared";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import App from "../App";
import Lessons from "../pages/operations/Lessons";
import StudentCourses from "../components/StudentCourses";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import { FixedPlanCalendar } from "../components/scheduling/FixedPlanCalendar";

function mountAdmin(path: string, node?: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>{node ?? <App />}</MemoryRouter>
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Batch 2 UI Fixes (G3/G4/G5/G7)", () => {
  it("G3: 差评反馈添加处理措施时不展示 50 比索固定扣款复选框并提示薪资 100% 核算规则", async () => {
    const data = demoRepository.read();
    const record = data.feedback.find((f) => f.rating === "差评")!;

    mountAdmin(`/feedback/${record.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "添加处理措施" }));

    const dialog = within(screen.getByRole("dialog", { name: "添加处理措施" }));
    expect(dialog.queryByRole("checkbox", { name: "扣款" })).toBeNull();
    expect(dialog.getByText(/薪资系统将按规则自动扣除涉事课酬的 100%/)).toBeTruthy();
  });

  it("G4: 未点击添加分类直接保存时自动合入已选分类，切换好评时展示引导提示", async () => {
    async function choose(label: string, value: string | RegExp) {
      const trigger = screen.getByRole("combobox", { name: label });
      await testAct(async () => {
        trigger.focus();
        fireEvent.click(trigger);
      });
      const option = await screen.findByRole("option", { name: value });
      await testAct(async () => {
        fireEvent.click(option);
      });
    }

    const student = demoRepository.read().students[0];
    mountAdmin(`/feedback?new=1&student=${student.id}`);
    await screen.findByRole("dialog", { name: "登记反馈" });
    await choose("评价分类", "好评");
    expect(screen.getByText(/好评反馈可直接填写学员原话保存，问题分类为可选项/)).toBeTruthy();

    await choose("评价分类", "差评");
    const firstPath = feedbackCategoryOptions(demoRepository.read().catalog)[0];
    for (let index = 0; index < firstPath.length; index++) {
      await choose(["一级分类", "二级分类", "三级分类"][index], firstPath[index]);
    }
    const joined = firstPath.join(" / ");
    expect(screen.getByText(new RegExp(`当前已选「${joined.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}」，直接保存将自动纳入问题分类`))).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "保存反馈" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "登记反馈" })).toBeNull(),
    );
    expect(demoRepository.read().feedback[0].categories).toEqual([joined]);
  });

  it("G5: 一键排课确认提交时不闪现 0/2 节或清空预览明细", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T10:00:00+08:00"));
    const d = demoRepository.read();
    bindSchedulingStaff(d);
    d.lessons = [];
    d.leaves = [];
    d.classInAccounts = d.students.map((student, index) => ({
      id: `verified-${student.id}`,
      phone: "",
      uid: String(990000 + index),
      studentIds: [student.id],
    }));
    const book = d.catalog.find((c) => c.type === "教材" && c.enabled)!;
    const teacher = d.teachers[0];
    teacher.status = "在职";
    teacher.trained = true;
    teacher.needConfirm = false;
    teacher.team = "B队";
    teacher.group = "一组";
    teacher.categories = ["少儿"];
    teacher.materialIds = [book.id];
    teacher.availabilityFrom = "";
    teacher.availability = [{ day: 1, start: "19:00", end: "21:00" }];

    const s = d.students[3];
    s.status = "待排课";
    s.balance = 10;
    s.materialIds = [book.id];
    s.material = book.name;
    const intent: ScheduleIntent = {
      mode: "fixed",
      planId: "plan-g5",
      startDate: "2026-11-23",
      weeks: 2,
      frequency: 1,
      dailyLimit: 1,
      duration: 25,
      materialIds: [book.id],
      windows: [{ day: 1, start: "19:00", end: "19:25" }],
    };
    s.scheduleIntent = intent;
    const plan = getFixedSchedulePlans(d, s.id, intent)[0];
    expect(plan?.slots).toHaveLength(2);

    const onComplete = vi.fn();
    mountAdmin(
      `/schedule?student=${s.id}`,
      <FixedPlanCalendar
        studentId={s.id}
        plan={plan}
        intent={intent}
        onClose={() => {}}
        onComplete={onComplete}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "核对排课" }));
    expect(screen.getByText(/本次安排 2 节/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认排课" }));

    await waitFor(() => expect(onComplete).toHaveBeenCalledWith(2, expect.any(String)));
    expect(demoRepository.read().lessons).toHaveLength(2);
    expect(screen.getByText("2 / 2 节")).toBeTruthy();
    expect(screen.getByText(/本次安排 2 节/)).toBeTruthy();
    expect(screen.queryByText(/0 \/ 2 节/)).toBeNull();
    const previewTable = within(screen.getByRole("region", { name: "本次排课核对" })).getByRole("table");
    expect(within(previewTable).getAllByRole("row")).toHaveLength(3);
  });

  it("G7: StudentCourses 列表与 StudentLessonDrawer 详情展示 ClassIn 同步状态及异常跳转链接", async () => {
    const d = demoRepository.read();
    const student = d.students[0];
    const studentLessons = d.lessons.filter((l) => l.studentId === student.id);
    const syncedLesson = studentLessons[0];
    const failedLesson = studentLessons[1];
    Object.assign(syncedLesson, {
      status: "已完成",
      sync: "已同步",
      syncState: "completed",
      syncReason: "",
    });
    Object.assign(failedLesson, {
      status: "未开始",
      sync: "未同步",
      syncState: "failed",
      syncReason: "ClassIn 建课失败，请重试",
    });

    const coursesView = mountAdmin(
      `/students/${student.id}`,
      <StudentCourses student={student} />,
    );
    const syncErrorLink = await screen.findByRole("link", { name: "同步异常" });
    expect(syncErrorLink.getAttribute("href")).toContain(failedLesson.id);
    // 正常已同步及历史未核验课程不在列表主表刷屏展示 ClassIn 状态
    expect(screen.queryByText(/ClassIn：已确认课堂/)).toBeNull();
    expect(screen.queryByText(/ClassIn：历史未核验/)).toBeNull();
    coursesView.unmount();

    mountAdmin(
      `/students/${student.id}`,
      <StudentLessonDrawer lessonId={failedLesson.id} onClose={vi.fn()} />,
    );
    const drawer = within(await screen.findByRole("dialog"));
    expect(drawer.getByText("ClassIn 同步")).toBeTruthy();
    expect(drawer.getByText("同步失败")).toBeTruthy();
    expect(drawer.getByRole("link", { name: "去同步管理" }).getAttribute("href")).toContain(failedLesson.id);
    expect(drawer.getByText("ClassIn 建课失败，请重试")).toBeTruthy();
  });

  it("过点的 ClassIn code 120 建课失败课节不显示「等待回传」，且允许在前台直接清理取消（不扣课时）", async () => {
    const data = demoRepository.read();
    const student = data.students.find((s) => s.status === "在读") ?? data.students[0]!;
    const lesson = data.lessons.find((l) => l.studentId === student.id)!;
    const balanceBefore = student.balance;
    Object.assign(lesson, {
      date: "2026-10-31",
      time: "10:30",
      duration: 25,
      status: "未开始",
      attendance: "正常",
      deducted: false,
      plannedUnits: 1,
      sync: "未同步",
      syncState: "failed",
      syncRetryable: false,
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherAttendance: undefined,
      studentAttendance: undefined,
      teacherIn: "",
      teacherOut: "",
      studentIn: "",
      studentOut: "",
    });
    const overdueNow = Date.parse("2026-10-31T14:20:00+08:00");

    mountAdmin(
      `/students/${student.id}`,
      <StudentLessonDrawer lessonId={lesson.id} now={overdueNow} onClose={vi.fn()} />,
    );
    const drawer = within(await screen.findByRole("dialog"));
    expect(drawer.queryByText(/等待回传/)).toBeNull();
    expect(drawer.getAllByText("未建课堂").length).toBeGreaterThanOrEqual(1);
    expect(
      drawer.getByText(/ClassIn 建课失败（开课时间已过），未生成外部课堂，不会收到考勤回传/),
    ).toBeTruthy();

    // 即使已过开课时间，建课失败课节仍显示并启用「取消课程」按钮
    const cancelBtn = drawer.getByRole("button", { name: "取消课程" }) as HTMLButtonElement;
    expect(cancelBtn.disabled).toBe(false);
    fireEvent.click(cancelBtn);

    // 确认清理取消：不拦截、不扣课时
    const confirmBtn = drawer.getByRole("button", { name: "确认取消课程" }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    const updated = demoRepository.read().lessons.find((l) => l.id === lesson.id)!;
    expect(updated.status).toBe("已取消");
    expect(updated.deducted).toBe(false);
    expect(updated.outcome?.code).toBe("pre_student_cancel_gt_3h");
    expect(demoRepository.read().students.find((s) => s.id === student.id)!.balance).toBe(
      balanceBefore,
    );
  });

  it("建课失败课节以 cancelDirectly 打开取消抽屉后直接关闭不误弹放弃修改提示，且上课记录无日期筛选不显示空的「看板筛选： 至」", async () => {
    const data = demoRepository.read();
    const student = data.students.find((s) => s.status === "在读") ?? data.students[0]!;
    const lesson = data.lessons.find((l) => l.studentId === student.id)!;
    Object.assign(lesson, {
      date: "2026-10-31",
      time: "10:30",
      duration: 25,
      status: "未开始",
      sync: "未同步",
      syncState: "failed",
      syncRetryable: false,
      classInCreateFailed: true,
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherIn: "",
      studentIn: "",
    });
    const onClose = vi.fn();
    mountAdmin(
      `/students/${student.id}`,
      <StudentLessonDrawer
        lessonId={lesson.id}
        cancelDirectly
        now={Date.parse("2026-10-31T14:20:00+08:00")}
        onClose={onClose}
      />,
    );
    const drawer = within(await screen.findByRole("dialog"));
    fireEvent.click(drawer.getAllByRole("button", { name: "关闭" }).at(-1)!);
    expect(screen.queryByText("放弃本次修改？")).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();

    // /lessons 仅带 subStatus=未建课堂（无 from/to）时显示「当前筛选」，不出现空的「看板筛选： 至」
    mountAdmin("/lessons?tab=confirm&status=待确认&subStatus=未建课堂", <Lessons />);
    expect(await screen.findByText(/当前筛选\s*·\s*全部项目/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("看板筛选： 至");
  });
});
