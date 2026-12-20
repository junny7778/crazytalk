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
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import {
  configureBusinessClock,
  resetBusinessClock,
  type Lesson,
} from "@crazytalk/shared";
import {
  demoRepository,
  DEMO_STORAGE_KEY,
} from "../../../../packages/shared/src/repository";
import App from "../App";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import TeacherSchedule from "../components/TeacherSchedule";
import Feedback from "../pages/operations/Feedback";

function mountNode(path: string, node?: React.ReactNode) {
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

function saveFixture(mutate: (data: ReturnType<typeof demoRepository.read>) => void) {
  const data = demoRepository.read();
  mutate(data);
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(data));
  demoRepository.refresh();
  return demoRepository.read();
}

function createSampleLesson(
  seed: Lesson,
  overrides: Partial<Lesson>,
): Lesson {
  return {
    ...seed,
    deducted: false,
    confirmedUnits: undefined,
    plannedUnits: 1,
    attendance: "正常",
    classInAttendanceIssue: undefined,
    classInAttendanceReceived: false,
    incident: undefined,
    cancellation: undefined,
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    note: "",
    ...overrides,
  };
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

async function chooseOption(
  scope: ReturnType<typeof within>,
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

describe("统一课程详情抽屉（生命周期状态交互 & 全入口一致性）", () => {
  it("1. 未开始（>20m 可变更）：仅展示调课、取消课程、关闭，隐藏异常登记与登记反馈", () => {
    let targetId = "";
    saveFixture((data) => {
      const student = data.students.find(
        (s) => !["停课", "结课", "退费"].includes(s.status),
      )!;
      targetId = "unified-open-unstarted";
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: targetId,
          studentId: student.id,
          date: "2026-11-10",
          time: "19:00",
          duration: 25,
          status: "未开始",
        }),
        ...data.lessons,
      ];
    });
    configureBusinessClock(Date.parse("2026-11-10T18:00:00+08:00"));
    mountNode(
      "/students",
      <StudentLessonDrawer lessonId={targetId} onClose={() => {}} />,
    );

    const dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "调课" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "取消课程" })).toBeTruthy();
    expect(dialog.getAllByRole("button", { name: "关闭" }).length).toBeGreaterThan(0);

    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "更正结果" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "核实" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "核实外部取消" })).toBeNull();
  });

  it("2. 未开始（20 分钟锁窗未开课 & 正在上课中）：仅展示异常登记与关闭，不展示登记反馈", () => {
    let targetId = "";
    saveFixture((data) => {
      const student = data.students.find(
        (s) => !["停课", "结课", "退费"].includes(s.status),
      )!;
      targetId = "unified-locked-lesson";
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: targetId,
          studentId: student.id,
          date: "2026-11-10",
          time: "19:00",
          duration: 25,
          status: "未开始",
        }),
        ...data.lessons,
      ];
    });

    // 2a. 18:45（距开课 15 分钟，尚未开课）
    configureBusinessClock(Date.parse("2026-11-10T18:45:00+08:00"));
    const first = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={targetId} onClose={() => {}} />,
    );
    let dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "异常登记" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();
    first.unmount();

    // 2b. 19:10（已开课正在上课中：仍不展示登记反馈）
    configureBusinessClock(Date.parse("2026-11-10T19:10:00+08:00"));
    mountNode(
      "/students",
      <StudentLessonDrawer lessonId={targetId} onClose={() => {}} />,
    );
    dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "异常登记" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();
  });

  it("3. 待确认状态：等待回传中仅展示异常登记；需核实展示核实与登记反馈；账号待关联仅展示关联学员", () => {
    let awaitingId = "";
    let reviewId = "";
    let unlinkedId = "";
    saveFixture((data) => {
      const student = data.students[0];
      awaitingId = "unified-awaiting-return";
      reviewId = "unified-pending-review";
      unlinkedId = "unified-unlinked";
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: awaitingId,
          studentId: student.id,
          date: "2026-11-10",
          time: "10:00",
          duration: 25,
          status: "待确认",
          attendance: "正常",
          classInAttendanceReceived: false,
        }),
        createSampleLesson(data.lessons[0], {
          id: reviewId,
          studentId: student.id,
          date: "2026-11-09",
          time: "19:00",
          duration: 25,
          status: "待确认",
          attendance: "待核实",
          classInAttendanceReceived: true,
          classInAttendanceIssue: "考勤矛盾，请核实",
        }),
        createSampleLesson(data.lessons[0], {
          id: unlinkedId,
          studentId: student.id,
          date: "2026-11-09",
          time: "20:00",
          duration: 25,
          status: "待确认",
          attendance: "账号待关联",
        }),
        ...data.lessons,
      ];
    });
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-10T12:00:00+08:00"),
    );

    // 3a. 等待回传中：仅 异常登记 + 关闭
    const viewAwaiting = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={awaitingId} onClose={() => {}} />,
    );
    let dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "异常登记" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "核实" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "更正结果" })).toBeNull();
    viewAwaiting.unmount();

    // 3b. 需核实：核实 + 登记反馈 + 关闭（隐藏重复的异常登记）
    const view1 = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={reviewId} onClose={() => {}} />,
    );
    dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "核实" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "登记反馈" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "更正结果" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();
    view1.unmount();

    // 3c. 账号待关联：仅 关联学员 + 关闭
    mountNode(
      "/students",
      <StudentLessonDrawer lessonId={unlinkedId} onClose={() => {}} />,
    );
    dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "关联学员" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
  });

  it("4. 已结束课程保留更正结果与登记反馈（隐藏异常登记），并支持在更正结果内完整处理异常、分钟数与恢复正常", async () => {
    let finishedId = "";
    saveFixture((data) => {
      const student = data.students[0];
      finishedId = "unified-finished";
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: finishedId,
          studentId: student.id,
          date: "2026-11-09",
          time: "18:00",
          duration: 25,
          status: "已完成",
          attendance: "正常",
          classInAttendanceReceived: true,
          teacherAttendance: ["正常"],
          studentAttendance: ["正常"],
          teacherIn: "18:00",
          teacherOut: "18:25",
          studentIn: "18:00",
          studentOut: "18:25",
          requiresScreenshot: false,
          deducted: true,
          confirmedUnits: 1,
        }),
        ...data.lessons,
      ];
    });
    const beforeBalance = demoRepository.read().students[0].balance;

    mountNode(
      "/students",
      <StudentLessonDrawer lessonId={finishedId} onClose={() => {}} />,
    );
    const dialogEl = screen.getByRole("dialog", { name: "课程详情" });
    const dialog = within(dialogEl);
    expect(dialog.getByRole("button", { name: "更正结果" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "登记反馈" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();

    // 4a. 通过更正结果改为课中-老师迟到 8 分钟
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "更正结果" }));
    });
    await chooseOption(dialog, "一级状态", "课中异常");
    await chooseOption(dialog, "二级状态", "课中-老师迟到");
    await testAct(async () => {
      fireEvent.change(dialog.getByLabelText("异常分钟数"), {
        target: { value: "8" },
      });
      fireEvent.change(dialog.getByLabelText("更正原因"), {
        target: { value: "核实老师晚进教室 8 分钟" },
      });
    });
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "保存更正" }));
    });
    let updated = demoRepository
      .read()
      .lessons.find((l) => l.id === finishedId)!;
    expect(updated.attendance).toBe("老师迟到");
    expect(updated.classInTeacherLateMinutes).toBe(8);
    expect(updated.incident?.note).toBe("核实老师晚进教室 8 分钟");

    // 4b. 再改为课中-老师缺席 -> 强制不扣学员课时，退回原扣 1 课时 + 自动等量补偿 1 课时（余额 +2）
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "更正结果" }));
    });
    await chooseOption(dialog, "二级状态", "课中-老师缺席");
    expect(dialog.getByText(/自动补偿 \+1 课时/)).toBeTruthy();
    expect(dialog.queryByRole("spinbutton", { name: /本节扣课数量/ })).toBeNull();
    await testAct(async () => {
      fireEvent.change(dialog.getByLabelText("更正原因"), {
        target: { value: "老师实际缺席本节课" },
      });
    });
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "保存更正" }));
    });
    updated = demoRepository.read().lessons.find((l) => l.id === finishedId)!;
    expect(updated.attendance).toBe("老师缺席");
    expect(updated.deducted).toBe(false);
    expect(updated.outcome?.compensatedUnits).toBe(1);
    expect(demoRepository.read().students[0].balance).toBe(beforeBalance + 2);

    // 4c. 改回已完课并恢复扣 1 课时 -> 自动收回原补偿 1 课时 + 扣回 1 课时，余额恢复至 beforeBalance
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "更正结果" }));
    });
    await chooseOption(dialog, "一级状态", "完课");
    await testAct(async () => {
      fireEvent.change(dialog.getByRole("spinbutton", { name: /本节扣课数量/ }), {
        target: { value: "1" },
      });
      fireEvent.change(dialog.getByLabelText("更正原因"), {
        target: { value: "重新核对正常完成，恢复扣课" },
      });
    });
    await testAct(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "保存更正" }));
    });
    updated = demoRepository.read().lessons.find((l) => l.id === finishedId)!;
    expect(updated.attendance).toBe("正常");
    expect(updated.deducted).toBe(true);
    expect(updated.incident).toBeUndefined();
    expect(updated.outcome?.compensatedUnits).toBeUndefined();
    expect(demoRepository.read().students[0].balance).toBe(beforeBalance);
  });

  it("5/6. 已取消课程隐藏登记反馈/异常登记/更正结果，仅外部待核实取消保留核实外部取消", () => {
    let extCancelId = "";
    let resolvedCancelId = "";
    saveFixture((data) => {
      const student = data.students[0];
      extCancelId = "unified-ext-cancel";
      resolvedCancelId = "unified-resolved-cancel";
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: extCancelId,
          studentId: student.id,
          date: "2026-11-09",
          time: "18:00",
          duration: 25,
          status: "已取消",
          note: "平台原因：ClassIn 外部取消，扣课责任待核实",
        }),
        createSampleLesson(data.lessons[0], {
          id: resolvedCancelId,
          studentId: student.id,
          date: "2026-11-09",
          time: "19:00",
          duration: 25,
          status: "已取消",
          note: "学员原因：正常提前请假",
          cancellation: {
            at: "2026-11-09T10:00:00+08:00",
            responsibility: "学员",
            kind: "学员请假",
            waived: false,
          },
        }),
        ...data.lessons,
      ];
    });
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-10T12:00:00+08:00"),
    );

    const view1 = mountNode(
      "/students",
      <StudentLessonDrawer lessonId={extCancelId} onClose={() => {}} />,
    );
    let dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getByRole("button", { name: "核实外部取消" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "更正结果" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();
    view1.unmount();

    mountNode(
      "/students",
      <StudentLessonDrawer lessonId={resolvedCancelId} onClose={() => {}} />,
    );
    dialog = within(screen.getByRole("dialog", { name: "课程详情" }));
    expect(dialog.getAllByRole("button", { name: "关闭" }).length).toBeGreaterThan(0);
    expect(dialog.queryByRole("button", { name: "核实外部取消" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(dialog.getByRole("button", { name: "更正结果" })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "取消课程" })).toBeNull();
  });

  it("跨入口一致性：上课记录与老师课表均支持内置调课，反馈管理保持只读", async () => {
    let targetLessonId = "";
    let teacherId = "";
    let feedbackId = "";
    saveFixture((data) => {
      const opsU2 = data.accounts.find((a) => a.id === "u2");
      const student =
        data.students.find(
          (s) =>
            (s.ownerAccountId === "u2" || (opsU2 && s.owner === opsU2.name)) &&
            !["停课", "结课", "退费"].includes(s.status),
        ) ??
        data.students.find(
          (s) => !["停课", "结课", "退费"].includes(s.status),
        )!;
      const teacher = data.teachers.find((t) => t.status === "在职")!;
      teacherId = teacher.id;
      targetLessonId = "unified-cross-entry-lesson";
      feedbackId = data.feedback[0].id;
      data.feedback[0].studentId = student.id;
      data.feedback[0].teacherId = teacher.id;
      data.feedback[0].lessonId = targetLessonId;
      data.lessons = [
        createSampleLesson(data.lessons[0], {
          id: targetLessonId,
          studentId: student.id,
          teacherId: teacher.id,
          date: "2026-11-12",
          time: "19:00",
          duration: 25,
          status: "未开始",
        }),
        ...data.lessons,
      ];
    });
    configureBusinessClock(Date.parse("2026-11-10T18:00:00+08:00"));
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse("2026-11-10T18:00:00+08:00"),
    );

    // 1. /lessons 上课记录页打开详情 -> 拥有 调课 / 取消课程，点 调课 直接弹出 调整这节课
    const lessonsView = mountNode(`/lessons?lesson=${targetLessonId}`);
    const lessonsDialog = within(
      await screen.findByRole("dialog", { name: "课程详情" }),
    );
    expect(lessonsDialog.getByRole("button", { name: "取消课程" })).toBeTruthy();
    expect(lessonsDialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
    await testAct(async () => {
      fireEvent.click(lessonsDialog.getByRole("button", { name: "调课" }));
    });
    expect(await screen.findByRole("dialog", { name: "调整这节课" })).toBeTruthy();
    lessonsView.unmount();

    // 2. TeacherSchedule 老师课表打开详情 -> 同样拥有内置 调课
    saveFixture((data) => {
      data.lessons = data.lessons.filter((item) => item.id === targetLessonId);
    });
    const teacherView = mountNode(
      "/teachers",
      <TeacherSchedule teacherId={teacherId} />,
    );
    const targetRow = (await screen.findByText(/2026-11-12/)).closest("tr")!;
    const detailBtn = within(targetRow).getByRole("button", { name: "查看详情" });
    await testAct(async () => {
      fireEvent.click(detailBtn);
    });
    const teacherDialog = within(
      await screen.findByRole("dialog", { name: "课程详情" }),
    );
    expect(teacherDialog.getByRole("button", { name: "调课" })).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(teacherDialog.getByRole("button", { name: "调课" }));
    });
    expect(await screen.findByRole("dialog", { name: "调整这节课" })).toBeTruthy();
    teacherView.unmount();

    // 3. Feedback 关联课程详情 -> 纯只读（仅关闭按钮）
    mountNode(
      `/feedback/${feedbackId}`,
      <Routes>
        <Route path="/feedback/:id" element={<Feedback />} />
      </Routes>,
    );
    const viewLessonBtn = await screen.findByRole("button", {
      name: "查看课程",
    });
    await testAct(async () => {
      fireEvent.click(viewLessonBtn);
    });
    const fbDialog = within(
      await screen.findByRole("dialog", { name: "关联课程详情" }),
    );
    expect(fbDialog.getAllByRole("button", { name: "关闭" }).length).toBeGreaterThan(0);
    expect(fbDialog.queryByRole("button", { name: "调课" })).toBeNull();
    expect(fbDialog.queryByRole("button", { name: "取消课程" })).toBeNull();
    expect(fbDialog.queryByRole("button", { name: "异常登记" })).toBeNull();
    expect(fbDialog.queryByRole("button", { name: "更正结果" })).toBeNull();
    expect(fbDialog.queryByRole("button", { name: "登记反馈" })).toBeNull();
  });
});
