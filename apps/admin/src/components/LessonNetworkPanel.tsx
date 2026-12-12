import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Wifi } from "lucide-react";
import {
  calcCpuPercentages,
  calcThreeTierPercentages,
  formatDurationSeconds,
  formatPercentLabel,
  type ClassInNetworkReportItem,
  type Lesson,
  type ParticipantNetworkSummary,
} from "@crazytalk/shared";
import { Badge } from "@crazytalk/ui";
import { useLessonNetworkReports } from "../lib/useLessonNetworkReports";
import "./lesson-detail.css";

function formatReportClock(epochSec: number, withDate = true): string {
  if (!epochSec) return "—";
  const date = new Date(epochSec * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  if (!withDate) return `${hour}:${get("minute")}:${get("second")}`;
  return `${get("year")}-${get("month")}-${get("day")} ${hour}:${get("minute")}`;
}

function formatDecimal(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return "0";
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(digits).replace(/\.?0+$/, "");
}

function ThreeTierRow({
  label,
  durationLabel,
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
}: {
  label: string;
  durationLabel: string;
  good: number;
  normal: number;
  bad: number;
  poor: number;
  notReach: number;
  total: number;
  avgDelay: number;
  avgVariance: number;
  loss?: number;
  udpTotalPkts?: number;
}) {
  const pct = calcThreeTierPercentages(good, normal, bad, poor, notReach, total);
  const hasLoss =
    loss !== undefined && udpTotalPkts !== undefined && udpTotalPkts > 0;
  const lossPct = hasLoss
    ? formatPercentLabel(((loss ?? 0) / (udpTotalPkts || 1)) * 100)
    : null;

  return (
    <div className="ld-net-row">
      <span className="ld-net-row-label">
        {label} ({durationLabel})
      </span>
      <span className="ld-net-row-metrics">
        {total > 0 ? (
          <>
            <span className="ld-pct-good">
              良好 {formatPercentLabel(pct.goodPct)}
            </span>
            {pct.poorPct > 0 && (
              <span className="ld-pct-poor">
                糟糕 {formatPercentLabel(pct.poorPct)}
              </span>
            )}
            {pct.offlinePct > 0 && (
              <span className="ld-pct-offline">
                掉线 {formatPercentLabel(pct.offlinePct)}
              </span>
            )}
            {lossPct !== null && (
              <span className="ld-pct-muted">丢包 {lossPct}</span>
            )}
          </>
        ) : (
          <span className="ld-pct-muted">无采样数据</span>
        )}
      </span>
      <span className="ld-net-row-tail">
        延时 {formatDecimal(avgDelay, 1)}ms · 方差 {formatDecimal(avgVariance, 3)}
      </span>
    </div>
  );
}

function ReportCard({ report }: { report: ClassInNetworkReportItem }) {
  const cpu = calcCpuPercentages(
    report.cpuLow,
    report.cpuMedium,
    report.cpuHigh,
    report.cpuBusy,
    report.cpuTotal,
  );

  return (
    <article className={`ld-net-card ${report.isIssue ? "is-issue" : ""}`}>
      <header className="ld-net-card-head">
        <div className="row wrap" style={{ gap: "4px 10px" }}>
          <span className="ld-net-card-time">
            {formatReportClock(report.reportTime || report.actionTime)}
          </span>
          <span className="ld-net-card-meta">
            端口 {report.mediaPort || "—"} · {report.socket} · IP{" "}
            {report.localIP || "—"}
          </span>
        </div>
      </header>
      <div className="ld-net-rows">
        <ThreeTierRow
          label="网络"
          durationLabel={formatDurationSeconds(report.mediaDuration)}
          good={report.good}
          normal={report.normal}
          bad={report.bad}
          poor={report.poor}
          notReach={report.notReach}
          total={report.total}
          avgDelay={report.avgDelay}
          avgVariance={report.avgVariance}
          loss={report.socket === "UDP" ? report.loss : undefined}
          udpTotalPkts={report.socket === "UDP" ? report.udpTotalPkts : undefined}
        />
        <ThreeTierRow
          label="接入网关"
          durationLabel={formatDurationSeconds(report.gateway2Total)}
          good={report.gateway2Good}
          normal={report.gateway2Normal}
          bad={report.gateway2Bad}
          poor={report.gateway2Poor}
          notReach={report.gateway2NotReach}
          total={report.gateway2Total}
          avgDelay={report.gateway2AvgDelay}
          avgVariance={report.gateway2AvgVariance}
        />
        <ThreeTierRow
          label="用户网关"
          durationLabel={formatDurationSeconds(report.gatewayTotal)}
          good={report.gatewayGood}
          normal={report.gatewayNormal}
          bad={report.gatewayBad}
          poor={report.gatewayPoor}
          notReach={report.gatewayNotReach}
          total={report.gatewayTotal}
          avgDelay={report.gatewayAvgDelay}
          avgVariance={report.gatewayAvgVariance}
        />
        <div className="ld-net-row">
          <span className="ld-net-row-label">
            CPU ({formatDurationSeconds(report.cpuTotal)})
          </span>
          <span className="ld-net-row-metrics">
            {report.cpuTotal > 0 ? (
              <>
                <span className="ld-pct-good">
                  低 {formatPercentLabel(cpu.lowPct)}
                </span>
                {cpu.mediumPct > 0 && (
                  <span className="ld-pct-warn">
                    中 {formatPercentLabel(cpu.mediumPct)}
                  </span>
                )}
                {cpu.highPct > 0 && (
                  <span className="ld-pct-poor">
                    高 {formatPercentLabel(cpu.highPct)}
                  </span>
                )}
                {cpu.busyPct > 0 && (
                  <span className="ld-pct-offline">
                    忙碌 {formatPercentLabel(cpu.busyPct)}
                  </span>
                )}
              </>
            ) : (
              <span className="ld-pct-muted">无采样数据</span>
            )}
          </span>
          <span className="ld-net-row-tail" />
        </div>
      </div>
    </article>
  );
}

function defaultRole(
  teacher: ParticipantNetworkSummary,
  student: ParticipantNetworkSummary,
): "teacher" | "student" {
  if (teacher.status === "网络异常") return "teacher";
  if (student.status === "网络异常") return "student";
  if (teacher.totalReports > 0) return "teacher";
  if (student.totalReports > 0) return "student";
  return "teacher";
}

export default function LessonNetworkPanel({
  lesson,
  teacherName,
  studentName,
  active,
}: {
  lesson: Lesson;
  teacherName: string;
  studentName: string;
  active: boolean;
}) {
  const { networkData, isLoading, isError } = useLessonNetworkReports(lesson, {
    teacherName,
    studentName,
    enabled: active,
  });

  const teacher = networkData?.participants.teacher;
  const student = networkData?.participants.student;
  const preferredRole = useMemo(
    () => (teacher && student ? defaultRole(teacher, student) : "teacher"),
    [teacher, student],
  );
  const [role, setRole] = useState<"teacher" | "student">(preferredRole);
  const [onlyIssues, setOnlyIssues] = useState(false);

  useEffect(() => {
    setRole(preferredRole);
    setOnlyIssues(false);
  }, [lesson.id, preferredRole]);

  if (isLoading) {
    return (
      <div className="ld-net-empty" role="status">
        正在加载网络明细数据...
      </div>
    );
  }

  if (isError || !teacher || !student) {
    return (
      <div className="ld-net-empty">
        暂无 ClassIn 网络上报数据；课程开始后约每 5 分钟同步一次。
      </div>
    );
  }

  const current = role === "teacher" ? teacher : student;
  const visibleReports = onlyIssues
    ? current.reports.filter((item) => item.isIssue)
    : current.reports;

  return (
    <div className="ld-net-panel">
      <div className="ld-net-role-bar" role="tablist" aria-label="成员网络视图">
        {(
          [
            { key: "teacher" as const, title: `授课老师 · ${teacher.name}`, item: teacher },
            { key: "student" as const, title: `上课学员 · ${student.name}`, item: student },
          ] as const
        ).map(({ key, title, item }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={role === key}
            className={`ld-net-role-btn ${role === key ? "is-active" : ""}`}
            onClick={() => {
              setRole(key);
              setOnlyIssues(false);
            }}
          >
            <div className="ld-net-role-main">
              <span className="ld-net-role-title">{title}</span>
              <span className="ld-net-role-sub">
                {item.deviceLabel} · 上报 {item.totalReports} 次
                {item.issueCount > 0 ? ` · 异常 ${item.issueCount} 次` : ""}
              </span>
            </div>
            {item.status !== "暂无数据" ? (
              <Badge tone={item.status === "网络异常" ? "danger" : "success"}>
                {item.status === "网络异常" ? "异常" : "正常"}
              </Badge>
            ) : (
              <Badge tone="neutral">无数据</Badge>
            )}
          </button>
        ))}
      </div>

      {current.totalReports > 0 && (
        <div className="ld-net-overview">
          <div className="ld-net-overview-stats">
            <span className="ld-net-overview-label">整节汇总</span>
            <span className="ld-pct-good">
              良好 {formatPercentLabel(current.percentages.goodPct)}
            </span>
            {current.percentages.poorPct > 0 && (
              <span className="ld-pct-poor">
                糟糕 {formatPercentLabel(current.percentages.poorPct)}
              </span>
            )}
            {current.percentages.offlinePct > 0 && (
              <span className="ld-pct-offline">
                掉线 {formatPercentLabel(current.percentages.offlinePct)}
              </span>
            )}
          </div>
          {current.issueCount > 0 && (
            <div className="ld-net-filter">
              <button
                type="button"
                className={!onlyIssues ? "is-active" : ""}
                onClick={() => setOnlyIssues(false)}
              >
                全部周期 ({current.reports.length})
              </button>
              <button
                type="button"
                className={onlyIssues ? "is-active" : ""}
                onClick={() => setOnlyIssues(true)}
              >
                仅看糟糕/掉线 ({current.issueCount})
              </button>
            </div>
          )}
        </div>
      )}

      {current.abnormalExits.length > 0 && (
        <div className="ld-net-exits" role="status">
          <div className="ld-net-exits-head">
            <AlertTriangle size={14} />
            <span>课中异常退出 / 断线记录</span>
          </div>
          <div className="ld-net-exits-list">
            {current.abnormalExits.map((exit) => (
              <span key={exit.id} className="ld-net-exit-chip">
                <span>{formatReportClock(exit.actionTime, false)}</span>
                <span>
                  {exit.reasonLabel} ({exit.reason})
                </span>
                {exit.isDisconnect && <Badge tone="danger">网络断线</Badge>}
              </span>
            ))}
          </div>
        </div>
      )}

      {visibleReports.length > 0 ? (
        <div className="ld-net-cards">
          {visibleReports.map((report) => (
            <ReportCard key={report.id} report={report} />
          ))}
        </div>
      ) : (
        <div className="ld-net-empty">
          <Wifi size={18} style={{ marginBottom: 6, opacity: 0.6 }} />
          <div>
            {current.totalReports > 0 && onlyIssues
              ? "该成员本节课无糟糕或掉线周期"
              : "暂无该成员的网络上报明细；课程进行中约每 5 分钟同步一次"}
          </div>
        </div>
      )}
    </div>
  );
}
