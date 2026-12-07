// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { act as testAct, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import { demoRepository } from "../../../../packages/shared/src/repository";
import Schedule from "../pages/Schedule";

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
  const state = demoRepository.read();
  bindSchedulingStaff(state);
  state.classInAccounts = state.students.map((student, index) => ({
    id: `verified-${student.id}`,
    phone: student.phone,
    uid: String(990000 + index),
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

describe("管理端「一键排课」端到端推荐与排课验证", () => {
  it("严格按推荐优先级展示卡片，展示预警提示，且不含「少儿」类别的老师也可为 7 岁学员排课成功", async () => {
    const data = demoRepository.read();
    data.lessons = [];
    data.leaves = [];
    data.rules.trainingRequired = true;

    const student = data.students[3];
    student.status = "待排课";
    student.teacherId = "";
    student.age = 7;
    student.level = "L1";
    student.personality = "内向";
    student.interests = "画画";
    student.materialIds = ["m2"];
    student.material = "Power Up 3";
    student.ownerAccountId = "u2";
    student.owner = "Rita"; // A队 / 二组

    const base = data.teachers[0];
    data.teachers = [
      {
        ...base,
        id: "ui-t-late",
        name: "T. LateTeacher",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41", "tt-60"], // 爱迟到降权
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
      {
        ...base,
        id: "ui-t-adult",
        name: "T. AdultOnly",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["成人", "商务"], // 不含少儿
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41", "tt-53"], // 2 主标签 + 1 仅预警标签（男老师）
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
      {
        ...base,
        id: "ui-t-other-group",
        name: "T. OtherGroup",
        team: "B队",
        group: "一组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41"],
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
    ];

    student.scheduleIntent = {
      mode: "fixed",
      materialIds: ["m2"],
      startDate: "2026-11-23",
      weeks: 1,
      frequency: 1,
      dailyLimit: 1,
      duration: 25,
      windows: [{ day: 1, start: "19:00", end: "20:00" }],
      priority: "teacher",
    };

    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter([{ path: "*", element: <Schedule /> }], {
                initialEntries: [`/schedule?student=${student.id}`],
              })}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "一键排课" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "生成排课方案" }));
    });

    const section = await screen.findByRole("region", { name: "推荐排课方案" });
    const cards = Array.from(section.querySelectorAll("article.schedule-match-card"));
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("T. AdultOnly")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText(/男老师/)).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText("T. LateTeacher")).toBeTruthy();
    expect(within(section).queryByText("T. OtherGroup")).toBeNull();

    // 选择不含「少儿」类别的 T. AdultOnly 确认排课
    await testAct(async () => {
      fireEvent.click(within(cards[0] as HTMLElement).getByRole("button", { name: "查看排课方案" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "核对排课" }));
    });
    expect(screen.getByRole("region", { name: "本次排课核对" })).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认排课" }));
    });

    const saved = demoRepository.read();
    expect(saved.lessons).toHaveLength(1);
    expect(saved.lessons[0]).toMatchObject({
      studentId: student.id,
      teacherId: "ui-t-adult",
      date: "2026-11-23",
      time: "19:00",
    });
  });

  it("ageGroup 为空兜底读取 ageText，且未填写 L1-L3 等级时仍按年龄优先推荐对应老师", async () => {
    const data = demoRepository.read();
    data.lessons = [];
    data.leaves = [];
    data.rules.trainingRequired = false;

    const student = data.students[3];
    student.status = "待排课";
    student.teacherId = "";
    student.age = null;
    student.ageGroup = "";
    student.ageText = "少儿(6-9岁)";
    student.level = "";
    student.personality = "";
    student.interests = "";
    student.materialIds = ["m2"];
    student.material = "Power Up 3";
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const base = data.teachers[0];
    data.teachers = [
      {
        ...base,
        id: "ui-t-no-age-tag",
        name: "T. NoAgeTag",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: [],
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
      {
        ...base,
        id: "ui-t-child-age-tag",
        name: "T. ChildAgeMatch",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39"],
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
    ];

    student.scheduleIntent = {
      mode: "fixed",
      materialIds: ["m2"],
      startDate: "2026-11-23",
      weeks: 1,
      frequency: 1,
      dailyLimit: 1,
      duration: 25,
      windows: [{ day: 1, start: "19:00", end: "20:00" }],
      priority: "teacher",
    };

    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter([{ path: "*", element: <Schedule /> }], {
                initialEntries: [`/schedule?student=${student.id}`],
              })}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "一键排课" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "生成排课方案" }));
    });

    const section = await screen.findByRole("region", { name: "推荐排课方案" });
    const cards = Array.from(section.querySelectorAll("article.schedule-match-card"));
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("T. ChildAgeMatch")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText(/擅长少儿 \(6-9岁\)/)).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText("T. NoAgeTag")).toBeTruthy();
  });

  it("年龄(7岁)与问卷年龄段(大童)冲突时，管理端一键排课优先按大童推荐并完成排课", async () => {
    const data = demoRepository.read();
    data.lessons = [];
    data.leaves = [];
    data.rules.trainingRequired = false;

    const student = data.students[3];
    student.status = "待排课";
    student.teacherId = "";
    student.age = 7;
    student.ageGroup = "大童 (10-12岁+)";
    student.ageText = "";
    student.level = "L2";
    student.personality = "";
    student.interests = "";
    student.materialIds = ["m2"];
    student.material = "Power Up 3";
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const base = data.teachers[0];
    data.teachers = [
      {
        ...base,
        id: "ui-t-child-conflict",
        name: "T. ChildTagTeacher",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39"], // 擅长少儿 (6-9岁)
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
      {
        ...base,
        id: "ui-t-older-conflict",
        name: "T. OlderChildTagTeacher",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-40"], // 擅长大童 (10-12岁+)
        availabilityFrom: "",
        availability: [{ day: 1, start: "19:00", end: "21:00" }],
      },
    ];

    student.scheduleIntent = {
      mode: "fixed",
      materialIds: ["m2"],
      startDate: "2026-11-23",
      weeks: 1,
      frequency: 1,
      dailyLimit: 1,
      duration: 25,
      windows: [{ day: 1, start: "19:00", end: "20:00" }],
      priority: "teacher",
    };

    render(
      <QueryClientProvider client={new QueryClient()}>
        <DemoProvider>
          <ToastProvider>
            <RouterProvider
              router={createMemoryRouter([{ path: "*", element: <Schedule /> }], {
                initialEntries: [`/schedule?student=${student.id}`],
              })}
            />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "一键排课" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "生成排课方案" }));
    });

    const section = await screen.findByRole("region", { name: "推荐排课方案" });
    const cards = Array.from(section.querySelectorAll("article.schedule-match-card"));
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("T. OlderChildTagTeacher")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText(/擅长大童 \(10-12岁\+\)/)).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText("T. ChildTagTeacher")).toBeTruthy();
    expect(within(cards[1] as HTMLElement).queryByText(/擅长少儿 \(6-9岁\)/)).toBeNull();

    await testAct(async () => {
      fireEvent.click(within(cards[0] as HTMLElement).getByRole("button", { name: "查看排课方案" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "核对排课" }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认排课" }));
    });

    const saved = demoRepository.read();
    expect(saved.lessons).toHaveLength(1);
    expect(saved.lessons[0]).toMatchObject({
      studentId: student.id,
      teacherId: "ui-t-older-conflict",
      date: "2026-11-23",
      time: "19:00",
    });
  });
});
