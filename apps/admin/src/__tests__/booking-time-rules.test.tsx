// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { transferableAbortController } from "node:util";
import {
  configureBusinessClock,
  resetBusinessClock,
} from "@crazytalk/shared";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import Schedule from "../pages/Schedule";
import Settings from "../pages/operations/Settings";
import LessonDetailView from "../components/LessonDetailView";

function seedBookingScenario() {
  const d = demoRepository.read();
  d.lessons = [];
  d.leaves = [];
  d.slotLocks = [];
  const material = d.catalog.find((c) => c.type === "教材" && c.enabled)!;
  const opsAcc = d.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
  opsAcc.team = "A队";
  opsAcc.group = "一组";
  opsAcc.scope = "本队";
  const tmAcc = d.accounts.find((a) => a.roleId === "tm" && a.enabled)!;
  const teacher = d.teachers[0]!;
  teacher.status = "在职";
  teacher.trained = true;
  teacher.offboarding = undefined;
  teacher.team = "A队";
  teacher.tmAccountId = tmAcc.id;
  teacher.materialIds = [material.id];
  teacher.availabilityFrom = "";
  teacher.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "08:00",
    end: "23:30",
  }));

  const teacherB = d.teachers[1]!;
  teacherB.status = "在职";
  teacherB.trained = true;
  teacherB.offboarding = undefined;
  teacherB.team = "A队";
  teacherB.tmAccountId = tmAcc.id;
  teacherB.materialIds = [material.id];
  teacherB.availabilityFrom = "";
  teacherB.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "08:00",
    end: "23:30",
  }));

  const student = d.students[0]!;
  student.status = "在读";
  student.owner = opsAcc.name;
  student.ownerAccountId = opsAcc.id;
  student.material = material.name;
  student.materialIds = [material.id];
  student.balance = 30;
  d.orders = [
    {
      id: "ord-ui-booking-rules",
      studentIds: [student.id],
      units: 30,
      balance: 30,
      date: "2026-12-01",
      kind: "新购",
      channel: student.channel,
      project: student.project,
    },
  ];
  bindSchedulingStaff(d);
  d.classInAccounts = d.students.map((item, idx) => ({
    id: `verified-ui-${item.id}`,
    phone: "",
    uid: String(991000 + idx),
    studentIds: [item.id],
  }));
  // 老师 A 在 12月24日 已有 18:00 课节，12月25日 首节课 11:00
  d.lessons.push({
    id: "existing-dec24-1800",
    studentId: d.students[1]!.id,
    teacherId: teacher.id,
    date: "2026-12-24",
    time: "18:00",
    duration: 25,
    kind: "固定课",
    status: "已完成",
    attendance: "正常",
    deducted: true,
    sync: "已同步",
    syncReason: "",
    material: material.name,
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
  });
  d.lessons.push({
    id: "existing-dec25-1100",
    studentId: d.students[1]!.id,
    teacherId: teacher.id,
    date: "2026-12-25",
    time: "11:00",
    duration: 25,
    kind: "固定课",
    status: "未开始",
    attendance: "正常",
    deducted: false,
    sync: "已同步",
    syncReason: "",
    material: material.name,
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
  });
  // 老师 B 在 12月25日 首节课 09:00（10:00 之后可选）
  d.lessons.push({
    id: "existing-dec25-b-0900",
    studentId: d.students[1]!.id,
    teacherId: teacherB.id,
    date: "2026-12-25",
    time: "09:00",
    duration: 25,
    kind: "固定课",
    status: "未开始",
    attendance: "正常",
    deducted: false,
    sync: "已同步",
    syncReason: "",
    material: material.name,
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
  });
  // 老师 C 在 12月25日 完全无课（18:00 后全天禁约）
  const teacherC = d.teachers[2]!;
  teacherC.status = "在职";
  teacherC.trained = true;
  teacherC.offboarding = undefined;
  teacherC.team = "A队";
  teacherC.tmAccountId = tmAcc.id;
  teacherC.materialIds = [material.id];
  teacherC.availabilityFrom = "";
  teacherC.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "08:00",
    end: "23:30",
  }));
  return { d, student, teacher, teacherB, teacherC, opsAcc, tmAcc };
}

function mountRoute(
  initialEntry: string,
  roleId: "admin" | "ops" = "admin",
  accountId = "",
) {
  const element = initialEntry.startsWith("/settings") ? (
    <Settings />
  ) : (
    <Schedule />
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <RoleBootstrap roleId={roleId} accountId={accountId} />
        <ToastProvider>
          <RouterProvider
            router={createMemoryRouter([{ path: "*", element }], {
              initialEntries: [initialEntry],
            })}
          />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

import { useEffect } from "react";
import { useDemo } from "@crazytalk/shared/react";
function RoleBootstrap({
  roleId,
  accountId,
}: {
  roleId: string;
  accountId: string;
}) {
  const { setRole } = useDemo();
  useEffect(() => {
    setRole(roleId, false, accountId);
  }, [roleId, accountId, setRole]);
  return null;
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
  vi.unstubAllGlobals();
});

describe("排课前端约课时间规则交互验证", () => {
  it("CS 视角：课前 30 分钟内与 18:00 后次日首节前均不可约，点击弹出明确原因", async () => {
    configureBusinessClock(Date.parse("2026-12-24T22:30:00+08:00"));
    const { teacher, opsAcc } = seedBookingScenario();
    mountRoute(
      `/schedule?teacher=${teacher.id}&date=2026-12-24`,
      "ops",
      opsAcc.id,
    );

    const startBtn = await screen.findByRole("button", { name: "为该老师排课" });
    await testAct(async () => {
      fireEvent.click(startBtn);
    });

    // 规则 1：22:30 时，23:00（正好 30 分钟）不可选，点击提示课前 30 分钟内禁止约课
    const cell2300 = await screen.findByRole("button", {
      name: /2026-12-24 23:00 不可安排/,
    });
    expect(cell2300.getAttribute("aria-disabled")).toBe("true");
    await testAct(async () => {
      fireEvent.click(cell2300);
    });
    expect(
      await screen.findByText(/课前 30 分钟内禁止约课/),
    ).toBeTruthy();

    // 规则 3：次日 12月25日 10:00（早于 11:00 首节课）不可选，点击提示首节课前空时段禁约
    const cellDec25Morning = screen.getByRole("button", {
      name: /2026-12-25 10:00 不可安排/,
    });
    expect(cellDec25Morning.getAttribute("aria-disabled")).toBe("true");
    await testAct(async () => {
      fireEvent.click(cellDec25Morning);
    });
    expect(
      await screen.findByText(
        /前一日 18:00 后禁止约该老师当日首节课（11:00）前的空时段/,
      ),
    ).toBeTruthy();

    // 次日 12月25日 11:30（首节课之后）可排课
    const cellDec25After = screen.getByRole("button", {
      name: /2026-12-25 11:30 可排课/,
    });
    expect(cellDec25After.getAttribute("aria-disabled")).toBe("false");
  });

  it("CS 视角：课前 (30 分钟, 2 小时] 约课弹出临近提醒确认框，展示负责 TM，勾选确认后直接完成约课", async () => {
    configureBusinessClock(Date.parse("2026-12-24T20:30:00+08:00"));
    const { student, teacher, opsAcc, tmAcc } = seedBookingScenario();
    mountRoute(
      `/schedule?teacher=${teacher.id}&date=2026-12-24`,
      "ops",
      opsAcc.id,
    );

    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "为该老师排课" }));
    });

    // 20:30 约 22:00（90 分钟后）→ 标注临近且可选
    const cell2200 = await screen.findByRole("button", {
      name: /2026-12-24 22:00 可排课/,
    });
    expect(cell2200.className).toContain("booking-near-term");
    await testAct(async () => {
      fireEvent.click(cell2200);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认时段" }));
    });

    const studentDialog = await screen.findByRole("dialog", { name: "选择学员" });
    const studentRadio = within(studentDialog)
      .getAllByRole("radio")
      .find((el) => (el as HTMLInputElement).value === student.id)!;
    await testAct(async () => {
      fireEvent.click(studentRadio);
    });

    // 点击「确定排课」→ 触发临近开课提醒确认弹窗
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "确定排课" }));
    });

    const confirmDialog = await screen.findByRole("dialog", {
      name: "临近开课约课提醒",
    });
    expect(
      within(confirmDialog).getByText(/请务必通知对应 TM 和老师，确认后再约课/),
    ).toBeTruthy();
    expect(within(confirmDialog).getByText(new RegExp(tmAcc.name))).toBeTruthy();

    const submitBtn = within(confirmDialog).getByRole("button", {
      name: "确认继续约课",
    });
    expect(submitBtn.hasAttribute("disabled")).toBe(true);

    const checkbox = within(confirmDialog).getByRole("checkbox", {
      name: /我已确认通知对应 TM 和老师/,
    });
    await testAct(async () => {
      fireEvent.click(checkbox);
    });
    expect(submitBtn.hasAttribute("disabled")).toBe(false);

    await testAct(async () => {
      fireEvent.click(submitBtn);
    });

    const booked = demoRepository
      .read()
      .lessons.find(
        (l) =>
          l.studentId === student.id &&
          l.date === "2026-12-24" &&
          l.time === "22:00",
      );
    expect(booked).toBeTruthy();
    expect(booked?.status).toBe("未开始");
    expect(booked?.bookingRuleMeta?.nearTerm).toBe(true);
  });

  it("管理员视角：可特批约 18:00 后次日首节前空时段，提交前需确认管理员特批弹窗", async () => {
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const { student, teacher } = seedBookingScenario();
    mountRoute(`/schedule?teacher=${teacher.id}&date=2026-12-24`, "admin", "u1");

    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "为该老师排课" }));
    });

    // 管理员可见 12月25日 10:00 为可排课并带特批样式
    const cellDec25Morning = await screen.findByRole("button", {
      name: /2026-12-25 10:00 可排课/,
    });
    expect(cellDec25Morning.className).toContain("booking-override");

    await testAct(async () => {
      fireEvent.click(cellDec25Morning);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认时段" }));
    });
    const studentDialog = await screen.findByRole("dialog", { name: "选择学员" });
    const studentRadio = within(studentDialog)
      .getAllByRole("radio")
      .find((el) => (el as HTMLInputElement).value === student.id)!;
    await testAct(async () => {
      fireEvent.click(studentRadio);
    });

    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "确定排课" }));
    });

    const overrideDialog = await screen.findByRole("dialog", {
      name: "管理员特批约课确认",
    });
    expect(
      within(overrideDialog).getByText(/本次约课将使用管理员特批权限/),
    ).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(
        within(overrideDialog).getByRole("checkbox", {
          name: /我已确认通知对应 TM 和老师/,
        }),
      );
    });
    await testAct(async () => {
      fireEvent.click(
        within(overrideDialog).getByRole("button", { name: "确认继续约课" }),
      );
    });

    const booked = demoRepository
      .read()
      .lessons.find(
        (l) =>
          l.studentId === student.id &&
          l.date === "2026-12-25" &&
          l.time === "10:00",
      );
    expect(booked?.bookingRuleMeta?.overridePreFirstLesson).toBe(true);
    expect(booked?.bookingRuleMeta?.firstLessonTime).toBe("11:00");
  });

  it("业务规则系统口径展示 3 条约课规则且不提供阈值编辑项；角色权限页可为 CS 组长勾选突破权限", async () => {
    mountRoute("/settings?tab=rules", "admin", "u1");
    const conventions = await screen.findByRole("region", { name: "系统口径" });
    expect(
      within(conventions).getByText(/课前 30 分钟内（含 30 分钟）禁止约课/),
    ).toBeTruthy();
    expect(
      within(conventions).getByText(/课前 30 分钟–2 小时弹窗提醒通知 TM 和老师/),
    ).toBeTruthy();
    expect(
      within(conventions).getByText(/若当日无已约课则全天禁止约课/),
    ).toBeTruthy();

    cleanup();
    mountRoute("/settings?tab=roles&role=ops_lead", "admin", "u1");
    await screen.findByRole("heading", { name: "CS组长" });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "编辑权限" }));
    });
    const overrideCheckbox = await screen.findByRole("checkbox", {
      name: "突破约课时间限制",
    });
    expect((overrideCheckbox as HTMLInputElement).checked).toBe(false);
    await testAct(async () => {
      fireEvent.click(overrideCheckbox);
    });
    expect((overrideCheckbox as HTMLInputElement).checked).toBe(true);
  });

  it("按学员自定义排课：选老师弹窗同时区分可选老师、首节前拦截与无课日全天禁约老师；课节详情展示特批提示", async () => {
    configureBusinessClock(Date.parse("2026-12-24T20:00:00+08:00"));
    const { d, student, teacher, teacherB, teacherC, opsAcc } = seedBookingScenario();
    mountRoute(
      `/schedule?student=${student.id}&date=2026-12-24`,
      "ops",
      opsAcc.id,
    );

    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "自定义排课" }));
    });

    // 12月25日 10:00：老师 A（11:00首课）被首节前拦截、老师 C（当日无课）被全天禁约，但老师 B（09:00首课）可选
    const cellDec25Morning = await screen.findByRole("button", {
      name: /2026-12-25 10:00 可排课/,
    });
    await testAct(async () => {
      fireEvent.click(cellDec25Morning);
    });

    const picker = await screen.findByRole("dialog", { name: "选择授课老师" });
    expect(within(picker).getAllByText("暂不可约").length).toBeGreaterThanOrEqual(2);
    expect(
      within(picker).getByText(
        /前一日 18:00 后禁止约该老师当日首节课（11:00）前的空时段/,
      ),
    ).toBeTruthy();
    expect(
      within(picker).getByText(
        /前一日 18:00 后，当日无已约课的老师全天禁止约课/,
      ),
    ).toBeTruthy();
    // 老师 B 可正常选中，老师 C 不在可选列表中
    const teacherBBtn = within(picker)
      .getAllByRole("button")
      .find((b) => b.textContent?.includes(teacherB.name) && !b.hasAttribute("disabled"))!;
    expect(teacherBBtn).toBeTruthy();
    const teacherCEnabled = within(picker)
      .getAllByRole("button")
      .find((b) => b.textContent?.includes(teacherC.name) && !b.hasAttribute("disabled"));
    expect(teacherCEnabled).toBeUndefined();

    // 验证 LessonDetailView 对 bookingRuleMeta 展示特批/临近详情卡片
    cleanup();
    const metaLesson = {
      ...d.lessons[0]!,
      id: "detail-meta-lesson",
      teacherId: teacher.id,
      studentId: student.id,
      date: "2026-12-25",
      time: "09:00",
      bookingRuleMeta: {
        overridePreFirstLesson: true,
        firstLessonTime: "11:00",
        leadMinutes: 780,
        at: "2026-12-24T12:00:00.000Z",
        operator: "超级管理员",
      },
    };
    d.lessons.push(metaLesson);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <RouterProvider
            router={createMemoryRouter(
              [
                {
                  path: "*",
                  element: (
                    <LessonDetailView
                      data={d}
                      allData={d}
                      now={Date.parse("2026-12-24T20:00:00+08:00")}
                      events={d.events}
                      lesson={metaLesson}
                    />
                  ),
                },
              ],
              { initialEntries: ["/"] },
            )}
          />
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText("管理员特批约课（首节课前空时段）"),
    ).toBeTruthy();
    expect(screen.getByText(/早于老师原当日首节已约课 11:00/)).toBeTruthy();
  });
});
