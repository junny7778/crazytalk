// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  configureBusinessClock,
  demoRepository,
  operationsNow,
} from "@crazytalk/shared";
import { DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
import { ToastProvider } from "@crazytalk/ui";
import Lessons from "../pages/operations/Lessons";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import { LessonReviewDrawer } from "../components/LessonReviewModal";

function RoleBoot({
  roleId,
  accountId,
}: {
  roleId?: string;
  accountId?: string;
}) {
  const { setRole } = useDemo();
  useEffect(() => {
    if (roleId) setRole(roleId, false, accountId);
  }, [roleId, accountId, setRole]);
  return null;
}

function mountUi(
  node: React.ReactElement,
  path = "/lessons",
  role?: { roleId: string; accountId?: string },
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <RoleBoot roleId={role?.roleId} accountId={role?.accountId} />
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="*" element={node} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  configureBusinessClock();
});

describe("QA-19: 关联学员按钮权限按 classin_account.link 门控", () => {
  it("仅有 classin_account.link 可见「关联学员」，仅有 lesson.confirm 不可见", () => {
    const state = demoRepository.read();
    const base = state.lessons[0]!;
    state.lessons = [
      {
        ...base,
        id: "qa19-unlinked",
        status: "待确认",
        attendance: "账号待关联",
        studentId: state.students[0]!.id,
        classInAttendanceReceived: true,
        outcome: undefined,
      },
    ];
    state.roles.push(
      {
        id: "role-link-only",
        name: "仅关联角色",
        description: "",
        scope: "全部",
        permissions: ["lesson.view", "student.view", "classin_account.link"],
      },
      {
        id: "role-confirm-only",
        name: "仅确认角色",
        description: "",
        scope: "全部",
        permissions: ["lesson.view", "student.view", "lesson.confirm"],
      },
    );
    state.accounts.push(
      {
        id: "acc-link-only",
        name: "LinkOnly",
        phone: "13900001901",
        roleId: "role-link-only",
        scope: "全部",
        enabled: true,
      },
      {
        id: "acc-confirm-only",
        name: "ConfirmOnly",
        phone: "13900001902",
        roleId: "role-confirm-only",
        scope: "全部",
        enabled: true,
      },
    );

    // 1. 仅 classin_account.link -> 可见「关联学员」
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    const v1 = mountUi(<Lessons />, "/lessons", {
      roleId: "role-link-only",
      accountId: "acc-link-only",
    });
    expect(screen.getByRole("button", { name: "关联学员" })).toBeTruthy();
    v1.unmount();

    // 2. 仅 lesson.confirm -> 不可见「关联学员」
    const v2 = mountUi(<Lessons />, "/lessons", {
      roleId: "role-confirm-only",
      accountId: "acc-confirm-only",
    });
    expect(screen.queryByRole("button", { name: "关联学员" })).toBeNull();
    v2.unmount();
  });
});

describe("QA-20: StudentLessonDrawer <3h 取消初始化、无误脏提示、改时间联动", () => {
  it("直接取消 <3h 课程默认选中合法项「学员取消」，未修改关闭不弹放弃提示，改时间跨 3h 自动切换", () => {
    const state = demoRepository.read();
    const nowMs = Date.parse(`${DEMO_TODAY}T17:30:00+08:00`);
    const base = state.lessons[0]!;
    const lt3hLesson = {
      ...base,
      id: "qa20-lt3h",
      date: DEMO_TODAY,
      time: "19:00", // 距 17:30 为 90 分钟 (< 3h)
      duration: 25,
      status: "未开始" as const,
      attendance: "正常" as const,
      deducted: false,
      outcome: undefined,
      cancellation: undefined,
    };
    state.lessons = [lt3hLesson];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));

    const onClose = vi.fn();
    configureBusinessClock(nowMs);
    mountUi(
      <StudentLessonDrawer
        lessonId={lt3hLesson.id}
        cancelDirectly
        onClose={onClose}
      />,
    );

    // 1. 下拉值默认为合法项「学员取消」，不是孤立的「学员请假」
    expect(screen.getByText("学员取消")).toBeTruthy();

    // 2. 未修改直接关闭，不弹「放弃本次修改？」
    const closeBtns = screen.getAllByRole("button", { name: /关闭|取消/ });
    fireEvent.click(closeBtns[0]!);
    expect(screen.queryByText("放弃本次修改？")).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);

    // 3. 重新挂载并修改取消时间到 >=3h（15:00），自动切回「学员请假」
    cleanup();
    mountUi(
      <StudentLessonDrawer
        lessonId={lt3hLesson.id}
        cancelDirectly
        onClose={vi.fn()}
      />,
    );
    const timeInput = screen.getByLabelText("实际取消时间");
    fireEvent.change(timeInput, { target: { value: `${DEMO_TODAY}T15:00` } });
    expect(screen.getByText("学员请假")).toBeTruthy();
  });
});

describe("QA-21: LessonReviewDrawer 非法日期不崩溃、余额预览按课包且无浮点毛刺", () => {
  it("多课包余额预览显示当前课包余额且 10.2 - 0.3 精确显示 9.9，非法取消时间不抛异常", () => {
    const state = demoRepository.read();
    const stu = state.students[0]!;
    const order1 = state.orders!.find((o) => o.studentIds.includes(stu.id))!;
    order1.balance = 50;
    const order2 = {
      ...structuredClone(order1),
      id: "ord-qa21-pkg",
      balance: 10.2,
    };
    state.orders!.push(order2);
    stu.balance = 60.2;

    const lesson = {
      ...state.lessons[0]!,
      id: "qa21-lesson",
      studentId: stu.id,
      date: DEMO_TODAY,
      time: "10:00",
      duration: 25,
      plannedUnits: 0.3,
      orderId: order2.id,
      status: "待确认" as const,
      attendance: "待核实" as const,
      classInAttendanceReceived: true,
      classInAttendanceIssue: "需人工核实",
      deducted: false,
      outcome: undefined,
    };
    state.lessons = [lesson];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));

    mountUi(
      <LessonReviewDrawer
        lesson={lesson}
        now={operationsNow()}
        onClose={vi.fn()}
      />,
    );

    // 选择一级状态「完课」并将扣课数量改为 0.3，触发 10.2 - 0.3 余额预览
    fireEvent.click(screen.getByRole("combobox", { name: /一级状态/ }));
    fireEvent.click(screen.getByRole("option", { name: "完课" }));
    const unitsInput = document.querySelector('input[type="number"]');
    expect(unitsInput).toBeTruthy();
    fireEvent.change(unitsInput!, { target: { value: "0.3" } });

    // 当前余额应为 order2 的 10.2（非学员总余额 60.2），且 10.2 - 0.3 = 9.9（非 9.899999999999999）
    expect(document.body.textContent).toContain("当前余额 10.2 课时");
    expect(document.body.textContent).toContain("处理后 9.9 课时");
    expect(document.body.textContent).not.toContain("9.899999");

    // 切到课前取消并填入超范围日期，不应抛出 RangeError 白屏
    fireEvent.click(screen.getByRole("combobox", { name: /一级状态/ }));
    fireEvent.click(screen.getByRole("option", { name: "课前取消" }));
    const dtInput = document.querySelector('input[type="datetime-local"]');
    expect(dtInput).toBeTruthy();
    expect(() =>
      fireEvent.change(dtInput!, { target: { value: "999999-01-01T00:00" } }),
    ).not.toThrow();
  });
});
