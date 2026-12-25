import { bindSchedulingStaff } from "../../../../tests/fixtures/scheduling";
import { act as testAct } from "@testing-library/react";
// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import { transition, type ScheduleIntent } from "@crazytalk/shared";
import { FlexStudentCalendar } from "../components/scheduling/FlexStudentCalendar";
function fixture() {
  const d = demoRepository.read();
  d.lessons = [];
  d.leaves = [];
  d.teachers = d.teachers.slice(0, 2);
  d.teachers.forEach((t, i) => {
    t.status = "在职";
    t.team = "B队";
    t.trained = false;
    t.needConfirm = true;
    t.categories = ["成人"];
    t.availabilityFrom = "";
    t.availability = [
      { day: 1, start: i ? "20:00" : "19:00", end: i ? "21:00" : "20:00" },
    ];
  });
  const s = d.students[3];
  s.age = 10;
  s.status = "待排课";
  const intent: ScheduleIntent = {
    mode: "flex",
    startDate: "2026-11-23",
    weeks: 2,
    frequency: 2,
    duration: 25,
    windows: [],
  };
  return { d, s, intent };
}
function mount() {
  const f = fixture();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <FlexStudentCalendar studentId={f.s.id} intent={f.intent} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
  return f;
}
async function select(time: string, name: string) {
  await testAct(async () => { fireEvent.click(
    screen.getByRole("button", { name: `2026-11-23 ${time} 可排课` }),
  ); });
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: new RegExp(name) })); });
  expect(screen.getByRole("dialog")).toBeTruthy();
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "加入课表" })); });
}
beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
 bindSchedulingStaff(demoRepository.read());
  demoRepository.read().classInAccounts = demoRepository.read().students.map((student,index) => ({id:"verified-"+student.id,phone:"",uid:String(990000+index),studentIds:[student.id]}));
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
it("空意向可排，未培训成人老师可为少儿安排且无需确认，提交后不能重复", async () => {
  const { d } = mount();
  await select("19:00", d.teachers[0].name);
  expect(demoRepository.read().lessons).toHaveLength(0);
  await testAct(async()=>{fireEvent.click(screen.getByRole("button",{name:"预览排课"}));});
  expect(screen.getByRole("region",{name:"自定义排课预览"})).toBeTruthy();
  expect(demoRepository.read().lessons).toHaveLength(0);
  const submit = screen.getByRole("button", { name: /确认排课/ });
  await testAct(async () => { fireEvent.click(submit); });
  expect(demoRepository.read().lessons).toHaveLength(1);
  expect(submit.hasAttribute("disabled")).toBe(true);
});
it("意向外可排，取消选择不新增，移除待保存课程不写入", async () => {
  const f = fixture();
  f.intent.windows = [{ day: 2, start: "18:00", end: "19:00" }];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <FlexStudentCalendar studentId={f.s.id} intent={f.intent} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
  await testAct(async () => { fireEvent.click(
    screen.getByRole("button", { name: "2026-11-23 19:00 可排课" }),
  ); });
  expect(
    screen.getByRole("button", { name: "加入课表" }).hasAttribute("disabled"),
  ).toBe(true);
  await testAct(async () => { fireEvent.change(screen.getByRole("textbox", { name: "搜索可选老师" }), {
    target: { value: "不存在的老师" },
  }); });
  expect(screen.getByText("没有找到该老师，请修改搜索关键词。")).toBeTruthy();
  await testAct(async () => { fireEvent.change(screen.getByRole("textbox", { name: "搜索可选老师" }), {
    target: { value: "" },
  }); });
  await testAct(async () => { fireEvent.click(
    screen.getByRole("button", { name: new RegExp(f.d.teachers[0].name) }),
  ); });
  expect(
    screen.getByRole("button", { name: "加入课表" }).hasAttribute("disabled"),
  ).toBe(false);
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
  expect(screen.queryByRole("button", { name: /待保存 T\./ })).toBeNull();
  await select("19:00", f.d.teachers[0].name);
  await testAct(async () => { fireEvent.click(
    screen.getByRole("button", { name: /2026-11-23 19:00 待保存 T\./ }),
  ); });
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "移除本节" })); });
  expect(demoRepository.read().lessons).toHaveLength(0);
});
it("拖动至原老师不可用时间，取消保留原课，选新老师后移动", async () => {
  const { d } = mount();
  await select("19:00", d.teachers[0].name);
  const transfer = { setData: vi.fn(), effectAllowed: "" };
  let source = screen.getByRole("button", { name: /2026-11-23 19:00 待保存 T\./ });
  await testAct(async () => { fireEvent.dragStart(source, { dataTransfer: transfer }); });
  await testAct(async () => { fireEvent.drop(
    screen.getByRole("button", { name: "2026-11-23 20:00 可排课" }),
    { dataTransfer: transfer },
  ); });
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
  expect(
    screen.getByRole("button", { name: /2026-11-23 19:00 待保存 T\./ }),
  ).toBeTruthy();
  source = screen.getByRole("button", { name: /2026-11-23 19:00 待保存 T\./ });
  await testAct(async () => { fireEvent.dragStart(source, { dataTransfer: transfer }); });
  await testAct(async () => { fireEvent.drop(
    screen.getByRole("button", { name: "2026-11-23 20:00 可排课" }),
    { dataTransfer: transfer },
  ); });
  await testAct(async () => { fireEvent.click(
    screen.getByRole("button", { name: new RegExp(d.teachers[1].name) }),
  ); });
  await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存修改" })); });
  expect(
    screen.getByRole("button", {
      name: new RegExp(`2026-11-23 20:00 待保存 ${d.teachers[1].name}`),
    }),
  ).toBeTruthy();
});
it("灵活提交仍拦冲突、离职、过去和常规范围外；固定仍拦资格", () => {
  const { d, s } = fixture();
  const command = {
    type: "lesson.schedule" as const,
    schedulingMode: "flex" as const,
    kind: "临时课" as const,
    studentId: s.id,
    teacherId: d.teachers[0].id,
    slots: [{ date: "2026-11-23", time: "19:00" }],
    duration: 25,
    material: s.material,
  };
  const booked = transition(d, command).data;
  expect(() => transition(booked, command)).toThrow("已经有课");
  expect(() =>
    transition(d, {
      ...command,
      slots: [{ date: "2026-11-23", time: "18:00" }],
    }),
  ).toThrow();
  expect(() =>
    transition(d, {
      ...command,
      slots: [{ date: "2020-11-23", time: "19:00" }],
    }),
  ).toThrow();
  d.teachers[0].status = "已离职";
  expect(() => transition(d, command)).toThrow();
  d.teachers[0].status = "在职";
  expect(() =>
    transition(d, { ...command, schedulingMode: undefined, kind: "固定课" }),
  ).toThrow();
});
it("窄分钟窗口可见且支持08点前课程；请假仍拒绝", () => {
  const f = fixture();
  f.d.teachers[0].availability = [{ day: 1, start: "07:15", end: "07:55" }];
  f.d.teachers[1].availability = [];
  const started = performance.now();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <FlexStudentCalendar studentId={f.s.id} intent={f.intent} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
  expect(
    screen.getByRole("button", { name: "2026-11-23 07:30 可排课" }),
  ).toBeTruthy();
  console.info(
    `灵活全天日历挂载 ${Math.round(performance.now() - started)}ms（2老师测试夹具）`,
  );
  const leave = transition(f.d, {
    type: "teacher.leave",
    teacherId: f.d.teachers[0].id,
    start: "2026-11-23T07:15",
    end: "2026-11-23T08:00",
    reason: "测试",
    cancelLessons: false,
  }).data;
  expect(() =>
    transition(leave, {
      type: "lesson.schedule",
      schedulingMode: "flex",
      kind: "临时课",
      studentId: f.s.id,
      teacherId: f.d.teachers[0].id,
      slots: [{ date: "2026-11-23", time: "07:30" }],
      duration: 25,
      material: f.s.material,
    }),
  ).toThrow("请假");
});
it("保存灵活空意向成功，固定空意向仍拒绝", () => {
  const { d, s, intent } = fixture();
  expect(
    transition(d, {
      type: "student.scheduleIntent.update",
      studentId: s.id,
      intent,
    }).data.students.find((x) => x.id === s.id)?.scheduleIntent?.windows,
  ).toEqual([]);
  expect(() =>
    transition(d, {
      type: "student.scheduleIntent.update",
      studentId: s.id,
      intent: { ...intent, mode: "fixed" },
    }),
  ).toThrow();
});

it("重新打开编辑器时，原老师的未提交课次已清空", async () => {
  const { d } = mount();
  await select("19:00", d.teachers[0].name);
  cleanup();
  delete d.teachers[0].classInUid;
  mount();
  expect(screen.queryByRole("button", { name: /待保存/ })).toBeNull();
  expect(screen.getByRole("button", { name: "预览排课" }).hasAttribute("disabled")).toBe(true);
  expect(demoRepository.read().lessons).toHaveLength(0);
});

it("自定义排课多周重复时支持勾选一键移除后续同一时段课程", async () => {
  const f = fixture();
  f.d.teachers[0].availability = [
    { day: 1, start: "19:00", end: "21:00" },
    { day: 3, start: "19:00", end: "21:00" },
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoProvider>
        <ToastProvider>
          <FlexStudentCalendar studentId={f.s.id} intent={f.intent} repeatWeeks={3} />
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );

  // 分别添加周一 19:00（3 周）和周三 19:00（3 周）
  await select("19:00", f.d.teachers[0].name);
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: /2026-11-25 19:00 可排课/ }));
  });
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(f.d.teachers[0].name) }));
  });
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: "加入课表" }));
  });

  // 点开第 1 周周三 19:00，勾选同时移除后续 2 节
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: /2026-11-25 19:00 待保存 T\./ }));
  });
  await testAct(async () => {
    fireEvent.click(screen.getByRole("checkbox", { name: /同时移除后续同一时段的 2 节课/ }));
  });
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: "移除本节及后续 2 节" }));
  });

  // 预览与最终保存仅包含周一 19:00 的 3 节，周三 19:00 全部移除
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: "预览排课" }));
  });
  expect(screen.getByText(/本次安排 3 节课程/)).toBeTruthy();
  await testAct(async () => {
    fireEvent.click(screen.getByRole("button", { name: "确认排课" }));
  });
  const saved = demoRepository.read().lessons;
  expect(saved).toHaveLength(3);
  expect(saved.map((l) => l.date)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
});
