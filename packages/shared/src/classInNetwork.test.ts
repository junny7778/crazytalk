import { describe, expect, it } from "vitest";
import {
  CLASSIN_NETWORK_ABNORMAL_THRESHOLD,
  calcCpuPercentages,
  calcThreeTierPercentages,
  formatClassInDevice,
  formatClassInExitReason,
  formatDurationSeconds,
  formatPercentLabel,
  isAbnormalExitReason,
  isNetworkDisconnectReason,
  lessonNetworkDisplayStatus,
  parseClassInNetPayload,
  summarizeNetworkReports,
} from "./classInNetwork";

describe("ClassIn network helpers", () => {
  it("按 poor=糟糕、notReach=掉线、其余=良好 计算三档百分比且和为 100%", () => {
    const pct = calcThreeTierPercentages(560, 19, 0, 10, 3, 592);
    expect(pct.poorPct).toBe(1.7);
    expect(pct.offlinePct).toBe(0.5);
    expect(pct.goodPct).toBe(97.8);
    expect(pct.goodPct + pct.poorPct + pct.offlinePct).toBeCloseTo(100, 1);

    const zero = calcThreeTierPercentages(0, 0, 0, 0, 0, 0);
    expect(zero).toEqual({ goodPct: 0, poorPct: 0, offlinePct: 0 });
  });

  it("计算 CPU 占比且整数百分比简写", () => {
    const cpu = calcCpuPercentages(291, 7, 1, 0, 299);
    expect(cpu.mediumPct).toBe(2.3);
    expect(cpu.highPct).toBe(0.3);
    expect(cpu.busyPct).toBe(0);
    expect(cpu.lowPct).toBe(97.4);
    expect(formatPercentLabel(100)).toBe("100%");
    expect(formatPercentLabel(98.2)).toBe("98.2%");
    expect(formatDurationSeconds(300)).toBe("5分");
    expect(formatDurationSeconds(227)).toBe("3分47秒");
    expect(formatDurationSeconds(45)).toBe("45秒");
  });

  it("兼容字符串与数字指标并正确切换 UDP/TCP", () => {
    const udpReport = parseClassInNetPayload({
      socket: "UDP",
      localIP: "120.28.233.*",
      mediaPort: 8000,
      reportTime: "1720082915",
      mediaDuration: 300,
      good: 580,
      normal: 10,
      bad: 2,
      poor: 0,
      notReach: 0,
      total: 592,
      avgDelay: "79.5",
      avgVariance: "2.126",
      loss: 0,
      udpTotalPkts: 1000,
    });
    expect(udpReport.socket).toBe("UDP");
    expect(udpReport.avgDelay).toBe(79.5);
    expect(udpReport.avgVariance).toBe(2.126);
    expect(udpReport.reportTime).toBe(1720082915);
    expect(udpReport.isIssue).toBe(false);

    const tcpReport = parseClassInNetPayload({
      socket: "TCP",
      tcpGood: 50,
      tcpNormal: 0,
      tcpBad: 0,
      tcpPoor: 2,
      tcpNotReach: 1,
      tcpTotal: 53,
      tcpAvgDelay: "120.4",
      tcpAvgVariance: "15.2",
    }, 1720083215);
    expect(tcpReport.socket).toBe("TCP");
    expect(tcpReport.poor).toBe(2);
    expect(tcpReport.notReach).toBe(1);
    expect(tcpReport.avgDelay).toBe(120.4);
    expect(tcpReport.isPoor).toBe(true);
    expect(tcpReport.isOffline).toBe(true);
    expect(tcpReport.isIssue).toBe(true);
  });

  it("老师与学员分开计数，任一方 >= 3 次糟糕/掉线上报即标记网络异常", () => {
    expect(CLASSIN_NETWORK_ABNORMAL_THRESHOLD).toBe(3);
    const twoEach = summarizeNetworkReports([
      { role: "teacher", isIssue: true, actionTime: 100, reportTime: 100 },
      { role: "teacher", isIssue: true, actionTime: 400, reportTime: 400 },
      { role: "student", isIssue: true, actionTime: 100, reportTime: 100 },
      { role: "student", isIssue: true, actionTime: 400, reportTime: 400 },
    ]);
    expect(twoEach?.status).toBe("正常");

    const threeStudent = summarizeNetworkReports(
      [
        { role: "teacher", isIssue: false, actionTime: 100, reportTime: 100 },
        { role: "student", isIssue: true, actionTime: 100, reportTime: 100 },
        { role: "student", isIssue: true, actionTime: 400, reportTime: 400 },
        { role: "student", isIssue: true, actionTime: 700, reportTime: 700 },
      ],
      [{ role: "student", reason: 56 }, { role: "teacher", reason: 1 }],
      { teacherDevice: 9, studentDevice: 4 },
    );
    expect(threeStudent?.status).toBe("网络异常");
    expect(threeStudent?.studentIssueCount).toBe(3);
    expect(threeStudent?.studentDisconnectCount).toBe(1);
    expect(threeStudent?.teacherDisconnectCount).toBeUndefined();
    expect(
      lessonNetworkDisplayStatus({ status: "待确认", classInNetworkSummary: threeStudent }),
    ).toBe("网络异常");
    expect(lessonNetworkDisplayStatus({ status: "未开始" })).toBe("暂无数据");
  });

  it("映射设备类型与 67371111 退出原因码", () => {
    expect(formatClassInDevice(9)).toBe("PC-x64");
    expect(formatClassInDevice(4)).toBe("Android手机");
    expect(formatClassInDevice(undefined)).toBe("暂无记录");
    expect(formatClassInExitReason(56)).toBe("服务端与客户端网络连接中断");
    expect(isAbnormalExitReason(1)).toBe(false);
    expect(isAbnormalExitReason(2)).toBe(false);
    expect(isAbnormalExitReason(56)).toBe(true);
    expect(isAbnormalExitReason(102)).toBe(true);
    expect(isNetworkDisconnectReason(6)).toBe(true);
    expect(isNetworkDisconnectReason(56)).toBe(true);
    expect(isNetworkDisconnectReason(3)).toBe(false);
  });
});
