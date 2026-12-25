// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { act as testAct } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import App from "../App";
import StudentCourses from "../components/StudentCourses";
import Teachers from "../pages/operations/Teachers";

function renderWithProviders(ui: React.ReactElement, initialEntries = ["/"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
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
  vi.restoreAllMocks();
  cleanup();
});

describe("管理端与老师端联动集成测试", () => {
  it("顶部通知抽屉展示未打卡老师提醒，超时补打完成后自动消除", async () => {
    const state = demoRepository.read();
    const firstT2 = state.lessons
      .filter((l) => l.teacherId === "t2" && l.date === "2026-10-31" && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0];
    const startMs = Date.parse(`2026-10-31T${firstT2.time}:00+08:00`);
    let now = startMs - 15 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => now++);

    renderWithProviders(<App />, ["/"]);
    const bell = screen.getByRole("button", { name: "通知" });
    fireEvent.click(bell);
    const drawer = within(screen.getByRole("dialog", { name: "通知" }));
    expect(drawer.getByText("老师未上班打卡提醒")).toBeTruthy();
    expect(drawer.getByText(/T\. Destiny/)).toBeTruthy();

    // Mark t2 check-in resolved via domain execution -> notification disappears
    await testAct(async () => {
      demoRepository.execute({
        type: "checkin.submit",
        teacherId: "t2",
        date: "2026-10-31",
      });
    });

    await waitFor(() => {
      expect(drawer.queryByText("老师未上班打卡提醒")).toBeNull();
    });
  });

  it("学员中心以教材进度图片为主展示，并支持点击弹窗放大查看", () => {
    const data = demoRepository.read();
    const student = data.students[0];
    const lesson = data.lessons.find((l) => l.studentId === student.id)!;
    demoRepository.execute({
      type: "report.save",
      report: {
        lessonId: lesson.id,
        studentId: student.id,
        teacherId: lesson.teacherId,
        date: lesson.date,
        material: lesson.material,
        from: "P1",
        to: "P6",
        rating: 5,
        comment: "Good progress",
        suggestedLevel: "",
        screenshot: "data:image/png;base64,YQ==",
      },
    });

    renderWithProviders(<StudentCourses student={demoRepository.read().students[0]} />);
    const mainPhoto = screen.getByRole("img", { name: "最新教材进度图" });
    fireEvent.click(mainPhoto);
    expect(screen.getByRole("dialog", { name: "教材进度图片" })).toBeTruthy();
  });

  it("老师中心支持管理公告、发送站内消息以及配置 Training Kit", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/teachers" element={<Teachers />} />
      </Routes>,
      ["/teachers"],
    );

    // 1. Announcements & Messages tab
    fireEvent.click(screen.getByRole("tab", { name: "公告与消息" }));
    fireEvent.change(screen.getByPlaceholderText("例如：请核对本周排课变更"), {
      target: { value: "排课系统维护通知" },
    });
    fireEvent.change(screen.getByPlaceholderText("输入发送给老师的通知内容"), {
      target: { value: "今晚 23:00 进行例行维护" },
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: /发送站内消息/ }));
    });
    expect(
      demoRepository.read().teacherMessages.some((m) => m.title === "排课系统维护通知"),
    ).toBe(true);

    // 2. Training Kit tab
    fireEvent.click(screen.getByRole("tab", { name: "Training Kit" }));
    expect(screen.getByText("Training Kit 课程与测验管理")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /新增培训课程/ }));
    const modal = within(screen.getByRole("dialog", { name: "新增培训课程" }));
    fireEvent.change(modal.getByRole("textbox", { name: /课程名称/ }), {
      target: { value: "语音语调专项提升" },
    });
    await testAct(async () => {
      fireEvent.click(modal.getByRole("button", { name: "保存培训课程" }));
    });
    expect(
      demoRepository.read().trainingCourses.some((c) => c.title === "语音语调专项提升"),
    ).toBe(true);
  });

  it("向老师发送站内消息支持按名称搜索多选、移除已选标签以及清空防误群发", async () => {
    const activeTeachers = demoRepository
      .read()
      .teachers.filter((t) => t.status === "在职");
    expect(activeTeachers.length).toBeGreaterThanOrEqual(3);
    const [firstTeacher, secondTeacher, thirdTeacher] = activeTeachers;

    renderWithProviders(
      <Routes>
        <Route path="/teachers" element={<Teachers />} />
      </Routes>,
      ["/teachers"],
    );

    fireEvent.click(screen.getByRole("tab", { name: "公告与消息" }));

    // Open multi-select recipient dropdown
    const recipientTrigger = screen.getByRole("combobox", { name: "接收老师" });
    expect(recipientTrigger.textContent).toContain("全部在职老师");
    fireEvent.click(recipientTrigger);

    // Search by first teacher's name and select
    const searchInput = screen.getByRole("textbox", { name: "按老师名称搜索" });
    fireEvent.change(searchInput, { target: { value: firstTeacher.name } });
    const firstOption = screen.getByRole("option", {
      name: new RegExp(firstTeacher.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    });
    fireEvent.click(firstOption);

    // Search by second teacher's name and select (keeps first selected)
    fireEvent.change(searchInput, { target: { value: secondTeacher.name } });
    const secondOption = screen.getByRole("option", {
      name: new RegExp(secondTeacher.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    });
    fireEvent.click(secondOption);

    // Search by third teacher's name and select too
    fireEvent.change(searchInput, { target: { value: thirdTeacher.name } });
    const thirdOption = screen.getByRole("option", {
      name: new RegExp(thirdTeacher.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    });
    fireEvent.click(thirdOption);

    // Close dropdown via Escape
    fireEvent.keyDown(searchInput, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

    // Selected chips bar shows 3 teachers; remove the 3rd via chip × button
    const selectedBar = screen.getByLabelText("已选接收老师");
    expect(within(selectedBar).getByText("已选 3 位老师")).toBeTruthy();
    fireEvent.click(
      within(selectedBar).getByRole("button", { name: `移除 ${thirdTeacher.name}` }),
    );
    expect(within(selectedBar).getByText("已选 2 位老师")).toBeTruthy();

    // Fill title/body and send -> only firstTeacher & secondTeacher receive the message
    fireEvent.change(screen.getByPlaceholderText("例如：请核对本周排课变更"), {
      target: { value: "定向多选教研通知" },
    });
    fireEvent.change(screen.getByPlaceholderText("输入发送给老师的通知内容"), {
      target: { value: "请两位老师明晚参加专项沟通" },
    });

    const sendButton = screen.getByRole("button", {
      name: /发送站内消息（已选 2 位）/,
    });
    await testAct(async () => {
      fireEvent.click(sendButton);
    });

    const sent = demoRepository
      .read()
      .teacherMessages.filter((m) => m.title === "定向多选教研通知");
    expect(sent.map((m) => m.teacherId).sort()).toEqual(
      [firstTeacher.id, secondTeacher.id].sort(),
    );
    expect(sent.some((m) => m.teacherId === thirdTeacher.id)).toBe(false);

    // Clearing all recipients disables send instead of silently reverting to all teachers
    fireEvent.click(within(selectedBar).getByRole("button", { name: "清空" }));
    fireEvent.change(screen.getByPlaceholderText("例如：请核对本周排课变更"), {
      target: { value: "未选人测试" },
    });
    fireEvent.change(screen.getByPlaceholderText("输入发送给老师的通知内容"), {
      target: { value: "不应发送" },
    });
    expect(
      screen.getByRole("button", { name: "发送站内消息" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("管理端学员课程与教材进度展示「学习情况反馈」面板，支持半月周期、字数与一键复制", async () => {
    const state = demoRepository.read();
    const sf = state.studentFeedbacks[0];
    expect(sf).toBeTruthy();
    const targetStudent = state.students.find((s) => s.id === sf.studentId)!;
    expect(targetStudent).toBeTruthy();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const count = state.studentFeedbacks.filter(
      (item) => item.studentId === targetStudent.id,
    ).length;

    renderWithProviders(<StudentCourses student={targetStudent} />);

    // Title must be 「学习情况反馈」, not 「老师半月学员反馈」
    const heading = screen.getByRole("heading", { name: "学习情况反馈" });
    expect(heading).toBeTruthy();
    expect(screen.queryByText(/老师半月学员反馈/)).toBeNull();

    const panel = heading.closest("section")!;
    expect(within(panel).getByText(`共 ${count} 份反馈`)).toBeTruthy();
    expect(within(panel).getByText("最新反馈")).toBeTruthy();

    // Verify seeded bi-monthly feedback sf-seed-1 metadata, structured paragraph heading, text & word count
    expect(within(panel).getByText("2026年10月（月末截止）")).toBeTruthy();
    expect(within(panel).getByText("Oct 2026 (End)")).toBeTruthy();
    expect(within(panel).getByText("104 words")).toBeTruthy();
    expect(within(panel).getByText("1. Overall Performance:").className).toContain(
      "sc-feedback-para-label",
    );
    expect(
      within(panel).getByText(/Li Muqing has shown consistent enthusiasm/),
    ).toBeTruthy();

    // Copy button writes full content and switches to 「已复制」
    fireEvent.click(within(panel).getByRole("button", { name: "复制反馈" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain(
      "Li Muqing has shown consistent enthusiasm",
    );
    expect(within(panel).getByRole("button", { name: "已复制" })).toBeTruthy();
  });

  it("学习情况反馈默认展示最近 2 条，支持按每次 4 条展开更多与收起", () => {
    const state = demoRepository.read();
    const student = state.students[0];
    const teacher = state.teachers[0];
    const periods = [
      { period: "2026-10-2", cutoffLabel: "Oct 2026 (End)" },
      { period: "2026-10-1", cutoffLabel: "Oct 2026 (15th)" },
      { period: "2026-09-2", cutoffLabel: "Sep 2026 (End)" },
      { period: "2026-09-1", cutoffLabel: "Sep 2026 (15th)" },
      { period: "2026-08-2", cutoffLabel: "Aug 2026 (End)" },
      { period: "2026-08-1", cutoffLabel: "Aug 2026 (15th)" },
      { period: "2026-07-2", cutoffLabel: "Jul 2026 (End)" },
    ];
    state.studentFeedbacks = periods.map((p, i) => ({
      id: `sf-page-${i}`,
      studentId: student.id,
      teacherId: teacher.id,
      tutorName: teacher.name,
      office: teacher.so || "BigBrains",
      period: p.period,
      cutoffLabel: p.cutoffLabel,
      content: `1. Overall Performance: Sample cycle ${i + 1} feedback body text for verification.`,
      wordCount: 88 + i,
      submittedAt: `2026-10-0${i + 1}T10:00:00+08:00`,
      updatedAt: `2026-10-0${i + 1}T10:00:00+08:00`,
    }));

    const view = renderWithProviders(<StudentCourses student={student} />);
    const panel = screen
      .getByRole("heading", { name: "学习情况反馈" })
      .closest("section")!;

    expect(within(panel).getByText("共 7 份反馈")).toBeTruthy();
    let cards = panel.querySelectorAll(".sc-feedback-card");
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("最新反馈")).toBeTruthy();
    expect(within(cards[1] as HTMLElement).queryByText("最新反馈")).toBeNull();
    expect(
      within(panel).getByRole("button", { name: "展开更多（剩余 5 份）" }),
    ).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "收起记录" })).toBeNull();

    fireEvent.click(
      within(panel).getByRole("button", { name: "展开更多（剩余 5 份）" }),
    );
    expect(panel.querySelectorAll(".sc-feedback-card")).toHaveLength(6);
    expect(
      within(panel).getByRole("button", { name: "展开更多（剩余 1 份）" }),
    ).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "收起记录" })).toBeTruthy();

    fireEvent.click(
      within(panel).getByRole("button", { name: "展开更多（剩余 1 份）" }),
    );
    expect(panel.querySelectorAll(".sc-feedback-card")).toHaveLength(7);
    expect(within(panel).queryByRole("button", { name: /展开更多/ })).toBeNull();
    expect(within(panel).getByRole("button", { name: "收起记录" })).toBeTruthy();

    fireEvent.click(within(panel).getByRole("button", { name: "收起记录" }));
    expect(panel.querySelectorAll(".sc-feedback-card")).toHaveLength(2);
    view.unmount();
  });

  it("教材进度墙按已授课节 4 列展示、最新已完课带「最新进度」角标、支持缩略图/画廊大图及每批+8展开", async () => {
    const state = demoRepository.read();
    const student = state.students[0];
    const teacher = state.teachers[0];

    // Replace lessons & reports for this student with deterministic fixtures
    state.lessons = state.lessons.filter((l) => l.studentId !== student.id);
    state.reports = state.reports.filter((r) => r.studentId !== student.id);

    // 1. Excluded lessons: 未开始, 已取消, 缺席 (must NOT appear in progress wall)
    state.lessons.push(
      {
        id: "pw-upcoming",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-20",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        status: "未开始",
        attendance: "无数据",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Excluded Upcoming",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
      {
        id: "pw-cancelled",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-19",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        status: "已取消",
        attendance: "无数据",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Excluded Cancelled",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
      {
        id: "pw-absent",
        studentId: student.id,
        teacherId: teacher.id,
        date: "2026-11-18",
        time: "18:00",
        duration: 25,
        kind: "固定课",
        status: "缺席",
        attendance: "老师缺席",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Excluded Absent",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
    );

    // 2. 18 taught lessons: newest (idx 0, 2026-10-31) has NO screenshot -> still gets 「最新进度」 + placeholder
    for (let i = 0; i < 18; i++) {
      const day = String(31 - i).padStart(2, "0");
      const lessonId = `pw-taught-${i}`;
      state.lessons.push({
        id: lessonId,
        studentId: student.id,
        teacherId: teacher.id,
        date: `2026-10-${day}`,
        time: "19:00",
        duration: 25,
        kind: "固定课",
        status: i === 0 ? "待确认" : "已完成",
        attendance: "正常",
        deducted: i !== 0,
        sync: "已同步",
        syncReason: "",
        material: `Power Up ${i}`,
        note: "",
        teacherIn: "18:59",
        teacherOut: "19:26",
        studentIn: "19:00",
        studentOut: "19:26",
        leaveFlag: false,
        conflict: false,
      });
      if (i > 0 && i <= 3) {
        state.reports.push({
          id: `pw-rep-${i}`,
          studentId: student.id,
          teacherId: teacher.id,
          lessonId,
          date: `2026-10-${day}`,
          material: `Power Up ${i}`,
          from: `P${i}`,
          to: `P${i + 1}`,
          rating: 5,
          comment: "",
          suggestedLevel: "",
          screenshot: `/api/files/progress-${i}`,
        });
      }
    }

    const view = renderWithProviders(<StudentCourses student={student} />);
    const panel = screen
      .getByRole("heading", { name: "教材与学习进度" })
      .closest("section")!;
    expect(within(panel).getByText("累计已完成 17 节")).toBeTruthy();
    expect(within(panel).queryByText(/Unit 1/)).toBeNull();

    // Excluded lessons must not appear in progress wall
    expect(within(panel).queryByText("Excluded Upcoming")).toBeNull();
    expect(within(panel).queryByText("Excluded Cancelled")).toBeNull();
    expect(within(panel).queryByText("Excluded Absent")).toBeNull();
    // Standalone top "当前学到" removed
    expect(within(panel).queryByText(/当前学到/)).toBeNull();

    // Initial 2 rows = 8 cards
    let cards = panel.querySelectorAll(".sc-progress-card");
    expect(cards).toHaveLength(8);
    expect(within(cards[0] as HTMLElement).getByText("最新进度")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText("暂未上传教材进度图")).toBeTruthy();
    expect(within(cards[1] as HTMLElement).queryByText("最新进度")).toBeNull();

    // Thumbnail uses ?thumb=1 + lazy loading, Lightbox uses original URL and supports prev/next
    const thumbImg = cards[1].querySelector("img")!;
    expect(thumbImg.getAttribute("src")).toBe("/api/files/progress-1?thumb=1");
    expect(thumbImg.getAttribute("loading")).toBe("lazy");

    fireEvent.click(thumbImg);
    const dialog = await screen.findByRole("dialog", { name: "教材进度图片" });
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe("/api/files/progress-1");
    expect(within(dialog).getByText("1 / 3")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "下一张" }));
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe("/api/files/progress-2");
    expect(within(dialog).getByText("2 / 3")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog", { name: "教材进度图片" })).toBeNull();

    // Incremental pagination: +8 -> 16 -> 18 -> collapse back to 8
    fireEvent.click(within(panel).getByRole("button", { name: "展开更多（剩余 10 节）" }));
    expect(panel.querySelectorAll(".sc-progress-card")).toHaveLength(16);

    fireEvent.click(within(panel).getByRole("button", { name: "展开更多（剩余 2 节）" }));
    expect(panel.querySelectorAll(".sc-progress-card")).toHaveLength(18);
    expect(within(panel).queryByRole("button", { name: /展开更多/ })).toBeNull();

    fireEvent.click(within(panel).getByRole("button", { name: "收起记录" }));
    expect(panel.querySelectorAll(".sc-progress-card")).toHaveLength(8);
    view.unmount();
  });
});
