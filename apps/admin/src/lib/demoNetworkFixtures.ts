import { businessMode } from "@crazytalk/shared/react";
import {
  CLASSIN_NETWORK_ABNORMAL_THRESHOLD,
  calcThreeTierPercentages,
  formatClassInDevice,
  formatClassInExitReason,
  isAbnormalExitReason,
  isNetworkDisconnectReason,
  summarizeNetworkReports,
  type ClassInClassroomExitItem,
  type ClassInNetworkReportItem,
  type ClassInNetworkSummary,
  type Lesson,
  type LessonNetworkReportsResponse,
  type ParticipantNetworkSummary,
} from "@crazytalk/shared";

export function isInteractiveDemoMode(): boolean {
  if (businessMode()) return false;
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  if (metaEnv?.VITEST) return false;
  if (typeof process !== "undefined" && process.env?.VITEST) return false;
  return true;
}

type ScenarioKind = "teacher-abnormal" | "student-abnormal" | "normal";

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  return h;
}

function scenarioForLesson(lesson: Lesson): ScenarioKind {
  if (lesson.id === "l21") return "teacher-abnormal";
  const bucket = hashId(lesson.id) % 10;
  if (bucket === 1 || bucket === 4) return "teacher-abnormal";
  if (bucket === 2 || bucket === 7) return "student-abnormal";
  return "normal";
}

function hasNetworkRecords(lesson: Lesson): boolean {
  return !(
    lesson.status === "未开始" ||
    lesson.status === "已取消" ||
    lesson.attendance === "无数据" ||
    lesson.attendance === "账号待关联"
  );
}

function buildReportsForRole(
  lesson: Lesson,
  role: "teacher" | "student",
  uid: string,
  baseEpoch: number,
  scenario: ScenarioKind,
): ClassInNetworkReportItem[] {
  const isTeacher = role === "teacher";
  const ip = isTeacher ? "120.28.233.*" : "14.153.50.*";
  const port = isTeacher ? 8000 : 10035;
  const abnormalRole =
    (isTeacher && scenario === "teacher-abnormal") ||
    (!isTeacher && scenario === "student-abnormal");
  const mildJitter = !abnormalRole && isTeacher && hashId(lesson.id) % 3 === 0;

  return [0, 1, 2, 3, 4].map((index) => {
    const reportTime = baseEpoch + (index + 1) * 300;
    const actionTime = reportTime + 1;
    let poor = 0;
    let notReach = 0;
    let bad = 0;
    let normal = 0;
    let total = isTeacher ? 600 : 591;
    let avgDelay = isTeacher ? 24 : 16;
    let avgVariance = isTeacher ? 1.15 : 0.85;
    let loss = 0;
    let udpTotalPkts = isTeacher ? 1180 : 1198;
    let cpuLow = 294;
    let cpuMedium = 5;
    let cpuHigh = 1;
    const cpuBusy = 0;
    const cpuTotal = 300;

    if (abnormalRole) {
      if (index === 0) {
        poor = 11;
        total = 600;
        avgDelay = 79;
        avgVariance = 2.126;
        loss = 6;
        cpuLow = 292;
        cpuMedium = 7;
        cpuHigh = 1;
      } else if (index === 1) {
        poor = 15;
        total = 600;
        avgDelay = 148;
        avgVariance = 18.42;
        loss = 18;
        cpuLow = 278;
        cpuMedium = 18;
        cpuHigh = 4;
      } else if (index === 2) {
        poor = 7;
        notReach = 3;
        total = 588;
        avgDelay = 212;
        avgVariance = 31.65;
        loss = 24;
        cpuLow = 280;
        cpuMedium = 14;
        cpuHigh = 6;
      } else {
        bad = 4;
        normal = 12;
        avgDelay = 34;
        avgVariance = 2.4;
      }
    } else if (mildJitter && index === 2) {
      poor = 3;
      avgDelay = 52;
      avgVariance = 3.18;
      loss = 2;
    } else if (index === 1) {
      normal = 8;
      bad = 2;
      avgDelay = isTeacher ? 29 : 19;
    }

    const good = Math.max(0, total - normal - bad - poor - notReach);
    const gatewayTotal = index === 0 ? 227 : 294;
    const gateway2Total = index === 0 ? 227 : 294;

    return {
      id: `demo-net-${lesson.id}-${role}-${index}`,
      lessonId: lesson.id,
      uid,
      role,
      actionTime,
      reportTime,
      mediaDuration: index === 4 ? 299 : 300,
      localIP: ip,
      socket: "UDP",
      mediaPort: port,
      good,
      normal,
      bad,
      poor,
      notReach,
      total,
      avgDelay,
      avgVariance,
      loss,
      udpTotalPkts,
      isPoor: poor > 0,
      isOffline: notReach > 0,
      isIssue: poor > 0 || notReach > 0,
      gatewayGood: gatewayTotal,
      gatewayNormal: 0,
      gatewayBad: 0,
      gatewayPoor: 0,
      gatewayNotReach: 0,
      gatewayTotal,
      gatewayAvgDelay: isTeacher ? 1 : 2,
      gatewayAvgVariance: 0.601,
      gatewayLoss: 0,
      gatewayAddress: "192.168.1.1",
      gateway2Good: abnormalRole && index === 2 ? gateway2Total - 4 : gateway2Total,
      gateway2Normal: 0,
      gateway2Bad: 0,
      gateway2Poor: abnormalRole && index === 2 ? 2 : 0,
      gateway2NotReach: abnormalRole && index === 2 ? 2 : 0,
      gateway2Total,
      gateway2AvgDelay: abnormalRole && index === 2 ? 42 : isTeacher ? 2 : 3,
      gateway2AvgVariance: abnormalRole && index === 2 ? 12.4 : 0.66,
      gateway2Loss: abnormalRole && index === 2 ? 3 : 0,
      gateway2Address: "100.84.71.1",
      cpuLow,
      cpuMedium,
      cpuHigh,
      cpuBusy,
      cpuTotal,
    };
  });
}

function buildExitsForScenario(
  lesson: Lesson,
  baseEpoch: number,
  scenario: ScenarioKind,
): ClassInClassroomExitItem[] {
  const makeExit = (
    suffix: string,
    role: "teacher" | "student",
    uid: string,
    offsetSec: number,
    reason: number,
  ): ClassInClassroomExitItem => ({
    id: `demo-exit-${lesson.id}-${suffix}`,
    lessonId: lesson.id,
    uid,
    role,
    clientId: 0,
    actionTime: baseEpoch + offsetSec,
    reason,
    reasonLabel: formatClassInExitReason(reason),
    isAbnormal: isAbnormalExitReason(reason),
    isDisconnect: isNetworkDisconnectReason(reason),
  });

  if (scenario === "teacher-abnormal") {
    return [
      makeExit("t-disc", "teacher", `demo-t-${lesson.teacherId}`, 720, 56),
      makeExit("t-end", "teacher", `demo-t-${lesson.teacherId}`, 1520, 1),
      makeExit("s-end", "student", `demo-s-${lesson.studentId}`, 1510, 1),
    ];
  }
  if (scenario === "student-abnormal") {
    return [
      makeExit("s-disc", "student", `demo-s-${lesson.studentId}`, 640, 6),
      makeExit("s-call", "student", `demo-s-${lesson.studentId}`, 1040, 102),
      makeExit("t-end", "teacher", `demo-t-${lesson.teacherId}`, 1520, 1),
    ];
  }
  return [
    makeExit("t-end", "teacher", `demo-t-${lesson.teacherId}`, 1515, 1),
    makeExit("s-end", "student", `demo-s-${lesson.studentId}`, 1505, 1),
  ];
}

function buildParticipant(
  role: "teacher" | "student",
  name: string,
  device: number,
  firstInTime: string | undefined,
  reports: ClassInNetworkReportItem[],
  exits: ClassInClassroomExitItem[],
): ParticipantNetworkSummary {
  const roleReports = reports.filter((r) => r.role === role);
  const roleExits = exits.filter((e) => e.role === role);
  let total = 0;
  let good = 0;
  let normal = 0;
  let bad = 0;
  let poor = 0;
  let notReach = 0;
  let poorReportCount = 0;
  let offlineReportCount = 0;
  let issueCount = 0;

  for (const r of roleReports) {
    total += r.total;
    good += r.good;
    normal += r.normal;
    bad += r.bad;
    poor += r.poor;
    notReach += r.notReach;
    if (r.isPoor) poorReportCount += 1;
    if (r.isOffline) offlineReportCount += 1;
    if (r.isIssue) issueCount += 1;
  }

  return {
    role,
    name,
    device,
    deviceLabel: formatClassInDevice(device),
    firstInTime,
    totalReports: roleReports.length,
    issueCount,
    poorReportCount,
    offlineReportCount,
    status:
      roleReports.length === 0
        ? "暂无数据"
        : issueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD
          ? "网络异常"
          : "正常",
    percentages: calcThreeTierPercentages(good, normal, bad, poor, notReach, total),
    reports: roleReports,
    abnormalExits: roleExits.filter((e) => e.isAbnormal),
    allExits: roleExits,
  };
}

function demoDevicesForLesson(lesson: Lesson, scenario: ScenarioKind): {
  teacherDevice: number;
  studentDevice: number;
} {
  const h = hashId(lesson.id);
  const teacherDevice = lesson.classInTeacherDevice ?? (h % 5 === 0 ? 11 : 9);
  const studentDevice =
    lesson.classInStudentDevice ??
    (scenario === "student-abnormal" ? 4 : h % 2 === 0 ? 2 : 9);
  return { teacherDevice, studentDevice };
}

export function getDemoLessonNetworkData(
  lesson: Lesson,
  teacherName = "授课老师",
  studentName = "上课学员",
): LessonNetworkReportsResponse | null {
  if (!hasNetworkRecords(lesson)) return null;
  const scenario = scenarioForLesson(lesson);
  const parsedStart = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
  const baseEpoch = Number.isFinite(parsedStart)
    ? Math.floor(parsedStart / 1000)
    : 1793448000;
  const { teacherDevice, studentDevice } = demoDevicesForLesson(lesson, scenario);

  const teacherReports = buildReportsForRole(
    lesson,
    "teacher",
    `demo-t-${lesson.teacherId}`,
    baseEpoch,
    scenario,
  );
  const studentReports = buildReportsForRole(
    lesson,
    "student",
    `demo-s-${lesson.studentId}`,
    baseEpoch,
    scenario,
  );
  const allReports = [...teacherReports, ...studentReports];
  const allExits = buildExitsForScenario(lesson, baseEpoch, scenario);
  const summary =
    summarizeNetworkReports(allReports, allExits, {
      teacherDevice,
      studentDevice,
    }) ?? null;

  return {
    lessonId: lesson.id,
    summary,
    participants: {
      teacher: buildParticipant(
        "teacher",
        teacherName,
        teacherDevice,
        lesson.teacherIn || undefined,
        allReports,
        allExits,
      ),
      student: buildParticipant(
        "student",
        studentName,
        studentDevice,
        lesson.studentIn || undefined,
        allReports,
        allExits,
      ),
    },
  };
}

export function resolveLessonNetworkSummary(
  lesson: Lesson,
): ClassInNetworkSummary | undefined {
  if (lesson.classInNetworkSummary) return lesson.classInNetworkSummary;
  if (!isInteractiveDemoMode()) return undefined;
  return getDemoLessonNetworkData(lesson)?.summary ?? undefined;
}

export function resolveLessonDevices(lesson: Lesson): {
  teacherDevice?: number;
  studentDevice?: number;
} {
  const teacherDevice =
    lesson.classInTeacherDevice ?? lesson.classInNetworkSummary?.teacherDevice;
  const studentDevice =
    lesson.classInStudentDevice ?? lesson.classInNetworkSummary?.studentDevice;
  if (teacherDevice !== undefined || studentDevice !== undefined) {
    return { teacherDevice, studentDevice };
  }
  if (!isInteractiveDemoMode() || !hasNetworkRecords(lesson)) {
    return {};
  }
  return demoDevicesForLesson(lesson, scenarioForLesson(lesson));
}
