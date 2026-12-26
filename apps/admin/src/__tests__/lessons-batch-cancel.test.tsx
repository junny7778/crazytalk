// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { act as testAct, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { addDays, configureDemoClock, type Lesson } from "@crazytalk/shared";
import { demoRepository } from "../../../../packages/shared/src/repository";
import Lessons from "../pages/operations/Lessons";
import StudentCourses from "../components/StudentCourses";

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
  vi.unstubAllGlobals();
});

function seedThreeSlotLessons(weeks = 4) {
  const data = demoRepository.read();
  data.lessons = [];
  data.leaves = [];
  data.teacherMessages = [];
  data.orders = [];
  const student = data.students[0];
  student.status = "在读";
  student.balance = 144;
  const teacher = data.teachers[0];
  teacher.status = "在职";

  const makeLesson = (
    id: string,
    date: string,
    time: string,
    overrides: Partial<Lesson> = {},
  ): Lesson => ({
    id,
    studentId: student.id,
    teacherId: teacher.id,
    date,
    time,
    duration: 25,
    kind: "固定课",
    status: "未开始",
    attendance: "正常",
    deducted: false,
    plannedUnits: 1,
    sync: "已同步",
    syncReason: "",
    material: student.material,
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
    ...overrides,
  });

  for (let w = 0; w < weeks; w++) {
    data.lessons.push(
      makeLesson(`mon-${w}`, addDays("2026-11-23", w * 7), "19:00"),
      makeLesson(`wed-${w}`, addDays("2026-11-25", w * 7), "19:00"),
      makeLesson(`fri-${w}`, addDays("2026-11-27", w * 7), "19:00"),
    );
  }
  return { data, student, teacher, makeLesson };
}

function mountLessons(initialEntry = "/lessons") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter([{ path: "*", element: <Lessons /> }], {
              initialEntries: [initialEntry],
            })}
          />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

describe("上课记录：每页 50 条分页 + 星期/时间筛选 + 批量取消汇总", () => {
  it("默认每页 50 条并支持切换 25/50/100，按星期与时间段筛选后可全选批量取消，自动区分可取消与不可取消", async () => {
    const { data, student, makeLesson } = seedThreeSlotLessons(2);
    // 再加 1 节周五 19:00 已完课 + 1 节周六（今日）不足 3h 的课
    data.lessons.push(
      makeLesson("fri-done", "2026-10-30", "19:00", { status: "已完成" }),
      makeLesson("fri-lt3h", "2026-10-31", "19:30"), // DEMO_NOW = 2026-10-31T18:00
    );

    mountLessons(`/lessons?student=${student.id}`);

    // 默认每页 50 条，支持切换条数
    const pagination = screen.getByRole("navigation", { name: "列表分页" });
    expect(within(pagination).getByText(/每页 50 条/)).toBeTruthy();
    const sizeSelect = within(pagination).getByRole("combobox", { name: "每页条数" });
    await testAct(async () => {
      fireEvent.click(sizeSelect);
    });
    const opt25 = await screen.findByRole("option", { name: "25 条/页" });
    await testAct(async () => {
      fireEvent.click(opt25);
    });
    expect(within(pagination).getByText(/每页 25 条/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(sizeSelect));
    await testAct(async () => {
      fireEvent.click(sizeSelect);
    });
    const opt50 = await screen.findByRole("option", { name: "50 条/页" });
    await testAct(async () => {
      fireEvent.click(opt50);
    });
    await waitFor(() => expect(document.activeElement).toBe(sizeSelect));

    // 筛选：星期 = 周五，时间段 = 19:00（命中 2 节未开始 + 1 节已完成）
    const weekdaySelect = screen.getByRole("combobox", { name: "上课星期" });
    await testAct(async () => {
      fireEvent.click(weekdaySelect);
    });
    const fridayOption = await screen.findByRole("option", { name: "周五" });
    await testAct(async () => {
      fireEvent.click(fridayOption);
    });
    await waitFor(() => expect(document.activeElement).toBe(weekdaySelect));
    await testAct(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "上课时间段" }));
    });
    const slotOption = await screen.findByRole("option", { name: "19:00" });
    await testAct(async () => {
      fireEvent.click(slotOption);
    });

    expect(screen.getByText("共 3 节课")).toBeTruthy();

    // 全选当前页并打开批量取消汇总弹窗
    await testAct(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "全选当前页" }));
    });
    const batchBar = screen.getByRole("region", { name: "批量取消操作栏" });
    expect(within(batchBar).getByText("已选 3 节课程")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(batchBar).getByRole("button", { name: "批量取消（3 节）" }));
    });

    // 校验汇总统计：勾选 3 节，可取消 2 节，不可取消 1 节（已完成）
    const dialog = within(screen.getByRole("dialog", { name: "批量取消课程汇总" }));
    const stats = within(dialog.getByRole("region", { name: "批量取消统计" }));
    expect(stats.getByText("3 节")).toBeTruthy();
    expect(stats.getByText("2 节")).toBeTruthy();
    expect(stats.getByText("1 节")).toBeTruthy();
    expect(dialog.getByText(/每周五 19:00/)).toBeTruthy();
    expect(dialog.getByText(/课程已开始或已结束，不可取消/)).toBeTruthy();

    // 未填原因时不可提交，填原因后确认批量取消
    const confirmBtn = dialog.getByRole("button", { name: "确认批量取消 2 节" });
    expect(confirmBtn.hasAttribute("disabled")).toBe(true);

    await testAct(async () => {
      fireEvent.change(dialog.getByLabelText("批量取消原因说明"), {
        target: { value: "学员调整固定频次，取消周五 19:00 时段" },
      });
    });
    expect(confirmBtn.hasAttribute("disabled")).toBe(false);

    await testAct(async () => {
      fireEvent.click(confirmBtn);
    });

    // 结果提示与跳排课管理入口
    expect(screen.getAllByText(/已批量取消 2 节课程/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("link", { name: "前往排课管理继续安排剩余课时" })).toBeTruthy();

    const saved = demoRepository.read();
    expect(saved.lessons.find((l) => l.id === "fri-0")?.status).toBe("已取消");
    expect(saved.lessons.find((l) => l.id === "fri-1")?.status).toBe("已取消");
    expect(saved.lessons.find((l) => l.id === "fri-done")?.status).toBe("已完成");
    expect(saved.lessons.find((l) => l.id === "mon-0")?.status).toBe("未开始");
    expect(saved.teacherMessages).toHaveLength(1);
  });

  it("跨页全选（>50 条）在锁定单学员时可用，未限定人员时显示防误删提示", async () => {
    const { student } = seedThreeSlotLessons(20); // 60 lessons total

    // 1. 未限定人员：全选本页 50 条后禁止跨页全选全部 60 节
    mountLessons("/lessons");
    await testAct(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "全选当前页" }));
    });
    expect(screen.getByText(/如需跨页全选全部 60 节，请先限定学员或搜索姓名/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "全选当前筛选的全部 60 节" })).toBeNull();
    cleanup();

    // 2. 带 ?student= 锁定单学员：支持一键跨页全选全部 60 节
    mountLessons(`/lessons?student=${student.id}&status=待上课`);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "全选当前页" }));
    });
    const selectAllBtn = screen.getByRole("button", { name: "全选当前筛选的全部 60 节" });
    await testAct(async () => {
      fireEvent.click(selectAllBtn);
    });
    expect(screen.getByText("已选 60 节课程")).toBeTruthy();
  });

  it("学员课程安排与课表提供直达上课记录批量取消的快捷入口", () => {
    const { student } = seedThreeSlotLessons(2);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter(
                [{ path: "*", element: <StudentCourses student={student} /> }],
                { initialEntries: [`/students/${student.id}`] },
              )}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );

    const fixedLink = screen.getByRole("link", { name: "去批量取消" });
    expect(decodeURIComponent(fixedLink.getAttribute("href") || "")).toBe(
      `/lessons?student=${student.id}&status=待上课&kind=固定课`,
    );
    const allLink = screen.getByRole("link", { name: "批量取消课程" });
    expect(decodeURIComponent(allLink.getAttribute("href") || "")).toBe(
      `/lessons?student=${student.id}&status=待上课`,
    );
  });
});
