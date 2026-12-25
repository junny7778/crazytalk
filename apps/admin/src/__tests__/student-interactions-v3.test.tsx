import { act as testAct } from "@testing-library/react";
// @vitest-environment jsdom
import { transferableAbortController } from "node:util";
import { useState } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import {
  createMemoryRouter,
  MemoryRouter,
  RouterProvider,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider, useDemo } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { createSeed, DEMO_TODAY, addDays } from "@crazytalk/shared";
import {
  demoRepository,
  DEMO_STORAGE_KEY,
} from "../../../../packages/shared/src/repository";
import {
  StudentActionModal,
  StudentQuickView,
  type StudentAction,
} from "../components/StudentActions";
import StudentProfileEditor from "../components/StudentProfileEditor";
import Students from "../pages/Students";
import Schedule from "../pages/Schedule";

function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter>{node}</MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}
function Action({
  action,
  lessonId,
}: {
  action: StudentAction;
  lessonId?: string;
}) {
  const { data } = useDemo();
  return (
    <StudentActionModal
      action={action}
      student={data.students[0]}
      initialLessonId={lessonId}
      onClose={() => {}}
    />
  );
}
async function change(label: string, value: string) {
  await testAct(async () => { fireEvent.change(screen.getByLabelText(label, { exact: true }), {
    target: { value },
  }); });
}
async function choose(label: string, value: string) {
  await testAct(async () => { fireEvent.click(screen.getByRole("combobox", { name: label })); });
  await testAct(async () => { fireEvent.click(screen.getByRole("option", { name: value })); });
}
function fixture() {
  const state = createSeed();
  const lesson = state.lessons.find(
    (item) => item.studentId === state.students[0].id,
  )!;
  state.teachers.forEach((teacher) => {
    teacher.trained = true;
    teacher.needConfirm = false;
    teacher.availability = Array.from({ length: 7 }, (_, day) => ({
      day,
      start: "17:00",
      end: "23:00",
    }));
  });
  state.lessons = [
    {
      ...lesson,
      id: "preview-first",
      date: addDays(DEMO_TODAY, 2),
      time: "18:00",
      duration: 55,
      teacherId: "t1",
      status: "未开始",
      deducted: false,
    },
    {
      ...lesson,
      id: "preview-second",
      date: addDays(DEMO_TODAY, 3),
      time: "19:00",
      duration: 25,
      teacherId: "t1",
      status: "未开始",
      deducted: false,
    },
    {
      ...lesson,
      id: "busy-slot",
      studentId: state.students[1].id,
      date: addDays(DEMO_TODAY, 3),
      time: "20:00",
      duration: 50,
      teacherId: "t1",
      status: "未开始",
      deducted: false,
    },
  ];
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  return demoRepository.refresh();
}
beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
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

describe("学员操作体验补齐", () => {
  it("换师预览所选原老师的全部未开始预约并拦截办理，引导先去取消课程", async () => {
    fixture();
    mount(<Action action="changeTeacher" />);
    const preview = screen.getByLabelText("换老师影响预览");
    expect(screen.getByRole("combobox", {name:"要更换的原老师"})).toBeTruthy();
    expect(screen.queryByLabelText("从哪天开始")).toBeNull();
    expect(preview.textContent).toContain("暂不可办理换老师");
    expect(preview.textContent).toContain("55 分钟");
    expect(preview.textContent).toContain("25 分钟");
    expect(preview.textContent).toContain("请先在上课记录/学员课表中取消上述未开始课程");
    expect((screen.getByRole("button", { name: "确认保存" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("速览按业务日期显示最近反馈，保留上下文回调并提供换师入口", async () => {
    const state = fixture();
    const template = state.feedback[0];
    state.feedback = [
      {
        ...template,
        id: "older",
        studentId: "s1",
        date: "2026-10-01",
        content: "较早记录",
      },
      {
        ...template,
        id: "latest",
        studentId: "s1",
        date: "2026-10-30",
        content: "最近记录",
        rating: "差评",
        status: "处理中",
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    const onFeedback = vi.fn();
    const onOpenLesson = vi.fn();
    mount(
      <StudentQuickView
        id="s1"
        onClose={() => {}}
        onFeedback={onFeedback}
        onOpenLesson={onOpenLesson}
      />,
    );
    expect(screen.getByText("最近记录")).toBeTruthy();
    expect(screen.queryByText("较早记录")).toBeNull();
    expect(screen.getByText("处理中")).toBeTruthy();
    expect(screen.getByText(/55 分钟/)).toBeTruthy();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "查看反馈" })); });
    expect(onFeedback).toHaveBeenCalledWith("latest");
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "查看这节课" })); });
    expect(onOpenLesson).toHaveBeenCalledWith("preview-first");
    expect(screen.getByRole("button", { name: "换老师" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "调课" })).toBeNull();
  });
  it("字段错误就近显示并定位；取消填写时可继续保留内容", async () => {
    const close = vi.fn();
    mount(<StudentProfileEditor onClose={close} />);
    await change("学生中文名", "保留输入验收");
    await change("手机号码", "138");
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "保存学员资料" })); });
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "手机号需为 11 位，暂未提供可留空",
    );
    expect(screen.getByLabelText("手机号码").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(screen.getByLabelText("手机号码"));
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
    const confirm = screen.getByRole("dialog", { name: "放弃未保存的内容？" });
    await testAct(async () => { fireEvent.click(within(confirm).getByRole("button", { name: "继续填写" })); });
    expect((screen.getByLabelText("学生中文名") as HTMLInputElement).value).toBe(
      "保留输入验收",
    );
    expect(close).not.toHaveBeenCalled();
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "放弃修改" })); });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("从反馈发起补偿自动带入当前反馈，且不允许跨学员关联", async () => {
    const state = fixture();
    state.feedback[0].studentId = state.students[0].id;
    state.feedback[0].content = "需要补偿的反馈";
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    mount(
      <StudentActionModal
        student={state.students[0]}
        action="compensate"
        initialFeedbackId={state.feedback[0].id}
        onClose={() => {}}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "关联反馈" }).textContent,
    ).toContain("需要补偿的反馈");
    await change("课时数", "1.5");
    await change("备注 / 原因", "按约定补偿");
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "确认加 1.5 课时" })); });
    await waitFor(() =>
      expect(demoRepository.read().credits[0].feedbackId).toBe(
        state.feedback[0].id,
      ),
    );
    cleanup();
    const other = {
      ...state.feedback[0],
      id: "other-student-feedback",
      studentId: state.students[1].id,
    };
    state.feedback.push(other);
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    mount(
      <StudentActionModal
        student={state.students[0]}
        action="compensate"
        initialFeedbackId={other.id}
        onClose={() => {}}
      />,
    );
    await change("备注 / 原因", "不能跨学生");
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "确认加 1 课时" })); });
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "这条反馈不属于当前学员，请重新打开补偿操作",
    );
  });
  it.each(["取消", "关闭"])(
    "加课时修改后点击%s直接关闭，不二次确认",
    async (button) => {
      const state = fixture();
      const close = vi.fn();
      mount(
        <StudentActionModal
          student={state.students[0]}
          action="credit"
          onClose={close}
        />,
      );
      await change("业务日期", addDays(DEMO_TODAY, -3));
      await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "续费" })); });
      await testAct(async () => { fireEvent.click(
        screen.getByRole("button", { name: button }),
      ); });
      expect(close).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole("dialog", { name: "放弃未保存的内容？" }),
      ).toBeNull();
    },
  );
  it("补偿预填反馈与类型不算已编辑，改变关联后仍保护输入", async () => {
    const state = fixture();
    state.feedback[0].studentId = state.students[0].id;
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    const close = vi.fn();
    mount(
      <StudentActionModal
        student={state.students[0]}
        action="compensate"
        initialFeedbackId={state.feedback[0].id}
        onClose={close}
      />,
    );
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("dialog", { name: "放弃未保存的内容？" }),
    ).toBeNull();
    await choose("关联反馈", "不关联反馈");
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "取消" })); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("dialog", { name: "放弃未保存的内容？" }),
    ).toBeTruthy();
  });
  it("已有学员手机号在无完整查看权限时脱敏且不可误改", async () => {
    const state = fixture();
    const role = state.roles.find((item) => item.id === "ops");
    if (!role) throw new Error("缺少教务角色");
    role.permissions = role.permissions.filter(
      (permission) => permission !== "field.student_phone",
    );
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    function RestrictedEditor() {
      const { setRole } = useDemo();
      const [open, setOpen] = useState(false);
      return open ? (
        <StudentProfileEditor student={state.students[0]} onClose={() => {}} />
      ) : (
        <button
          onClick={() => {
            setRole("ops");
            setOpen(true);
          }}
        >
          切换教务
        </button>
      );
    }
    mount(<RestrictedEditor />);
    await testAct(async () => { fireEvent.click(screen.getByRole("button", { name: "切换教务" })); });
    const phone = screen.getByLabelText("手机号码") as HTMLInputElement;
    expect(phone.disabled).toBe(true);
    expect(phone.value).toBe(`****${state.students[0].phone.slice(-4)}`);
    expect(demoRepository.read().students[0].phone).toBe(
      state.students[0].phone,
    );
  });
  it("学员中心速览在换老师旁提供排课入口，点击进入排课页并自动选中对应学员", async () => {
    const state = fixture();
    const target = state.students[1];
    target.status = "在读";
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    const router = createMemoryRouter(
      [
        { path: "/students", element: <Students /> },
        { path: "/schedule", element: <Schedule /> },
      ],
      { initialEntries: ["/students"] },
    );
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <DemoProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </DemoProvider>
      </QueryClientProvider>,
    );
    const row = document
      .querySelector(`a[href="/students/${target.id}"]`)!
      .closest("tr")!;
    await testAct(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "速览" }));
    });
    const drawer = screen.getByRole("dialog", { name: target.name });
    const footerButtons = within(drawer)
      .getAllByRole("button")
      .map((btn) => btn.textContent?.trim());
    const scheduleIndex = footerButtons.indexOf("排课");
    const changeTeacherIndex = footerButtons.indexOf("换老师");
    expect(scheduleIndex).toBeGreaterThan(-1);
    expect(changeTeacherIndex).toBe(scheduleIndex + 1);

    await testAct(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "排课" }));
    });
    await waitFor(() =>
      expect(router.state.location.pathname + router.state.location.search).toBe(
        `/schedule?student=${encodeURIComponent(target.id)}`,
      ),
    );
    expect(screen.queryByRole("dialog", { name: target.name })).toBeNull();
    expect(
      screen.getByRole("tab", { name: "按学员排课" }).getAttribute("aria-selected"),
    ).toBe("true");
    const selectedRosterItem = document.querySelector(
      '.roster-person.selected[aria-pressed="true"]',
    );
    expect(selectedRosterItem?.textContent).toContain(target.name);
    expect(selectedRosterItem?.textContent).toContain(target.id);
    expect(screen.getByLabelText("排课概况").textContent).toContain(target.name);
    expect(screen.getByLabelText("排课概况").textContent).toContain(target.id);
  });
  it("停课学员或无排课权限角色在速览中不显示排课按钮", async () => {
    const state = fixture();
    state.students[0].status = "停课";
    state.students[1].status = "在读";
    const opsRole = state.roles.find((role) => role.id === "ops")!;
    opsRole.permissions = opsRole.permissions.filter(
      (permission) => permission !== "schedule.create",
    );
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();
    mount(<StudentQuickView id={state.students[0].id} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "排课" })).toBeNull();
    cleanup();
    function RestrictedQuickView() {
      const { setRole } = useDemo();
      const [ready, setReady] = useState(false);
      return ready ? (
        <StudentQuickView id={state.students[1].id} onClose={() => {}} />
      ) : (
        <button
          onClick={() => {
            setRole("ops");
            setReady(true);
          }}
        >
          切换无排课权限角色
        </button>
      );
    }
    mount(<RestrictedQuickView />);
    await testAct(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "切换无排课权限角色" }),
      );
    });
    expect(screen.queryByRole("button", { name: "排课" })).toBeNull();
  });
});
