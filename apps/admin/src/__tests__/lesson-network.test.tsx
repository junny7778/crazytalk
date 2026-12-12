// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import type { LessonNetworkReportsResponse } from "@crazytalk/shared";
import Lessons from "../pages/operations/Lessons";
import Feedback from "../pages/operations/Feedback";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import {
  clearDemoLessonNetworkReports,
  setDemoLessonNetworkReports,
} from "../lib/useLessonNetworkReports";
import { getDemoLessonNetworkData } from "../lib/demoNetworkFixtures";

function mountNode(path: string, element: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function buildNetworkFixture(lessonId: string): LessonNetworkReportsResponse {
  return {
    lessonId,
    summary: {
      status: "网络异常",
      totalReports: 4,
      teacherReportCount: 3,
      studentReportCount: 1,
      teacherIssueCount: 3,
      studentIssueCount: 0,
      teacherDisconnectCount: 1,
      teacherDevice: 9,
      studentDevice: 4,
      updatedAt: 1796654979,
    },
    participants: {
      teacher: {
        role: "teacher",
        name: "T. Alice",
        device: 9,
        deviceLabel: "PC-x64",
        firstInTime: "16:59",
        totalReports: 3,
        issueCount: 3,
        poorReportCount: 3,
        offlineReportCount: 1,
        status: "网络异常",
        percentages: { goodPct: 96.5, poorPct: 2.5, offlinePct: 1 },
        abnormalExits: [
          {
            id: "ex-1",
            lessonId,
            uid: "t-uid",
            role: "teacher",
            clientId: 0,
            actionTime: 1796654200,
            reason: 56,
            reasonLabel: "服务端与客户端网络连接中断",
            isAbnormal: true,
            isDisconnect: true,
          },
        ],
        allExits: [],
        reports: [
          {
            id: "net-t-1",
            lessonId,
            uid: "t-uid",
            role: "teacher",
            actionTime: 1796654051,
            reportTime: 1796654050,
            mediaDuration: 300,
            localIP: "120.28.233.*",
            socket: "UDP",
            mediaPort: 8000,
            good: 589,
            normal: 0,
            bad: 0,
            poor: 11,
            notReach: 0,
            total: 600,
            avgDelay: 79,
            avgVariance: 2.126,
            loss: 0,
            udpTotalPkts: 1000,
            isPoor: true,
            isOffline: false,
            isIssue: true,
            gatewayGood: 227,
            gatewayNormal: 0,
            gatewayBad: 0,
            gatewayPoor: 0,
            gatewayNotReach: 0,
            gatewayTotal: 227,
            gatewayAvgDelay: 1,
            gatewayAvgVariance: 0.601,
            gatewayLoss: 0,
            gatewayAddress: "192.168.1.1",
            gateway2Good: 227,
            gateway2Normal: 0,
            gateway2Bad: 0,
            gateway2Poor: 0,
            gateway2NotReach: 0,
            gateway2Total: 227,
            gateway2AvgDelay: 2,
            gateway2AvgVariance: 0.66,
            gateway2Loss: 0,
            gateway2Address: "100.84.71.1",
            cpuLow: 292,
            cpuMedium: 7,
            cpuHigh: 1,
            cpuBusy: 0,
            cpuTotal: 300,
          },
        ],
      },
      student: {
        role: "student",
        name: "学生甲",
        device: 4,
        deviceLabel: "Android手机",
        firstInTime: "16:58",
        totalReports: 1,
        issueCount: 0,
        poorReportCount: 0,
        offlineReportCount: 0,
        status: "正常",
        percentages: { goodPct: 100, poorPct: 0, offlinePct: 0 },
        abnormalExits: [],
        allExits: [],
        reports: [
          {
            id: "net-s-1",
            lessonId,
            uid: "s-uid",
            role: "student",
            actionTime: 1796654051,
            reportTime: 1796654050,
            mediaDuration: 300,
            localIP: "14.153.50.*",
            socket: "UDP",
            mediaPort: 10035,
            good: 591,
            normal: 0,
            bad: 0,
            poor: 0,
            notReach: 0,
            total: 591,
            avgDelay: 12,
            avgVariance: 0.5,
            loss: 0,
            udpTotalPkts: 1198,
            isPoor: false,
            isOffline: false,
            isIssue: false,
            gatewayGood: 294,
            gatewayNormal: 0,
            gatewayBad: 0,
            gatewayPoor: 0,
            gatewayNotReach: 0,
            gatewayTotal: 294,
            gatewayAvgDelay: 2,
            gatewayAvgVariance: 0.6,
            gatewayLoss: 0,
            gatewayAddress: "192.168.1.1",
            gateway2Good: 294,
            gateway2Normal: 0,
            gateway2Bad: 0,
            gateway2Poor: 0,
            gateway2NotReach: 0,
            gateway2Total: 294,
            gateway2AvgDelay: 3,
            gateway2AvgVariance: 0.6,
            gateway2Loss: 0,
            gateway2Address: "100.84.71.1",
            cpuLow: 298,
            cpuMedium: 0,
            cpuHigh: 0,
            cpuBusy: 0,
            cpuTotal: 298,
          },
        ],
      },
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
  clearDemoLessonNetworkReports();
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
  clearDemoLessonNetworkReports();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("课堂网络情况展示与三处课程详情统一改造", () => {
  it("上课记录页展示网络情况列与筛选，点击网络异常直达网络情况 Tab 且详情去重高密度展示", async () => {
    const state = demoRepository.read();
    const lAbnormal = {
      ...state.lessons[0],
      id: "net-lesson-abnormal",
      date: "2026-10-30",
      time: "17:00",
      duration: 25,
      status: "已完成" as const,
      attendance: "正常" as const,
      teacherIn: "16:59",
      teacherOut: "17:25",
      studentIn: "16:58",
      studentOut: "17:25",
      classInTeacherDevice: 9,
      classInStudentDevice: 4,
      classInNetworkSummary: buildNetworkFixture("net-lesson-abnormal").summary!,
    };
    const lNormal = {
      ...state.lessons[0],
      id: "net-lesson-normal",
      date: "2026-10-30",
      time: "18:00",
      duration: 25,
      status: "已完成" as const,
      attendance: "正常" as const,
      classInNetworkSummary: {
        status: "正常" as const,
        totalReports: 2,
        teacherReportCount: 1,
        studentReportCount: 1,
        teacherIssueCount: 0,
        studentIssueCount: 0,
        updatedAt: 1796654051,
      },
    };
    state.lessons = [lAbnormal, lNormal];
    setDemoLessonNetworkReports("net-lesson-abnormal", buildNetworkFixture("net-lesson-abnormal"));

    mountNode(`/lessons?student=${lAbnormal.studentId}&from=2026-10-30&to=2026-10-30`, <Lessons />);

    const rowAbnormal = within(await screen.findByRole("row", { name: "课程 net-lesson-abnormal" }));
    expect(rowAbnormal.getByRole("button", { name: "查看 net-lesson-abnormal 网络详情" }).textContent).toBe("网络异常");
    const rowNormal = within(screen.getByRole("row", { name: "课程 net-lesson-normal" }));
    expect(rowNormal.getByRole("button", { name: "查看 net-lesson-normal 网络详情" }).textContent).toBe("正常");

    // 按网络情况筛选
    fireEvent.click(screen.getByRole("combobox", { name: "网络情况" }));
    fireEvent.click(screen.getByRole("option", { name: "网络异常" }));
    expect(screen.queryByRole("row", { name: "课程 net-lesson-normal" })).toBeNull();
    expect(screen.getByRole("row", { name: "课程 net-lesson-abnormal" })).toBeTruthy();

    // 点击网络异常徽章直达网络情况 Tab
    fireEvent.click(screen.getByRole("button", { name: "查看 net-lesson-abnormal 网络详情" }));
    const dialog = within(await screen.findByRole("dialog", { name: "课程详情" }));

    // 顶部仅展示纯 网络异常 徽章，不展示 课时结果 与 网络: 异常 (师3 / 生0)
    const summaryEl = dialog.getByRole("heading", { name: "课程信息" }).closest(".ld-summary-card")! as HTMLElement;
    expect(within(summaryEl).getByText("网络异常")).toBeTruthy();
    expect(within(summaryEl).queryByText("课时结果")).toBeNull();
    expect(within(summaryEl).queryByText(/师3/)).toBeNull();

    // 默认打开网络情况 Tab（定位到异常角色：授课老师）
    expect(dialog.getByText(/整节汇总/)).toBeTruthy();
    expect(dialog.getByText("良好 96.5%")).toBeTruthy();
    expect(dialog.getByText("糟糕 2.5%")).toBeTruthy();
    expect(dialog.getByText("掉线 1%")).toBeTruthy();
    expect(dialog.getByText("课中异常退出 / 断线记录")).toBeTruthy();
    expect(dialog.getByText(/服务端与客户端网络连接中断 \(56\)/)).toBeTruthy();
    expect(dialog.getByText(/端口 8000 · UDP · IP 120\.28\.233\.\*/)).toBeTruthy();
    expect(dialog.getByText(/延时 79ms · 方差 2\.126/)).toBeTruthy();
    expect(dialog.getByText(/接入网关 \(3分47秒\)/)).toBeTruthy();
    expect(dialog.getByText(/用户网关 \(3分47秒\)/)).toBeTruthy();

    // 切换到出勤与记录 Tab：不含网络状态和退出记录
    fireEvent.click(dialog.getByRole("tab", { name: "出勤与记录" }));
    const teacherCard = within(dialog.getByRole("region", { name: "老师出勤" }));
    expect(teacherCard.getByText("16:59 – 17:25")).toBeTruthy();
    expect(teacherCard.getByText("PC-x64")).toBeTruthy();
    expect(teacherCard.queryByText(/网络/)).toBeNull();
    expect(teacherCard.queryByText(/退出/)).toBeNull();
  });

  it("学员详情与反馈管理关联课程详情均统一渲染网络情况 Tab", async () => {
    const state = demoRepository.read();
    const lesson = {
      ...state.lessons[0],
      id: "unified-net-lesson",
      status: "已完成" as const,
      classInTeacherDevice: 9,
      classInNetworkSummary: buildNetworkFixture("unified-net-lesson").summary!,
    };
    state.lessons = [lesson, ...state.lessons.slice(1)];
    setDemoLessonNetworkReports("unified-net-lesson", buildNetworkFixture("unified-net-lesson"));

    const drawerView = mountNode(
      `/students/${lesson.studentId}`,
      <StudentLessonDrawer lessonId="unified-net-lesson" onClose={() => {}} />,
    );
    const scDialog = within(await screen.findByRole("dialog", { name: "课程详情" }));
    expect(scDialog.getByText("网络异常")).toBeTruthy();
    fireEvent.click(scDialog.getByRole("tab", { name: "网络情况" }));
    expect(scDialog.getByText("端口 8000 · UDP · IP 120.28.233.*")).toBeTruthy();
    drawerView.unmount();

    const fb = state.feedback[0];
    fb.studentId = lesson.studentId;
    fb.teacherId = lesson.teacherId;
    fb.lessonId = lesson.id;
    mountNode(
      `/feedback/${fb.id}`,
      <Routes>
        <Route path="/feedback/:id" element={<Feedback />} />
      </Routes>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "查看课程" }));
    const fbDialog = within(await screen.findByRole("dialog", { name: "关联课程详情" }));
    expect(fbDialog.getByText("网络异常")).toBeTruthy();
    fireEvent.click(fbDialog.getByRole("tab", { name: "网络情况" }));
    expect(fbDialog.getByText("端口 8000 · UDP · IP 120.28.233.*")).toBeTruthy();
  });

  it("Demo 模拟数据生成器对 l21 输出老师网络异常与 67371111 断线记录，对未开始/已取消返回 null", () => {
    const state = demoRepository.read();
    const base = { ...state.lessons[0], id: "l21", status: "已完成" as const, attendance: "正常" as const };
    const demo = getDemoLessonNetworkData(base, "T. Micha", "姜一凡");
    expect(demo).not.toBeNull();
    expect(demo?.summary?.status).toBe("网络异常");
    expect(demo?.summary?.teacherIssueCount).toBe(3);
    expect(demo?.participants.teacher.reports).toHaveLength(5);
    expect(demo?.participants.teacher.abnormalExits[0]?.reason).toBe(56);
    expect(demo?.participants.student.reports).toHaveLength(5);

    expect(getDemoLessonNetworkData({ ...base, status: "未开始" })).toBeNull();
    expect(getDemoLessonNetworkData({ ...base, status: "已取消" })).toBeNull();
  });
});
