// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act as testAct } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import {
  addDays,
  configureBusinessClock,
  DEMO_TODAY,
  demoRepository,
  feedbackPeriodForDate,
  isTeacherAbsent,
  isTeacherStudentAbsent,
  resetBusinessClock,
} from "@crazytalk/shared";
import { DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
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
      within(modal1).getByText(/选择请假时间或课程后，将自动估算预计扣款与全勤奖（PAB）影响/),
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
      within(modal1).getByText(/请假课时 [1-9]\d*(?:\.\d+)? 课时（[1-9]\d* 节课），预计扣款/),
    ).toBeTruthy();
    expect(within(modal1).getByText(/PAB ₱500/)).toBeTruthy();

    fireEvent.change(within(modal1).getByPlaceholderText(/请填写具体原因/), {
      target: { value: "医院复查半天" },
    });
    fireEvent.click(within(modal1).getByRole("button", { name: "提交申请" }));
    const confirm1 = await screen.findByRole("dialog", { name: "确认提交请假申请？" });
    expect(confirm1.textContent).toContain("PHP");
    expect(confirm1.textContent).toContain("PAB ₱500");
    // 点击返回修改不提交
    fireEvent.click(within(confirm1).getByRole("button", { name: "返回修改" }));
    expect(screen.queryByRole("dialog", { name: "确认提交请假申请？" })).toBeNull();
    expect(demoRepository.read().leaves.some((lv) => lv.reason === "医院复查半天")).toBe(false);
    // 再次提交并确认
    fireEvent.click(within(modal1).getByRole("button", { name: "提交申请" }));
    const confirm1Again = await screen.findByRole("dialog", { name: "确认提交请假申请？" });
    await testAct(async () => {
      fireEvent.click(within(confirm1Again).getByRole("button", { name: "确认提交" }));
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
    expect(
      within(modal2).getByText(/请假课时 [1-9]\d*(?:\.\d+)? 课时（1 节课），预计扣款/),
    ).toBeTruthy();
    fireEvent.change(within(modal2).getByPlaceholderText(/请填写具体原因/), {
      target: { value: "突发停电取消该节" },
    });
    fireEvent.click(within(modal2).getByRole("button", { name: "提交申请" }));
    const confirm2 = await screen.findByRole("dialog", { name: "确认提交请假申请？" });
    expect(confirm2.textContent).toContain("PAB ₱500");
    await testAct(async () => {
      fireEvent.click(within(confirm2).getByRole("button", { name: "确认提交" }));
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
    expect(screen.getByText("今日课程提醒")).toBeTruthy();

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
    // Cutoff options only show the most recent 6 periods ending at current period (no future periods)
    const cutoffRadios = within(
      screen.getByRole("radiogroup", { name: "截止周期" }),
    ).getAllByRole("radio");
    expect(cutoffRadios).toHaveLength(6);
    expect(cutoffRadios[cutoffRadios.length - 1]?.getAttribute("aria-checked")).toBe("true");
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
      .getByText("课程已取消")
      .closest("button");
    expect(cancelCard?.querySelector(".lucide-calendar-days")).toBeTruthy();
    expect(cancelCard?.querySelector(".lucide-camera")).toBeNull();

    const photoCard = screen
      .getByText("课后传图提醒")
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
      .getByText("离职申请已提交")
      .closest("button");
    expect(msgCard?.querySelector(".lucide-user-minus")).toBeTruthy();

    // Verify English locale rendering for pinned card AND localized system messages
    snapshot.teacherMessages.unshift(
      {
        id: "msg-legacy-checkin",
        teacherId: "t1",
        category: "system",
        title: "上班打卡提醒 / Clock-in Reminder",
        body: "今日首节课 17:00-17:25 即将开始，尚未检测到上班打卡，请尽快完成打卡。",
        createdAt: "2026-10-31T10:05:00.000Z",
        targetPath: "/",
        createdBy: "系统提醒",
      },
      {
        id: "msg-manual-en",
        teacherId: "t1",
        category: "academic",
        title: "Team Notice",
        body: "Please confirm next week's slots.",
        createdAt: "2026-10-31T10:06:00.000Z",
        createdBy: "TM",
      },
    );
    snapshot.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();
    cleanup();
    mountTeacher("/messages");
    const enStatusRegion = screen.getByRole("region", { name: "Offboarding status" });
    expect(enStatusRegion.textContent).toContain("Pending student notices");
    expect(enStatusRegion.textContent).toContain("2026-11-20");
    expect(enStatusRegion.textContent).toContain("Student notices 0/1");
    expect(screen.getByText("Offboarding Requested")).toBeTruthy();
    expect(screen.getByText("Clock-in Reminder")).toBeTruthy();
    expect(
      screen.getByText(/Today's first lesson \(17:00-17:25\) is starting soon/),
    ).toBeTruthy();
    expect(screen.getByText("Team Notice")).toBeTruthy();
    expect(screen.getByText("Please confirm next week's slots.")).toBeTruthy();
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

  it("老师端学员详情头部优先展示年龄段（支持中英文），无年龄段时兼容历史年龄", () => {
    const state = structuredClone(demoRepository.read());
    const tina = state.teachers.find((t) => t.id === "t1")!;
    const student = state.students.find((s) => s.teacherId === tina.id) ?? state.students[0];
    student.teacherId = tina.id;
    student.age = 7;
    student.ageGroup = "大童 (10-12岁+)";
    student.ageText = "";
    state.language = "zh";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    const zhView = mountTeacher(`/students/${student.id}`);
    expect(zhView.container.textContent).toContain("大童 (10-12岁+)");
    expect(zhView.container.textContent).not.toContain("7 岁");
    cleanup();

    state.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();
    const enView = mountTeacher(`/students/${student.id}`);
    expect(enView.container.textContent).toContain("Older child (10-12 yrs+)");
    cleanup();

    student.ageGroup = "";
    student.age = 8;
    state.language = "zh";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();
    const fallbackView = mountTeacher(`/students/${student.id}`);
    expect(fallbackView.container.textContent).toContain("8 岁");
    cleanup();
  });

  it("我的页面提供请假快捷入口直达请假记录 Tab，0 节课程请假仍照实提示失去 PAB 且英文模式正常", async () => {
    const state = structuredClone(demoRepository.read());
    state.leaves.push({
      id: "pending-shortcut-lv",
      teacherId: "t1",
      mode: "time_range",
      start: "2026-12-20T00:00:00",
      end: "2026-12-20T23:59:59",
      reason: "已有待审批请假",
      status: "待审批",
      source: "teacher",
    });
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    // 1. 「我的」页面展示请假快捷入口及待审批角标，点击停留在「请假」Tab（不自动弹出表单）
    mountTeacher("/me");
    const shortcut = screen.getByRole("button", { name: /请假 \/ 取消课/ });
    expect(shortcut.textContent).toContain("1 条待审批");
    fireEvent.click(shortcut);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "请假" }).getAttribute("aria-selected")).toBe("true");
    });
    expect(screen.queryByRole("dialog", { name: "申请请假 / 取消课" })).toBeNull();
    expect(screen.getByRole("button", { name: "申请请假 / 取消课" })).toBeTruthy();

    // 2. 点击底部申请按钮，选择无排课日期（0 课时），表单和二次确认框均照实提示 0 PHP 与失去 PAB
    fireEvent.click(screen.getByRole("button", { name: "申请请假 / 取消课" }));
    const leaveModal = await screen.findByRole("dialog", { name: "申请请假 / 取消课" });
    fireEvent.change(within(leaveModal).getByLabelText("开始日期"), {
      target: { value: "2026-12-28" },
    });
    expect(within(leaveModal).getByText(/请假课时 0 课时（0 节课），预计扣款/)).toBeTruthy();
    expect(within(leaveModal).getByText(/0 PHP/)).toBeTruthy();
    expect(within(leaveModal).getByText(/2026-12 下半月/)).toBeTruthy();
    expect(within(leaveModal).getByText(/PAB ₱500/)).toBeTruthy();

    fireEvent.change(within(leaveModal).getByPlaceholderText(/请填写具体原因/), {
      target: { value: "无排课日期个人休假" },
    });
    fireEvent.click(within(leaveModal).getByRole("button", { name: "提交申请" }));
    const confirmModal = await screen.findByRole("dialog", { name: "确认提交请假申请？" });
    expect(confirmModal.textContent).toContain("0 PHP");
    expect(confirmModal.textContent).toContain("2026-12 下半月");
    expect(confirmModal.textContent).toContain("PAB ₱500");
    cleanup();

    // 3. 英文模式下「我的」页快捷入口与请假弹窗文案完整
    state.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();
    mountTeacher("/me");
    const enShortcut = screen.getByRole("button", { name: /Request leave \/ cancel/ });
    expect(enShortcut.textContent).toContain("1 pending");
    fireEvent.click(enShortcut);
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Leave" }).getAttribute("aria-selected")).toBe("true");
    });
    fireEvent.click(screen.getByRole("button", { name: "Request leave / cancel lessons" }));
    const enModal = await screen.findByRole("dialog", { name: "Request leave / cancel" });
    fireEvent.change(within(enModal).getByLabelText("Start date"), {
      target: { value: "2026-12-28" },
    });
    expect(enModal.textContent).toContain("0 PHP");
    expect(enModal.textContent).toContain("PAB (₱500)");
    cleanup();
  });

  it("未开始课次按当前时间区分「未开始 / 上课中 / 已结束」状态与进度图占位文案（含中英文），维持原上传放行规则", () => {
    vi.spyOn(Date, "now").mockReturnValue(
      Date.parse(`${DEMO_TODAY}T18:00:00+08:00`),
    );
    const state = structuredClone(demoRepository.read());
    const tina = state.teachers.find((t) => t.id === "t1")!;
    const student = state.students.find((s) => s.teacherId === tina.id) ?? state.students[0];
    const base = state.lessons[0]!;
    // DEMO_NOW = 2026-10-31T18:00:00+08:00
    state.lessons = [
      {
        ...base,
        id: "phase-not-started",
        studentId: student.id,
        teacherId: tina.id,
        date: DEMO_TODAY,
        time: "19:00",
        duration: 25,
        status: "未开始",
        requiresScreenshot: false,
        leaveFlag: false,
      },
      {
        ...base,
        id: "phase-in-progress",
        studentId: student.id,
        teacherId: tina.id,
        date: DEMO_TODAY,
        time: "17:50",
        duration: 25,
        status: "未开始",
        requiresScreenshot: false,
        leaveFlag: false,
      },
      {
        ...base,
        id: "phase-ended",
        studentId: student.id,
        teacherId: tina.id,
        date: DEMO_TODAY,
        time: "16:00",
        duration: 25,
        status: "未开始",
        requiresScreenshot: false,
        leaveFlag: false,
      },
    ];
    state.language = "zh";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    // 1. 尚未开课 -> 未开始 + 课程尚未开始
    const v1 = mountTeacher("/lessons/phase-not-started");
    expect(v1.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("未开始");
    expect(v1.container.textContent).toContain("课程尚未开始");
    cleanup();

    // 2. 正在上课中 (17:50–18:15, now 18:00) -> 上课中 + 正在上课中（仍不可提前上传）
    const v2 = mountTeacher("/lessons/phase-in-progress");
    expect(v2.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("上课中");
    expect(v2.container.textContent).toContain("正在上课中");
    expect(v2.container.textContent).not.toContain("课程尚未开始");
    expect(screen.queryByRole("button", { name: /下课打卡/ })).toBeNull();
    cleanup();

    // 3. 课时已结束但尚未同步状态 (16:00–16:25, now 18:00) -> 已结束 + 课程已结束
    const v3 = mountTeacher("/lessons/phase-ended");
    expect(v3.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("已结束");
    expect(v3.container.textContent).toContain("课程已结束");
    expect(v3.container.textContent).toContain("考勤数据同步完成后可提交教材进度图");
    cleanup();

    // 4. 今日课表时间轴同步区分三种状态
    const todayView = mountTeacher("/");
    expect(todayView.container.textContent).toContain("未开始");
    expect(todayView.container.textContent).toContain("上课中");
    expect(todayView.container.textContent).toContain("已结束");
    cleanup();

    // 5. 英文模式：上课中显示 In progress + Lesson in progress
    state.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();
    const enInProgress = mountTeacher("/lessons/phase-in-progress");
    expect(enInProgress.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("In progress");
    expect(enInProgress.container.textContent).toContain("Lesson in progress");
    expect(enInProgress.container.textContent).not.toContain("Lesson has not started");
    cleanup();

    const enEnded = mountTeacher("/lessons/phase-ended");
    expect(enEnded.container.querySelector(".th5-lesson-hero .th5-tag")?.textContent).toBe("Ended");
    expect(enEnded.container.textContent).toContain("Lesson has ended");
    cleanup();
  });

  it("消息收件箱右侧分类筛选支持单选即生效、与未读叠加以及与系统/教务互斥回退", async () => {
    const snapshot = structuredClone(demoRepository.read());
    snapshot.teacherMessages = [
      {
        id: "cat-schedule-unread",
        teacherId: "t1",
        category: "academic",
        title: "新课程安排",
        titleEn: "New Lesson Scheduled",
        body: "小明 · 已安排 2 节新课",
        bodyEn: "Xiao Ming · 2 new lessons scheduled.",
        createdAt: "2026-12-23T10:00:00+08:00",
        targetPath: "/schedule",
        createdBy: "系统",
      },
      {
        id: "cat-schedule-read",
        teacherId: "t1",
        category: "academic",
        title: "课程已取消",
        titleEn: "Lesson Cancelled",
        body: "小红 · 课程已取消",
        bodyEn: "Xiao Hong · Lesson cancelled.",
        createdAt: "2026-12-23T09:00:00+08:00",
        readAt: "2026-12-23T09:30:00+08:00",
        targetPath: "/lessons/l1",
        createdBy: "系统",
      },
      {
        id: "cat-checkin",
        teacherId: "t1",
        category: "system",
        title: "上班打卡提醒 / Clock-in Reminder",
        body: "今日首节课 16:00-16:25 即将开始，尚未检测到上班打卡，请尽快完成打卡。",
        createdAt: "2026-12-23T08:00:00+08:00",
        relatedId: "checkin-alert:t1:2026-12-23:l1",
        targetPath: "/",
        createdBy: "系统提醒",
      },
      {
        id: "cat-photo",
        teacherId: "t1",
        category: "academic",
        title: "课后传图提醒",
        titleEn: "Post-Class Photo Reminder",
        body: "2026-12-22 19:00-19:25 小明 尚未上传教材进度图片，请尽快补传。",
        createdAt: "2026-12-22T22:00:00+08:00",
        relatedId: "missing-photo:l2",
        targetPath: "/lessons/l2/close",
        createdBy: "系统提醒",
      },
      {
        id: "cat-leave",
        teacherId: "t1",
        category: "academic",
        title: "请假审批通过",
        titleEn: "Leave Approved",
        body: "2026-12-24 18:00 至 2026-12-24 19:00 的请假申请已通过",
        createdAt: "2026-12-22T18:00:00+08:00",
        targetPath: "/me/attendance?tab=leave",
        createdBy: "TM",
      },
      {
        id: "cat-feedback",
        teacherId: "t1",
        category: "feedback",
        title: "教学反馈判定通知",
        titleEn: "Feedback Verdict",
        body: "2026-12-22 · 非老师责任（网络波动）",
        createdAt: "2026-12-22T15:00:00+08:00",
        targetPath: "/me/feedback",
        createdBy: "TM",
      },
      {
        id: "cat-payroll",
        teacherId: "t1",
        category: "payroll",
        title: "半月薪资确认通知",
        titleEn: "Bi-monthly Payroll Notice",
        body: "请核对本期薪资",
        createdAt: "2026-12-22T12:00:00+08:00",
        targetPath: "/me/pay",
        createdBy: "财务",
      },
      {
        id: "cat-other",
        teacherId: "t1",
        category: "system",
        title: "元旦值班安排通知",
        body: "请查看假期排班说明",
        createdAt: "2026-12-22T10:00:00+08:00",
        createdBy: "管理员",
      },
    ];
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();

    mountTeacher("/messages");

    // 1. 点击右侧筛选按钮，打开单选抽屉并选择「打卡与提醒」立即生效
    const filterBtn = screen.getByRole("button", { name: "按分类筛选" });
    expect(filterBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(filterBtn);

    const dialog = screen.getByRole("dialog", { name: "按分类筛选" });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(7);
    fireEvent.click(within(dialog).getByRole("radio", { name: /打卡与提醒/ }));

    // 抽屉自动关闭，仅展示打卡与课后传图两条通知，且图标区分时钟与相机
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(filterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("分类：打卡与提醒")).toBeTruthy();
    const checkinCard = screen.getByText("上班打卡提醒").closest("button");
    const photoCard = screen.getByText("课后传图提醒").closest("button");
    expect(checkinCard?.querySelector(".lucide-clock")).toBeTruthy();
    expect(photoCard?.querySelector(".lucide-camera")).toBeTruthy();
    expect(screen.queryByText("新课程安排")).toBeNull();
    expect(screen.queryByText("请假审批通过")).toBeNull();

    // 2. 方案 A：切到「系统」时自动清除分类筛选，再从「系统」下选「课程安排」时自动切回「全部」
    fireEvent.click(screen.getByRole("button", { name: "系统" }));
    expect(screen.queryByText("分类：打卡与提醒")).toBeNull();
    expect(screen.getByText("元旦值班安排通知")).toBeTruthy();
    expect(screen.queryByText("新课程安排")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "按分类筛选" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "按分类筛选" })).getByRole("radio", {
        name: /课程安排/,
      }),
    );
    expect(screen.getByText("分类：课程安排")).toBeTruthy();
    expect(screen.getByText("新课程安排")).toBeTruthy();
    expect(screen.getByText("课程已取消")).toBeTruthy();
    expect(screen.queryByText("元旦值班安排通知")).toBeNull();

    // 3. 与「未读」叠加筛选：仅展示未读课程安排
    fireEvent.click(screen.getByRole("button", { name: "未读" }));
    expect(screen.getByText("分类：课程安排")).toBeTruthy();
    expect(screen.getByText("新课程安排")).toBeTruthy();
    expect(screen.queryByText("课程已取消")).toBeNull();

    // 4. 一键清除已选分类
    fireEvent.click(screen.getByRole("button", { name: "清除分类筛选" }));
    expect(screen.queryByText(/分类：/)).toBeNull();
    expect(screen.getByText("请假审批通过")).toBeTruthy();

    // 5. 英文语言下正常展示分类筛选按钮、抽屉选项与筛选条
    snapshot.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(snapshot));
    demoRepository.refresh();
    cleanup();
    mountTeacher("/messages");

    fireEvent.click(screen.getByRole("button", { name: "Filter by category" }));
    const enDialog = screen.getByRole("dialog", { name: "Filter by category" });
    fireEvent.click(within(enDialog).getByRole("radio", { name: /Leave & Approvals/ }));
    expect(screen.getByText("Category: Leave & Approvals")).toBeTruthy();
    expect(screen.getByText("Leave Approved")).toBeTruthy();
    expect(screen.queryByText("New Lesson Scheduled")).toBeNull();
  });

  it("课表页英文单数展示 1 lesson，且请假选课列表过滤今日已开课及已请假课次", async () => {
    configureBusinessClock(Date.parse(`${DEMO_TODAY}T18:00:00+08:00`));
    try {
      const state = structuredClone(demoRepository.read());
      state.language = "en";
      const tina = state.teachers.find((t) => t.id === "t1")!;
      const student = state.students.find((s) => s.teacherId === tina.id) ?? state.students[0];
      const base = state.lessons[0]!;
      state.lessons = [
        // Earlier today -> already ended, still status "未开始" -> must NOT appear in leave picker or estimate
        {
          ...base,
          id: "today-past-unstarted",
          studentId: student.id,
          teacherId: tina.id,
          date: DEMO_TODAY,
          time: "10:00",
          duration: 25,
          plannedUnits: 1,
          status: "未开始",
          leaveFlag: false,
        },
        // Future today, already on leave -> must NOT appear in leave picker or estimate
        {
          ...base,
          id: "today-already-leave",
          studentId: student.id,
          teacherId: tina.id,
          date: DEMO_TODAY,
          time: "19:00",
          duration: 25,
          plannedUnits: 1,
          status: "未开始",
          leaveFlag: true,
        },
        // Future today, eligible -> 1 lesson, 1 unit -> 100 PHP
        {
          ...base,
          id: "today-future-eligible",
          studentId: student.id,
          teacherId: tina.id,
          date: DEMO_TODAY,
          time: "20:00",
          duration: 25,
          plannedUnits: 1,
          status: "未开始",
          leaveFlag: false,
        },
      ];
      localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
      demoRepository.refresh();

      // 1. Check Attendance leave modal excludes past & leaveFlag lessons and shows singular "1 unit (1 lesson)"
      mountTeacher("/me/attendance?tab=leave");
      fireEvent.click(screen.getByRole("button", { name: "Request leave / cancel lessons" }));
      const modal = await screen.findByRole("dialog", { name: "Request leave / cancel" });
      fireEvent.change(within(modal).getByLabelText("Start date"), {
        target: { value: DEMO_TODAY },
      });
      expect(modal.textContent).toContain("1 unit (1 lesson)");
      expect(modal.textContent).toContain("100 PHP");

      // Switch to Select lessons mode -> only 20:00 should appear, NOT 10:00 or 19:00
      fireEvent.click(within(modal).getByRole("tab", { name: "Select lessons" }));
      expect(modal.textContent).toContain("20:00");
      expect(modal.textContent).not.toContain("10:00");
      expect(modal.textContent).not.toContain("19:00");
      cleanup();

      // 2. SchedulePage EN singular "1 lesson"
      state.lessons = [state.lessons[2]];
      localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
      demoRepository.refresh();
      mountTeacher("/schedule");
      expect(screen.getByText("1 lesson")).toBeTruthy();
      expect(screen.queryByText("1 lessons")).toBeNull();
    } finally {
      resetBusinessClock();
    }
  });

  it("建课失败的过期上午课不误触发老师 Missed 打卡，列表显示 Ended 且打卡后下一节课指向真正未开始课节", async () => {
    const today = "2026-12-25";
    const nowMs = Date.parse(`${today}T14:20:00+08:00`);
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(nowMs);
    configureBusinessClock(nowMs);
    try {
      const state = structuredClone(demoRepository.read());
      state.language = "en";
      const tina = state.teachers.find((t) => t.id === "t1")!;
      const student = state.students.find((s) => s.teacherId === tina.id) ?? state.students[0]!;
      const base = state.lessons[0]!;
      state.teacherCheckIns = [];
      state.lessons = [
        {
          ...base,
          id: "failed-morning-1030",
          studentId: student.id,
          teacherId: tina.id,
          date: today,
          time: "10:30",
          duration: 25,
          status: "未开始",
          sync: "未同步",
          syncState: "failed",
          syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
          classInAttendanceReceived: false,
          teacherIn: "",
          studentIn: "",
          leaveFlag: false,
        },
        {
          ...base,
          id: "real-afternoon-1500",
          studentId: student.id,
          teacherId: tina.id,
          date: today,
          time: "15:00",
          duration: 25,
          status: "未开始",
          sync: "已同步",
          syncState: "completed",
          syncReason: "",
          leaveFlag: false,
        },
      ];
      localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
      demoRepository.refresh();

      mountTeacher("/");
      // 打卡卡片应以 15:00 为首节课并处于可打卡态（Open），而非 10:30 Missed
      const hero = screen.getByRole("region");
      expect(within(hero).getByText("15:00")).toBeTruthy();
      expect(within(hero).queryByText("Missed")).toBeNull();

      // 今日课程列表：10:30 过点显示 Ended（不显示 Upcoming），15:00 显示 Upcoming
      const timeline = document.querySelector(".th5-timeline") as HTMLElement;
      expect(timeline.textContent).toContain("Ended");
      expect(timeline.textContent).toContain("Upcoming");

      // 完成打卡后，顶部“下一节课”卡片应指向 15:00（跳过过期且建课失败的 10:30）
      fireEvent.click(within(hero).getByRole("button", { name: /Check in/i }));
      await waitFor(() => {
        expect(within(hero).getByText("15:00")).toBeTruthy();
        expect(within(hero).queryByText("10:30")).toBeNull();
      });
    } finally {
      nowSpy.mockRestore();
      resetBusinessClock();
    }
  });

  it("英文模式密码规则、薪资/培训单复数、未来生效课表预告及反馈切期零脏写均符合预期", async () => {
    const state = structuredClone(demoRepository.read());
    state.language = "en";
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    t1.pendingSchedule = {
      effectiveDate: "2026-12-01",
      slots: [{ day: 1, start: "10:00", end: "12:00" }],
    };
    state.trainingCourses = [
      {
        ...state.trainingCourses[0]!,
        id: "tk-single-q",
        active: true,
        required: true,
        title: "Single Question Course",
        questions: [state.trainingCourses[0]!.questions[0]!],
      },
    ];
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    // 1. AvailabilityPage shows Upcoming schedule section for future pendingSchedule
    mountTeacher("/me/availability");
    expect(screen.getByText("Upcoming schedule")).toBeTruthy();
    expect(screen.getByText("Effective 2026-12-01")).toBeTruthy();
    cleanup();

    // 2. AccountPage EN password modal renders English hint & English validation error
    mountTeacher("/me/account");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(screen.getByText(/8–16 characters/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("须同时包含");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "weak" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "weak" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    expect(screen.getByText("Password must be 8–16 characters.")).toBeTruthy();
    cleanup();

    // 3. TrainingListPage renders "1 question" (singular), not "1 questions"
    mountTeacher("/me/training");
    expect(screen.getByText("1 question")).toBeTruthy();
    expect(screen.queryByText("1 questions")).toBeNull();
    cleanup();

    // 4. PayPage EN renders "1 item" (singular), not "1 items"
    demoRepository.initializeDemoSamples();
    demoRepository.execute({ type: "language.set", language: "en" });
    mountTeacher("/me/pay");
    expect(document.body.textContent).not.toContain("1 items");
    expect(document.body.textContent).toContain("1 item");
    cleanup();

    // 5. StudentFeedbackPage switching periods does not write old period text into new period draftKey
    const student = state.students.find((s) => s.teacherId === "t1") ?? state.students[0]!;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    mountTeacher(`/students/${student.id}/feedback?period=2026-10-2`);
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "DRAFT_OCT_2_ONLY" } });
    setItemSpy.mockClear();

    const radios = screen.getAllByRole("radio");
    fireEvent.click(radios[0]!);
    const leakedWrites = setItemSpy.mock.calls.filter(
      ([key, val]) => String(key).startsWith("ct-teacher-sf-draft:") && val === "DRAFT_OCT_2_ONLY",
    );
    expect(leakedWrites).toHaveLength(0);
    setItemSpy.mockRestore();
  });

  it("QA-22: 今日全部完课后打卡卡不回退展示已结束首课且未来课带日期；跨 3 个月请假在中间月正常展示与计数", () => {
    const state = demoRepository.read();
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    const stu = state.students.find((s) => s.teacherId === t1.id) ?? state.students[0]!;
    const base = state.lessons[0]!;
    const mockNowMs = Date.parse(`${DEMO_TODAY}T18:00:00+08:00`);
    vi.spyOn(Date, "now").mockReturnValue(mockNowMs);
    configureBusinessClock(mockNowMs);
    try {
      // 1. 今日首课已结束且已打卡，无后续课 -> 显示「今日课程已全部结束」，不回退显示已结束首课时间 09:00
      state.lessons = [
        {
          ...base,
          id: "qa22-done-today",
          teacherId: t1.id,
          studentId: stu.id,
          date: DEMO_TODAY,
          time: "09:00",
          duration: 25,
          status: "已完成",
          attendance: "正常",
          sync: "已同步",
          syncState: "completed",
          classInCreateFailed: undefined,
        },
      ];
      state.teacherCheckIns = [
        {
          id: "ci-qa22",
          teacherId: t1.id,
          date: DEMO_TODAY,
          firstLessonId: "qa22-done-today",
          firstLessonStart: "09:00",
          firstLessonEnd: "09:25",
          checkedInAt: `${DEMO_TODAY}T08:40:00+08:00`,
          status: "on_time",
          alertRecipientIds: [],
        },
      ];
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
      mountTeacher("/");
      expect(screen.getByText("今日课程已全部结束")).toBeTruthy();
      cleanup();

      // 2. 今日课全部结束，未来次日有 09:30 课 -> 展示带日期「MM/DD 09:30」而非孤立「09:30」
      const tomorrow = addDays(DEMO_TODAY, 1);
      const state2 = demoRepository.read();
      state2.lessons.push({
        ...base,
        id: "qa22-tomorrow",
        teacherId: t1.id,
        studentId: stu.id,
        date: tomorrow,
        time: "09:30",
        duration: 25,
        status: "未开始",
        attendance: "正常",
        sync: "已同步",
        syncState: "completed",
        classInCreateFailed: undefined,
      });
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state2));
      mountTeacher("/");
      const mmdd = tomorrow.slice(5).replace("-", "/");
      expect(screen.getByText(`${mmdd} 09:30`)).toBeTruthy();
      cleanup();

      // 3. 跨 3 个月请假（2026-09-28 ~ 2026-11-05）在 2026-10 中间月正常展示；2026-10-01T00:00 提前销假不计入 10 月
      const state3 = demoRepository.read();
      state3.leaves = [
        {
          id: "lv-qa22-3m",
          teacherId: t1.id,
          mode: "time_range",
          start: "2026-09-28T09:00",
          end: "2026-11-05T18:00",
          reason: "跨三月探亲长假",
          status: "已通过",
        },
        {
          id: "lv-qa22-midnight",
          teacherId: t1.id,
          mode: "time_range",
          start: "2026-09-25T09:00",
          end: "2026-10-01T00:00",
          reason: "十月一日零点已结束",
          status: "已通过",
        },
      ];
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state3));
      mountTeacher("/me/attendance?tab=leave");
      expect(screen.getByText("跨三月探亲长假")).toBeTruthy();
      expect(screen.queryByText("十月一日零点已结束")).toBeNull();
    } finally {
      resetBusinessClock();
    }
  });
});
