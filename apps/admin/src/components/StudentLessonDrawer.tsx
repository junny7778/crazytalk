import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock3,
  Info,
  ShieldAlert,
} from "lucide-react";
import { operationsNow } from "@crazytalk/shared";
import ClassInOperationFeedback from "./ClassInOperationFeedback";
import CourseSyncLink from "./CourseSyncLink";
import { hasSyncIssue, lessonSyncCategory, lessonSyncReason } from "../lib/lessonSync";
import { useEffect, useRef, useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  type Lesson,
  cancellationCharge,
  canChangeStudentLesson,
  teacherName,
  lessonSchema,
  adminCancellationAbsenceTag,
  isAwaitingAttendanceReceipt,
  studentCancellationLeadMinutes,
  formatCancellationLead,
  lessonConflictLabel,
  lessonConflictReasons,
  requiresPostClassPhoto,
  hasPostClassPhoto,
  pendingConfirmationReasons,
  getStudentCancelEntitlement,
  scheduleUnits,
} from "@crazytalk/shared";
import { ImageLightbox } from "./ImageLightbox";
import { useStudentEvents } from "../lib/useStudentEvents";
import { isOverdueLesson } from "../lib/lessonOrder";
import {
  Avatar,
  Badge,
  Button,
  Drawer,
  Field,
  Modal,
  Select,
  useToast,
} from "@crazytalk/ui";

export function reportSubmittedAt(value: string) {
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

export function lessonEnd(time: string, duration: number) {
  const [hour, minute] = time.split(":").map(Number);
  const end = hour * 60 + minute + duration;
  return `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}${end >= 1440 ? "（次日）" : ""}`;
}

export function lessonCharge(lesson: Lesson) {
  if (lesson.deducted)
    return lesson.confirmedUnits === undefined
      ? "已扣，数量待核实"
      : `已扣 ${lesson.confirmedUnits} 课时`;
  return lesson.status === "待确认" || lesson.status === "未开始"
    ? "待确认"
    : "未扣课时";
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
function weekdayLabel(date: string) {
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  return WEEKDAYS[day] ?? "";
}

function formatPickerDateHeading(date: string) {
  const year = date.slice(0, 4);
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const prefix = year === DEMO_TODAY.slice(0, 4) ? "" : `${year}年`;
  return `${prefix}${month}月${day}日 ${weekdayLabel(date)}`;
}

function groupLessonsByDate(lessons: Lesson[]) {
  const groups: { date: string; lessons: Lesson[] }[] = [];
  for (const item of lessons) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.date) last.lessons.push(item);
    else groups.push({ date: item.date, lessons: [item] });
  }
  return groups;
}

function formatEntitlementUsage(
  entitlement: ReturnType<typeof getStudentCancelEntitlement>,
) {
  const totalWaived = entitlement.used + entitlement.overrideCount;
  return entitlement.overrideCount > 0
    ? `累计已免扣 ${totalWaived} 次，含组长特批 ${entitlement.overrideCount} 次`
    : `已免扣 ${totalWaived} 次`;
}

function formatEntitlementSummary(
  entitlement: ReturnType<typeof getStudentCancelEntitlement>,
) {
  return `3 小时内免扣课时权益剩余 ${entitlement.remaining} / ${entitlement.granted} 次（${formatEntitlementUsage(entitlement)}）`;
}

function cancellationWaiverLabel(cancellation?: Lesson["cancellation"]) {
  if (!cancellation?.waived) return "";
  if (cancellation.waiverType === "leader_override") return "教务组长特批免扣";
  if (cancellation.waiverType === "entitlement") return "已使用免扣课时权益";
  return "已豁免学员扣课";
}

function defaultIncidentDeduct(reason: string, lesson?: Lesson) {
  if (reason === "老师缺席" || reason === "教材错误或重复") return false;
  if (lesson?.status === "已完成") return lesson.deducted;
  return reason === "学员缺席" || reason === "学员网络故障";
}

export function StudentLessonDrawer({
  lessonId,
  studentId,
  candidateLessonIds,
  onClose,
  onReschedule,
  cancelDirectly = false,
  showStudentInDetails: _showStudentInDetails = false,
}: {
  lessonId: string | null;
  studentId?: string | null;
  candidateLessonIds?: string[];
  onClose: () => void;
  cancelDirectly?: boolean;
  showStudentInDetails?: boolean;
  onReschedule?: (lessonId: string) => void;
}) {
  const { data, can, act } = useDemo();
  const toast = useToast();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [pickedLessonId, setPickedLessonId] = useState<string | null>(lessonId);
  const [editing, setEditing] = useState<
    "correct" | "cancel" | "incident" | null
  >(null);
  const [incidentReason, setIncidentReason] = useState("学员缺席");
  const [incidentMinutes, setIncidentMinutes] = useState("");
  const [incidentDeduct, setIncidentDeduct] = useState(true);
  const [incidentUnits, setIncidentUnits] = useState("1");
  const [deduct, setDeduct] = useState(true);
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const [cancelKind, setCancelKind] = useState("学员请假");
  const [waiverMode, setWaiverMode] = useState<
    "none" | "entitlement" | "leader_override"
  >("none");
  const [cancelledAt, setCancelledAt] = useState("");
  const [responsibility, setResponsibility] = useState<
    "学员" | "老师" | "平台"
  >("学员");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [attendance, setAttendance] = useState<Lesson["attendance"]>("正常");
  const [result, setResult] = useState<"已完成" | "缺席">("已完成");
  const [discard, setDiscard] = useState<"close" | "back" | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const candidateKey = candidateLessonIds?.join(",") ?? "";
  useEffect(() => {
    setPickedLessonId(lessonId);
  }, [lessonId, studentId, candidateKey]);
  const candidateLessons = (candidateLessonIds ?? [])
    .map((id) => data.lessons.find((item) => item.id === id))
    .filter((item): item is Lesson => Boolean(item));
  const lesson = data.lessons.find((item) => item.id === pickedLessonId);
  const { events: lessonEvents } = useStudentEvents(lesson?.studentId ?? "", {
    relatedType: "lesson",
    relatedId: lesson?.id,
    enabled: !!lesson,
    pageSize: 100,
  });
  useEffect(() => {
    setEditing(cancelDirectly && pickedLessonId ? "cancel" : null);
    setCancelKind("学员请假");
    setWaiverMode("none");
    setResponsibility("学员");
    setCancelledAt("");
    setIncidentReason("学员缺席");
    setIncidentMinutes("");
    setError("");
    setReason("");
    setUnits("");
    setDiscard(null);
  }, [pickedLessonId, cancelDirectly]);
  const pickerMode = !lesson && Boolean(studentId) && candidateLessons.length > 0;
  if (pickerMode) {
    const pickerStudent = data.students.find((item) => item.id === studentId);
    const entitlement = pickerStudent
      ? getStudentCancelEntitlement(data, pickerStudent.id)
      : undefined;
    const dateGroups = groupLessonsByDate(candidateLessons);
    return (
      <Drawer
        open
        onClose={onClose}
        title="选择要取消的课程"
        description={pickerStudent?.name || "学员"}
        width={620}
        footer={<Button onClick={onClose}>关闭</Button>}
      >
        <div className="stack sc-lesson-drawer">
          <div className="sc-cancel-banner">
            <div className="sc-cancel-banner-body">
              <strong>共 {candidateLessons.length} 节可取消课程</strong>
              <p>
                {entitlement
                  ? formatEntitlementSummary(entitlement)
                  : "请选择要取消的课程，进入下一步确认扣课与原因"}
              </p>
            </div>
          </div>
          <div className="sc-cancel-date-groups">
            {dateGroups.map((group) => (
              <section key={group.date} className="sc-cancel-date-group">
                <header className="sc-cancel-date-head">
                  <h4>{formatPickerDateHeading(group.date)}</h4>
                  <small>（{group.lessons.length}节课）</small>
                </header>
                <div className="sc-cancel-timeline">
                  {group.lessons.map((item) => {
                    const tone = item.kind === "固定课" ? "is-fixed" : "is-temp";
                    const tName = teacherName(data, item.teacherId);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="sc-cancel-slot"
                        aria-label={`${item.date} ${item.time} ${tName}`}
                        onClick={() => {
                          setPickedLessonId(item.id);
                          setEditing("cancel");
                          setCancelKind("学员请假");
                          setWaiverMode("none");
                          setResponsibility("学员");
                          setCancelledAt("");
                          setReason("");
                          setError("");
                        }}
                      >
                        <span className="sc-cancel-timecol">
                          <span className="sc-cancel-time-value">{item.time}</span>
                          <span className="sc-cancel-time-line" aria-hidden="true" />
                          <span className="sc-cancel-time-value">
                            {lessonEnd(item.time, item.duration)}
                          </span>
                        </span>
                        <span className="sc-cancel-rail" aria-hidden="true">
                          <i />
                        </span>
                        <span className={`sc-cancel-tl-card ${tone}`}>
                          <span className="sc-cancel-tl-head">
                            <span className="sc-cancel-tl-teacher">
                              <Avatar name={tName} size={26} />
                              <strong className="sc-cancel-tl-teacher-name">
                                {tName}
                              </strong>
                            </span>
                            <span className="sc-cancel-tl-tag">{item.kind}</span>
                          </span>
                          <span className="sc-cancel-tl-foot">
                            <span className="sc-cancel-tl-material">
                              {item.material || "未填写教材"}
                            </span>
                            <span className="sc-cancel-tl-dur">
                              {item.duration} 分钟
                            </span>
                          </span>
                          <span className="sc-cancel-tl-water" aria-hidden="true">
                            <BookOpen size={46} />
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </Drawer>
    );
  }
  if (!lesson) return null;
  const student = data.students.find((item) => item.id === lesson.studentId);
  const report = data.reports.find((item) => item.lessonId === lesson.id);
  const changes = lessonEvents
    .filter(
      (event) =>
        event.relatedType === "lesson" && event.relatedId === lesson.id,
    )
    .slice()
    .sort((a, b) =>
      (b.recordedAt || b.date).localeCompare(a.recordedAt || a.date),
    );
  const beforeDeducted = lesson.deducted ? lesson.confirmedUnits : 0;
  const newDeducted = deduct
    ? units.trim() === ""
      ? undefined
      : Number(units)
    : 0;
  const currentBalance = lesson.orderId
    ? data.orders?.find(pack => pack.id === lesson.orderId)?.balance
    : student?.balance;
  const previewBalance =
    currentBalance !== undefined &&
    beforeDeducted !== undefined &&
    newDeducted !== undefined &&
    Number.isFinite(newDeducted)
      ? Math.round((currentBalance + beforeDeducted - newDeducted) * 1e8) / 1e8
      : undefined;
  const pending = lesson.status === "待确认";
  const overdueUnstarted = isOverdueLesson(lesson, operationsNow());
  const editableFacts = lesson.status === "已完成" || lesson.status === "缺席";
  const canCorrect =
    lesson.date <= DEMO_TODAY &&
    (lesson.status !== "未开始" || overdueUnstarted) &&
    can(pending || overdueUnstarted ? "lesson.confirm" : "lesson.correct");
  const canChange = can("student.reschedule") && canChangeStudentLesson(student, lesson);
  const canExtraWaive = can("lesson.waive_extra");
  const entitlement = getStudentCancelEntitlement(data, lesson.studentId);
  const cancelAtIso = cancelledAt
    ? cancelledAt.length === 16
      ? `${cancelledAt}:00+08:00`
      : cancelledAt
    : new Date(operationsNow()).toISOString();
  const cancelLeadMinutes =
    (Date.parse(lesson.date + "T" + lesson.time + ":00+08:00") -
      Date.parse(cancelAtIso)) /
    60000;
  const isStudentLeaveWithin3h =
    responsibility === "学员" &&
    cancelKind === "学员请假" &&
    Number.isFinite(cancelLeadMinutes) &&
    cancelLeadMinutes < 180;
  const effectiveWaiverMode: "none" | "entitlement" | "leader_override" =
    !isStudentLeaveWithin3h
      ? "none"
      : waiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : waiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";
  const plannedCancelUnits =
    lesson.plannedUnits ?? scheduleUnits(lesson.duration) ?? 1;
  const charge =
    editing === "cancel"
      ? cancellationCharge(
          lesson,
          responsibility,
          cancelKind,
          effectiveWaiverMode !== "none",
          cancelAtIso,
        )
      : undefined;
  const dirty =
    editing === "cancel"
      ? !!reason.trim() ||
        responsibility !== "学员" ||
        waiverMode !== "none" ||
        cancelKind !== "学员请假"
      : editing === "incident"
        ? !!reason.trim() || !!incidentMinutes.trim()
        : editing === "correct" &&
        (!!reason.trim() ||
          deduct !== (lesson.deducted || pending) ||
          (editableFacts &&
            (attendance !== lesson.attendance || result !== lesson.status)) ||
          units !==
            (lesson.confirmedUnits === undefined
              ? ""
              : String(lesson.confirmedUnits)));
  function requestClose(action: "close" | "back") {
    if (dirty) {
      setDiscard(action);
      return;
    }
    setEditing(null);
    setError("");
    if (action === "close") onClose();
  }
  function startCorrect() {
    if (!lesson) return;
    setEditing("correct");
    setError("");
    setReason("");
    setDeduct(lesson.deducted || lesson.status === "待确认" || overdueUnstarted);
    setUnits(
      lesson.confirmedUnits === undefined
        ? overdueUnstarted
          ? String(lesson.plannedUnits ?? scheduleUnits(lesson.duration) ?? 1)
          : ""
        : String(lesson.confirmedUnits),
    );
    setAttendance(lesson.attendance);
    setResult(lesson.status === "缺席" ? "缺席" : "已完成");
  }
  async function save() {
    if (!lesson || !editing || saving) return;
    setError("");
    if (editing === "incident") {
      const timedIncident = incidentReason === "老师迟到" || incidentReason === "老师早退";
      if (!reason.trim()) {
        setError("请填写异常核实说明");
        return;
      }
      if (
        timedIncident &&
        (!incidentMinutes.trim() ||
          !Number.isInteger(Number(incidentMinutes)) ||
          Number(incidentMinutes) < 0)
      ) {
        setError("请填写非负整数异常分钟数");
        return;
      }
      if (
        incidentDeduct &&
        (!incidentUnits.trim() ||
          !Number.isFinite(Number(incidentUnits)) ||
          Number(incidentUnits) <= 0)
      ) {
        setError("请填写大于 0 的扣课数量");
        return;
      }
      setSaving(true);
      try {
        await act({
          type: "lesson.incident",
          id: lesson.id,
          reason: incidentReason,
          ...(timedIncident ? { minutes: Number(incidentMinutes) } : {}),
          note: reason.trim(),
          deduct: incidentDeduct,
          ...(incidentDeduct ? { units: Number(incidentUnits) } : {}),
        });
        if (!mounted.current) return;
        toast(
          incidentDeduct
            ? "课程异常已登记并完成扣课"
            : "课程异常已登记，本节不扣课时",
        );
        setEditing(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "异常登记失败");
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!reason.trim()) {
      setError(
        editing === "cancel" ? "请填写取消原因" : "请填写更正或确认原因",
      );
      return;
    }
    if (
      editing === "correct" &&
      deduct &&
      (!units.trim() || !Number.isFinite(Number(units)) || Number(units) <= 0)
    ) {
      setError("请填写已核实的扣课数量");
      return;
    }
    setSaving(true);
    try {
      if (editing === "cancel") {
        if (!canChange) throw new Error("这节课当前无法取消");
        const cancelledIso = cancelledAt
          ? cancelledAt.length === 16
            ? `${cancelledAt}:00+08:00`
            : cancelledAt
          : undefined;
        await act({
          type: "lesson.cancel",
          id: lesson.id,
          reason,
          responsibility,
          kind: cancelKind,
          waived: effectiveWaiverMode !== "none",
          waiverMode: effectiveWaiverMode,
          ...(cancelledIso ? { cancelledAt: cancelledIso } : {}),
        });
        if (!mounted.current) return;
        toast(`${student?.name} ${lesson.date} ${lesson.time} 的课程已取消`);
        if (cancelDirectly) onClose();
      } else if (pending || overdueUnstarted) {
        await act({
          type: "lesson.resolve",
          ids: [lesson.id],
          decision: deduct
            ? lesson.attendance === "学员缺席"
              ? "缺席"
              : "扣课"
            : "不扣",
          ...(overdueUnstarted ? { conclusion: "正常上课" } : {}),
          reason,
          ...(deduct ? { units: Number(units) } : {}),
        });
        toast("课程结果已确认");
      } else {
        await act({
          type: "lesson.correct",
          id: lesson.id,
          deduct,
          reason,
          ...(editableFacts ? { attendance, result } : {}),
          ...(deduct ? { units: Number(units) } : {}),
        });
        toast("课程结果已更正");
      }
      setEditing(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "操作未完成，请检查填写内容",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Drawer
        open
        onClose={() => saving ? onClose() : requestClose("close")}
        title={cancelDirectly ? "取消课程" : "课程详情"}
        width={620}
        footer={
          editing ? (
            <div className={editing === "cancel" ? "sc-cancel-footer" : undefined}>
              {editing === "cancel" && (
                <div className="sc-cancel-charge-summary">
                  {effectiveWaiverMode === "entitlement" && (
                    <Badge tone="info">使用免扣权益</Badge>
                  )}
                  {effectiveWaiverMode === "leader_override" && (
                    <Badge tone="info">组长特批免扣</Badge>
                  )}
                  <small>
                    {charge === undefined
                      ? "本次不调整课时"
                      : `预计扣除 ${charge} 课时`}
                  </small>
                </div>
              )}
              <div className="sc-cancel-footer-actions">
                <Button onClick={() => saving ? onClose() : requestClose(cancelDirectly ? "close" : "back")}>
                  {cancelDirectly ? "关闭" : "返回详情"}
                </Button>
                <Button
                  loading={saving}
                  variant={editing === "cancel" ? "danger-solid" : "primary"}
                  onClick={save}
                >
                  {saving ? (editing === "cancel" ? "正在取消课程" : "正在保存") : editing === "cancel"
                      ? "确认取消课程"
                      : editing === "incident"
                        ? "提交异常登记"
                        : pending || overdueUnstarted
                          ? "确认课程结果"
                          : "保存更正"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {lesson.status !== "已取消" && (can("lesson.confirm") || can("lesson.correct")) && (
                <Button
                  onClick={() => {
                    const initialReason = lesson.incident?.reason || "学员缺席";
                    setEditing("incident");
                    setIncidentReason(initialReason);
                    setIncidentMinutes(
                      lesson.incident?.minutes != null ? String(lesson.incident.minutes) : "",
                    );
                    setIncidentDeduct(defaultIncidentDeduct(initialReason, lesson));
                    setIncidentUnits(
                      String(
                        lesson.confirmedUnits ??
                          lesson.plannedUnits ??
                          scheduleUnits(lesson.duration) ??
                          1,
                      ),
                    );
                    setReason("");
                    setError("");
                  }}
                >
                  异常登记
                </Button>
              )}
              {canChange && onReschedule && (
                <Button
                  onClick={() => {
                    onClose();
                    onReschedule(lesson.id);
                  }}
                >
                  调课
                </Button>
              )}
              {canChange && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setEditing("cancel");
                    setReason("");
                    setError("");
                    setResponsibility("学员");
                  }}
                >
                  取消课程
                </Button>
              )}
              {canCorrect && (
                <Button variant="primary" onClick={startCorrect}>
                  {pending ? "确认课时" : overdueUnstarted ? "人工确认完课" : "更正结果"}
                </Button>
              )}
              <Button onClick={() => requestClose("close")}>关闭</Button>
            </>
          )
        }
      >
        <div className="stack sc-lesson-drawer">
          {editing !== "cancel" && (
            <>
              <div className="sc-cancel-summary-card">
                <div className="sc-cancel-summary-head">
                  <h3>课程信息</h3>
                  <div className="sc-detail-badges">
                    <Badge
                      tone={
                        lesson.status === "已取消"
                          ? "neutral"
                          : lesson.status === "已完成"
                            ? "success"
                            : "info"
                      }
                    >
                      {lesson.status}
                    </Badge>
                    {(() => {
                      const cancelTag = adminCancellationAbsenceTag(lesson);
                      return cancelTag ? (
                        <Badge tone={cancelTag === "已豁免" ? "info" : "warning"}>
                          {cancelTag}
                        </Badge>
                      ) : null;
                    })()}
                    {lesson.conflict && (
                      <Badge tone="danger">{lessonConflictLabel(data, lesson)}</Badge>
                    )}
                    {requiresPostClassPhoto(lesson) && !hasPostClassPhoto(data.reports, lesson.id) ? (
                      <Badge tone="warning">待老师传图</Badge>
                    ) : null}
                  </div>
                </div>
                <dl className="sc-cancel-summary-grid">
                  <div>
                    <dt>学员</dt>
                    <dd>{student?.name || "未关联学员"}</dd>
                  </div>
                  <div>
                    <dt>上课时间</dt>
                    <dd>
                      {lesson.date} {weekdayLabel(lesson.date)} {lesson.time}–
                      {lessonEnd(lesson.time, lesson.duration)}
                    </dd>
                  </div>
                  <div>
                    <dt>教学老师</dt>
                    <dd>{teacherName(data, lesson.teacherId)}</dd>
                  </div>
                  <div>
                    <dt>课程教材</dt>
                    <dd>{lesson.material || "未填写"}</dd>
                  </div>
                  <div>
                    <dt>课程类型</dt>
                    <dd>{lesson.kind}</dd>
                  </div>
                  <div>
                    <dt>课程时长</dt>
                    <dd>{lesson.duration} 分钟</dd>
                  </div>
                  <div>
                    <dt>ClassIn 同步</dt>
                    <dd className="row wrap">
                      <Badge
                        tone={
                          lesson.syncState === "completed"
                            ? "success"
                            : lesson.syncState === "failed" || lesson.sync === "未同步"
                              ? "danger"
                              : lesson.syncState === "uncertain" || lesson.syncState === "blocked" || lesson.sync === "处理中"
                                ? "warning"
                                : "neutral"
                        }
                      >
                        {lessonSyncCategory(lesson)}
                      </Badge>
                      <CourseSyncLink lesson={lesson} detail />
                      {(hasSyncIssue(lesson) ||
                        lesson.syncState === "uncertain" ||
                        lesson.syncState === "blocked") &&
                      lesson.syncReason ? (
                        <small className="muted">{lessonSyncReason(lesson)}</small>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt>出勤情况</dt>
                    <dd>
                      {lesson.status === "未开始"
                        ? "待上课"
                        : lesson.status === "已取消"
                          ? (() => {
                              const cancelTag = adminCancellationAbsenceTag(lesson);
                              const waiverText = cancellationWaiverLabel(lesson.cancellation);
                              return cancelTag === "已豁免"
                                ? `已豁免（${waiverText === "教务组长特批免扣" ? "教务组长特批免扣" : waiverText === "已使用免扣课时权益" ? "已使用免扣课时权益" : "免扣学员课时"}）`
                                : cancelTag === "学员缺席"
                                  ? "学员缺席（课前 3 小时内取消）"
                                  : "课程已取消";
                            })()
                          : isAwaitingAttendanceReceipt(lesson)
                            ? "待回传"
                            : lesson.attendance}
                    </dd>
                  </div>
                  <div>
                    <dt>课时结果</dt>
                    <dd>{lessonCharge(lesson)}</dd>
                  </div>
                </dl>
              </div>
              {lesson.conflict && (
                <div className="sc-detail-alert is-danger" role="status">
                  <div className="sc-detail-alert-head">
                    <AlertTriangle size={15} />
                    <strong>排课冲突</strong>
                  </div>
                  <p className="sc-detail-alert-body">
                    冲突说明：{lessonConflictReasons(data, lesson).join("；") || lessonConflictLabel(data, lesson)}，请及时与老师和学员协调调课或取消。
                  </p>
                </div>
              )}
              {(() => {
                const pendingReasons = pendingConfirmationReasons(lesson, data.reports);
                if (!pendingReasons.length) return null;
                return (
                  <div className="sc-detail-alert is-warning">
                    <div className="sc-detail-alert-head">
                      <Clock3 size={15} />
                      <strong>待确认原因</strong>
                    </div>
                    {pendingReasons.length === 1 ? (
                      <p className="sc-detail-alert-body">{pendingReasons[0]}</p>
                    ) : (
                      <ul className="sc-detail-alert-list">
                        {pendingReasons.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })()}
              {lesson.incident && (
                <div className="sc-detail-alert is-warning">
                  <div className="sc-detail-alert-head">
                    <ShieldAlert size={15} />
                    <strong>
                      异常记录 · {lesson.incident.reason}
                      {lesson.incident.minutes != null ? `（${lesson.incident.minutes} 分钟）` : ""}
                    </strong>
                  </div>
                  <p className="sc-detail-alert-body">{lesson.incident.note}</p>
                  <small className="sc-detail-alert-meta">
                    登记人：{lesson.incident.operator}
                  </small>
                </div>
              )}
              {lesson.status === "已取消" && lesson.cancellation && (() => {
                const lead = studentCancellationLeadMinutes(lesson);
                const waiverText = cancellationWaiverLabel(lesson.cancellation);
                return (
                  <div
                    className={`sc-detail-alert ${lesson.cancellation.waived ? "is-info" : "is-neutral"}`}
                  >
                    <div className="sc-detail-alert-head">
                      <Info size={15} />
                      <strong>取消记录 · {lesson.cancellation.kind}</strong>
                    </div>
                    <p className="sc-detail-alert-body">
                      {lead !== null ? `（${formatCancellationLead(lead)}）` : "课程已取消"}
                      {waiverText ? ` · ${waiverText}` : ""}
                    </p>
                  </div>
                );
              })()}
            </>
          )}
          {editing === "incident" && (
            <section {...(saving ? { inert: "" } : {})} className="sc-editor">
              <h3>登记课程异常</h3>
              <Field label="异常类型" required>
                <Select
                  value={incidentReason}
                  onValueChange={(value) => {
                    setIncidentReason(value);
                    setIncidentDeduct(defaultIncidentDeduct(value, lesson));
                  }}
                >
                  {[
                    "学员缺席",
                    "老师缺席",
                    "老师迟到",
                    "老师早退",
                    "老师网络故障",
                    "学员网络故障",
                    "教材错误或重复",
                    "其他异常",
                  ].map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
              {(incidentReason === "老师迟到" || incidentReason === "老师早退") && (
                <Field label="异常分钟数" required>
                  <input
                    aria-label="异常分钟数"
                    type="number"
                    min="0"
                    step="1"
                    value={incidentMinutes}
                    onChange={(event) => setIncidentMinutes(event.target.value)}
                  />
                </Field>
              )}
              <Field
                label="课时处理"
                required
                hint={
                  incidentReason === "老师缺席"
                    ? "老师缺席不扣学员课时，提交后将自动退回或免扣并结束本节确认"
                    : "登记异常时同步定论扣课结果，提交后不再停留「待确认」"
                }
              >
                <Select
                  value={incidentDeduct ? "扣课" : "不扣"}
                  onValueChange={(value) => {
                    if (incidentReason === "老师缺席" && value === "扣课") return;
                    setIncidentDeduct(value === "扣课");
                  }}
                >
                  {(incidentReason !== "老师缺席"
                    ? [
                        { value: "扣课", label: "扣课" },
                        { value: "不扣", label: "不扣课时" },
                      ]
                    : [{ value: "不扣", label: "不扣课时" }]
                  ).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {incidentDeduct && (
                <Field label="扣课数量" required>
                  <input
                    aria-label="异常扣课数量"
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={incidentUnits}
                    onChange={(event) => setIncidentUnits(event.target.value)}
                  />
                </Field>
              )}
              <Field label="异常核实说明" required>
                <textarea
                  aria-label="异常核实说明"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="填写核实情况、沟通依据或后续处理建议"
                />
              </Field>
            </section>
          )}
          {editing === "correct" && (
            <section {...(saving ? {inert:""}: {})} className="sc-editor">
              <h3>{pending ? "确认本节课时" : overdueUnstarted ? "人工确认完课" : "更正本节记录"}</h3>
              {editableFacts && (
                <>
                  <p className="sc-caption">
                    原记录：{lesson.status} · {lesson.attendance}
                  </p>
                  <Field label="课程结果">
                    <Select
                      value={result}
                      onValueChange={(value) => {
                        if (value === "已完成" || value === "缺席")
                          setResult(value);
                      }}
                    >
                      <option value="已完成">已完成</option>
                      <option value="缺席">缺席</option>
                    </Select>
                  </Field>
                  <Field label="出勤情况">
                    <Select
                      value={attendance}
                      onValueChange={(value) => {
                        const parsed =
                          lessonSchema.shape.attendance.safeParse(value);
                        if (parsed.success) setAttendance(parsed.data);
                      }}
                    >
                      {lessonSchema.shape.attendance.options.map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </Select>
                  </Field>
                </>
              )}
              <Field label="课时处理">
                <Select
                  value={deduct ? "扣课" : "不扣"}
                  onValueChange={(value) => setDeduct(value === "扣课")}
                >
                  <option value="扣课">扣课</option>
                  <option value="不扣">不扣课时</option>
                </Select>
              </Field>
              {deduct && (
                <Field
                  label="本节扣课数量"
                  required
                  hint="按已核实的数量填写。"
                >
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={units}
                    onChange={(event) => setUnits(event.target.value)}
                  />
                </Field>
              )}
              <p className="sc-balance">
                原结果：{lessonCharge(lesson)}
                {previewBalance === undefined
                  ? "；余额尚无法核算"
                  : `；确认后余额 ${previewBalance} 课时（当前 ${currentBalance}）`}
              </p>
              <Field label={pending || overdueUnstarted ? "确认说明" : "更正原因"} required>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            </section>
          )}
          <ClassInOperationFeedback studentId={lesson.studentId} lessonId={lesson.id} />
          {editing === "cancel" && (
            <>
              <div className="sc-cancel-summary-card">
                <div className="sc-cancel-summary-head">
                  <h3>课程信息</h3>
                  {cancelDirectly && candidateLessons.length > 1 && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setPickedLessonId(null);
                        setEditing(null);
                        setWaiverMode("none");
                        setReason("");
                        setError("");
                      }}
                    >
                      更换课程
                    </Button>
                  )}
                </div>
                <dl className="sc-cancel-summary-grid">
                  <div>
                    <dt>学员</dt>
                    <dd>{student?.name || "未关联学员"}</dd>
                  </div>
                  <div>
                    <dt>上课时间</dt>
                    <dd>
                      {lesson.date} {weekdayLabel(lesson.date)} {lesson.time}–
                      {lessonEnd(lesson.time, lesson.duration)}
                    </dd>
                  </div>
                  <div>
                    <dt>教学老师</dt>
                    <dd>{teacherName(data, lesson.teacherId)}</dd>
                  </div>
                  <div>
                    <dt>课程教材</dt>
                    <dd>{lesson.material || "未填写"}</dd>
                  </div>
                  <div>
                    <dt>课程类型</dt>
                    <dd>{lesson.kind}</dd>
                  </div>
                  <div>
                    <dt>课程时长</dt>
                    <dd>{lesson.duration} 分钟</dd>
                  </div>
                  <div>
                    <dt>ClassIn 同步</dt>
                    <dd className="row wrap">
                      <Badge
                        tone={
                          lesson.syncState === "completed"
                            ? "success"
                            : lesson.syncState === "failed" || lesson.sync === "未同步"
                              ? "danger"
                              : lesson.syncState === "uncertain" || lesson.syncState === "blocked" || lesson.sync === "处理中"
                                ? "warning"
                                : "neutral"
                        }
                      >
                        {lessonSyncCategory(lesson)}
                      </Badge>
                      <CourseSyncLink lesson={lesson} detail />
                      {(hasSyncIssue(lesson) ||
                        lesson.syncState === "uncertain" ||
                        lesson.syncState === "blocked") &&
                      lesson.syncReason ? (
                        <small className="muted">{lessonSyncReason(lesson)}</small>
                      ) : null}
                    </dd>
                  </div>
                </dl>
              </div>
              <section {...(saving ? { inert: "" } : {})} className="sc-cancel-form">
                <div className="sc-cancel-grid-2">
                  <Field label="取消原因方" required>
                    <Select
                      value={responsibility}
                      onValueChange={(value) => {
                        if (
                          value === "学员" ||
                          value === "老师" ||
                          value === "平台"
                        ) {
                          setResponsibility(value);
                          setCancelKind(
                            value === "学员"
                              ? "学员请假"
                              : value === "老师"
                                ? "老师取消"
                                : "误操作",
                          );
                          setWaiverMode("none");
                        }
                      }}
                    >
                      <option>学员</option>
                      <option>老师</option>
                      <option>平台</option>
                    </Select>
                  </Field>
                  <Field label="取消类型" required>
                    <Select
                      value={cancelKind}
                      onValueChange={(value) => {
                        setCancelKind(value);
                        if (value !== "学员请假") setWaiverMode("none");
                      }}
                    >
                      {(responsibility === "学员"
                        ? ["学员请假", "换老师", "换时间", "停课"]
                        : responsibility === "老师"
                          ? ["老师取消", "老师缺席", "教材错误或重复"]
                          : ["误操作", "其他"]
                      ).map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {responsibility === "学员" && cancelKind === "学员请假" && (() => {
                  const isOver3h =
                    Number.isFinite(cancelLeadMinutes) && cancelLeadMinutes >= 180;
                  const stateClass = isOver3h
                    ? "is-free"
                    : entitlement.remaining > 0
                      ? "is-within"
                      : "is-exhausted";
                  return (
                    <div className={`sc-entitlement-card ${stateClass}`}>
                      {isOver3h ? (
                        <>
                          <div className="sc-entitlement-head">
                            <CheckCircle2 size={16} />
                            <strong>提前 3 小时以上取消 · 不扣学员课时</strong>
                          </div>
                          <p className="sc-entitlement-desc">
                            不消耗免扣课时权益，当前剩余 {entitlement.remaining} /{" "}
                            {entitlement.granted} 次（{formatEntitlementUsage(entitlement)}
                            ）。
                          </p>
                        </>
                      ) : entitlement.remaining > 0 ? (
                        <>
                          <div className="sc-entitlement-head">
                            <Clock3 size={16} />
                            <strong>
                              课前 3 小时内取消 · 默认扣除 {plannedCancelUnits} 课时
                            </strong>
                          </div>
                          <p className="sc-entitlement-desc">
                            免扣课时权益剩余 {entitlement.remaining} /{" "}
                            {entitlement.granted} 次（{formatEntitlementUsage(entitlement)}）
                            {entitlement.shared ? "，共享订单共用" : ""}。
                          </p>
                          <label className="sc-waiver-check">
                            <input
                              type="checkbox"
                              checked={effectiveWaiverMode === "entitlement"}
                              onChange={(event) =>
                                setWaiverMode(event.target.checked ? "entitlement" : "none")
                              }
                            />
                            <span>
                              使用 1 次免扣课时权益（本节不扣课时，使用后剩余{" "}
                              {Math.max(0, entitlement.remaining - 1)} 次）
                            </span>
                          </label>
                        </>
                      ) : (
                        <>
                          <div className="sc-entitlement-head">
                            <ShieldAlert size={16} />
                            <strong>
                              {entitlement.granted > 0
                                ? "课前 3 小时内取消 · 免扣课时权益已用完"
                                : "课前 3 小时内取消 · 暂无免扣课时权益"}
                            </strong>
                          </div>
                          <p className="sc-entitlement-desc">
                            {canExtraWaive
                              ? `默认扣除 ${plannedCancelUnits} 课时`
                              : `将扣除 ${plannedCancelUnits} 课时`}
                            ，当前剩余 0 / {entitlement.granted} 次（
                            {formatEntitlementUsage(entitlement)}）
                            {entitlement.shared ? "，共享订单共用" : ""}。
                          </p>
                          {canExtraWaive ? (
                            <label className="sc-waiver-check">
                              <input
                                type="checkbox"
                                checked={effectiveWaiverMode === "leader_override"}
                                onChange={(event) =>
                                  setWaiverMode(
                                    event.target.checked ? "leader_override" : "none",
                                  )
                                }
                              />
                              <span>
                                教务组长特批免扣课时（本节不扣课时，请在取消原因中写明依据）
                              </span>
                            </label>
                          ) : (
                            <p className="sc-entitlement-note">
                              如需特批免扣，请联系教务组长或管理员操作。
                            </p>
                          )}
                        </>
                      )}
                      {!isOver3h &&
                        Number.isFinite(cancelLeadMinutes) &&
                        cancelLeadMinutes < 30 &&
                        effectiveWaiverMode !== "none" && (
                          <p className="sc-entitlement-subnote">
                            当前时段取消，老师与 SO 仍按 50% 计薪，平台承担成本。
                          </p>
                        )}
                    </div>
                  );
                })()}
                <Field label="实际取消时间（北京时间，选填）" hint="补录取消或核对课前时间差时填写，留空按当前操作时间计算。">
                  <input
                    aria-label="实际取消时间"
                    type="datetime-local"
                    value={cancelledAt}
                    onChange={(event) => setCancelledAt(event.target.value)}
                  />
                </Field>
                <Field label="取消原因" required>
                  <textarea
                    placeholder="填写请假或取消原因；组长特批免扣请写明特批依据"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Field>
              </section>
            </>
          )}
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          {!editing && (
            <>
              <section className="sc-detail-section">
                <h3>教材进度</h3>
                {report ? (
                  <div className="sc-report">
                    <strong>{report.material}</strong>
                    {report.screenshot ? (
                      <button
                        type="button"
                        style={{
                          border: 0,
                          background: "transparent",
                          padding: 0,
                          cursor: "zoom-in",
                        }}
                        onClick={() => setLightboxSrc(report.screenshot!)}
                      >
                        <img
                          src={report.screenshot}
                          width={240}
                          alt="当节教材结束页"
                          style={{
                            borderRadius: 10,
                            border: "1px solid var(--ct-gray-200)",
                            display: "block",
                          }}
                        />
                      </button>
                    ) : null}
                    <p className="muted">
                      {report.date} · {teacherName(data, report.teacherId)}
                    </p>
                    {report.recordedAt && (
                      <small className="muted">
                        提交于 {reportSubmittedAt(report.recordedAt)}
                      </small>
                    )}
                    {report.rating > 0 && <p>评分：{report.rating} 分</p>}
                    {report.comment && <p>{report.comment}</p>}
                  </div>
                ) : (
                  <p className="muted">尚未上传本节教材进度图</p>
                )}
              </section>
              <section className="sc-detail-section">
                <h3>课程备注</h3>
                {lesson.note ? (
                  <p className="sc-note-text">{lesson.note}</p>
                ) : (
                  <p className="muted">暂无备注</p>
                )}
              </section>
              {changes.length > 0 && (
                <section className="sc-detail-section">
                  <h3>变更记录</h3>
                  <ol className="sc-change-timeline">
                    {changes.map((change) => {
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
                                {formatChangeTimestamp(change.recordedAt, change.date)}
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
                </section>
              )}
            </>
          )}
        </div>
      </Drawer>
      <ImageLightbox
        src={lightboxSrc}
        caption={report ? `${report.material} · ${lesson.date} ${lesson.time}` : undefined}
        onClose={() => setLightboxSrc(null)}
      />
      <Modal
        open={discard !== null}
        onClose={() => setDiscard(null)}
        title="放弃本次修改？"
        description="尚未保存的内容将不会保留。"
        footer={
          <>
            <Button onClick={() => setDiscard(null)}>继续编辑</Button>
            <Button
              variant="danger"
              onClick={() => {
                const close = discard === "close";
                setDiscard(null);
                setEditing(null);
                setError("");
                if (close) onClose();
              }}
            >
              放弃修改
            </Button>
          </>
        }
      >
        <p>可以继续编辑并保存，或放弃本次修改。</p>
      </Modal>
    </>
  );
}
