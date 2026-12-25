// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { addDays, studentOrganization } from "@crazytalk/shared";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import Schedule from "../pages/Schedule";
import { clickSchedule, selectSchedule } from "./schedulingTestActions";

function mount(studentId: string, date = "2026-11-23") {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter([{ path: "*", element: <Schedule /> }], {
              initialEntries: [`/schedule?student=${studentId}&date=${date}`],
            })}
          />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function setupStudentAndTeachers() {
  const data = demoRepository.read();
  data.lessons = [];
  data.leaves = [];
  data.orders = [];

  const student = data.students[0];
  student.status = "在读";
  student.balance = 4;
  student.scheduleIntent = null;
  const studentOrg = studentOrganization(
    data.accounts,
    student.owner,
    student.roster,
    student.ownerAccountId,
  );
  const materialId = student.materialIds?.[0] || "m1";
  student.materialIds = [materialId];

  const teacherA = data.teachers[0];
  const teacherB = data.teachers[1];
  data.teachers = [teacherA, teacherB];

  for (const teacher of [teacherA, teacherB]) {
    teacher.status = "在职";
    delete teacher.offboarding;
    teacher.trained = true;
    teacher.needConfirm = false;
    teacher.team = studentOrg.team;
    teacher.group = studentOrg.group;
    teacher.materialIds = [materialId];
    teacher.availabilityFrom = "";
  }
  teacherA.availability = [{ day: 1, start: "18:00", end: "21:00" }];
  teacherB.availability = [{ day: 3, start: "18:00", end: "21:00" }];

  return { data, student, teacherA, teacherB };
}

async function pickSlotTeacher(date: string, time: string, teacherName: string) {
  await clickSchedule(new RegExp(`${date} ${time} 可排课`));
  const dialog = screen.getByRole("dialog");
  await testAct(async () => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: new RegExp(teacherName) }),
    );
  });
  await clickSchedule("加入课表");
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

describe("按学员排课 - 自定义排课按剩余课时约完", () => {
  it("选时间页未选课时按钮置灰，选定基准时段后可直接点按剩余课时约完直达预览、跳过冲突周并支持移除/恢复/切临时课重置", async () => {
    const { data, student, teacherA } = setupStudentAndTeachers();
    // 第 2 周老师 A 请假，应自动跳过 2026-11-30 并顺延到第 5 周 2026-12-21
    data.leaves.push({
      id: "leave-student-custom-w2",
      teacherId: teacherA.id,
      start: "2026-11-30T17:00",
      end: "2026-11-30T20:00",
      reason: "请假",
      status: "已登记",
    });

    mount(student.id);
    await clickSchedule("自定义排课");

    // 选时间页未选时段时，按钮可见但置灰
    const initialFillBtn = screen.getByRole("button", { name: "按剩余课时约完" });
    expect(initialFillBtn.hasAttribute("disabled")).toBe(true);

    await pickSlotTeacher("2026-11-23", "18:00", teacherA.name);
    expect(
      screen.getByRole("button", { name: "按剩余课时约完" }).hasAttribute("disabled"),
    ).toBe(false);

    // 直接在选时间页点击「按剩余课时约完」：一步展开并进入预览确认页
    await clickSchedule("按剩余课时约完");

    const previewRegion = screen.getByRole("region", { name: "自定义排课预览" });
    expect(within(previewRegion).getByText(/本次安排 4 节课程（共 4 周）/)).toBeTruthy();
    expect(within(previewRegion).getByText(/已自动跳过 1 个冲突时段并向后顺延/)).toBeTruthy();
    expect(
      within(previewRegion).getByText(new RegExp(`2026-11-30.*${teacherA.name}.*老师这段时间请假`)),
    ).toBeTruthy();

    // 移除最后 1 节变为 3 节
    const removeButtons = within(previewRegion).getAllByRole("button", { name: "移除" });
    expect(removeButtons).toHaveLength(4);
    await testAct(async () => {
      fireEvent.click(removeButtons[3]);
    });
    expect(within(previewRegion).getByText(/本次安排 3 节课程（共 3 周）/)).toBeTruthy();

    // 恢复仅约已选时段回到原 1 节
    await clickSchedule("恢复仅约已选时段");
    expect(within(previewRegion).getByText(/本次安排 1 节课程（共 1 周）/)).toBeTruthy();

    // 再次展开后切换课程类型为临时课，自动隐藏按钮并退回原 1 节
    await clickSchedule("按剩余课时约完");
    expect(within(previewRegion).getByText(/本次安排 4 节课程/)).toBeTruthy();
    await selectSchedule("课程类型", "临时课");
    expect(
      screen.queryByRole("button", { name: /按剩余课时约完|恢复仅约已选时段/ }),
    ).toBeNull();
    expect(within(previewRegion).getByText(/本次安排 1 节课程/)).toBeTruthy();

    // 切回固定课并再次按剩余课时约完后确认排课
    await selectSchedule("课程类型", "固定课");
    await clickSchedule("按剩余课时约完");
    expect(screen.queryAllByRole("alert").map((el) => el.textContent)).toEqual([]);
    expect(
      screen.getByRole("button", { name: "确认排课" }).hasAttribute("disabled"),
    ).toBe(false);
    await clickSchedule("确认排课");
    expect(screen.queryAllByRole("alert").map((el) => el.textContent)).toEqual([]);

    await waitFor(() => {
      expect(demoRepository.read().lessons).toHaveLength(4);
    });
    const saved = demoRepository
      .read()
      .lessons.slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    expect(saved.map((l) => l.date)).toEqual([
      "2026-11-23",
      addDays("2026-11-23", 14),
      addDays("2026-11-23", 21),
      addDays("2026-11-23", 28),
    ]);
    expect(saved.every((l) => l.kind === "固定课" && !!l.fixedOrigin)).toBe(true);
  });

  it("支持一周多节不同老师分轨展开，并支持在预览页一键移除本节及后续", async () => {
    const { student, teacherA, teacherB } = setupStudentAndTeachers();
    student.balance = 4;

    mount(student.id);
    await clickSchedule("自定义排课");
    await pickSlotTeacher("2026-11-23", "18:00", teacherA.name);
    await pickSlotTeacher("2026-11-25", "18:00", teacherB.name);
    await clickSchedule("预览排课");
    await clickSchedule("按剩余课时约完");

    const previewRegion = screen.getByRole("region", { name: "自定义排课预览" });
    expect(within(previewRegion).getByText(/本次安排 4 节课程（共 2 周）/)).toBeTruthy();
    expect(within(previewRegion).getAllByRole("row")).toHaveLength(5);

    // 移除第 1 周周三 18:00（老师 B）及其后续周三课次
    const batchRemoveButtons = within(previewRegion).getAllByRole("button", {
      name: "移除本节及后续",
    });
    expect(batchRemoveButtons).toHaveLength(2);
    await testAct(async () => {
      fireEvent.click(batchRemoveButtons[1]);
    });
    expect(within(previewRegion).getByText(/本次安排 2 节课程（共 2 周）/)).toBeTruthy();

    await clickSchedule("确认排课");
    await waitFor(() => {
      expect(demoRepository.read().lessons).toHaveLength(2);
    });
    const saved = demoRepository
      .read()
      .lessons.slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    expect(saved.map((l) => [l.date, l.teacherId])).toEqual([
      ["2026-11-23", teacherA.id],
      ["2026-11-30", teacherA.id],
    ]);
  });

  it("兼容重复安排（如 2 周）基准续约，返回调整重置展开并保留原选课次", async () => {
    const { student, teacherA } = setupStudentAndTeachers();
    student.balance = 4;

    mount(student.id);
    await clickSchedule("自定义排课");
    await selectSchedule("重复安排", "每周重复，共 2 周");
    await pickSlotTeacher("2026-11-23", "18:00", teacherA.name);
    await clickSchedule("预览排课");

    const previewRegion = screen.getByRole("region", { name: "自定义排课预览" });
    expect(within(previewRegion).getByText(/本次安排 2 节课程（共 2 周）/)).toBeTruthy();

    await clickSchedule("按剩余课时约完");
    expect(within(previewRegion).getByText(/本次安排 4 节课程（共 4 周）/)).toBeTruthy();

    await clickSchedule("恢复仅约已选时段");
    expect(within(previewRegion).getByText(/本次安排 2 节课程（共 2 周）/)).toBeTruthy();

    // 再次展开后点返回调整，应重置展开态并保留原本的 2 节待保存课次
    await clickSchedule("按剩余课时约完");
    expect(within(previewRegion).getByText(/本次安排 4 节课程/)).toBeTruthy();
    await clickSchedule("返回调整");
    await clickSchedule("预览排课");
    expect(
      within(screen.getByRole("region", { name: "自定义排课预览" })).getByText(
        /本次安排 2 节课程（共 2 周）/,
      ),
    ).toBeTruthy();
  });

  it("余额刚好用完或剩余零头不足再约一节时按钮置灰并给出明确提示", async () => {
    const { student, teacherA } = setupStudentAndTeachers();
    student.balance = 3;

    mount(student.id);
    await clickSchedule("自定义排课");
    await selectSchedule("每节时长", "50 分钟");
    await pickSlotTeacher("2026-11-23", "18:00", teacherA.name);

    // 选时间页即可见置灰状态与余数提示
    expect(
      screen.getByRole("button", { name: "按剩余课时约完" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText("剩余 1 课时不足以再约一节（需 2 课时）")).toBeTruthy();

    await clickSchedule("预览排课");

    const btn50 = screen.getByRole("button", { name: "按剩余课时约完" });
    expect(btn50.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("剩余 1 课时不足以再约一节（需 2 课时）")).toBeTruthy();

    cleanup();
    student.balance = 1;
    mount(student.id);
    await clickSchedule("自定义排课");
    await pickSlotTeacher("2026-11-23", "18:00", teacherA.name);

    // 选时间页即可见置灰状态与用完提示
    expect(
      screen.getByRole("button", { name: "按剩余课时约完" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText("当前已选时段已用完剩余可用课时")).toBeTruthy();

    await clickSchedule("预览排课");

    const btn25 = screen.getByRole("button", { name: "按剩余课时约完" });
    expect(btn25.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("当前已选时段已用完剩余可用课时")).toBeTruthy();
  });
});
