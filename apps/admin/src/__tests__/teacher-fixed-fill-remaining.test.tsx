// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { addDays } from "@crazytalk/shared";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import Schedule from "../pages/Schedule";
import { clickSchedule, selectSchedule, selectStudentCard } from "./schedulingTestActions";

function mount(path = "/schedule?teacher=t1&date=2026-11-23") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter([{ path: "*", element: <Schedule /> }], {
              initialEntries: [path],
            })}
          />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function setupTeacherAndStudent() {
  const data = demoRepository.read();
  data.lessons = [];
  data.leaves = [];
  const teacher = data.teachers[0];
  data.teachers = [teacher];
  teacher.availability = [{ day: 1, start: "18:00", end: "21:00" }];
  teacher.availabilityFrom = "";
  teacher.trained = true;
  teacher.needConfirm = false;
  teacher.status = "在职";
  const student = data.students[3];
  student.name = "约完测试学员";
  student.chineseName = "约完测试学员";
  student.balance = 3;
  data.orders = [];
  return { data, teacher, student };
}

beforeEach(() => {
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  localStorage.clear();
  demoRepository.reset();
  bindSchedulingStaff(demoRepository.read());
  demoRepository.read().classInAccounts = demoRepository
    .read()
    .students.map((student, index) => ({
      id: `verified-${student.id}`,
      phone: "",
      uid: String(123456 + index),
      studentIds: [student.id],
    }));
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
  vi.unstubAllGlobals();
});

describe("按老师排课 - 固定课按剩余课时约完", () => {
  it("选定学员后可一键展开剩余课时、自动跳过冲突周、支持清单移除与恢复、切临时课自动隐藏并重置", async () => {
    const { data, teacher, student } = setupTeacherAndStudent();
    // 第 2 周老师请假，应自动跳过 2026-11-30 并顺延到第 4 周 2026-12-14
    data.leaves.push({
      id: "leave-skip-w2",
      teacherId: teacher.id,
      start: "2026-11-30T17:00",
      end: "2026-11-30T20:00",
      reason: "请假",
      status: "已登记",
    });

    mount();
    await clickSchedule("为该老师排课");
    await clickSchedule(/2026-11-23 18:00 可排课/);
    const selectedCell = screen.getByRole("button", { name: /2026-11-23 18:00 可排课/ });
    expect(selectedCell.textContent).toContain("周一");
    expect(selectedCell.textContent).toContain("18:00–18:25");
    await clickSchedule("确认时段");
    await selectStudentCard(student.name);

    expect(screen.getByText(/本次安排 1 周，共 1 节课待确认/)).toBeTruthy();

    await clickSchedule("按剩余课时约完");
    expect(screen.getByText(/本次安排 3 周，共 3 节课待确认/)).toBeTruthy();
    expect(screen.getByText(/已自动跳过 1 个冲突时段并向后顺延/)).toBeTruthy();
    expect(screen.getByText(/2026-11-30.*老师这段时间请假/)).toBeTruthy();

    // 切到课次清单查看并移除第 3 节
    const listTab = screen.getByRole("tab", { name: /课次清单\s*3/ });
    await testAct(async () => {
      fireEvent.click(listTab);
    });
    expect(listTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("2026-12-07")).toBeTruthy();
    expect(screen.getByText("2026-12-14")).toBeTruthy();
    const removeButtons = screen.getAllByRole("button", { name: "移除" });
    await testAct(async () => {
      fireEvent.click(removeButtons[2]);
    });
    expect(screen.getByText(/本次安排 2 周，共 2 节课待确认/)).toBeTruthy();

    // 切回临时课应自动隐藏按钮并退回原选 1 节
    await selectSchedule("课程类型", "临时课");
    expect(screen.queryByRole("button", { name: /按剩余课时约完|恢复仅约已选时段/ })).toBeNull();
    expect(screen.getByText(/本次安排 1 周，共 1 节课待确认/)).toBeTruthy();

    // 切回固定课并再次按剩余课时约完后提交保存
    await selectSchedule("课程类型", "固定课");
    await clickSchedule("按剩余课时约完");
    await clickSchedule("确定排课");

    await waitFor(() => {
      expect(demoRepository.read().lessons).toHaveLength(3);
    });
    const saved = demoRepository
      .read()
      .lessons.slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    expect(saved.map((l) => l.date)).toEqual([
      "2026-11-23",
      addDays("2026-11-23", 14),
      addDays("2026-11-23", 21),
    ]);
    expect(saved.every((l) => l.kind === "固定课" && !!l.fixedOrigin)).toBe(true);
  });

  it("仅约完按钮在可用课时已全被选中时段覆盖时置灰提示", async () => {
    const { student } = setupTeacherAndStudent();
    student.balance = 1;

    mount();
    await clickSchedule("为该老师排课");
    await clickSchedule(/2026-11-23 18:00 可排课/);
    const selectedCell = screen.getByRole("button", { name: /2026-11-23 18:00 可排课/ });
    expect(selectedCell.textContent).toContain("周一");
    expect(selectedCell.textContent).toContain("18:00–18:25");
    await clickSchedule("确认时段");
    await selectStudentCard(student.name);

    const btn = screen.getByRole("button", { name: "按剩余课时约完" });
    expect(btn.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("当前已选时段已用完剩余可用课时")).toBeTruthy();
  });

  it("课次清单支持一键移除本节及后续同一时段课程", async () => {
    const { teacher, student } = setupTeacherAndStudent();
    teacher.availability = [
      { day: 1, start: "18:00", end: "21:00" },
      { day: 3, start: "18:00", end: "21:00" },
    ];
    student.balance = 4;

    mount();
    await clickSchedule("为该老师排课");
    await clickSchedule(/2026-11-23 18:00 可排课/);
    await clickSchedule(/2026-11-25 18:00 可排课/);
    await clickSchedule("确认时段");
    await selectStudentCard(student.name);
    await clickSchedule("按剩余课时约完");

    expect(screen.getByText(/共 4 节课待确认/)).toBeTruthy();
    const listTab = screen.getByRole("tab", { name: /课次清单\s*4/ });
    await testAct(async () => {
      fireEvent.click(listTab);
    });

    // 移除第 1 周周三 18:00 及其后续同周时段（2026-11-25、2026-12-02）
    const batchRemoveButtons = screen.getAllByRole("button", { name: "移除本节及后续" });
    expect(batchRemoveButtons).toHaveLength(2);
    await testAct(async () => {
      fireEvent.click(batchRemoveButtons[1]);
    });

    expect(screen.getByText(/共 2 节课待确认/)).toBeTruthy();
    await clickSchedule("确定排课");
    await waitFor(() => {
      expect(demoRepository.read().lessons).toHaveLength(2);
    });
    expect(demoRepository.read().lessons.map((l) => l.date)).toEqual([
      "2026-11-23",
      "2026-11-30",
    ]);
  });
});
