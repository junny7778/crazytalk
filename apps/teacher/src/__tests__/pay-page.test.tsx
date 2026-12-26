// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { configureDemoClock, demoRepository } from "@crazytalk/shared";
import { localizeFeedbackVerdict } from "../utils";
import TeacherApp from "../App";

function mountPay(initialEntry = "/me/pay") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <TeacherApp />
        </MemoryRouter>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  configureDemoClock();
  demoRepository.reset();
  demoRepository.initializeDemoSamples();
  demoRepository.execute({ type: "language.set", language: "zh" });
  window.scrollTo = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("Teacher PayPage", () => {
  it("Mock 环境默认展示 T. Carol 2026-10-1 完整已发放工资单，脱敏 SO 与操作人并支持分类筛选与跳课", () => {
    const view = mountPay("/me/pay");

    // Defaults to 2026-10-1 latest confirmed payslip when current 2026-10-2 is pending
    expect(screen.getByText("2,088")).toBeTruthy();
    expect(screen.getByText("已发放")).toBeTruthy();
    expect(screen.getByText("PHP (₱)")).toBeTruthy();
    expect(screen.queryByText(/单位：/)).toBeNull();
    expect(screen.getByText("2026/10/01 – 10/15")).toBeTruthy();

    // Summary rows with clean amounts & units
    expect(screen.getByText("5 节 · 6 课时")).toBeTruthy();
    expect(screen.getByText("+950")).toBeTruthy();
    expect(screen.getByText("+1,050")).toBeTruthy();
    expect(screen.getByText("−62")).toBeTruthy();
    expect(screen.getAllByText("+150").length).toBeGreaterThanOrEqual(2);

    // No duplicate deduction section, no SO / ₱60 / operator / internal IDs
    expect(screen.queryByRole("heading", { name: "扣款明细" })).toBeNull();
    const pageText = view.container.textContent || "";
    expect(pageText).not.toContain("SO");
    expect(pageText).not.toContain("₱60");
    expect(pageText).not.toContain("Rita");
    expect(pageText).not.toContain("demo-payroll-");
    expect(pageText).toContain("国庆排班代课补贴");
    expect(pageText).toContain("陆明轩");
    expect(pageText).toContain("曹安琪");

    // Category pill filtering & summary row filtering
    const tabs = within(view.container.querySelector(".th5-pay-filters")!);
    fireEvent.click(tabs.getByRole("tab", { name: /扣款/ }));
    expect(view.container.querySelectorAll(".th5-pay-item")).toHaveLength(2);
    expect(view.container.textContent).toContain("6 分钟 × 2/分钟");

    fireEvent.click(tabs.getByRole("tab", { name: /奖金/ }));
    expect(view.container.querySelectorAll(".th5-pay-item")).toHaveLength(2);
    expect(view.container.textContent).toContain("学员续费前最后一节完课");

    fireEvent.click(tabs.getByRole("tab", { name: /全部/ }));
    expect(view.container.querySelectorAll(".th5-pay-item")).toHaveLength(10);

    // Clicking a lesson-linked payroll item navigates to LessonDetailPage
    const jumpRow = view.container
      .querySelectorAll(".th5-pay-item.th5-pay-jumpbtn")[0] as HTMLButtonElement;
    expect(jumpRow).toBeTruthy();
    fireEvent.click(jumpRow);
    expect(screen.getByText(/课程详情|Lesson detail/)).toBeTruthy();
  });

  it("英文模式下本地化展示所有薪资标题、算式与学员英文名，不透出后端中文枚举", () => {
    demoRepository.execute({ type: "language.set", language: "en" });
    const view = mountPay("/me/pay");

    expect(screen.getByText("2,088")).toBeTruthy();
    expect(screen.getByText("PHP (₱)")).toBeTruthy();
    expect(screen.queryByText(/Unit:/)).toBeNull();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getAllByText("Completed lesson")).toHaveLength(4);
    expect(screen.getByText("Renewal bonus")).toBeTruthy();
    expect(screen.getByText(/Teacher late|Late \/ early leave/)).toBeTruthy();
    expect(screen.getByText("Manual addition")).toBeTruthy();

    const text = view.container.textContent || "";
    expect(text).toContain("Oliver");
    expect(text).toContain("Emma");
    expect(text).toContain("6 min × 2/min");
    expect(text).not.toContain("NP 正常完课");
    expect(text).not.toContain("好评奖");
    expect(text).not.toContain("迟到或早退");
    expect(text).not.toContain("SO");
  });

  it("切换到未确认的 2026-10 下半月显示待确认态，点击快捷入口可返回已确认工资单", () => {
    mountPay("/me/pay");

    const secondHalfTab = screen.getByRole("tab", { name: "下半月 · 16–月末" });
    fireEvent.click(secondHalfTab);
    expect(screen.getByText("工资单待确认")).toBeTruthy();

    const jumpLatest = screen.getByRole("button", {
      name: /查看最近已确认工资单.*2026\/10 上半月/,
    });
    fireEvent.click(jumpLatest);
    expect(screen.getByText("2,088")).toBeTruthy();
  });

  it("OP 老师工资单正确显示时段与净课时统计，请假扣回文案准确且不泄露 SO", () => {
    const state = structuredClone(demoRepository.read());
    const nora = state.teachers.find((t) => t.id === "demo-tutor-nora")!;
    nora.payMode = "OP";
    state.halfMonthPayroll = [
      ...(state.halfMonthPayroll ?? []).filter(
        (r) => !(r.teacherId === nora.id && r.period === "2026-10-1"),
      ),
      {
        teacherId: nora.id,
        period: "2026-10-1",
        status: "已确认",
        adjustments: [],
        snapshot: {
          name: nora.name,
          so: nora.so,
          mode: "OP",
          teacherRate: nora.rate,
          rules: state.halfMonthPayroll![0].snapshot!.rules,
          rows: [
            {
              key: "op:2026-10-08:17:00",
              date: "2026-10-08",
              category: "底薪",
              title: "OP 固定时段",
              detail: "8 课时 × 老师 ₱180 / SO ₱60 × 100%",
              source: "17:00–21:00",
              teacher: 1440,
              office: 0,
              quantity: 8,
              quantityUnit: "课时",
              teacherUnitPrice: 180,
              payRatio: 1,
            },
            {
              key: "reversal:leave:2026-10-08:17:00",
              date: "2026-10-08",
              category: "底薪",
              title: "OP 请假底薪扣减",
              detail: "2 课时 × 老师 ₱180 / SO ₱60 × -100%",
              source: "17:00–21:00",
              teacher: -360,
              office: 0,
              quantity: 2,
              quantityUnit: "课时",
              teacherUnitPrice: 180,
              payRatio: -1,
            },
          ],
        },
      },
    ];
    // Mount with t1 switched to nora's id by adjusting state so teacherId defaults to nora in demo
    state.teachers = [nora];
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    const view = mountPay("/me/pay");
    expect(screen.getByText("1,080")).toBeTruthy();
    expect(screen.getByText("PHP (₱)")).toBeTruthy();
    expect(screen.getByText("1 时段 · 6 课时")).toBeTruthy();
    expect(screen.queryByText(/2 节/)).toBeNull();
    expect(view.container.textContent).toContain("固定时段底薪");
    expect(view.container.textContent).toContain("请假时段扣回");
    expect(view.container.textContent).toContain("已批请假时段扣回 · 2 课时 × 180");
    expect(view.container.textContent).not.toContain("SO");
    expect(view.container.textContent).not.toContain("₱60");
  });

  it("D-06: 人工调整条目的 UTC ISO 时间按北京时间格式化为 MM/DD 且正确排序", () => {
    const state = structuredClone(demoRepository.read());
    const t1 = state.teachers.find((t) => t.id === "t1") ?? state.teachers[0]!;
    const sample = state.halfMonthPayroll!.find((r) => r.teacherId === t1.id)!;
    sample.snapshot = {
      ...sample.snapshot!,
      rows: [
        ...sample.snapshot!.rows,
        {
          key: "adjustment:utc-iso-1",
          date: "2026-10-14T16:40:09.879Z",
          category: "人工调整",
          title: "人工加款",
          detail: "跨零点时区补贴",
          source: "1",
          teacher: 20,
          office: 0,
        },
      ],
    };
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    const view = mountPay("/me/pay");
    const items = Array.from(view.container.querySelectorAll(".th5-pay-item"));
    const adjustItem = items.find((node) =>
      node.textContent?.includes("跨零点时区补贴"),
    );
    expect(adjustItem).toBeTruthy();
    expect(adjustItem!.textContent).toContain("10/15");
    expect(adjustItem!.textContent).not.toContain("T16:40");
    expect(adjustItem!.textContent).not.toContain("Z");
  });

  it("R-01: ClassIn 五星自动好评奖即使未返回对应反馈记录，仍通过 entry.studentId 正常显示学员名", () => {
    const state = structuredClone(demoRepository.read());
    const t1 = state.teachers.find((t) => t.id === "t1") ?? state.teachers[0]!;
    const student = state.students.find(
      (s) =>
        s.teacherId === t1.id ||
        state.lessons.some((l) => l.teacherId === t1.id && l.studentId === s.id),
    )!;
    state.feedback = [];
    const sample = state.halfMonthPayroll!.find((r) => r.teacherId === t1.id)!;
    sample.snapshot = {
      ...sample.snapshot!,
      rows: [
        {
          key: "praise:FB-auto-5star",
          date: "2026-10-15",
          category: "奖金",
          title: "好评奖",
          detail: "本期该学员首条 ClassIn 五星好评",
          source: "FB-auto-5star",
          studentId: student.id,
          teacher: 50,
          office: 0,
          quantity: 1,
          quantityUnit: "次",
          teacherUnitPrice: 50,
        },
      ],
    };
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    const view = mountPay("/me/pay");
    const items = Array.from(view.container.querySelectorAll(".th5-pay-item"));
    const fiveStarItem = items.find((node) =>
      node.textContent?.includes("好评奖") && node.textContent?.includes("+50"),
    );
    expect(fiveStarItem).toBeTruthy();
    expect(fiveStarItem!.textContent).toContain(student.chineseName || student.name);
  });

  it("QA-31 & QA-36: 英文模式区分老师迟到/早退、翻译历史迟到明细与全部反馈责任枚举，且子页顶栏提供 heading 语义", () => {
    expect(localizeFeedbackVerdict("暂不追责", "en")).toBe("No penalty");
    expect(localizeFeedbackVerdict("平台责任", "en")).toBe("Platform responsibility");
    expect(localizeFeedbackVerdict("学员责任", "en")).toBe("Student fault");

    const state = structuredClone(demoRepository.read());
    const t1 = state.teachers.find((t) => t.id === "t1") ?? state.teachers[0]!;
    const sample = state.halfMonthPayroll!.find((r) => r.teacherId === t1.id)!;
    sample.snapshot = {
      ...sample.snapshot!,
      rows: [
        {
          key: "late:l-late",
          date: "2026-10-12",
          category: "扣款",
          title: "老师迟到",
          detail: "6 分钟 × ₱2/分钟",
          source: "l-late",
          teacher: -12,
          office: 0,
          quantity: 6,
          quantityUnit: "分钟",
          teacherUnitPrice: 2,
        },
        {
          key: "early:l-early",
          date: "2026-10-13",
          category: "扣款",
          title: "老师早退",
          detail: "5 分钟 × ₱2/分钟",
          source: "l-early",
          teacher: -10,
          office: 0,
          quantity: 5,
          quantityUnit: "分钟",
          teacherUnitPrice: 2,
        },
        {
          key: "action:a2",
          date: "2026-10-14",
          category: "扣款",
          title: "已确认扣款",
          detail: "迟到 8 分钟",
          source: "a2",
          teacher: -50,
          office: 0,
        },
      ],
    };
    state.language = "en";
    localStorage.setItem("crazytalk-demo-standard-v1", JSON.stringify(state));
    demoRepository.refresh();

    const view = mountPay("/me/pay");
    expect(screen.getByRole("heading", { name: "My pay" })).toBeTruthy();
    expect(screen.getByText("Teacher late")).toBeTruthy();
    expect(screen.getByText("Teacher early leave")).toBeTruthy();
    expect(screen.getByText("Late 8 min")).toBeTruthy();
    expect(view.container.textContent).not.toContain("迟到 8 分钟");

    view.unmount();
    mountPay("/me/training");
    expect(screen.getByRole("heading", { name: /Training Kit/i })).toBeTruthy();
  });
});
