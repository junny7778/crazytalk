import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { createSeed } from "../../../packages/shared/src/seed";
import type { DemoState } from "../../../packages/shared/src/model";
import { BusinessController } from "./controllers";

const mocks = vi.hoisted(() => ({
  requireIdentity: vi.fn(),
  readAuthoritativeSnapshot: vi.fn(),
  findReports: vi.fn(),
  findExits: vi.fn(),
}));

vi.mock("./auth", () => ({
  LEGACY_SESSION_COOKIE: "ct_session",
  optionalIdentity: vi.fn(),
  requireIdentity: mocks.requireIdentity,
  assertOrigin: vi.fn(),
  passwordHash: vi.fn(),
  passwordMatches: vi.fn(),
  sessionCookieName: vi.fn((portal: "admin" | "teacher") =>
    portal === "teacher" ? "ct_teacher_session" : "ct_admin_session",
  ),
  tokenHash: vi.fn(),
  sessionToken: vi.fn(),
  sessionTokenWithCookie: vi.fn(),
}));

vi.mock("./store", () => ({
  database: {
    classInNetworkReport: {
      findMany: mocks.findReports,
    },
    classInClassroomExit: {
      findMany: mocks.findExits,
    },
  },
  getSnapshotEventsByStudent: vi.fn(() => []),
  readAuthoritativeSnapshot: mocks.readAuthoritativeSnapshot,
  readState: vi.fn(),
  readStateReadOnly: vi.fn(),
  writeState: vi.fn(),
  lockBusiness: vi.fn(),
  runBusinessTransaction: vi.fn(),
}));

describe("GET /lessons/:id/network-reports", () => {
  let state: DemoState;
  const controller = new BusinessController();

  beforeEach(() => {
    vi.clearAllMocks();
    state = createSeed();
    const lesson = state.lessons[0];
    lesson.classInTeacherDevice = 9;
    lesson.classInStudentDevice = 4;
    lesson.teacherIn = "16:59";
    lesson.studentIn = "16:58";
    mocks.readAuthoritativeSnapshot.mockResolvedValue({ state });
  });

  it("返回老师与学员分组网络明细、三档百分比及异常退出记录（过滤正常退出）", async () => {
    const lesson = state.lessons[0];
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
    });
    mocks.findReports.mockResolvedValue([
      {
        id: "r1",
        lessonId: lesson.id,
        uid: "t-uid",
        role: "teacher",
        actionTime: 1796654051,
        reportTime: 1796654050,
        mediaDuration: 300,
        localIP: "120.28.233.*",
        socket: "UDP",
        mediaPort: 8000,
        good: 580,
        normal: 10,
        bad: 0,
        poor: 10,
        notReach: 0,
        total: 600,
        avgDelay: 79,
        avgVariance: 2.126,
        loss: 0,
        udpTotalPkts: 1000,
        isPoor: true,
        isOffline: false,
        isIssue: true,
        gatewayGood: 294,
        gatewayNormal: 0,
        gatewayBad: 0,
        gatewayPoor: 0,
        gatewayNotReach: 0,
        gatewayTotal: 294,
        gatewayAvgDelay: 1,
        gatewayAvgVariance: 0.601,
        gatewayLoss: 0,
        gatewayAddress: "192.168.1.1",
        gateway2Good: 294,
        gateway2Normal: 0,
        gateway2Bad: 0,
        gateway2Poor: 0,
        gateway2NotReach: 0,
        gateway2Total: 294,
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
    ]);
    mocks.findExits.mockResolvedValue([
      {
        id: "ex-1",
        lessonId: lesson.id,
        uid: "t-uid",
        role: "teacher",
        clientId: 0,
        actionTime: 1796654100,
        reason: 56,
      },
      {
        id: "ex-2",
        lessonId: lesson.id,
        uid: "t-uid",
        role: "teacher",
        clientId: 0,
        actionTime: 1796655600,
        reason: 1,
      },
    ]);

    const res = await controller.lessonNetworkReports({} as never, lesson.id);
    expect(res.lessonId).toBe(lesson.id);
    expect(res.summary?.teacherIssueCount).toBe(1);
    expect(res.summary?.teacherDisconnectCount).toBe(1);
    expect(res.summary?.status).toBe("正常");
    expect(res.participants.teacher.deviceLabel).toBe("PC-x64");
    expect(res.participants.student.deviceLabel).toBe("Android手机");
    expect(res.participants.teacher.percentages).toEqual({
      goodPct: 98.3,
      poorPct: 1.7,
      offlinePct: 0,
    });
    expect(res.participants.teacher.allExits).toHaveLength(2);
    expect(res.participants.teacher.abnormalExits).toHaveLength(1);
    expect(res.participants.teacher.abnormalExits[0].reason).toBe(56);
    expect(res.participants.teacher.abnormalExits[0].isDisconnect).toBe(true);
  });

  it("不存在的课节返回 404，老师或管理端越权返回 403", async () => {
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: admin.id,
      roleId: admin.roleId,
    });
    await expect(
      controller.lessonNetworkReports({} as never, "missing-lesson"),
    ).rejects.toThrow(NotFoundException);

    const lesson = state.lessons[0];
    const otherTeacher = state.teachers.find((t) => t.id !== lesson.teacherId)!;
    mocks.requireIdentity.mockResolvedValue({
      accountId: "acc-t-other",
      roleId: "teacher",
      teacherId: otherTeacher.id,
    });
    await expect(
      controller.lessonNetworkReports({} as never, lesson.id),
    ).rejects.toThrow(ForbiddenException);
  });
});
