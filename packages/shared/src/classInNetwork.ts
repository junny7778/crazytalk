import { z } from "zod";

export const CLASSIN_NETWORK_ABNORMAL_THRESHOLD = 3;

export const CLASSIN_DEVICE_LABELS: Record<number, string> = {
  0: "PC",
  1: "iPhone",
  2: "iPad",
  3: "Web客户端",
  4: "Android手机",
  5: "Android平板",
  6: "Android电视",
  7: "PC-TV",
  8: "Android-ChromeBook",
  9: "PC-x64",
  10: "PC-TV-x64",
  11: "PC-ARM",
  12: "Harmony-Pad",
  13: "Harmony-Phone",
  14: "Web页面",
};

export function formatClassInDevice(code?: number | null): string {
  if (code === undefined || code === null || !Number.isFinite(code)) {
    return "暂无记录";
  }
  return CLASSIN_DEVICE_LABELS[code] ?? `设备(${code})`;
}

export const CLASSIN_EXIT_REASON_LABELS: Record<number, string> = {
  0: "未知异常",
  1: "正常退出",
  2: "教室关闭",
  3: "异常退出",
  4: "被踢出教室",
  5: "服务关闭",
  6: "断线",
  7: "取消排课",
  8: "用户角色变更",
  54: "客户端本机重复登录",
  56: "服务端与客户端网络连接中断",
  60: "被新登录的客户端挤下线",
  101: "按返回键退出",
  102: "来电话退出",
  111: "App进入后台",
};

export function formatClassInExitReason(reason: number): string {
  return CLASSIN_EXIT_REASON_LABELS[reason] ?? `退出原因(${reason})`;
}

export function isAbnormalExitReason(reason: number): boolean {
  return ![1, 2, 7, 8].includes(reason);
}

export function isNetworkDisconnectReason(reason: number): boolean {
  return reason === 6 || reason === 56;
}

export function toFiniteNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function toFiniteInt(value: unknown): number {
  return Math.max(0, Math.round(toFiniteNumber(value)));
}

export const classInNetworkSummarySchema = z.object({
  status: z.enum(["正常", "网络异常"]),
  totalReports: z.number().int().nonnegative(),
  teacherReportCount: z.number().int().nonnegative(),
  studentReportCount: z.number().int().nonnegative(),
  teacherIssueCount: z.number().int().nonnegative(),
  studentIssueCount: z.number().int().nonnegative(),
  teacherDisconnectCount: z.number().int().nonnegative().optional(),
  studentDisconnectCount: z.number().int().nonnegative().optional(),
  teacherDevice: z.number().int().optional(),
  studentDevice: z.number().int().optional(),
  updatedAt: z.number(),
});

export type ClassInNetworkSummary = z.infer<typeof classInNetworkSummarySchema>;

export interface ParsedClassInNetReport {
  actionTime: number;
  reportTime: number;
  mediaDuration: number;
  localIP: string;
  socket: "UDP" | "TCP";
  mediaPort: number;
  good: number;
  normal: number;
  bad: number;
  poor: number;
  notReach: number;
  total: number;
  avgDelay: number;
  avgVariance: number;
  loss: number;
  udpTotalPkts: number;
  isPoor: boolean;
  isOffline: boolean;
  isIssue: boolean;
  gatewayGood: number;
  gatewayNormal: number;
  gatewayBad: number;
  gatewayPoor: number;
  gatewayNotReach: number;
  gatewayTotal: number;
  gatewayAvgDelay: number;
  gatewayAvgVariance: number;
  gatewayLoss: number;
  gatewayAddress: string;
  gateway2Good: number;
  gateway2Normal: number;
  gateway2Bad: number;
  gateway2Poor: number;
  gateway2NotReach: number;
  gateway2Total: number;
  gateway2AvgDelay: number;
  gateway2AvgVariance: number;
  gateway2Loss: number;
  gateway2Address: string;
  cpuLow: number;
  cpuMedium: number;
  cpuHigh: number;
  cpuBusy: number;
  cpuTotal: number;
}

export interface ClassInNetworkReportItem extends ParsedClassInNetReport {
  id: string;
  lessonId: string;
  uid: string;
  role: "teacher" | "student";
}

export interface ClassInClassroomExitItem {
  id: string;
  lessonId: string;
  uid: string;
  role: "teacher" | "student";
  clientId: number;
  actionTime: number;
  reason: number;
  reasonLabel: string;
  isAbnormal: boolean;
  isDisconnect: boolean;
}

export interface ThreeTierPercentages {
  goodPct: number;
  poorPct: number;
  offlinePct: number;
}

export interface CpuPercentages {
  lowPct: number;
  mediumPct: number;
  highPct: number;
  busyPct: number;
}

export interface ParticipantNetworkSummary {
  role: "teacher" | "student";
  name: string;
  device?: number;
  deviceLabel: string;
  firstInTime?: string;
  totalReports: number;
  issueCount: number;
  poorReportCount: number;
  offlineReportCount: number;
  status: "正常" | "网络异常" | "暂无数据";
  percentages: ThreeTierPercentages;
  reports: ClassInNetworkReportItem[];
  abnormalExits: ClassInClassroomExitItem[];
  allExits: ClassInClassroomExitItem[];
}

export interface LessonNetworkReportsResponse {
  lessonId: string;
  summary: ClassInNetworkSummary | null;
  participants: {
    teacher: ParticipantNetworkSummary;
    student: ParticipantNetworkSummary;
  };
}

export function parseClassInNetPayload(
  data: Record<string, unknown>,
  actionTime = 0,
): ParsedClassInNetReport {
  const udpGood = toFiniteInt(data.good);
  const udpNormal = toFiniteInt(data.normal);
  const udpBad = toFiniteInt(data.bad);
  const udpPoor = toFiniteInt(data.poor);
  const udpNotReach = toFiniteInt(data.notReach);
  const udpTotalRaw = toFiniteInt(data.total);
  const udpTotal = udpTotalRaw || udpGood + udpNormal + udpBad + udpPoor + udpNotReach;

  const tcpGood = toFiniteInt(data.tcpGood);
  const tcpNormal = toFiniteInt(data.tcpNormal);
  const tcpBad = toFiniteInt(data.tcpBad);
  const tcpPoor = toFiniteInt(data.tcpPoor);
  const tcpNotReach = toFiniteInt(data.tcpNotReach);
  const tcpTotalRaw = toFiniteInt(data.tcpTotal);
  const tcpTotal = tcpTotalRaw || tcpGood + tcpNormal + tcpBad + tcpPoor + tcpNotReach;

  const rawSocket = typeof data.socket === "string" ? data.socket.trim().toUpperCase() : "";
  const useTcp = rawSocket === "TCP" || (rawSocket !== "UDP" && udpTotal === 0 && tcpTotal > 0);
  const socket: "UDP" | "TCP" = useTcp ? "TCP" : "UDP";

  const good = useTcp ? tcpGood : udpGood;
  const normal = useTcp ? tcpNormal : udpNormal;
  const bad = useTcp ? tcpBad : udpBad;
  const poor = useTcp ? tcpPoor : udpPoor;
  const notReach = useTcp ? tcpNotReach : udpNotReach;
  const total = useTcp ? tcpTotal : udpTotal;

  const avgDelay = useTcp ? toFiniteNumber(data.tcpAvgDelay) : toFiniteNumber(data.avgDelay);
  const avgVariance = useTcp
    ? toFiniteNumber(data.tcpAvgVariance)
    : toFiniteNumber(data.avgVariance);
  const loss = useTcp ? 0 : toFiniteInt(data.loss);
  const udpTotalPkts = useTcp ? 0 : toFiniteInt(data.udpTotalPkts);

  const reportTimeRaw = toFiniteInt(data.reportTime);
  const reportTime = reportTimeRaw || actionTime;
  const mediaDuration = toFiniteInt(data.mediaDuration);

  const gatewayGood = toFiniteInt(data.gatewayGood);
  const gatewayNormal = toFiniteInt(data.gatewayNormal);
  const gatewayBad = toFiniteInt(data.gatewayBad);
  const gatewayPoor = toFiniteInt(data.gatewayPoor);
  const gatewayNotReach = toFiniteInt(data.gatewayNotReach);
  const gatewayTotal =
    toFiniteInt(data.gatewayTotal) ||
    gatewayGood + gatewayNormal + gatewayBad + gatewayPoor + gatewayNotReach;

  const gateway2Good = toFiniteInt(data.gateway2Good);
  const gateway2Normal = toFiniteInt(data.gateway2Normal);
  const gateway2Bad = toFiniteInt(data.gateway2Bad);
  const gateway2Poor = toFiniteInt(data.gateway2Poor);
  const gateway2NotReach = toFiniteInt(data.gateway2NotReach);
  const gateway2Total =
    toFiniteInt(data.gateway2Total) ||
    gateway2Good + gateway2Normal + gateway2Bad + gateway2Poor + gateway2NotReach;

  const cpuLow = toFiniteInt(data.cpuLow);
  const cpuMedium = toFiniteInt(data.cpuMedium);
  const cpuHigh = toFiniteInt(data.cpuHigh);
  const cpuBusy = toFiniteInt(data.cpuBusy);
  const cpuTotal = toFiniteInt(data.cpuTotal) || cpuLow + cpuMedium + cpuHigh + cpuBusy;

  const isPoor = poor > 0;
  const isOffline = notReach > 0;

  return {
    actionTime,
    reportTime,
    mediaDuration,
    localIP: typeof data.localIP === "string" ? data.localIP : "",
    socket,
    mediaPort: toFiniteInt(data.mediaPort),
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
    isPoor,
    isOffline,
    isIssue: isPoor || isOffline,
    gatewayGood,
    gatewayNormal,
    gatewayBad,
    gatewayPoor,
    gatewayNotReach,
    gatewayTotal,
    gatewayAvgDelay: toFiniteNumber(data.gatewayAvgDelay),
    gatewayAvgVariance: toFiniteNumber(data.gatewayAvgVariance),
    gatewayLoss: toFiniteInt(data.gatewayLoss),
    gatewayAddress: typeof data.gatewayAddress === "string" ? data.gatewayAddress : "",
    gateway2Good,
    gateway2Normal,
    gateway2Bad,
    gateway2Poor,
    gateway2NotReach,
    gateway2Total,
    gateway2AvgDelay: toFiniteNumber(data.gateway2AvgDelay),
    gateway2AvgVariance: toFiniteNumber(data.gateway2AvgVariance),
    gateway2Loss: toFiniteInt(data.gateway2Loss),
    gateway2Address: typeof data.gateway2Address === "string" ? data.gateway2Address : "",
    cpuLow,
    cpuMedium,
    cpuHigh,
    cpuBusy,
    cpuTotal,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function calcThreeTierPercentages(
  _good: number,
  _normal: number,
  _bad: number,
  poor: number,
  notReach: number,
  total: number,
): ThreeTierPercentages {
  if (total <= 0) {
    return { goodPct: 0, poorPct: 0, offlinePct: 0 };
  }
  const poorPct = round1((Math.max(0, poor) / total) * 100);
  const offlinePct = round1((Math.max(0, notReach) / total) * 100);
  const goodPct = round1(Math.max(0, 100 - poorPct - offlinePct));
  return { goodPct, poorPct, offlinePct };
}

export function calcCpuPercentages(
  low: number,
  medium: number,
  high: number,
  busy: number,
  total: number,
): CpuPercentages {
  if (total <= 0) {
    return { lowPct: 0, mediumPct: 0, highPct: 0, busyPct: 0 };
  }
  const mediumPct = round1((Math.max(0, medium) / total) * 100);
  const highPct = round1((Math.max(0, high) / total) * 100);
  const busyPct = round1((Math.max(0, busy) / total) * 100);
  const lowPct = round1(Math.max(0, 100 - mediumPct - highPct - busyPct));
  return { lowPct, mediumPct, highPct, busyPct };
}

export function formatPercentLabel(pct: number): string {
  const rounded = round1(pct);
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export function formatDurationSeconds(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds));
  if (sec === 0) return "0秒";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins === 0) return `${rem}秒`;
  if (rem === 0) return `${mins}分`;
  return `${mins}分${rem}秒`;
}

export function summarizeNetworkReports(
  reports: Array<{ role: string; isIssue: boolean; actionTime: number; reportTime: number }>,
  exits: Array<{ role: string; reason: number }> = [],
  devices: { teacherDevice?: number; studentDevice?: number } = {},
): ClassInNetworkSummary | undefined {
  if (!reports.length) return undefined;
  let teacherReportCount = 0;
  let studentReportCount = 0;
  let teacherIssueCount = 0;
  let studentIssueCount = 0;
  let updatedAt = 0;

  for (const r of reports) {
    const ts = Math.max(r.actionTime || 0, r.reportTime || 0);
    if (ts > updatedAt) updatedAt = ts;
    if (r.role === "teacher") {
      teacherReportCount += 1;
      if (r.isIssue) teacherIssueCount += 1;
    } else if (r.role === "student") {
      studentReportCount += 1;
      if (r.isIssue) studentIssueCount += 1;
    }
  }

  let teacherDisconnectCount = 0;
  let studentDisconnectCount = 0;
  for (const exit of exits) {
    if (!isNetworkDisconnectReason(exit.reason)) continue;
    if (exit.role === "teacher") teacherDisconnectCount += 1;
    else if (exit.role === "student") studentDisconnectCount += 1;
  }

  const status: ClassInNetworkSummary["status"] =
    teacherIssueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD ||
    studentIssueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD
      ? "网络异常"
      : "正常";

  return {
    status,
    totalReports: reports.length,
    teacherReportCount,
    studentReportCount,
    teacherIssueCount,
    studentIssueCount,
    ...(teacherDisconnectCount > 0 ? { teacherDisconnectCount } : {}),
    ...(studentDisconnectCount > 0 ? { studentDisconnectCount } : {}),
    ...(devices.teacherDevice !== undefined ? { teacherDevice: devices.teacherDevice } : {}),
    ...(devices.studentDevice !== undefined ? { studentDevice: devices.studentDevice } : {}),
    updatedAt,
  };
}

export function lessonNetworkDisplayStatus(lesson: {
  status: string;
  classInNetworkSummary?: ClassInNetworkSummary;
}): "网络异常" | "正常" | "暂无数据" {
  if (lesson.classInNetworkSummary) {
    return lesson.classInNetworkSummary.status;
  }
  if (lesson.status === "未开始" || lesson.status === "已取消") {
    return "暂无数据";
  }
  return "暂无数据";
}
