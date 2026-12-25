import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Clock3, Info, ShieldAlert } from "lucide-react";
import {
  formatBookingLeadTime,
  formatCancellationLead,
  formatClassInDevice,
  formatStudentProgress,
  getStateIndexes,
  hasPostClassPhoto,
  isAwaitingAttendanceReceipt,
  isPendingExternalCancelVerification,
  lessonConflictLabel,
  lessonConflictReasons,
  pendingConfirmationReasons,
  requiresPostClassPhoto,
  resolveLessonOutcome,
  studentCancellationLeadMinutes,
  teacherName as resolveTeacherName,
  type DemoState,
  type Lesson,
} from "@crazytalk/shared";
import { Badge, Tabs } from "@crazytalk/ui";
import CourseSyncLink from "./CourseSyncLink";
import LessonNetworkPanel from "./LessonNetworkPanel";
import {
  attendanceIssue,
  hasReportedStudentAbsence,
  recordAttendance,
  recordPersonAttendance,
} from "../lib/lessonAttendance";
import { hasSyncIssue, lessonSyncCategory, lessonSyncReason } from "../lib/lessonSync";
import { isOverdueLesson } from "../lib/lessonOrder";
import {
  resolveLessonDevices,
  resolveLessonNetworkSummary,
} from "../lib/demoNetworkFixtures";
import "./lesson-detail.css";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function weekdayLabel(date: string) {
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  return WEEKDAYS[day] ?? "";
}

function lessonEnd(time: string, duration: number) {
  const [hour, minute] = time.split(":").map(Number);
  const end = hour * 60 + minute + duration;
  return `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}${end >= 1440 ? "（次日）" : ""}`;
}

function waiverTypeLabel(
  waived?: boolean,
  waiverType?: "entitlement" | "leader_override",
) {
  if (!waived) return "";
  if (waiverType === "leader_override") return "教务组长特批免扣";
  if (waiverType === "entitlement") return "已使用免扣课时权益";
  return "已豁免学员扣课";
}

function formatReportSubmittedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "时间未记录"
    : date.toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      });
}

function formatChangeTimestamp(recordedAt?: string, fallbackDate?: string): string {
  if (recordedAt) {
    const date = new Date(recordedAt);
    if (!Number.isNaN(date.getTime())) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(date);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      const hour = get("hour") === "24" ? "00" : get("hour");
      return `${get("year")}-${get("month")}-${get("day")} ${hour}:${get("minute")}`;
    }
  }
  return fallbackDate || "时间未记录";
}

function parseLessonChange(change: {
  type: string;
  content: string;
}): {
  tag?: string;
  tagTone?: "success" | "warning" | "danger" | "neutral";
  body: string;
} {
  const { type, content } = change;
  if (type === "确认上课") {
    const parts = content
      .split(" · ")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(parts[0])) {
      parts.shift();
    }
    const decisionMap: Record<
      string,
      { tag: string; tagTone: "success" | "warning" | "neutral" }
    > = {
      扣课: { tag: "扣课", tagTone: "success" },
      不扣: { tag: "不扣课时", tagTone: "neutral" },
      缺席: { tag: "学员缺席", tagTone: "warning" },
    };
    let tag: string | undefined;
    let tagTone: "success" | "warning" | "danger" | "neutral" | undefined;
    if (parts.length && decisionMap[parts[0]]) {
      const matched = decisionMap[parts.shift()!];
      tag = matched.tag;
      tagTone = matched.tagTone;
    }
    return { tag, tagTone, body: parts.join(" · ") || content };
  }
  if (type === "考勤核实" || type === "核实取消课程") {
    const [head, ...rest] = content
      .split(" · ")
      .map((s) => s.trim())
      .filter(Boolean);
    if (rest.length > 0) {
      return {
        tag: head,
        tagTone: type === "考勤核实" ? "warning" : "neutral",
        body: rest.join(" · "),
      };
    }
    return { body: content };
  }
  if (type === "更正结果") {
    return {
      tag: "人工更正",
      tagTone: "neutral",
      body: content.replace(/^更正：/, ""),
    };
  }
  if (type === "取消课程") {
    return { tag: "已取消", tagTone: "neutral", body: content };
  }
  if (type === "调课") {
    return { tag: "时间调整", tagTone: "neutral", body: content };
  }
  return { body: content };
}

function personStatusTone(
  label: string,
): "success" | "warning" | "danger" | "info" | "neutral" {
  if (label === "正常" || label === "已到堂") return "success";
  if (label.includes("缺席")) return "danger";
  if (label === "未开始" || label === "不适用") return "neutral";
  return "warning";
}

function formatInOutPair(
  lesson: Lesson,
  person: "老师" | "学员",
  statusLabel: string,
  attendanceTags: string[],
): string {
  if (statusLabel === "待上课" || statusLabel === "未开始") return "尚未开始";
  if (lesson.status === "已取消") return "不适用";
  const inTime = person === "老师" ? lesson.teacherIn : lesson.studentIn;
  const outTime = person === "老师" ? lesson.teacherOut : lesson.studentOut;
  if (inTime || outTime) {
    return `${inTime || "—"} – ${outTime || "—"}`;
  }
  if (person === "学员" && hasReportedStudentAbsence(lesson)) return "未到堂";
  if (attendanceTags.includes("数据缺失")) return "数据缺失";
  return "暂无记录";
}

function feedbackStarLabel(fb: DemoState["feedback"][number]): string {
  const score =
    fb.classInScore ??
    ({ 一星: 1, 二星: 2, 三星: 3, 四星: 4, 五星: 5 }[fb.grade] ?? 0);
  if (score >= 1 && score <= 5) {
    return `${"★".repeat(score)}${"☆".repeat(5 - score)} ${fb.grade || `${score}星`}`;
  }
  return fb.grade || "";
}

export default function LessonDetailView({
  lesson,
  data,
  allData,
  now,
  events,
  blockerDetail,
  initialTab = "overview",
  canViewFeedback = false,
  currentFeedbackId,
  onNavigateFeedback,
  onImageZoom,
  extraTopContent,
  footerLink,
}: {
  lesson: Lesson;
  data: DemoState;
  allData: DemoState;
  now: number;
  events: DemoState["events"];
  blockerDetail?: string;
  initialTab?: "overview" | "network";
  canViewFeedback?: boolean;
  currentFeedbackId?: string;
  onNavigateFeedback?: () => void;
  onImageZoom?: (src: string, caption?: string) => void;
  extraTopContent?: ReactNode;
  footerLink?: ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<"overview" | "network">(initialTab);
  const [showAllChanges, setShowAllChanges] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
    setShowAllChanges(false);
  }, [lesson.id, initialTab]);

  const student =
    data.students.find((item) => item.id === lesson.studentId) ??
    allData.students.find((item) => item.id === lesson.studentId);
  const studentLabel = student?.name || "未关联学员";
  const teacherLabel = resolveTeacherName(data, lesson.teacherId);

  const resolved = resolveLessonOutcome(lesson, now, allData.tasks);
  const statusLabel = resolved.uiLabel;
  const statusTone = resolved.tone;

  const attendanceTags = recordAttendance(lesson, now);
  const overdueReview =
    isOverdueLesson(lesson, now) && attendanceTags.includes("待核实");
  const pendingPhoto =
    requiresPostClassPhoto(lesson) && !hasPostClassPhoto(allData.reports, lesson.id);

  const networkSummary = resolveLessonNetworkSummary(lesson);
  const { teacherDevice, studentDevice } = resolveLessonDevices(lesson);
  const networkBadge = networkSummary
    ? {
        label: networkSummary.status === "网络异常" ? "网络异常" : "网络正常",
        tone: (networkSummary.status === "网络异常" ? "danger" : "success") as
          | "danger"
          | "success",
      }
    : null;

  const attendanceSummaryText =
    resolved.primary === "待上课"
      ? "待上课"
      : resolved.primary === "课前取消"
        ? (() => {
            const waiverText = waiverTypeLabel(
              resolved.waived,
              resolved.waiverType,
            );
            return resolved.waived
              ? `${resolved.uiLabel}（${waiverText}）`
              : resolved.uiLabel;
          })()
        : isAwaitingAttendanceReceipt(lesson)
          ? "待回传"
          : attendanceTags.join("、") || lesson.attendance;

  const pendingReasons = pendingConfirmationReasons(lesson, allData.reports);
  const issueText = blockerDetail || attendanceIssue(lesson);
  const report = allData.reports.find((item) => item.lessonId === lesson.id);
  const lessonFeedback = canViewFeedback
    ? (getStateIndexes(allData).feedbackByLessonId.get(lesson.id) ?? [])
        .slice()
        .sort((a, b) =>
          (b.createdAt || b.date).localeCompare(a.createdAt || a.date),
        )
    : [];

  const sortedChanges = events
    .filter(
      (event) =>
        event.relatedType === "lesson" && event.relatedId === lesson.id,
    )
    .slice()
    .sort((a, b) =>
      (b.recordedAt || b.date).localeCompare(a.recordedAt || a.date),
    );
  const visibleChanges = showAllChanges
    ? sortedChanges
    : sortedChanges.slice(0, 5);

  const teacherAttendanceLabel =
    lesson.status === "已取消"
      ? "不适用"
      : recordPersonAttendance(lesson, "老师", now);
  const studentAttendanceLabel =
    lesson.status === "已取消"
      ? "不适用"
      : recordPersonAttendance(lesson, "学员", now);
  const showSyncAlert =
    hasSyncIssue(lesson) ||
    lesson.syncState === "uncertain" ||
    lesson.syncState === "blocked";
  const hasBookingRuleNotice = Boolean(
    lesson.bookingRuleMeta &&
      (lesson.bookingRuleMeta.nearTerm ||
        lesson.bookingRuleMeta.overrideWithin30m ||
        lesson.bookingRuleMeta.overridePreFirstLesson ||
        lesson.bookingRuleMeta.overrideNoLessonAfterCutoff),
  );

  const teacherDeviceLabel = formatClassInDevice(teacherDevice);
  const studentDeviceLabel = formatClassInDevice(studentDevice);

  return (
    <div className="ld-root">
      <div className="sc-cancel-summary-card ld-summary-card">
        <div className="sc-cancel-summary-head">
          <h3>课程信息</h3>
          <div className="sc-detail-badges">
            <Badge tone={statusTone}>{resolved.primary}</Badge>
            {resolved.subLabel && (
              <Badge tone={statusTone}>{resolved.subLabel}</Badge>
            )}
            {resolved.categoryLabel && (
              <Badge tone="neutral">{resolved.categoryLabel}</Badge>
            )}
            {resolved.waived && (
              <Badge tone="info">已豁免</Badge>
            )}
            {resolved.compensatedUnits ? (
              <Badge tone="success">自动补偿 +{resolved.compensatedUnits} 课时</Badge>
            ) : null}
            {networkBadge && (
              <Badge tone={networkBadge.tone}>{networkBadge.label}</Badge>
            )}
            {lesson.bookingRuleMeta?.overrideWithin30m ? (
              <Badge tone="danger">特批 · 课前30分钟内</Badge>
            ) : lesson.bookingRuleMeta?.overridePreFirstLesson ? (
              <Badge tone="warning">特批 · 首节前</Badge>
            ) : lesson.bookingRuleMeta?.overrideNoLessonAfterCutoff ? (
              <Badge tone="warning">特批 · 无课日禁约</Badge>
            ) : lesson.bookingRuleMeta?.nearTerm ? (
              <Badge tone="warning">临近约课</Badge>
            ) : null}
            {lesson.slotLockMeta && (
              <Badge tone="info">解锁分配课节</Badge>
            )}
            {lesson.conflict && (
              <Badge tone="danger">{lessonConflictLabel(data, lesson)}</Badge>
            )}
            {pendingPhoto && <Badge tone="warning">待老师传图</Badge>}
            {!showSyncAlert && <CourseSyncLink lesson={lesson} detail />}
          </div>
        </div>
        <dl className="ld-summary-grid">
          <div>
            <dt>学员</dt>
            <dd>{studentLabel}</dd>
          </div>
          <div>
            <dt>老师</dt>
            <dd>{teacherLabel}</dd>
          </div>
          <div>
            <dt>类型</dt>
            <dd>
              {lesson.kind} · {lesson.duration} 分钟
            </dd>
          </div>
          <div>
            <dt>上课时间</dt>
            <dd>
              <span className="ld-nowrap">
                {lesson.date} {weekdayLabel(lesson.date)}
              </span>{" "}
              <span className="ld-nowrap">
                {lesson.time}–{lessonEnd(lesson.time, lesson.duration)}
              </span>
            </dd>
          </div>
          <div>
            <dt>课程教材</dt>
            <dd>{lesson.material || "未填写"}</dd>
          </div>
          <div>
            <dt>一级状态</dt>
            <dd>{resolved.primary}</dd>
          </div>
          <div>
            <dt>二级状态</dt>
            <dd>{resolved.subLabel || "—"}</dd>
          </div>
          <div>
            <dt>业务分类</dt>
            <dd>{resolved.categoryLabel || "—"}</dd>
          </div>
          <div>
            <dt>考勤情况</dt>
            <dd>{attendanceSummaryText}</dd>
          </div>
        </dl>
      </div>

      {extraTopContent}

      {(lesson.conflict ||
        hasBookingRuleNotice ||
        Boolean(lesson.slotLockMeta) ||
        showSyncAlert ||
        isPendingExternalCancelVerification(lesson, allData.tasks) ||
        overdueReview ||
        pendingReasons.length > 0 ||
        Boolean(issueText) ||
        Boolean(lesson.incident) ||
        Boolean(resolved.compensatedUnits) ||
        (lesson.status === "已取消" && Boolean(lesson.cancellation)) ||
        hasReportedStudentAbsence(lesson) ||
        Boolean(lesson.attendanceMessages?.老师) ||
        Boolean(lesson.attendanceMessages?.学员)) && (
        <div className="ld-alerts">
          {isPendingExternalCancelVerification(lesson, allData.tasks) && (
            <div className="sc-detail-alert is-warning" role="status">
              <div className="sc-detail-alert-head">
                <AlertTriangle size={15} />
                <strong>ClassIn 外部取消 · 待核实</strong>
              </div>
              <p className="sc-detail-alert-body">
                该课节由 ClassIn 外部取消，尚未核实取消责任方与扣课结果，请点击下方「核实外部取消」完成核实。
              </p>
            </div>
          )}
          {showSyncAlert && (
            <div
              className={`sc-detail-alert ${lesson.syncState === "failed" || lesson.sync === "未同步" ? "is-danger" : "is-warning"}`}
            >
              <div className="sc-detail-alert-head" style={{ justifyContent: "space-between", width: "100%" }}>
                <span className="row" style={{ gap: 6 }}>
                  <strong>ClassIn 同步</strong>
                  <Badge
                    tone={
                      lesson.syncState === "failed" || lesson.sync === "未同步"
                        ? "danger"
                        : "warning"
                    }
                  >
                    {lessonSyncCategory(lesson)}
                  </Badge>
                </span>
                <CourseSyncLink lesson={lesson} detail />
              </div>
              <p className="sc-detail-alert-body">{lessonSyncReason(lesson)}</p>
            </div>
          )}
          {hasBookingRuleNotice && lesson.bookingRuleMeta && (
              <div
                className={`sc-detail-alert ${lesson.bookingRuleMeta.overrideWithin30m ? "is-danger" : "is-warning"}`}
                role="status"
              >
                <div className="sc-detail-alert-head">
                  <AlertTriangle size={15} />
                  <strong>
                    {lesson.bookingRuleMeta.overrideWithin30m
                      ? "管理员特批约课（课前 30 分钟内）"
                      : lesson.bookingRuleMeta.overridePreFirstLesson
                        ? "管理员特批约课（首节课前空时段）"
                        : lesson.bookingRuleMeta.overrideNoLessonAfterCutoff
                          ? "管理员特批约课（前一日 18:00 后无课日禁约）"
                          : "临近开课约课（2 小时内）"}
                  </strong>
                </div>
                <p className="sc-detail-alert-body">
                  由 {lesson.bookingRuleMeta.operator} 确认约课
                  {lesson.bookingRuleMeta.leadMinutes !== undefined
                    ? `（约课时距开课约 ${formatBookingLeadTime(lesson.bookingRuleMeta.leadMinutes)}）`
                    : ""}
                  {lesson.bookingRuleMeta.overridePreFirstLesson &&
                  lesson.bookingRuleMeta.firstLessonTime
                    ? `；早于老师原当日首节已约课 ${lesson.bookingRuleMeta.firstLessonTime}`
                    : lesson.bookingRuleMeta.overrideNoLessonAfterCutoff
                      ? "；该老师当日原本无已约课"
                      : ""}
                  。
                </p>
              </div>
            )}

          {lesson.slotLockMeta && (
            <div className="sc-detail-alert is-info" role="status">
              <div className="sc-detail-alert-head">
                <strong>解锁分配优质师资课节</strong>
              </div>
              <p className="sc-detail-alert-body">
                本节使用了{lesson.slotLockMeta.assignedBy ? `由 ${lesson.slotLockMeta.assignedBy} ` : ""}解锁并定向分配给 {lesson.slotLockMeta.assignedToName} 的锁定时段
                {lesson.slotLockMeta.assignNote ? `（备注：${lesson.slotLockMeta.assignNote}）` : ""}。
              </p>
            </div>
          )}

          {lesson.conflict && (
            <div className="sc-detail-alert is-danger" role="status">
              <div className="sc-detail-alert-head">
                <AlertTriangle size={15} />
                <strong>排课冲突</strong>
              </div>
              <p className="sc-detail-alert-body">
                冲突说明：
                {lessonConflictReasons(data, lesson).join("；") ||
                  lessonConflictLabel(data, lesson)}
                ，请及时取消课程后重新排课。
              </p>
            </div>
          )}

          {(pendingReasons.length > 0 || overdueReview || issueText) && (
            <div className="sc-detail-alert is-warning">
              <div className="sc-detail-alert-head">
                <Clock3 size={15} />
                <strong>
                  {pendingReasons.length > 0 ? "待确认原因" : "数据提示"}
                </strong>
              </div>
              {pendingReasons.length === 1 ? (
                <p className="sc-detail-alert-body">{pendingReasons[0]}</p>
              ) : pendingReasons.length > 1 ? (
                <ul className="sc-detail-alert-list">
                  {pendingReasons.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {overdueReview && (
                <p className="sc-detail-alert-body">已过计划结束时间，待核实</p>
              )}
              {issueText && !pendingReasons.includes(issueText) && (
                <p className="sc-detail-alert-body">{issueText}</p>
              )}
            </div>
          )}

          {lesson.incident && (
            <div className="sc-detail-alert is-warning">
              <div className="sc-detail-alert-head">
                <ShieldAlert size={15} />
                <strong>
                  异常记录 · {lesson.incident.reason}
                  {lesson.incident.networkOutcome
                    ? ` · ${lesson.incident.networkOutcome}`
                    : ""}
                  {lesson.incident.minutes != null
                    ? `（${lesson.incident.minutes} 分钟）`
                    : ""}
                </strong>
              </div>
              <p className="sc-detail-alert-body">{lesson.incident.note}</p>
              <small className="sc-detail-alert-meta">
                登记人：{lesson.incident.operator}
              </small>
            </div>
          )}

          {lesson.status === "已取消" &&
            lesson.cancellation &&
            (() => {
              const lead = studentCancellationLeadMinutes(lesson);
              const waiverText = waiverTypeLabel(
                lesson.cancellation.waived,
                lesson.cancellation.waiverType,
              );
              return (
                <div
                  className={`sc-detail-alert ${lesson.cancellation.waived ? "is-info" : "is-neutral"}`}
                >
                  <div className="sc-detail-alert-head">
                    <Info size={15} />
                    <strong>
                      取消记录 · {resolved.uiLabel}
                    </strong>
                  </div>
                  <p className="sc-detail-alert-body">
                    {lead !== null ? formatCancellationLead(lead) : "课程已取消"}
                    {waiverText ? ` · ${waiverText}` : ""}
                  </p>
                </div>
              );
            })()}
          {resolved.compensatedUnits ? (
            <div className="sc-detail-alert is-info">
              <div className="sc-detail-alert-head">
                <Info size={15} />
                <strong>老师缺席自动补偿 · +{resolved.compensatedUnits} 课时</strong>
              </div>
              <p className="sc-detail-alert-body">
                系统已返还原课时并自动向学员课包补偿 {resolved.compensatedUnits} 课时；如后续更正为非缺席结果，系统将自动收回该笔补偿。
              </p>
            </div>
          ) : null}

          {hasReportedStudentAbsence(lesson) && (
            <p className="sc-detail-alert-meta">ClassIn 最终考勤：学员缺席</p>
          )}
          {(["学员", "老师"] as const).map((person) => {
            const at = lesson.attendanceMessages?.[person];
            if (!at || (person === "学员" && hasReportedStudentAbsence(lesson))) {
              return null;
            }
            return (
              <p key={person} className="sc-detail-alert-meta">
                {person}未到堂提醒 ·{" "}
                {new Date(at).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                })}
              </p>
            );
          })}
        </div>
      )}

      <div className="ld-tabs-wrap">
        <Tabs
          variant="underline"
          value={activeTab}
          onChange={(v) => setActiveTab(v === "network" ? "network" : "overview")}
          items={[
            { value: "overview", label: "出勤与记录" },
            { value: "network", label: "网络情况" },
          ]}
        />
      </div>

      {activeTab === "overview" ? (
        <div className="ld-tab-content">
          <div className="ld-attendance-grid">
            <section className="ld-person-card" aria-label="老师出勤">
              <div className="ld-person-head">
                <div className="ld-person-title">
                  <span className="ld-person-role">老师</span>
                  <span className="ld-person-name">{teacherLabel}</span>
                </div>
                <Badge tone={personStatusTone(teacherAttendanceLabel)}>
                  {teacherAttendanceLabel}
                </Badge>
              </div>
              <dl className="ld-person-meta">
                <div>
                  <dt>进出教室</dt>
                  <dd>
                    {formatInOutPair(lesson, "老师", resolved.primary === "待上课" ? "未开始" : statusLabel, attendanceTags)}
                  </dd>
                </div>
                <div>
                  <dt>设备类型</dt>
                  <dd>{teacherDeviceLabel}</dd>
                </div>
              </dl>
            </section>

            <section className="ld-person-card" aria-label="学员出勤">
              <div className="ld-person-head">
                <div className="ld-person-title">
                  <span className="ld-person-role">学员</span>
                  <span className="ld-person-name">{studentLabel}</span>
                </div>
                <Badge tone={personStatusTone(studentAttendanceLabel)}>
                  {studentAttendanceLabel}
                </Badge>
              </div>
              <dl className="ld-person-meta">
                <div>
                  <dt>进出教室</dt>
                  <dd>
                    {formatInOutPair(lesson, "学员", resolved.primary === "待上课" ? "未开始" : statusLabel, attendanceTags)}
                  </dd>
                </div>
                <div>
                  <dt>设备类型</dt>
                  <dd>{studentDeviceLabel}</dd>
                </div>
              </dl>
            </section>
          </div>

          <div className="ld-split-cards">
            <section className="ld-compact-card">
              <div className="ld-compact-head">
                <h3>教材进度</h3>
              </div>
              {report ? (
                <div className="ld-report-row">
                  {report.screenshot && (
                    <button
                      type="button"
                      className="ld-report-thumb"
                      onClick={() =>
                        onImageZoom?.(
                          report.screenshot!,
                          `${report.material} · ${lesson.date} ${lesson.time}`,
                        )
                      }
                    >
                      <img src={report.screenshot} alt="当节教材结束页" />
                    </button>
                  )}
                  <div className="ld-report-body">
                    <strong>{report.material}</strong>
                    {report.to && (
                      <span className="ld-report-meta">
                        {report.from
                          ? `${formatStudentProgress(report.from)} → ${formatStudentProgress(report.to)}`
                          : formatStudentProgress(report.to)}
                      </span>
                    )}
                    <span className="ld-report-meta">
                      {report.date} · {resolveTeacherName(data, report.teacherId)}
                      {report.recordedAt
                        ? ` · 提交于 ${formatReportSubmittedAt(report.recordedAt)}`
                        : ""}
                    </span>
                    {report.rating > 0 && <span>评分：{report.rating} 分</span>}
                    {report.comment && (
                      <span className="sc-note-text">{report.comment}</span>
                    )}
                  </div>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  尚未上传本节教材进度图
                </p>
              )}
            </section>

            {canViewFeedback && (
              <section className="ld-compact-card" aria-label="学员课后评价与反馈">
                <div className="ld-compact-head">
                  <h3>学员课后评价与反馈</h3>
                  {lessonFeedback.length > 0 && (
                    <Badge tone="neutral">{lessonFeedback.length} 条</Badge>
                  )}
                </div>
                {lessonFeedback.length > 0 ? (
                  <ul className="ld-feedback-list">
                    {lessonFeedback.map((fb) => {
                      const starLabel = feedbackStarLabel(fb);
                      const isClassIn = fb.entrySource === "classin";
                      const categoriesText = (
                        fb.categories.length
                          ? fb.categories
                          : fb.category
                            ? [fb.category]
                            : []
                      ).join("、");
                      return (
                        <li key={fb.id} className="ld-feedback-item">
                          <div className="ld-feedback-head">
                            <div className="ld-feedback-badges">
                              <Badge tone={isClassIn ? "info" : "neutral"}>
                                {isClassIn ? "ClassIn 课后评价" : "CS 反馈"}
                              </Badge>
                              {starLabel && (
                                <Badge
                                  tone={
                                    fb.rating === "差评"
                                      ? "danger"
                                      : fb.rating === "好评"
                                        ? "success"
                                        : "neutral"
                                  }
                                >
                                  {starLabel}
                                </Badge>
                              )}
                              <Badge
                                tone={
                                  fb.rating === "好评"
                                    ? "success"
                                    : fb.rating === "差评"
                                      ? "danger"
                                      : "neutral"
                                }
                              >
                                {fb.rating}
                              </Badge>
                              <Badge tone={fb.status === "已完成" ? "success" : "warning"}>
                                {fb.status}
                              </Badge>
                            </div>
                            {fb.id !== currentFeedbackId && (
                              <Link
                                className="ld-feedback-link"
                                to={`/feedback/${encodeURIComponent(fb.id)}`}
                                onClick={onNavigateFeedback}
                              >
                                查看处理 →
                              </Link>
                            )}
                          </div>
                          {categoriesText && (
                            <p className="ld-feedback-meta">{categoriesText}</p>
                          )}
                          <p className="sc-note-text">
                            {fb.content || "学员未填写文字评语"}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    暂无学员课后评价或反馈
                  </p>
                )}
              </section>
            )}

            <section className="ld-compact-card">
              <div className="ld-compact-head">
                <h3>课程备注</h3>
              </div>
              {lesson.note ? (
                <p className="sc-note-text">{lesson.note}</p>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  暂无备注
                </p>
              )}
            </section>

            <section className="ld-compact-card">
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 500, color: "var(--ct-gray-900)" }}>
                变更记录
              </h3>
              {visibleChanges.length > 0 ? (
                <>
                  <ol className="sc-change-timeline">
                    {visibleChanges.map((change) => {
                      const parsed = parseLessonChange(change);
                      return (
                        <li key={change.id} className="sc-change-item">
                          <div className="sc-change-body">
                            <div className="sc-change-head">
                              <span className="sc-change-title">
                                <strong>{change.type}</strong>
                                {parsed.tag && (
                                  <span
                                    className={`sc-change-tag is-${parsed.tagTone ?? "neutral"}`}
                                  >
                                    {parsed.tag}
                                  </span>
                                )}
                              </span>
                              <time className="sc-change-time">
                                {formatChangeTimestamp(
                                  change.recordedAt,
                                  change.date,
                                )}
                              </time>
                            </div>
                            <p className="sc-change-desc">{parsed.body}</p>
                            <small className="sc-change-meta">
                              操作人：{change.operator}
                            </small>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  {sortedChanges.length > 5 && (
                    <button
                      type="button"
                      className="ld-timeline-toggle"
                      onClick={() => setShowAllChanges((prev) => !prev)}
                    >
                      {showAllChanges
                        ? "收起变更记录"
                        : `展开全部（共 ${sortedChanges.length} 条）`}
                    </button>
                  )}
                </>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  暂无变更记录
                </p>
              )}
            </section>
          </div>

          {footerLink}
        </div>
      ) : (
        <LessonNetworkPanel
          lesson={lesson}
          teacherName={teacherLabel}
          studentName={studentLabel}
          active={activeTab === "network"}
        />
      )}
    </div>
  );
}
