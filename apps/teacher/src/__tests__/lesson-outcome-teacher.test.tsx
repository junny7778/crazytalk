// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import {
  DEMO_TODAY,
  configureDemoClock,
  halfMonthStatement,
  type DemoState,
} from "@crazytalk/shared";
import {
  DEMO_STORAGE_KEY,
  demoRepository,
} from "../../../../packages/shared/src/repository";
import TeacherApp from "../App";

function saveState(mutator: (data: DemoState) => void) {
  const data = structuredClone(demoRepository.read());
  mutator(data);
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(data));
  demoRepository.refresh();
}

function mountTeacher(path: string) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <TeacherApp />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  configureDemoClock();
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

describe("三级课程状态与固定金额薪资项 · 老师端 H5 专项测试", () => {
  it("PayPage 中英文正确展示操作失误完课固定底薪(50p)、老师网络设备问题扣款(-100p)与 1-5 天取消扣款(-50p)", () => {
    saveState((data) => {
      const teacher = data.teachers[0];
      const student = data.students[0];
      Object.assign(teacher, {
        payMode: "NP",
        rate: 180,
        startDate: "2026-10-01",
      });
      data.officePayRates = { [teacher.so]: 60 };
      const base = {
        ...data.lessons[0],
        teacherId: teacher.id,
        studentId: student.id,
        duration: 25,
        plannedUnits: 1,
        requiresScreenshot: false,
      };
      data.lessons = [
        {
          ...base,
          id: "th-cs-stu",
          date: "2026-10-05",
          time: "19:00",
          status: "已完成",
          attendance: "正常",
          deducted: false,
          outcome: { code: "post_error_student_notified", source: "manual" },
        },
        {
          ...base,
          id: "th-tnet",
          date: "2026-10-06",
          time: "19:00",
          status: "已完成",
          attendance: "正常",
          deducted: true,
          confirmedUnits: 1,
          outcome: { code: "in_teacher_network", source: "manual" },
        },
        {
          ...base,
          id: "th-tc-1-5d",
          date: "2026-10-10",
          time: "19:00",
          status: "已取消",
          attendance: "无数据",
          deducted: false,
          classInAttendanceReceived: false,
          outcome: {
            code: "pre_teacher_cancel_1_5d",
            source: "manual",
            cancelledAt: "2026-10-08T19:00:00+08:00",
          },
          cancellation: {
            responsibility: "老师",
            kind: "老师取消",
            at: "2026-10-08T19:00:00+08:00",
            waived: false,
          },
        },
      ];
      data.feedback = [];
      data.leaves = [];
      data.actions = [];
      data.language = "zh";
      const snapshot = halfMonthStatement(
        data,
        teacher,
        "2026-10-1",
        Date.parse("2026-10-16T01:00:00+08:00"),
      );
      data.halfMonthPayroll = [
        {
          teacherId: teacher.id,
          period: "2026-10-1",
          status: "已确认",
          adjustments: [],
          snapshot,
        },
      ];
    });

    // 中文核验（固定金额：操作失误学员已通知 +50p、老师网络 -100p、1-5天取消 -50p）
    const zhView = mountTeacher("/me/pay");
    expect(screen.getByText("CS失误完课底薪")).toBeTruthy();
    expect(screen.getByText("老师网络设备问题扣款")).toBeTruthy();
    expect(screen.getByText("取消课扣款")).toBeTruthy();
    expect(screen.getAllByText("+50").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("−100").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("−50").length).toBeGreaterThanOrEqual(1);
    zhView.unmount();

    // 英文核验
    saveState((data) => {
      data.language = "en";
    });
    mountTeacher("/me/pay");
    expect(screen.getByText("CS error pay")).toBeTruthy();
    expect(screen.getByText("Network/device deduction")).toBeTruthy();
    expect(screen.getByText("Teacher cancellation")).toBeTruthy();
  });

  it("课表时间轴、课程详情与我的考勤正确展示老师网络设备问题、教材错误及迟到/早退", () => {
    saveState((data) => {
      const teacher = data.teachers[0];
      const student = data.students[0];
      const base = {
        ...data.lessons[0],
        teacherId: teacher.id,
        studentId: student.id,
        date: DEMO_TODAY,
        duration: 25,
        requiresScreenshot: true,
      };
      data.lessons = [
        {
          ...base,
          id: "th-net-badge",
          time: "10:00",
          status: "已完成",
          attendance: "正常",
          deducted: true,
          confirmedUnits: 1,
          outcome: { code: "in_teacher_network", source: "manual" },
        },
        {
          ...base,
          id: "th-mat-badge",
          time: "11:00",
          status: "已完成",
          attendance: "正常",
          deducted: false,
          outcome: { code: "in_teacher_material", source: "manual" },
        },
        {
          ...base,
          id: "th-early-att",
          time: "12:00",
          status: "已完成",
          attendance: "老师早退",
          teacherAttendance: ["早退"],
          studentAttendance: ["正常"],
          deducted: true,
          confirmedUnits: 1,
          outcome: { code: "in_teacher_early", source: "manual", minutes: 5 },
        },
      ];
      data.reports = [];
      data.language = "zh";
    });

    // 课表时间轴显示准确徽章（不误显已完课/待传图）
    const sched = mountTeacher("/schedule");
    const slot10 = within(screen.getByText("10:00").closest(".th5-slot")!);
    expect(slot10.getByText("网络设备问题")).toBeTruthy();
    const slot11 = within(screen.getByText("11:00").closest(".th5-slot")!);
    expect(slot11.getByText("教材错误")).toBeTruthy();
    sched.unmount();

    // 课程详情页：教材错误免传图且显示教材错误徽章
    const detail = mountTeacher("/lessons/th-mat-badge");
    expect(screen.getByText("教材错误")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /下课打卡/ })).toBeNull();
    detail.unmount();

    // 我的考勤：早退计入迟到/早退统计，勾选仅看异常仅展示早退课
    mountTeacher("/me/attendance");
    const checkbox = screen.getByRole("checkbox", { name: /仅看异常/ });
    fireEvent.click(checkbox);
    expect(screen.getByText("早退")).toBeTruthy();
    expect(screen.queryByText("10:00")).toBeNull();
  });
});
