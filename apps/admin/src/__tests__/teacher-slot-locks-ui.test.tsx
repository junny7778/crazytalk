// @vitest-environment jsdom
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import {
  configureBusinessClock,
  resetBusinessClock,
} from "@crazytalk/shared";
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import Teachers from "../pages/operations/Teachers";
import Schedule from "../pages/Schedule";
import Settings from "../pages/operations/Settings";
import LessonDetailView from "../components/LessonDetailView";
import TeacherFixedFreeView from "../components/TeacherFixedFreeView";

function seedSlotLockUiScenario() {
  const d = demoRepository.read();
  d.lessons = [];
  d.leaves = [];
  d.slotLocks = [];
  d.teacherSlotLocks = [];
  d.teacherSlotLockLogs = [];

  const material = d.catalog.find((c) => c.type === "教材" && c.enabled)!;
  const adminAcc = d.accounts.find((a) => a.roleId === "admin" && a.enabled)!;
  const csWang = d.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
  csWang.name = "CS小王";
  csWang.team = "A队";
  csWang.group = "一组";
  csWang.scope = "本队";

  const csLi = {
    id: "acc-ui-cs-li",
    name: "CS小李",
    phone: "13900007777",
    roleId: "ops",
    team: "A队",
    group: "一组",
    scope: "本队",
    enabled: true,
    classInUid: "992002",
  };
  d.accounts.push(csLi);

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
    start: "18:00",
    end: "21:00",
  }));

  const student = d.students[0]!;
  student.status = "在读";
  student.owner = csWang.name;
  student.ownerAccountId = csWang.id;
  student.material = material.name;
  student.materialIds = [material.id];
  student.balance = 20;
  d.orders = [
    {
      id: "ord-ui-slot-lock",
      studentIds: [student.id],
      units: 20,
      balance: 20,
      date: "2026-12-01",
      kind: "新购",
      channel: student.channel,
      project: student.project,
    },
  ];
  bindSchedulingStaff(d);
  d.classInAccounts = d.students.map((item, idx) => ({
    id: `verified-sl-${item.id}`,
    phone: "",
    uid: String(995000 + idx),
    studentIds: [item.id],
  }));

  return { d, teacher, student, material, adminAcc, csWang, csLi };
}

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

function mountApp(
  initialEntry: string,
  roleId: "admin" | "ops" = "admin",
  accountId = "",
) {
  const router = createMemoryRouter(
    [
      { path: "/teachers", element: <Teachers /> },
      { path: "/teachers/:id", element: <Teachers /> },
      { path: "/schedule", element: <Schedule /> },
      { path: "/settings", element: <Settings /> },
    ],
    { initialEntries: [initialEntry] },
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <RoleBootstrap roleId={roleId} accountId={accountId} />
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  demoRepository.restoreStandardDemo();
  configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
});

afterEach(() => {
  cleanup();
  resetBusinessClock();
  vi.unstubAllGlobals();
});

describe("Teacher slot locks admin UI workflow", () => {
  it("allows admin to lock slots (single & following), unlock+assign CS, reassign, relock, and release in Teacher detail", async () => {
    const { teacher, student, material, csWang, csLi } = seedSlotLockUiScenario();
    // Seed an already-booked lesson on 2026-12-26 20:00 to verify booked slot cannot be locked
    demoRepository.execute({
      type: "lesson.schedule",
      studentId: student.id,
      teacherId: teacher.id,
      slots: [{ date: "2026-12-26", time: "20:00" }],
      duration: 25,
      kind: "临时课",
      material: material.name,
      operator: csWang.name,
      operatorAccountId: csWang.id,
    });
    mountApp(`/teachers/${teacher.id}?tab=availability&subtab=locks`, "admin");

    // 0. Auto-scrolls directly to where data starts (availability begins at 18:00 -> row 17 at 17:30, 17 * 44 = 748),
    // preserves manual scroll during cell selection, and re-anchors on week switch.
    const gridWrap = (await screen.findByRole("table", { name: "老师按周锁课日历" }))
      .parentElement as HTMLDivElement;
    expect(gridWrap.scrollTop).toBe(17 * 44);
    gridWrap.scrollTop = 120;
    fireEvent.click(await screen.findByRole("button", { name: "下一周" }));
    expect(gridWrap.scrollTop).toBe(17 * 44);
    fireEvent.click(await screen.findByRole("button", { name: "本周" }));
    expect(gridWrap.scrollTop).toBe(17 * 44);

    // Previous-week button is disabled on current week, and already-booked 20:00 is disabled (cannot be locked)
    const prevWeekBtn = await screen.findByRole("button", { name: "上一周" });
    expect(prevWeekBtn.hasAttribute("disabled")).toBe(true);
    const booked2000Btn = await screen.findByRole("button", {
      name: /2026-12-26 20:00 已排课 .*不可锁课/,
    });
    expect(booked2000Btn.hasAttribute("disabled")).toBe(true);
    expect(booked2000Btn.textContent).toContain("已排课");
    expect(booked2000Btn.textContent).toContain(student.name);

    // 1. Select 2026-12-26 19:00 (manual scroll position must not be reset) and lock with "锁定后续同一时段"
    gridWrap.scrollTop = 200;
    const slotBtn = await screen.findByRole("button", {
      name: /2026-12-26 19:00 开放可锁/,
    });
    fireEvent.click(slotBtn);
    expect(gridWrap.scrollTop).toBe(200);

    fireEvent.click(await screen.findByRole("button", { name: "选择锁课" }));
    const lockDialog = await screen.findByRole("dialog", { name: "锁定课节" });
    fireEvent.click(within(lockDialog).getByLabelText(/锁定后续同一时段/));
    fireEvent.change(within(lockDialog).getByPlaceholderText(/预留高敏学员/), {
      target: { value: "A类老师保护时段" },
    });
    fireEvent.click(within(lockDialog).getByRole("button", { name: "确认锁课" }));

    // Cell is now locked
    const lockedBtn = await screen.findByRole("button", {
      name: /2026-12-26 19:00 已锁课/,
    });
    expect(lockedBtn.textContent).toContain("已锁");

    // 2. Select locked cell -> must NOT show "选择锁课"; click "解锁并分配 CS" -> assign to CS小王 (with applyFollowing)
    fireEvent.click(lockedBtn);
    expect(screen.queryByRole("button", { name: "选择锁课" })).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: "解锁并分配 CS" }),
    );
    const unlockDialog = await screen.findByRole("dialog", {
      name: "解锁课节并分配 CS",
    });
    const selectTrigger = within(unlockDialog).getByRole("combobox");
    fireEvent.click(selectTrigger);
    fireEvent.click(await screen.findByRole("option", { name: new RegExp(csWang.name) }));
    fireEvent.click(within(unlockDialog).getByLabelText(/解锁后续同一时段/));
    fireEvent.click(
      within(unlockDialog).getByRole("button", { name: "确认解锁并分配" }),
    );

    const assignedBtn = await screen.findByRole("button", {
      name: new RegExp(`2026-12-26 19:00 已分配给 ${csWang.name}`),
    });
    expect(assignedBtn.textContent).toContain(csWang.name);

    // 3. Reassign to CS小李 via active table quick action (series row pre-checks applyFollowing)
    fireEvent.click(await screen.findByRole("button", { name: "改派" }));
    const reassignDialog = await screen.findByRole("dialog", {
      name: "改派锁课分配人员",
    });
    fireEvent.click(within(reassignDialog).getByRole("combobox"));
    fireEvent.click(await screen.findByRole("option", { name: new RegExp(csLi.name) }));
    expect(
      (within(reassignDialog).getByLabelText(/同步改派后续同一时段/) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(
      within(reassignDialog).getByRole("button", { name: "确认改派" }),
    );

    await screen.findByRole("button", {
      name: new RegExp(`2026-12-26 19:00 已分配给 ${csLi.name}`),
    });

    // 4. Relock (cancel assignment) via table action (series row pre-checks applyFollowing)
    fireEvent.click(await screen.findByRole("button", { name: "收回重锁" }));
    const relockDialog = await screen.findByRole("dialog", {
      name: "取消分配并重新锁课",
    });
    expect(
      (within(relockDialog).getByLabelText(/同步收回后续同一时段/) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(
      within(relockDialog).getByRole("button", { name: "确认重新锁课" }),
    );

    await screen.findByRole("button", {
      name: /2026-12-26 19:00 已锁课/,
    });

    // 5. Ledger tab records all 4 operations
    fireEvent.click(screen.getByRole("tab", { name: /锁课与分配台账/ }));
    expect((await screen.findAllByText("A类老师保护时段")).length).toBeGreaterThan(0);
  });

  it("shows read-only lock view to normal CS and enforces locked vs assigned-to-self indicators on scheduling calendar & free screenshot view", async () => {
    const { teacher, csWang, csLi } = seedSlotLockUiScenario();

    // Seed locked 19:00 (series) & unlocked+assigned 19:30 to CS小王 (series)
    demoRepository.execute({
      type: "teacherSlotLock.lock",
      teacherId: teacher.id,
      slots: [
        { date: "2026-12-26", time: "19:00" },
        { date: "2026-12-26", time: "19:30" },
      ],
      applyFollowing: true,
      operator: "管理员",
      operatorAccountId: "u1",
    });
    demoRepository.execute({
      type: "teacherSlotLock.unlockAssign",
      teacherId: teacher.id,
      slots: [{ date: "2026-12-26", time: "19:30" }],
      applyFollowing: true,
      assignedToAccountId: csWang.id,
      operator: "管理员",
      operatorAccountId: "u1",
    });

    // 1. Normal CS sees read-only notice on teacher lock tab (cannot click cells)
    mountApp(
      `/teachers/${teacher.id}?tab=availability&subtab=locks`,
      "ops",
      csLi.id,
    );
    expect(await screen.findByText(/只读查看/)).toBeTruthy();
    const roCell = await screen.findByRole("button", {
      name: /2026-12-26 19:00 已锁课/,
    });
    expect(roCell.hasAttribute("disabled")).toBe(true);
    cleanup();

    // 2. CS小李 in Schedule -> 按老师排课 -> 为该老师排课 sees both 19:00 (已锁课) and 19:30 (已分配·CS小王) disabled
    mountApp(`/schedule?teacher=${teacher.id}&date=2026-12-26`, "ops", csLi.id);
    fireEvent.click(await screen.findByRole("button", { name: "为该老师排课" }));
    const locked1900Li = await screen.findByRole("button", {
      name: /2026-12-26 19:00 已锁课/,
    });
    expect(locked1900Li.getAttribute("aria-disabled")).toBe("true");
    expect(locked1900Li.className).toContain("slot-locked");

    const assignedOther1930Li = await screen.findByRole("button", {
      name: new RegExp(`2026-12-26 19:30 已分配给 ${csWang.name}`),
    });
    expect(assignedOther1930Li.getAttribute("aria-disabled")).toBe("true");
    cleanup();

    // 3. CS小王 sees 19:30 highlighted as 专属已分配 and bookable!
    mountApp(`/schedule?teacher=${teacher.id}&date=2026-12-26`, "ops", csWang.id);
    fireEvent.click(await screen.findByRole("button", { name: "为该老师排课" }));
    const assignedSelf1930 = await screen.findByRole("button", {
      name: /2026-12-26 19:30 专属已分配可排课/,
    });
    expect(assignedSelf1930.getAttribute("aria-disabled")).toBe("false");
    expect(assignedSelf1930.className).toContain("slot-assigned-self");
    cleanup();

    // 4. TeacherFixedFreeView (screenshot for parents) excludes locked & other-CS slots for CS小李, includes 19:30 for CS小王
    const liveData = demoRepository.read();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <RoleBootstrap roleId="ops" accountId={csLi.id} />
          <ToastProvider>
            <TeacherFixedFreeView data={liveData} teacherId={teacher.id} />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(
      (await screen.findByLabelText("2026-12-26 19:00 不可固定")).className,
    ).toContain("is-closed");
    expect(
      screen.getByLabelText("2026-12-26 19:30 不可固定").className,
    ).toContain("is-closed");
    cleanup();

    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <RoleBootstrap roleId="ops" accountId={csWang.id} />
          <ToastProvider>
            <TeacherFixedFreeView data={liveData} teacherId={teacher.id} />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(
      (await screen.findByLabelText("2026-12-26 19:30 可固定预约")).className,
    ).toContain("is-open");
    expect(
      screen.getByLabelText("2026-12-26 19:00 不可固定").className,
    ).toContain("is-closed");
  });

  it("displays slotLockMeta badge & details inside LessonDetailView and exposes permission in Settings", async () => {
    const { teacher, student, material, csWang } = seedSlotLockUiScenario();
    demoRepository.execute({
      type: "teacherSlotLock.lock",
      teacherId: teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      operator: "管理员",
      operatorAccountId: "u1",
    });
    demoRepository.execute({
      type: "teacherSlotLock.unlockAssign",
      teacherId: teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      assignedToAccountId: csWang.id,
      note: "重点挽留高敏家长",
      operator: "管理员",
      operatorAccountId: "u1",
    });
    demoRepository.execute({
      type: "lesson.schedule",
      studentId: student.id,
      teacherId: teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      duration: 25,
      kind: "临时课",
      material: material.name,
      operator: csWang.name,
      operatorAccountId: csWang.id,
    });
    const liveState = demoRepository.read();
    const createdLesson = liveState.lessons[0]!;

    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <RoleBootstrap roleId="admin" accountId="u1" />
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter(
                [
                  {
                    path: "*",
                    element: (
                      <LessonDetailView
                        data={liveState}
                        allData={liveState}
                        now={Date.parse("2026-12-25T10:00:00+08:00")}
                        events={liveState.events}
                        lesson={createdLesson}
                      />
                    ),
                  },
                ],
                { initialEntries: ["/"] },
              )}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("解锁分配课节")).toBeTruthy();
    expect(screen.getByText(/重点挽留高敏家长/)).toBeTruthy();
    cleanup();

    // Settings -> 角色与权限 -> 编辑权限 shows 「锁课与解锁管理」unchecked for CS组长 by default and toggleable
    mountApp("/settings?tab=roles&role=ops_lead", "admin", "u1");
    await screen.findByRole("heading", { name: "CS组长" });
    fireEvent.click(screen.getByRole("button", { name: "编辑权限" }));
    const lockPermCheckbox = (await screen.findByRole("checkbox", {
      name: "锁课与解锁管理",
    })) as HTMLInputElement;
    expect(lockPermCheckbox.checked).toBe(false);
    fireEvent.click(lockPermCheckbox);
    expect(lockPermCheckbox.checked).toBe(true);
  });

  it("excludes past days & passed slots in TeacherFixedFreeView and aligns Teachers/ScheduleOverview lock counts with TeacherSlotLockPanel", async () => {
    const { d, teacher } = seedSlotLockUiScenario();
    // Enable morning slot 09:00 so 2026-12-25 09:00 is passed at 10:00 while 19:00 is future
    teacher.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      start: "09:00",
      end: "20:00",
    }));

    // 1. TeacherFixedFreeView on Friday 2026-12-25 10:00: Mon-Thu (12-21..12-24) and 12-25 09:00 are NOT open, and 上一周 is disabled
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <RoleBootstrap roleId="admin" accountId="u1" />
          <ToastProvider>
            <TeacherFixedFreeView data={d} teacherId={teacher.id} />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    expect(
      (await screen.findByRole("button", { name: "上一周" })).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.getByLabelText("2026-12-24 19:00 不可固定").className,
    ).toContain("is-closed");
    expect(
      screen.getByLabelText("2026-12-25 09:00 不可固定").className,
    ).toContain("is-closed");
    expect(
      screen.getByLabelText("2026-12-25 19:00 可固定预约").className,
    ).toContain("is-open");
    cleanup();

    // 2. A single lock earlier today (2026-12-25 09:00) is expired at 10:00 -> Teachers subtab header must NOT show 已锁 1
    d.teacherSlotLocks = [
      {
        id: "expired-today-0900",
        teacherId: teacher.id,
        kind: "single",
        date: "2026-12-25",
        day: 5,
        time: "09:00",
        status: "locked",
        lockedAt: "2026-12-24T10:00:00+08:00",
        lockedBy: "管理员",
        lockNote: "",
        assignNote: "",
        updatedAt: "2026-12-24T10:00:00+08:00",
      },
    ];
    mountApp(`/teachers/${teacher.id}?tab=availability&subtab=locks`, "admin");
    const locksSubtab = await screen.findByRole("tab", { name: /锁课与解锁分配/ });
    expect(locksSubtab.textContent).toBe("锁课与解锁分配");
    expect(screen.getByText("已锁定 0 项")).toBeTruthy();
  });
});
