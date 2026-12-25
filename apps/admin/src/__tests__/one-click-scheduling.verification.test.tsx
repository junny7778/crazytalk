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

  it("推荐方案固定单老师不展示补充老师，展示每周时间匹配状态，0节可排排在最后且日历仍支持手动换师", async () => {
    const data = demoRepository.read();
    data.lessons = [];
    data.leaves = [];
    data.rules.trainingRequired = false;

    const student = data.students[3];
    student.status = "待排课";
    student.teacherId = "";
    student.age = 7;
    student.level = "L1";
    student.personality = "内向";
    student.interests = "";
    student.materialIds = ["m2"];
    student.material = "Power Up 3";
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const base = data.teachers[0];
    data.teachers = [
      {
        ...base,
        id: "ui-t-zero-high-fit",
        name: "T. ZeroHighFit",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41", "tt-34", "tt-35"], // 匹配度最高但 0 节可排
        availabilityFrom: "",
        availability: [],
      },
      {
        ...base,
        id: "ui-t-partial-high-fit",
        name: "T. PartialHighFit",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41"], // 有可排时间且匹配度高于 FullLowFit
        availabilityFrom: "",
        availability: [
          { day: 1, start: "19:00", end: "20:00" },
          { day: 3, start: "19:00", end: "20:00" },
        ],
      },
      {
        ...base,
        id: "ui-t-full-low-fit",
        name: "T. FullLowFit",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: [],
        availabilityFrom: "",
        availability: [
          { day: 1, start: "19:00", end: "20:00" },
          { day: 3, start: "19:00", end: "20:00" },
          { day: 5, start: "19:00", end: "20:00" },
        ],
      },
    ];

    student.scheduleIntent = {
      mode: "fixed",
      materialIds: ["m2"],
      startDate: "2026-11-23",
      weeks: 2,
      frequency: 3,
      dailyLimit: 1,
      duration: 25,
      windows: [
        { day: 1, start: "19:00", end: "20:00" },
        { day: 3, start: "19:00", end: "20:00" },
        { day: 5, start: "19:00", end: "20:00" },
      ],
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
    const cards = Array.from(section.querySelectorAll("article.schedule-match-card")) as HTMLElement[];
    expect(cards).toHaveLength(3);

    // 排序：可排节数 > 0 排在 0 节可排前面，且有可排时间时按匹配度高低排序
    expect(within(cards[0]).getByText("T. PartialHighFit")).toBeTruthy();
    expect(within(cards[1]).getByText("T. FullLowFit")).toBeTruthy();
    expect(within(cards[2]).getByText("T. ZeroHighFit")).toBeTruthy();

    // 不展示补充老师与老师分工
    expect(within(section).queryByText("补充老师")).toBeNull();
    expect(within(section).queryByText("老师分工")).toBeNull();

    // 卡片 1：仅符合 2 个时间段（高亮），可排 4/6 节，待安排 2 节
    expect(within(cards[0]).getByText("方案可排 4/6 节")).toBeTruthy();
    expect(within(cards[0]).getByText("仅符合 2 个时间段").className).toContain("schedule-weekly-fit-short");

    // 卡片 2：每周符合全部 3 个时间段，可排 6/6 节
    expect(within(cards[1]).getByText("方案可排 6/6 节")).toBeTruthy();
    expect(within(cards[1]).getByText("每周符合全部 3 个时间段")).toBeTruthy();

    // 卡片 3：0 节可排，仅符合 0 个时间段（高亮），按钮置灰
    expect(within(cards[2]).getByText("方案可排 0/6 节")).toBeTruthy();
    expect(within(cards[2]).getByText("仅符合 0 个时间段").className).toContain("schedule-weekly-fit-short");
    expect(within(cards[2]).getByRole("button", { name: "查看排课方案" }).hasAttribute("disabled")).toBe(true);

    // 进入方案日历：自动方案仅有主老师的 4 节课，且仍支持教务手动更换单节老师
    await testAct(async () => {
      fireEvent.click(within(cards[0]).getByRole("button", { name: "查看排课方案" }));
    });
    const calendar = within(screen.getByRole("region", { name: "学员固定课表" }));
    expect(calendar.getByRole("button", { name: "2026-11-23 19:00 T. PartialHighFit" })).toBeTruthy();
    expect(calendar.getByRole("button", { name: "2026-11-25 19:00 T. PartialHighFit" })).toBeTruthy();
    expect(calendar.queryByRole("button", { name: /2026-11-27 19:00 T\./ })).toBeNull();

    // 手动更换单节老师仍可用
    await testAct(async () => {
      fireEvent.click(calendar.getByRole("button", { name: "2026-11-23 19:00 T. PartialHighFit" }));
    });
    await testAct(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "本节课程详情" })).getByRole("button", { name: "更换老师" }));
    });
    const picker = within(screen.getByRole("dialog", { name: "更换授课老师" }));
    await testAct(async () => {
      fireEvent.click(picker.getByRole("button", { name: /T\. FullLowFit/ }));
    });
    await testAct(async () => {
      fireEvent.click(picker.getByRole("button", { name: "确认更换" }));
    });
    expect(within(screen.getByRole("dialog", { name: "本节课程详情" })).getByText("T. FullLowFit")).toBeTruthy();
  });

  it("方案日历支持同时取消后续同一时段课次，取消后概览固定时段、各周日历及最终预约结果完全同步移除", async () => {
    const data = demoRepository.read();
    data.lessons = [];
    data.leaves = [];
    data.rules.trainingRequired = false;

    const student = data.students[3];
    student.status = "待排课";
    student.teacherId = "";
    student.materialIds = ["m2"];
    student.material = "Power Up 3";
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const base = data.teachers[0];
    data.teachers = [
      {
        ...base,
        id: "ui-t-cancel-a",
        name: "T. CancelPrimary",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: ["tt-39", "tt-41"],
        availabilityFrom: "",
        availability: [
          { day: 1, start: "19:00", end: "20:00" },
          { day: 3, start: "19:00", end: "20:00" },
        ],
      },
      {
        ...base,
        id: "ui-t-cancel-b",
        name: "T. CancelSecond",
        team: "A队",
        group: "二组",
        status: "在职",
        trained: true,
        needConfirm: false,
        categories: ["少儿"],
        materialIds: ["m2"],
        tags: [],
        availabilityFrom: "",
        availability: [
          { day: 1, start: "19:00", end: "20:00" },
          { day: 3, start: "19:00", end: "20:00" },
        ],
      },
    ];

    student.scheduleIntent = {
      mode: "fixed",
      materialIds: ["m2"],
      startDate: "2026-11-23",
      weeks: 2,
      frequency: 2,
      dailyLimit: 1,
      duration: 25,
      windows: [
        { day: 1, start: "19:00", end: "20:00" },
        { day: 3, start: "19:00", end: "20:00" },
      ],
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
    const firstCard = section.querySelectorAll("article.schedule-match-card")[0] as HTMLElement;
    await testAct(async () => {
      fireEvent.click(within(firstCard).getByRole("button", { name: "查看排课方案" }));
    });

    const summary = () => within(screen.getByRole("region", { name: "排课方案概览" }));
    const calendar = () => within(screen.getByRole("region", { name: "学员固定课表" }));

    // 先把周三 19:00 整条固定时段换成第二位老师，模拟方案内两位老师
    await testAct(async () => {
      fireEvent.click(calendar().getByRole("button", { name: "2026-11-25 19:00 T. CancelPrimary" }));
    });
    await testAct(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "本节课程详情" })).getByRole("button", { name: "更换老师" }));
    });
    const picker = within(screen.getByRole("dialog", { name: "更换授课老师" }));
    await testAct(async () => {
      fireEvent.click(picker.getByRole("button", { name: /T\. CancelSecond/ }));
    });
    await testAct(async () => {
      fireEvent.click(picker.getByRole("checkbox", { name: /同时更换后续同一时段的 1 节课/ }));
    });
    await testAct(async () => {
      fireEvent.click(picker.getByRole("button", { name: "确认更换" }));
    });
    await testAct(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "本节课程详情" })).getByRole("button", { name: "关闭" }));
    });

    expect(summary().getByText(/T\. CancelSecond 2 节/)).toBeTruthy();
    expect(summary().getByText("周三 19:00")).toBeTruthy();

    // 勾选“同时取消后续同一时段的 1 节课”并取消周三 19:00（T. CancelSecond）
    await testAct(async () => {
      fireEvent.click(calendar().getByRole("button", { name: "2026-11-25 19:00 T. CancelSecond" }));
    });
    const detailDialog = within(screen.getByRole("dialog", { name: "本节课程详情" }));
    await testAct(async () => {
      fireEvent.click(detailDialog.getByRole("checkbox", { name: /同时取消后续同一时段的 1 节课/ }));
    });
    await testAct(async () => {
      fireEvent.click(detailDialog.getByRole("button", { name: "取消本节及后续 1 节" }));
    });

    // 概览不再展示被取消的老师与固定时段
    expect(summary().queryByText(/T\. CancelSecond/)).toBeNull();
    expect(summary().queryByText("周三 19:00")).toBeNull();
    expect(summary().getByText("周一 19:00")).toBeTruthy();
    expect(summary().getByText("2 / 4 节")).toBeTruthy();

    // 第 1 周与第 2 周日历都不再显示周三 19:00 的课程
    expect(calendar().queryByRole("button", { name: /2026-11-25 19:00 T\./ })).toBeNull();
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "下一周" }));
    });
    expect(calendar().queryByRole("button", { name: /2026-12-02 19:00 T\./ })).toBeNull();
    expect(calendar().getByRole("button", { name: "2026-11-30 19:00 T. CancelPrimary" })).toBeTruthy();

    // 核对并提交后，仅预约保留的 2 节，已取消时段的课不会被预约
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "核对排课" }));
    });
    const preview = within(screen.getByRole("region", { name: "本次排课核对" }));
    expect(preview.queryByText(/T\. CancelSecond/)).toBeNull();
    expect(preview.getAllByRole("row")).toHaveLength(3); // 1 header + 2 lessons

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "确认已安排的 2 节" }));
    });
    const saved = demoRepository.read().lessons;
    expect(saved).toHaveLength(2);
    expect(saved.map((l) => [l.date, l.time, l.teacherId])).toEqual([
      ["2026-11-23", "19:00", "ui-t-cancel-a"],
      ["2026-11-30", "19:00", "ui-t-cancel-a"],
    ]);
  });
});
