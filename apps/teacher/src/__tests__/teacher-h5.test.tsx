// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act as testAct } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  demoRepository,
  feedbackPeriodForDate,
  isTeacherAbsent,
  isTeacherStudentAbsent,
} from "@crazytalk/shared";
import { useState, type ReactNode } from "react";
import TeacherApp from "../App";
import { H5SheetModal } from "../components/H5SheetModal";
import { ImageLightbox } from "../components/ImageLightbox";
import { TeacherPortalProvider } from "../context/TeacherContext";

function mountTeacher(initialEntry = "/", inRouter = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        {inRouter ? (
          <MemoryRouter initialEntries={[initialEntry]}>
            <TeacherApp />
          </MemoryRouter>
        ) : (
          <TeacherApp />
        )}
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function mountWithPortal(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <MemoryRouter>
          <TeacherPortalProvider basePath="">{node}</TeacherPortalProvider>
        </MemoryRouter>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function dispatchTouchEvent(
  target: EventTarget,
  type: "touchstart" | "touchmove",
  clientX: number,
  clientY: number,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: [{ clientX, clientY }],
    configurable: true,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  demoRepository.execute({ type: "language.set", language: "zh" });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.scrollTo = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  document.documentElement.style.overflow = "";
  document.documentElement.style.overscrollBehavior = "";
  document.body.style.overflow = "";
  document.body.style.overscrollBehavior = "";
  document.body.style.paddingRight = "";
});

describe("Teacher H5 Portal V2", () => {
  it("顶栏不展示 GMT+8 时区与时钟，支持在嵌入 /teacher 路由下正常运行", () => {
    mountTeacher("/teacher", true);
    expect(document.body.textContent).not.toMatch(/GMT\+8/);
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "中" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "EN" })).toBeTruthy();
  });

  it("今日页面智能上班打卡卡片在开课前 45 分钟完成打卡后即时更新状态", async () => {
    const state = demoRepository.read();
    const firstToday = state.lessons
      .filter((l) => l.teacherId === "t1" && l.date === DEMO_TODAY && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0];
    expect(firstToday).toBeTruthy();

    const startMs = Date.parse(`${firstToday.date}T${firstToday.time}:00+08:00`);
    let now = startMs - 45 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now++);

    mountTeacher("/");
    const clockInBtn = screen.getByRole("button", { name: /立即上班打卡/ });
    await testAct(async () => {
      fireEvent.click(clockInBtn);
    });
    await waitFor(() => {
      expect(screen.getByText("✓ 已准时打卡")).toBeTruthy();
    });
  });

  it("课表仅保留日视图和月历视图，移除周视图和调时入口", () => {
    mountTeacher("/schedule");
    const monthBtn = screen.getByRole("button", { name: "月视图" });
    expect(monthBtn).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /周/ })).toBeNull();
    expect(screen.queryByText(/调时/)).toBeNull();

    fireEvent.click(monthBtn);
    expect(screen.getByRole("button", { name: "日视图" })).toBeTruthy();
    expect(screen.getByText("日")).toBeTruthy();
  });

  it("我的页面移除月度教学报告、宫格无副标题，且子页面符合只读/3Tab/无语言切换规范", async () => {
    mountTeacher("/me");
    expect(screen.queryByText(/月度教学报告|月报/)).toBeNull();

    const grid = within(screen.getByRole("region", { name: "我的" }));
    expect(grid.getByText("可上课时间")).toBeTruthy();
    expect(grid.getByText("我的考勤")).toBeTruthy();
    expect(grid.getByText("我的薪资")).toBeTruthy();
    expect(grid.getByText("Training Kit")).toBeTruthy();
    // No subtitle descriptions
    expect(grid.queryByText(/小时|节|本周|查看/)).toBeNull();

    // Navigate to Account -> must NOT have language switcher
    fireEvent.click(screen.getByRole("button", { name: "账号与设置" }));
    expect(screen.getByText("修改密码")).toBeTruthy();
    expect(screen.getByText("退出登录")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Language" })).toBeNull();
  });

  it("我的考勤包含课程考勤/上班打卡/请假 3 个 Tab，支持老师按时段请假、指定取消课节与撤回申请", async () => {
    const state = demoRepository.read();
    const upcomingLesson = state.lessons.find(
      (l) => l.teacherId === "t1" && l.date >= DEMO_TODAY && l.status === "未开始",
    );
    expect(upcomingLesson).toBeTruthy();
    const upcomingStudent = state.students.find((s) => s.id === upcomingLesson!.studentId)!;

    mountTeacher("/me/attendance");
    expect(screen.getByRole("tab", { name: "课程考勤" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "上班打卡" })).toBeTruthy();
    const leaveTab = screen.getByRole("tab", { name: "请假" });
    fireEvent.click(leaveTab);

    // 1. 吸底「申请请假 / 取消课」按钮 -> 按时间段提交请假申请
    const leaveBtn = screen.getByRole("button", { name: "申请请假 / 取消课" });
    expect(leaveBtn.closest("footer.th5-footer")).toBeTruthy();
    fireEvent.click(leaveBtn);
    const modal1 = await screen.findByRole("dialog", { name: "申请请假 / 取消课" });
    expect(modal1.querySelectorAll('input[type="date"], input[type="time"]')).toHaveLength(0);
    const startDateInput = within(modal1).getByLabelText("开始日期") as HTMLInputElement;
    const endDateInput = within(modal1).getByLabelText("结束日期") as HTMLInputElement;
    const startTimeInput = within(modal1).getByLabelText("开始时刻") as HTMLInputElement;
    const endTimeInput = within(modal1).getByLabelText("结束时刻") as HTMLInputElement;
    expect(startDateInput.value).toBe("");
    expect(endDateInput.value).toBe("");
    expect(startTimeInput.value).toBe("00:00:00");
    expect(endTimeInput.value).toBe("23:59:59");
    expect(
      within(modal1).getByText("共有 0 节课程受影响，审批通过后相关课程将取消"),
    ).toBeTruthy();

    fireEvent.click(within(modal1).getByRole("button", { name: "开始时刻 选择时间" }));
    const timePopup = screen.getByRole("dialog", { name: "开始时刻" });
    expect(timePopup.classList.contains("ct-time-popup-seconds")).toBe(true);
    expect(within(timePopup).getByText("小时")).toBeTruthy();
    expect(within(timePopup).getByText("分钟")).toBeTruthy();
    expect(within(timePopup).getByText("秒")).toBeTruthy();
    fireEvent.click(within(timePopup).getByRole("button", { name: "01 时" }));
    expect(startTimeInput.value).toBe("01:00:00");
    fireEvent.click(within(timePopup).getByRole("button", { name: "00 时" }));
    fireEvent.click(within(timePopup).getByRole("button", { name: "确定" }));
    expect(screen.queryByRole("dialog", { name: "开始时刻" })).toBeNull();
    expect(startTimeInput.value).toBe("00:00:00");

    fireEvent.change(startDateInput, { target: { value: upcomingLesson!.date } });
    expect(endDateInput.value).toBe(upcomingLesson!.date);
    expect(
      within(modal1).getByText(/共有 [1-9]\d* 节课程受影响，审批通过后相关课程将取消/),
    ).toBeTruthy();

    fireEvent.change(within(modal1).getByPlaceholderText(/请填写具体原因/), {
      target: { value: "医院复查半天" },
    });
    await testAct(async () => {
      fireEvent.click(within(modal1).getByRole("button", { name: "提交申请" }));
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "申请请假 / 取消课" })).toBeNull();
    });
    expect(screen.getByText("医院复查半天")).toBeTruthy();
    expect(screen.getByText("待审批")).toBeTruthy();
    expect(
      demoRepository
        .read()
        .leaves.some(
          (lv) =>
            lv.reason === "医院复查半天" &&
            lv.start === `${upcomingLesson!.date}T00:00:00` &&
            lv.end === `${upcomingLesson!.date}T23:59:59`,
        ),
    ).toBe(true);

    // 2. 切换「取消指定课节」提交取消课申请
    fireEvent.click(screen.getByRole("button", { name: "申请请假 / 取消课" }));
    const modal2 = await screen.findByRole("dialog", { name: "申请请假 / 取消课" });
    fireEvent.click(within(modal2).getByRole("tab", { name: "取消指定课节" }));
    const lessonCheckbox = within(modal2).getAllByRole("checkbox", {
      name: new RegExp(upcomingStudent.name),
    })[0];
    fireEvent.click(lessonCheckbox);
    fireEvent.change(within(modal2).getByPlaceholderText(/请填写具体原因/), {
      target: { value: "突发停电取消该节" },
    });
    await testAct(async () => {
      fireEvent.click(within(modal2).getByRole("button", { name: "提交申请" }));
    });
    await waitFor(() => {
      expect(screen.getByText("突发停电取消该节")).toBeTruthy();
    });

    // 3. 撤回其中一条待审批申请
    const withdrawButtons = screen.getAllByRole("button", { name: "撤回申请" });
    expect(withdrawButtons).toHaveLength(2);
    await testAct(async () => {
      fireEvent.click(withdrawButtons[0]);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "撤回申请" })).toHaveLength(1);
    });
    expect(demoRepository.read().leaves.some((lv) => lv.status === "已撤回")).toBe(true);
  });

  it("考勤页只读展示后台已取消的请假记录且不提供取消按钮", async () => {
    let fakeNow = Date.parse(`${DEMO_TODAY}T18:00:00+08:00`);
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow++);
    demoRepository.execute({
      type: "teacher.leave",
      teacherId: "t1",
      mode: "time_range",
      start: `${DEMO_TODAY}T20:00`,
      end: `${DEMO_TODAY}T22:00`,
      reason: "临时安排调整",
      cancelLessons: false,
    });
    const createdLeave = demoRepository
      .read()
      .leaves.find((lv) => lv.reason === "临时安排调整")!;
    demoRepository.execute({
      type: "leave.cancel",
      id: createdLeave.id,
      cancelAt: `${DEMO_TODAY}T20:00`,
      reason: "管理员已在后台取消本次请假",
    });

    mountTeacher("/me/attendance");
    fireEvent.click(screen.getByRole("tab", { name: "请假" }));
    await screen.findByText("临时安排调整");
    expect(screen.getByText("已取消")).toBeTruthy();
    expect(screen.getByText(/管理员已在后台取消本次请假/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /取消请假/ })).toBeNull();
  });

  it("消息中心移除置顶公告并支持筛选与全部已读", async () => {
    mountTeacher("/messages");
    expect(screen.queryByText(/置顶公告/)).toBeNull();
    expect(screen.getByText("今日课程提醒 · Upcoming Lessons")).toBeTruthy();

    const markAll = screen.getByRole("button", { name: /全部已读/ });
    await testAct(async () => {
      fireEvent.click(markAll);
    });
    expect(demoRepository.read().teacherMessages.filter((m) => m.teacherId === "t1" && !m.readAt)).toHaveLength(0);
  });

  it("Training Kit 在线测验提交后展示判分结果", async () => {
    mountTeacher("/me/training/tk-2");
    expect(screen.getByText("少儿自然拼读课堂互动技巧")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /结合表情与简短日常问候/ }));
    fireEvent.click(screen.getByRole("button", { name: /本节掌握亮点/ }));

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /提交答案/ }));
    });
    await waitFor(() => {
      expect(screen.getByText("测验结果")).toBeTruthy();
      expect(screen.getByText("100")).toBeTruthy();
    });
    expect(demoRepository.read().trainingAttempts.some((a) => a.courseId === "tk-2" && a.passed)).toBe(true);
  });

  it("课程详情以学员为第一信息、集成下课打卡且无图片角标放大", async () => {
    const state = demoRepository.read();
    const targetLesson = state.lessons.find(
      (l) =>
        l.teacherId === "t1" &&
        l.status === "待确认" &&
        !state.reports.some((r) => r.lessonId === l.id && r.screenshot),
    );
    expect(targetLesson).toBeTruthy();
    const student = state.students.find((s) => s.id === targetLesson!.studentId)!;

    const view = mountTeacher(`/lessons/${targetLesson!.id}/close`);
    // Redirected to integrated LessonDetailPage with Student hero card before textbook
    const studentHeading = screen.getByRole("heading", { name: student.name });
    const materialStrong = screen.getByText(targetLesson!.material);
    expect(
      Boolean(studentHeading.compareDocumentPosition(materialStrong) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Single check-out entry ("下课打卡"), no duplicate entries, no corner zoom badge
    const checkOutBtn = screen.getByRole("button", { name: /下课打卡/ });
    expect(checkOutBtn).toBeTruthy();
    expect(screen.queryByText(/填写课后记录/)).toBeNull();
    expect(view.container.querySelector(".th5-enlarge")).toBeNull();

    // Upload a progress photo via PhotoUploader -> click 下课打卡 -> saves photo & shows direct zoom image
    const fileInput = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const mockFile = new File(["img"], "progress.png", { type: "image/png" });
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader) {
      Object.defineProperty(this, "result", { value: "data:image/png;base64,iVBORw0KGgo=", configurable: true });
      this.onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);
    });
    await testAct(async () => {
      fireEvent.change(fileInput, { target: { files: [mockFile] } });
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /下课打卡/ }));
    });
    await waitFor(() => {
      expect(demoRepository.read().reports.find((r) => r.lessonId === targetLesson!.id)?.screenshot).toBe(
        "data:image/png;base64,iVBORw0KGgo=",
      );
    });
    expect(view.container.querySelector(".th5-enlarge")).toBeNull();
    expect(screen.getByRole("button", { name: /点击图片放大查看/ })).toBeTruthy();
  });

  it("学员页展示本期反馈进度与待反馈筛选，学员档案区分学员反馈与教学情况评价", async () => {
    const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
    const view = mountTeacher("/students");
    expect(screen.getByText("本期学员反馈进度")).toBeTruthy();
    const allCountBefore = view.container.querySelectorAll(".th5-studentrow").length;
    expect(view.container.querySelectorAll(".th5-studentrow .th5-tag.good").length).toBe(1);

    const pendingFilter = screen.getByRole("button", { name: /^待反馈\s*\(/ });
    await testAct(async () => {
      fireEvent.click(pendingFilter);
    });

    // Submitted student row must be filtered out under 待反馈
    expect(view.container.querySelectorAll(".th5-studentrow .th5-tag.good").length).toBe(0);
    expect(view.container.querySelectorAll(".th5-studentrow").length).toBe(allCountBefore - 1);

    const state = demoRepository.read();
    const submittedInPeriod = new Set(
      state.studentFeedbacks.filter((sf) => sf.period === currentPeriod).map((sf) => sf.studentId),
    );
    const seededSubmitted = state.students.find((s) => submittedInPeriod.has(s.id));
    expect(seededSubmitted).toBeTruthy();

    view.unmount();
    const profileView = mountTeacher(`/students/${seededSubmitted!.id}`);
    expect(screen.getByRole("heading", { name: "学员反馈" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "教学情况评价" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "教学反馈" })).toBeNull();

    const profileStudent =
      state.students.find(
        (s) =>
          s.teacherId === "t1" &&
          Boolean(s.personality || s.preferences || s.goal || s.foreignTeacherExperience),
      ) ?? seededSubmitted!;
    if (profileStudent.id !== seededSubmitted!.id) {
      profileView.unmount();
      mountTeacher(`/students/${profileStudent.id}`);
    }
    const progressHeading = screen.getByRole("heading", { name: "最新教材进度" });
    const traitsHeading = screen.getByRole("heading", { name: "学情画像与教学偏好" });
    expect(
      Boolean(
        progressHeading.compareDocumentPosition(traitsHeading) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it("半月学员反馈页自动带入只读老师/团队，拦截不足 80 词提交并保存有效反馈", async () => {
    const state = demoRepository.read();
    const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
    const submittedIds = new Set(
      state.studentFeedbacks.filter((sf) => sf.period === currentPeriod).map((sf) => sf.studentId),
    );
    const pendingStudent = state.students.find((s) => !submittedIds.has(s.id))!;
    const teacher = state.teachers.find((t) => t.id === "t1")!;

    const view = mountTeacher(`/students/${pendingStudent.id}/feedback`);
    // Inline notice icon on first line & clean section headings with red asterisk for required fields
    expect(view.container.querySelector(".th5-notice.th5-notice-inline")).toBeTruthy();
    expect(view.container.querySelector(".th5-notice.th5-withicon")).toBeNull();
    const sectionHeadings = Array.from(view.container.querySelectorAll(".th5-sectionhead h2"));
    expect(sectionHeadings.map((h) => h.textContent)).toEqual([
      "基础信息",
      "截止周期*",
      "学员反馈*",
    ]);
    expect(view.container.querySelectorAll(".th5-sectionhead .th5-req-mark")).toHaveLength(2);
    // Unified feedback form card integrates 4-point guidelines + no-homework rule inside item 4 + textarea
    const formCard = view.container.querySelector(".th5-fb-form-card");
    expect(formCard).toBeTruthy();
    expect(view.container.querySelector(".th5-guide-rule")).toBeNull();
    expect(formCard!.querySelector(".th5-fb-guide-heading")?.textContent).toBe("填写要求");
    expect(formCard!.textContent).toContain("请勿在建议中布置课后作业");
    expect(formCard!.textContent).not.toContain("学员反馈正文");
    expect(formCard!.querySelectorAll(".th5-fb-input-wrap .th5-formhint")).toHaveLength(0);
    // Read-only teacher name and office rendered, no native dropdown
    expect(screen.getByText(teacher.name)).toBeTruthy();
    expect(screen.getByText(teacher.so)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();

    // Too short -> hard blocked with alert
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.getAttribute("placeholder")).toBe("请输入学员反馈");
    fireEvent.change(textarea, { target: { value: "Too short English feedback only six words." } });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /提交学员反馈/ }));
    });
    expect(screen.getByRole("alert").textContent).toMatch(/80/);
    expect(
      demoRepository.read().studentFeedbacks.some(
        (sf) => sf.studentId === pendingStudent.id && sf.period === currentPeriod,
      ),
    ).toBe(false);

    // 85 English words -> succeeds
    const validText = Array.from({ length: 85 }, (_, i) => `word${i + 1}`).join(" ");
    fireEvent.change(textarea, { target: { value: validText } });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /提交学员反馈/ }));
    });
    await waitFor(() => {
      const saved = demoRepository
        .read()
        .studentFeedbacks.find((sf) => sf.studentId === pendingStudent.id && sf.period === currentPeriod);
      expect(saved).toMatchObject({
        tutorName: teacher.name,
        office: teacher.so,
        wordCount: 85,
      });
    });
  });

  it("今日待填课后记录抽屉将学员姓名置于第一优先级，教材置于次行", async () => {
    mountTeacher("/");
    const trigger = screen.getByRole("button", { name: /待下课打卡|待填课后记录/ });
    await testAct(async () => {
      fireEvent.click(trigger);
    });

    const dialog = screen.getByRole("dialog");
    const firstRow = dialog.querySelector(".th5-studentLine");
    expect(firstRow).toBeTruthy();

    const state = demoRepository.read();
    const expectedLesson = state.lessons.find(
      (l) =>
        l.teacherId === "t1" &&
        l.status !== "未开始" &&
        l.status !== "已取消" &&
        !isTeacherAbsent(l) &&
        !isTeacherStudentAbsent(l) &&
        !state.reports.some((r) => r.lessonId === l.id && r.screenshot),
    );
    expect(expectedLesson).toBeTruthy();
    const expectedStudent = state.students.find((s) => s.id === expectedLesson!.studentId)!;

    const heading = firstRow!.querySelector("h3");
    const sub = firstRow!.querySelector("small");
    expect(heading?.textContent).toBe(expectedStudent.name);
    expect(sub?.textContent).toContain(expectedLesson!.material);
  });

  it("老师端提示采用移动端深色胶囊样式，单条防堆叠且无关闭按钮", async () => {
    const state = demoRepository.read();
    const targetLesson = state.lessons.find(
      (l) =>
        l.teacherId === "t1" &&
        l.status === "待确认" &&
        !state.reports.some((r) => r.lessonId === l.id && r.screenshot),
    )!;
    const view = mountTeacher(`/lessons/${targetLesson.id}`);
    const checkOutBtn = screen.getByRole("button", { name: /下课打卡/ });
    await testAct(async () => {
      fireEvent.click(checkOutBtn);
      fireEvent.click(checkOutBtn);
    });

    expect(view.container.querySelector(".toast-stack-mobile")).toBeTruthy();
    const pills = view.container.querySelectorAll(".toast-mobile.toast-error");
    expect(pills).toHaveLength(1);
    expect(pills[0].textContent).toBe("请先选择教材进度图片");
    expect(view.container.querySelector('button[aria-label="关闭提示"]')).toBeNull();
  });

  it("未开放上班打卡时展示静态倒计时条，到点自动切换可打卡，打卡后转为已打卡浅薄荷态", async () => {
    const state = demoRepository.read();
    const firstToday = state.lessons
      .filter((l) => l.teacherId === "t1" && l.date === DEMO_TODAY && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0];
    expect(firstToday).toBeTruthy();

    const startMs = Date.parse(`${firstToday.date}T${firstToday.time}:00+08:00`);
    const openMs = startMs - 60 * 60_000;
    const openClock = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Shanghai",
    }).format(new Date(openMs));

    vi.useFakeTimers();
    try {
      vi.setSystemTime(startMs - 3602_000);
      const view = mountTeacher("/");

      const heroCard = view.container.querySelector("section.th5-hero");
      expect(heroCard?.classList.contains("waitinghero")).toBe(true);
      expect(screen.getByText(`${openClock} 开放上班打卡`)).toBeTruthy();

      const waitBar = screen.getByRole("status");
      expect(waitBar.textContent).toContain("00:00:02 后可打卡");
      expect(waitBar.tagName).toBe("DIV");
      expect(screen.queryByRole("button", { name: /立即上班打卡/ })).toBeNull();

      await testAct(async () => {
        vi.advanceTimersByTime(3000);
      });

      const clockInBtn = screen.getByRole("button", { name: /立即上班打卡/ });
      expect(heroCard?.classList.contains("waitinghero")).toBe(false);

      await testAct(async () => {
        fireEvent.click(clockInBtn);
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(heroCard?.classList.contains("donehero")).toBe(true);
      expect(screen.getByText("✓ 已准时打卡")).toBeTruthy();
      expect(screen.getByRole("button", { name: /查看课程/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("弹窗打开时锁定背景滚动、拦截遮罩与越界滑动并在关闭后恢复", async () => {
    const view = mountTeacher("/");
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");

    const trigger = screen.getByRole("button", { name: /待下课打卡|待填课后记录/ });
    await testAct(async () => {
      fireEvent.click(trigger);
    });

    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.documentElement.style.overscrollBehavior).toBe("none");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.body.style.overscrollBehavior).toBe("none");

    const veil = view.container.querySelector(".th5-veil") as HTMLElement;
    const dialog = screen.getByRole("dialog");
    expect(veil).toBeTruthy();

    dispatchTouchEvent(veil, "touchstart", 120, 200);
    const veilMove = dispatchTouchEvent(veil, "touchmove", 120, 150);
    expect(veilMove.defaultPrevented).toBe(true);

    dialog.style.overflowY = "auto";
    let mockScrollTop = 100;
    Object.defineProperty(dialog, "scrollHeight", { value: 800, configurable: true });
    Object.defineProperty(dialog, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(dialog, "scrollTop", {
      get: () => mockScrollTop,
      set: (v: number) => {
        mockScrollTop = v;
      },
      configurable: true,
    });

    const row = dialog.querySelector(".th5-studentLine") as HTMLElement;
    expect(row).toBeTruthy();

    dispatchTouchEvent(row, "touchstart", 120, 300);
    const innerMove = dispatchTouchEvent(row, "touchmove", 120, 260);
    expect(innerMove.defaultPrevented).toBe(false);

    mockScrollTop = 0;
    dispatchTouchEvent(row, "touchstart", 120, 200);
    const topOverscroll = dispatchTouchEvent(row, "touchmove", 120, 240);
    expect(topOverscroll.defaultPrevented).toBe(true);

    mockScrollTop = 400;
    dispatchTouchEvent(row, "touchstart", 120, 240);
    const bottomOverscroll = dispatchTouchEvent(row, "touchmove", 120, 200);
    expect(bottomOverscroll.defaultPrevented).toBe(true);

    await testAct(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    });
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.documentElement.style.overscrollBehavior).toBe("");
    expect(document.body.style.overflow).toBe("");
    expect(document.body.style.overscrollBehavior).toBe("");
  });

  it("弹窗内点击条目跳转到详情页卸载后自动释放背景滚动锁", async () => {
    mountTeacher("/");
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /待下课打卡|待填课后记录/ }));
    });
    expect(document.body.style.overflow).toBe("hidden");

    const dialog = screen.getByRole("dialog");
    const firstRow = dialog.querySelector(".th5-studentLine") as HTMLElement;
    expect(firstRow).toBeTruthy();

    await testAct(async () => {
      fireEvent.click(firstRow);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });

  it("ImageLightbox 与多层并发弹窗通过引用计数正确维持和释放背景滚动锁", async () => {
    function MultiOverlayHarness() {
      const [sheetOpen, setSheetOpen] = useState(true);
      const [lightboxOpen, setLightboxOpen] = useState(true);
      return (
        <>
          <H5SheetModal
            open={sheetOpen}
            title="底部弹窗"
            onClose={() => setSheetOpen(false)}
          >
            <p>弹窗内容</p>
          </H5SheetModal>
          <ImageLightbox
            src={lightboxOpen ? "data:image/png;base64,iVBORw0KGgo=" : null}
            alt="预览图片"
            onClose={() => setLightboxOpen(false)}
          />
        </>
      );
    }

    mountWithPortal(<MultiOverlayHarness />);
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    const lightbox = screen.getByRole("dialog", { name: "预览图片" });
    await testAct(async () => {
      fireEvent.click(within(lightbox).getByRole("button", { name: "关闭" }));
    });
    expect(screen.queryByRole("dialog", { name: "预览图片" })).toBeNull();
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    const sheet = screen.getByRole("dialog", { name: "底部弹窗" });
    await testAct(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));
    });
    expect(screen.queryByRole("dialog", { name: "底部弹窗" })).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });

  it("我的与账号页服务列表采用无底框线性图标，退出登录带警示类，可上课时间正常渲染 7 天排班", () => {
    const meView = mountTeacher("/me");
    const meServices = meView.container.querySelector(".th5-services");
    expect(meServices).toBeTruthy();
    expect(meServices!.querySelectorAll(".th5-service-icon")).toHaveLength(2);
    expect(meServices!.querySelectorAll(".th5-sheeticon")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "账号与设置" }));
    const accountServices = meView.container.querySelector(".th5-services");
    expect(accountServices).toBeTruthy();
    expect(accountServices!.querySelectorAll(".th5-service-icon")).toHaveLength(2);
    expect(accountServices!.querySelectorAll(".th5-sheeticon")).toHaveLength(0);

    const signOutBtn = screen.getByRole("button", { name: "退出登录" });
    expect(signOutBtn.classList.contains("danger")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "修改密码" }));
    expect(screen.getByRole("dialog", { name: "修改密码" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog", { name: "修改密码" })).getByRole("button", { name: "关闭" }));

    fireEvent.click(signOutBtn);
    expect(screen.getByRole("dialog", { name: "退出登录？" })).toBeTruthy();
    cleanup();

    const avView = mountTeacher("/me/availability");
    const rows = avView.container.querySelectorAll(".th5-avrow");
    expect(rows).toHaveLength(7);
    expect(avView.container.querySelectorAll(".th5-avrow .th5-clock")).toHaveLength(7);
  });

  it("顶部栏移除头像入口，我的与账号页优先渲染老师真实 photo 并支持回退默认头像", () => {
    const todayView = mountTeacher("/");
    const todayHeader = todayView.container.querySelector("header.th5-top");
    expect(todayHeader).toBeTruthy();
    expect(todayHeader!.querySelector(".th5-avatbtn")).toBeNull();
    expect(todayHeader!.querySelector("img")).toBeNull();
    expect(within(todayHeader as HTMLElement).getByText("今日")).toBeTruthy();
    cleanup();

    const state = demoRepository.read();
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    demoRepository.execute({
      type: "teacher.save",
      teacher: { ...t1, photo: "/api/files/teacher-photo-1" },
    });

    const meView = mountTeacher("/me");
    const meHeader = meView.container.querySelector("header.th5-top");
    expect(meHeader!.querySelector(".th5-avatbtn")).toBeNull();
    expect(meHeader!.querySelector("img")).toBeNull();
    const meAvatarImg = meView.container.querySelector(".th5-mehead .avatar img");
    expect(meAvatarImg?.getAttribute("src")).toBe("/api/files/teacher-photo-1");
    expect(meAvatarImg?.getAttribute("height")).toBe("74");
    cleanup();

    const accountView = mountTeacher("/me/account");
    const accountAvatarImg = accountView.container.querySelector(
      ".th5-mehead .avatar img",
    );
    expect(accountAvatarImg?.getAttribute("src")).toBe(
      "/api/files/teacher-photo-1",
    );
    expect(accountAvatarImg?.getAttribute("height")).toBe("50");
    cleanup();

    demoRepository.execute({
      type: "teacher.save",
      teacher: { ...t1, photo: "" },
    });
    const fallbackView = mountTeacher("/me");
    const fallbackImg = fallbackView.container.querySelector(
      ".th5-mehead .avatar img",
    );
    expect(fallbackImg?.getAttribute("src")).toMatch(
      /^\/avatars\/avatar-[1-4]\.webp$/,
    );
  });

  it("学员档案使用统一白底卡片，支持历史反馈弹窗及文字在上进度图在下结构", async () => {
    const state = demoRepository.read();
    const targetFeedback = state.studentFeedbacks.find((sf) => sf.teacherId === "t1")!;
    const targetStudent = state.students.find((s) => s.id === targetFeedback.studentId)!;
    const studentLesson = state.lessons.find(
      (l) => l.teacherId === "t1" && l.studentId === targetStudent.id,
    )!;
    demoRepository.execute({
      type: "report.save",
      report: {
        lessonId: studentLesson.id,
        studentId: targetStudent.id,
        teacherId: "t1",
        date: studentLesson.date,
        material: studentLesson.material,
        from: "p.10",
        to: "p.12",
        rating: 5,
        comment: "Great focus.",
        suggestedLevel: "",
        screenshot: "data:image/png;base64,iVBORw0KGgo=",
      },
    });

    const view = mountTeacher(`/students/${targetStudent.id}`);
    expect(view.container.querySelector(".th5-profile-card.th5-profile-hero")).toBeTruthy();
    expect(view.container.querySelector(".th5-profile-hero .th5-profile-metrics")).toBeNull();
    const metricLabels = Array.from(
      view.container.querySelectorAll(".th5-profile-metrics .th5-profile-metric span"),
    ).map((el) => el.textContent);
    expect(metricLabels).toEqual(["学习教材", "已上课次", "下次上课"]);
    const submittedFbCard = view.container.querySelector(".th5-profile-fb-card.is-submitted");
    expect(submittedFbCard).toBeTruthy();
    expect(submittedFbCard!.querySelector(".th5-profile-fb-meta")?.textContent).toBe(
      `${DEMO_TODAY.slice(5, 7)}/${DEMO_TODAY.slice(8, 10)}`,
    );
    expect(submittedFbCard!.querySelector(".th5-profile-fb-meta")?.textContent).not.toContain("词");
    expect(submittedFbCard!.querySelector(".th5-profile-fb-title")?.textContent).toBe("2026年10月 · 下半月");
    expect(submittedFbCard!.querySelector(".th5-profile-fb-desc.is-preview")?.textContent).toContain("Overall Performance");
    const submittedCta = view.container.querySelector(".th5-profile-fb-cta.is-submitted");
    expect(submittedCta?.textContent).toContain("查看详情");
    expect(submittedCta?.textContent).not.toContain("编辑");
    expect(view.container.querySelector(".th5-profile-idline")?.textContent).not.toMatch(/Pre-A1|A1|A2|B1/);
    expect(view.container.querySelectorAll(".th5-profile-trait")).toHaveLength(0);
    expect(view.container.querySelector(".th5-lav")).toBeNull();
    expect(view.container.querySelector(".th5-peach")).toBeNull();

    // Clicking 历史记录 navigates to dedicated feedback history subpage (no modal) with 2-line excerpt cards
    const historyBtn = screen.getByRole("button", { name: /历史记录/ });
    await testAct(async () => {
      fireEvent.click(historyBtn);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("历史学员反馈")).toBeTruthy();
    const historyCard = view.container.querySelector(".th5-fb-history-card");
    expect(historyCard).toBeTruthy();
    expect(historyCard!.querySelector(".th5-fb-history-title")?.textContent).toBe("2026年10月 · 下半月");
    expect(historyCard!.querySelector(".th5-fb-history-meta")?.textContent).not.toContain("词");
    expect(historyCard!.textContent).not.toContain("编辑本期反馈");

    // Clicking the history card navigates directly to read-only feedback detail page (no textarea, no submit/edit buttons)
    await testAct(async () => {
      fireEvent.click(historyCard!);
    });
    expect(screen.getByText(/提交后不可修改/)).toBeTruthy();
    expect(view.container.querySelector(".th5-fb-readonly-text")?.textContent).toBe(
      targetFeedback.content,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /提交学员反馈|保存修改/ })).toBeNull();
    cleanup();

    // Re-mount targetStudent to verify textbook progress & modal structure
    const targetReView = mountTeacher(`/students/${targetStudent.id}`);

    // Textbook progress card renders date/weekday/time BEFORE photo, without textbook/unit/teacher name or zoom hint
    const progressHead = targetReView.container.querySelector(".th5-profile-progress-head");
    const progressPhotoBtn = targetReView.container.querySelector(".th5-profile-photo-clean");
    expect(progressHead).toBeTruthy();
    expect(progressPhotoBtn).toBeTruthy();
    expect(progressHead!.querySelector(".th5-profile-row-date")?.textContent).toMatch(/^\d{2}\/\d{2}$/);
    expect(progressHead!.querySelector(".th5-profile-row-day")?.textContent?.trim()).toBeTruthy();
    expect(progressHead!.querySelector(".th5-profile-row-time")?.textContent).toMatch(
      /^\d{2}:\d{2}\s*[–-]\s*\d{2}:\d{2}$/,
    );
    expect(progressHead!.textContent).not.toContain(targetStudent.material);
    expect(progressHead!.textContent).not.toContain("T. Carol");
    expect(
      Boolean(
        progressHead!.compareDocumentPosition(progressPhotoBtn!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(screen.queryByText("最新")).toBeNull();
    expect(screen.queryByText("点击图片可全屏放大查看")).toBeNull();

    // Clicking 查看全部 on textbook progress navigates to dedicated single-column subpage (no modal)
    const viewAllPhotosBtns = screen.getAllByRole("button", { name: /查看全部/ });
    await testAct(async () => {
      fireEvent.click(viewAllPhotosBtns[viewAllPhotosBtns.length - 1]);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("全部教材进度")).toBeTruthy();
    expect(targetReView.container.querySelectorAll(".th5-profile-progress-card")).toHaveLength(1);
    cleanup();

    // Verify first student (pending cycle) displays redesigned pending card & non-duplicated recent lesson rows
    const firstStudent = demoRepository.read().students[0]!;
    const s1View = mountTeacher(`/students/${firstStudent.id}`);
    const pendingFbCard = s1View.container.querySelector(".th5-profile-fb-card");
    expect(pendingFbCard).toBeTruthy();
    expect(pendingFbCard!.classList.contains("is-submitted")).toBe(false);
    expect(pendingFbCard!.querySelector(".th5-profile-fb-status")?.textContent).toContain("待反馈");
    expect(pendingFbCard!.querySelector(".th5-profile-fb-meta")?.textContent).toBe("10/31 截止");
    expect(pendingFbCard!.querySelector(".th5-profile-fb-title")?.textContent).toBe("2026年10月 · 下半月");
    expect(pendingFbCard!.querySelector(".th5-profile-fb-desc")?.textContent).toBe("不少于 80 词，每周期提交一次");
    expect(pendingFbCard!.querySelector(".th5-profile-fb-cta")?.textContent).toContain("填写本期反馈");
    expect(s1View.container.querySelector(".th5-profile-idline")?.textContent).not.toContain("A2");
    expect(screen.getByText("语言陪伴师上课经验")).toBeTruthy();
    expect(screen.getByText("有语言陪伴师上课经验")).toBeTruthy();
    expect(screen.queryByText("有")).toBeNull();
    const lessonRow = s1View.container.querySelector(".th5-profile-list-row");
    expect(lessonRow).toBeTruthy();
    expect(lessonRow!.querySelector(".th5-profile-row-date")?.textContent).toMatch(/^\d{2}\/\d{2}$/);
    expect(lessonRow!.querySelector(".th5-profile-row-day")?.textContent?.trim()).toBeTruthy();
    expect(lessonRow!.querySelector(".th5-profile-row-time")?.textContent).toMatch(
      /^\d{2}:\d{2}\s*[–-]\s*\d{2}:\d{2}$/,
    );
    expect(lessonRow!.textContent).not.toContain(firstStudent.material);
  });

  it("initializeDemoSamples 会为已存在的本地标准示例幂等补全多期反馈与教材进度图", async () => {
    const legacySnapshot = structuredClone(demoRepository.read());
    legacySnapshot.importedBatches = ["standard-demo-october-2026"];
    legacySnapshot.studentFeedbacks = [];
    legacySnapshot.reports = [];
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(legacySnapshot));
    demoRepository.refresh();

    demoRepository.initializeDemoSamples();
    const backfilled = demoRepository.read();
    expect(backfilled.studentFeedbacks.length).toBeGreaterThanOrEqual(7);
    expect(backfilled.reports.length).toBeGreaterThanOrEqual(5);
    expect(backfilled.importedBatches).toContain("teacher-portal-rich-samples-v1");

    const countBeforeSecondCall = backfilled.studentFeedbacks.length;
    const reportsBeforeSecondCall = backfilled.reports.length;
    demoRepository.initializeDemoSamples();
    const afterSecondCall = demoRepository.read();
    expect(afterSecondCall.studentFeedbacks.length).toBe(countBeforeSecondCall);
    expect(afterSecondCall.reports.length).toBe(reportsBeforeSecondCall);

    // UI verification on initialized standard demo
    const listView = mountTeacher("/students");
    expect(listView.container.querySelectorAll(".th5-studentrow .th5-tag.good").length).toBe(2);
    listView.unmount();

    const s8View = mountTeacher("/students/10000008");
    expect(screen.getByRole("button", { name: /历史记录 \(3\)/ })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /查看全部 \(2\)/ })).toHaveLength(1);
    s8View.unmount();

    const s1View = mountTeacher("/students/10000001");
    expect(screen.queryByRole("dialog", { name: "最新教材进度" })).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(screen.getByRole("button", { name: /历史记录 \(2\)/ })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /查看全部 \(2\)/ })).toHaveLength(1);
    expect(s1View.container.querySelector(".th5-profile-fb-cta")?.textContent).toContain("填写本期反馈");
    const s1PhotoBtn = s1View.container.querySelector(".th5-profile-photo-clean");
    expect(s1PhotoBtn?.querySelector("img")?.getAttribute("src")).toMatch(
      /^\/textbooks\/book-/,
    );
    await testAct(async () => {
      fireEvent.click(s1PhotoBtn!);
    });
    const openedLightbox = screen.getByRole("dialog", { name: "最新教材进度" });
    expect(openedLightbox.textContent).toContain("1 / 2");
    await testAct(async () => {
      fireEvent.click(within(openedLightbox).getByRole("button", { name: "关闭" }));
    });
    expect(screen.queryByRole("dialog", { name: "最新教材进度" })).toBeNull();
    expect(document.body.style.overflow).toBe("");

    // Open dedicated All Lessons subpage from s1 and verify filter chips
    await testAct(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /查看全部/ })[0]);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("全部课程")).toBeTruthy();
    const allLessonRows = s1View.container.querySelectorAll(".th5-profile-list-row").length;
    expect(allLessonRows).toBeGreaterThan(3);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^未开始\s*\(/ }));
    });
    const upcomingRows = s1View.container.querySelectorAll(".th5-profile-list-row").length;
    expect(upcomingRows).toBeLessThan(allLessonRows);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^历史课程\s*\(/ }));
    });
    const pastRows = s1View.container.querySelectorAll(".th5-profile-list-row").length;
    expect(upcomingRows + pastRows).toBe(allLessonRows);
    s1View.unmount();

    // Open dedicated All Textbook Progress subpage on 10000001 and verify single-column stream + direct lightbox
    const s1ProgressView = mountTeacher("/students/10000001/progress");
    const cards = s1ProgressView.container.querySelectorAll(".th5-profile-progress-card");
    expect(cards).toHaveLength(2);
    await testAct(async () => {
      fireEvent.click(cards[0].querySelector(".th5-profile-photo-clean")!);
    });
    const streamLightbox = screen.getByRole("dialog", { name: "全部教材进度" });
    expect(streamLightbox.textContent).toContain("1 / 2");
    await testAct(async () => {
      fireEvent.click(within(streamLightbox).getByRole("button", { name: "关闭" }));
    });
    expect(screen.queryByRole("dialog", { name: "全部教材进度" })).toBeNull();
  });

  it("今日页面点击系统公告进入独立全文二级页而非弹窗，无置顶标签并返回今日", async () => {
    const view = mountTeacher("/");
    const noticeBtn = screen.getByRole("button", { name: /系统公告/ });
    await testAct(async () => {
      fireEvent.click(noticeBtn);
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("系统公告")).toBeTruthy();

    const cards = Array.from(
      view.container.querySelectorAll(".th5-profile-card.th5-ann-card"),
    );
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(view.container.querySelector(".th5-block.th5-peach")).toBeNull();
    expect(view.container.textContent).not.toContain("置顶");

    expect(cards[0].textContent).not.toContain("置顶");
    expect(cards[0].textContent).toContain("上班打卡窗口提醒");
    expect(cards[0].textContent).toContain("课前 30 分钟同步提醒教务与 TM");
    expect(cards[1].textContent).toContain("课后请务必拍摄并上传教材进度图片");

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "返回" }));
    });
    expect(screen.getByText("今日课程")).toBeTruthy();
  });

  it("消息列表仅对课后传图提醒展示相机图标，调课/取消通知展示日历图标", () => {
    const snapshot = structuredClone(demoRepository.read());
    snapshot.teacherMessages.unshift(
      {
        id: "msg-cancel-icon",
        teacherId: "t1",
        category: "academic",
        title: "课程已取消 / Lesson Cancelled",
        body: "测试取消消息图标",
        createdAt: "2026-12-05T12:00:00+08:00",
        targetPath: "/lessons/l1",
        createdBy: "系统",
      },
      {
        id: "msg-photo-icon",
        teacherId: "t1",
        category: "academic",
        title: "课后传图提醒 / Post-Class Photo Reminder",
        body: "测试传图提醒图标",
        createdAt: "2026-12-05T11:00:00+08:00",
        targetPath: "/lessons/l2/close",
        relatedId: "missing-photo:l2",
        createdBy: "系统提醒",
      },
    );
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();

    mountTeacher("/messages");

    const cancelCard = screen
      .getByText("课程已取消 / Lesson Cancelled")
      .closest("button");
    expect(cancelCard?.querySelector(".lucide-calendar-days")).toBeTruthy();
    expect(cancelCard?.querySelector(".lucide-camera")).toBeNull();

    const photoCard = screen
      .getByText("课后传图提醒 / Post-Class Photo Reminder")
      .closest("button");
    expect(photoCard?.querySelector(".lucide-camera")).toBeTruthy();
  });

  it("消息页面展示置顶离职申请状态卡片与离职通知消息", () => {
    const snapshot = structuredClone(demoRepository.read());
    const t1 = snapshot.teachers.find((t) => t.id === "t1")!;
    t1.status = "待离职";
    t1.payrollEndDate = "2026-11-20";
    t1.offboarding = {
      status: "pending_notice",
      effectiveDate: "2026-11-20",
      reason: "个人发展规划",
      requestedAt: "2026-10-31T10:00:00.000Z",
      requestedBy: "TM",
      studentNotices: [
        {
          studentId: "s1",
          studentName: "学员一",
          owner: "Rita",
          initialUnstartedLessons: 2,
          notified: false,
        },
      ],
      totalNoticeCount: 1,
      notifiedNoticeCount: 0,
    };
    snapshot.teacherMessages.unshift({
      id: "msg-offboard-request",
      teacherId: "t1",
      category: "system",
      title: "离职申请已提交 / Offboarding Requested",
      body: "您的离职申请已提交，离职生效及薪资结算截止时间为 2026-11-20（含当天）。",
      createdAt: "2026-10-31T10:00:00.000Z",
      targetPath: "/messages",
      relatedId: "offboard-request:t1:2026-10-31T10:00:00.000Z",
      createdBy: "TM",
    });
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();

    mountTeacher("/messages");

    const statusRegion = screen.getByRole("region", { name: "离职申请状态" });
    expect(statusRegion.textContent).toContain("待教务通知学员");
    expect(statusRegion.textContent).toContain("2026-11-20");
    expect(statusRegion.textContent).toContain("个人发展规划");
    expect(statusRegion.textContent).toContain("0/1");

    const msgCard = screen
      .getByText("离职申请已提交 / Offboarding Requested")
      .closest("button");
    expect(msgCard?.querySelector(".lucide-user-minus")).toBeTruthy();

    // Verify English locale rendering for pinned card
    snapshot.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();
    cleanup();
    mountTeacher("/messages");
    const enStatusRegion = screen.getByRole("region", { name: "Offboarding status" });
    expect(enStatusRegion.textContent).toContain("Pending student notices");
    expect(enStatusRegion.textContent).toContain("2026-11-20");
    expect(enStatusRegion.textContent).toContain("Student notices 0/1");
  });

  it("UTC 打卡时间按北京时间展示，且 TM 终审完成后的差评可在教学评价页查看 (DEF-003 / DEF-004)", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(`${DEMO_TODAY}T15:16:00Z`));
    const snapshot = structuredClone(demoRepository.read());
    const t1 = snapshot.teachers.find((t) => t.id === "t1")!;
    const firstToday = snapshot.lessons
      .filter((l) => l.teacherId === t1.id && l.date === DEMO_TODAY && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0]!;

    snapshot.teacherCheckIns = [
      {
        id: `chk:${t1.id}:${DEMO_TODAY}`,
        teacherId: t1.id,
        date: DEMO_TODAY,
        firstLessonId: firstToday.id,
        firstLessonStart: firstToday.time,
        firstLessonEnd: firstToday.time,
        status: "late",
        checkedInAt: `${DEMO_TODAY}T15:15:50.340Z`,
        alertRecipientIds: [],
        resolvedAt: `${DEMO_TODAY}T15:15:50.340Z`,
      },
    ];
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();

    const todayView = mountTeacher("/");
    expect(todayView.container.textContent).toContain("23:15");
    expect(todayView.container.textContent).not.toContain("15:15 已完成");
    cleanup();

    const attView = mountTeacher("/me/attendance");
    fireEvent.click(screen.getByRole("tab", { name: "上班打卡" }));
    expect(attView.container.textContent).toContain("23:15");
    cleanup();

    const badFb = demoRepository
      .read()
      .feedback.find((f) => f.teacherId === "t1" && f.rating === "差评")!;
    demoRepository.execute({
      type: "feedback.customer",
      id: badFb.id,
      progress: "待TM判定",
      result: "",
      note: "交由 TM 终审",
    });
    demoRepository.execute({
      type: "feedback.tm",
      id: badFb.id,
      jointVerdict: "二星",
      result: "处理成功",
      date: DEMO_TODAY,
      note: "TM 已核实",
    });

    const fbView = mountTeacher("/me/feedback");
    expect(fbView.container.textContent).toContain(badFb.content);
  });

  it("Training Kit 支持 PDF 与视频全屏查看，并清晰区分单选与多选题", async () => {
    demoRepository.execute({
      type: "trainingCourse.save",
      course: {
        id: "tk-media-multi",
        title: "音视频全屏与多选专项培训",
        summary: "测试 PDF/Video 全屏查看及多选考核",
        required: true,
        passScore: 100,
        active: true,
        materials: [
          {
            id: "mat-pdf-real",
            kind: "pdf",
            title: "试听手册.pdf",
            url: "/api/files/sample-pdf-1",
            sizeText: "2.4 MB",
          },
          {
            id: "mat-video-real",
            kind: "video",
            title: "课堂示范.mp4",
            url: "/api/files/sample-video-1",
            sizeText: "18.0 MB",
          },
        ],
        questions: [
          {
            id: "q-single",
            prompt: "标准热身时长建议为？",
            options: ["2 分钟", "15 分钟"],
            answerIndices: [0],
            multi: false,
          },
          {
            id: "q-multi",
            prompt: "以下哪些属于课堂正向引导？（多选）",
            options: ["微笑与肢体动作", "打断学生抢答", "分步拆解句型"],
            answerIndices: [0, 2],
            multi: true,
          },
        ],
      },
    });

    mountTeacher("/me/training/tk-media-multi");

    // 1. 点击真实 PDF -> 打开应用内全屏查看器并带 iframe + 全屏按钮 + 新窗口兜底
    fireEvent.click(screen.getByRole("button", { name: /试听手册\.pdf/ }));
    const pdfDialog = within(screen.getByRole("dialog", { name: "试听手册.pdf" }));
    const iframe = pdfDialog.getByTitle("试听手册.pdf");
    expect(iframe.tagName).toBe("IFRAME");
    expect(iframe.getAttribute("src")).toBe("/api/files/sample-pdf-1");
    expect(pdfDialog.getByRole("button", { name: "全屏" })).toBeTruthy();
    expect(pdfDialog.getAllByRole("link", { name: "新窗口打开" }).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(pdfDialog.getByRole("button", { name: "关闭" }));

    // 2. 点击真实 Video -> 打开应用内全屏视频播放器 + 全屏按钮
    fireEvent.click(screen.getByRole("button", { name: /课堂示范\.mp4/ }));
    const videoDialog = screen.getByRole("dialog", { name: "课堂示范.mp4" });
    const videoEl = videoDialog.querySelector("video");
    expect(videoEl).toBeTruthy();
    expect(videoEl!.getAttribute("src")).toBe("/api/files/sample-video-1");
    expect(within(videoDialog).getByRole("button", { name: "全屏" })).toBeTruthy();
    fireEvent.click(within(videoDialog).getByRole("button", { name: "关闭" }));

    // 3. 测验页面清晰标识「单选」与「多选」，多选题可勾选多项并满分通过
    expect(screen.getByText("单选")).toBeTruthy();
    expect(screen.getByText("多选")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "2 分钟" }));
    fireEvent.click(screen.getByRole("button", { name: "微笑与肢体动作" }));
    fireEvent.click(screen.getByRole("button", { name: "分步拆解句型" }));

    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /提交答案/ }));
    });
    await waitFor(() => {
      expect(screen.getByText("测验结果")).toBeTruthy();
      expect(screen.getByText("100")).toBeTruthy();
    });
  });

  it("老师缺席已结案课次在考勤列表、详情页与学员课表统一显示老师缺席且不露出传图入口 (l93)", () => {
    demoRepository.initializeDemoSamples();
    const state = demoRepository.read();
    const l93 = state.lessons.find((l) => l.id === "l93")!;
    expect(l93).toMatchObject({ status: "已完成", attendance: "老师缺席" });
    const l93Student = state.students.find((s) => s.id === l93.studentId)!;
    expect(l93Student.name).toBe("唐书瑶");

    // 1. 我的考勤列表 -> 与详情页和学员课表统一显示「老师缺席」
    const attView = mountTeacher("/me/attendance");
    expect(attView.container.textContent).toContain(l93Student.name);
    expect(screen.getAllByText("老师缺席").length).toBeGreaterThanOrEqual(1);
    cleanup();

    // 2. 课程详情页 /lessons/l93 -> 显示「老师缺席」而非「已完课」，且隐藏传图与下课打卡按钮
    const detailView = mountTeacher("/lessons/l93");
    const statusBadge = detailView.container.querySelector(".th5-lesson-hero .th5-tag");
    expect(statusBadge?.textContent).toBe("老师缺席");
    expect(statusBadge?.classList.contains("bad")).toBe(true);
    expect(screen.queryByText("已完课")).toBeNull();
    expect(screen.queryByRole("button", { name: /下课打卡/ })).toBeNull();
    expect(screen.queryByText("拍照或选择图片")).toBeNull();
    expect(screen.getByText("本节未上课")).toBeTruthy();
    expect(screen.getByText("无需上传教材进度图片。")).toBeTruthy();
    cleanup();

    // 3. 学员档案全部课程 /students/:id/lessons -> 显示「老师缺席」而非「已完课」
    const studentLessonsView = mountTeacher(`/students/${l93.studentId}/lessons`);
    const row = Array.from(
      studentLessonsView.container.querySelectorAll(".th5-profile-list-row"),
    ).find(
      (node) => node.textContent?.includes("10/30") && node.textContent?.includes("20:30"),
    );
    expect(row).toBeTruthy();
    expect(row?.querySelector(".th5-tag")?.textContent).toBe("老师缺席");
    cleanup();

    // 4. 今日待填课后记录抽屉 -> 不将缺席课 l93 作为待打卡课次列出
    mountTeacher("/");
    const trigger = screen.getByRole("button", { name: /待下课打卡|待填课后记录/ });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).not.toContain("20:30");
  });

  it("已批准请假的未开始课次显示「老师请假」标签，月视图课数与日历排除已取消口径一致", () => {
    demoRepository.initializeDemoSamples();
    const state = structuredClone(demoRepository.read());
    const tina = state.teachers[0]!;
    const student = state.students[0]!;
    const baseLesson = state.lessons[0]!;
    state.lessons = state.lessons.map((l) => ({ ...l }));
    state.lessons.push({
      ...baseLesson,
      id: "l-leave-tag-1",
      studentId: student.id,
      teacherId: tina.id,
      date: DEMO_TODAY,
      time: "18:00",
      duration: 25,
      kind: "固定课",
      status: "未开始",
      leaveFlag: true,
      deducted: false,
      sync: "已同步",
      syncReason: "",
      material: student.material || "Think 1",
      attendance: "无数据",
      note: "",
    });
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    // 1. 首页时间轴显示「老师请假」而非「未开始」
    const homeView = mountTeacher("/");
    expect(homeView.container.textContent).toContain("老师请假");
    cleanup();

    // 2. 课程详情页显示「老师请假」标签
    const detailView = mountTeacher("/lessons/l-leave-tag-1");
    expect(detailView.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("老师请假");
    cleanup();

    // 3. 仅有已取消课的日期在月视图所选日期卡片展示「0 节课 · 含 1 节已取消」，与月历排除已取消口径一致
    const curState = structuredClone(demoRepository.read());
    curState.lessons = curState.lessons.filter((l) => l.date !== DEMO_TODAY);
    curState.lessons.push({
      ...baseLesson,
      id: "l-only-cancel-today",
      studentId: student.id,
      teacherId: tina.id,
      date: DEMO_TODAY,
      time: "20:00",
      duration: 25,
      kind: "固定课",
      status: "已取消",
      deducted: false,
      sync: "已同步",
      syncReason: "",
      material: student.material || "Think 1",
      attendance: "无数据",
      note: "仅取消课",
    });
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(curState));
    demoRepository.refresh();
    const schedToday = mountTeacher("/schedule");
    fireEvent.click(screen.getByRole("button", { name: "月视图" }));
    expect(schedToday.container.textContent).toContain("0 节课 · 含 1 节已取消");
    cleanup();
  });
});
