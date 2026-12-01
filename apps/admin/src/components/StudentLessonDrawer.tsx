import {
  CheckCircle2,
  ChevronRight,
  Clock3,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { operationsNow } from "@crazytalk/shared";
import ClassInOperationFeedback from "./ClassInOperationFeedback";
import { formatStudentProgress } from "@crazytalk/shared";
import { useEffect, useRef, useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  type Lesson,
  cancellationCharge,
  canChangeStudentLesson,
  teacherName,
  lessonSchema,
  canSubmitLessonReport,
  adminCancellationAbsenceTag,
  studentCancellationLeadMinutes,
  formatCancellationLead,
  requiresPostClassPhoto,
  hasPostClassPhoto,
  getStudentCancelEntitlement,
  scheduleUnits,
} from "@crazytalk/shared";
import { ImageLightbox } from "./ImageLightbox";
import {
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

function cancellationWaiverLabel(cancellation?: Lesson["cancellation"]) {
  if (!cancellation?.waived) return "";
  if (cancellation.waiverType === "leader_override") return "教务组长特批免扣";
  if (cancellation.waiverType === "entitlement") return "已使用新购免扣权益";
  return "已豁免学员扣课";
}

export function StudentLessonDrawer({
  lessonId,
  studentId,
  candidateLessonIds,
  onClose,
  onReschedule,
  cancelDirectly = false,
  showStudentInDetails = false,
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
    "correct" | "cancel" | "report" | "incident" | null
  >(null);
  const [incidentReason, setIncidentReason] = useState("学员缺席");
  const [incidentMinutes, setIncidentMinutes] = useState("");
  const [deduct, setDeduct] = useState(true);
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const [reportMaterial, setReportMaterial] = useState("");
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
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
                  ? `3 小时内新购免扣权益剩余 ${entitlement.remaining} / ${entitlement.granted} 次（已用 ${entitlement.used} 次）`
                  : "请选择要取消的课程，进入下一步确认扣课与原因"}
              </p>
            </div>
            <span className="sc-cancel-banner-art" aria-hidden="true">
              <Sparkles size={22} />
            </span>
          </div>
          <div className="sc-cancel-pick-list">
            {candidateLessons.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className="sc-cancel-pick-card"
                aria-label={`${item.date} ${item.time} ${teacherName(data, item.teacherId)}`}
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
                <div className="sc-cancel-pick-main">
                  <strong className="sc-cancel-pick-title">
                    {item.time}–{lessonEnd(item.time, item.duration)} ·{" "}
                    {weekdayLabel(item.date)}
                  </strong>
                  <span className="sc-cancel-pick-sub">
                    {item.material || "未填写教材"} · {item.kind}
                  </span>
                  <div className="sc-cancel-pick-meta">
                    <span className="sc-cancel-pick-teacher">
                      {teacherName(data, item.teacherId)}
                    </span>
                    <span className="sc-cancel-pick-dur">
                      {" "}
                      / {item.duration} 分钟
                    </span>
                  </div>
                </div>
                <div className="sc-cancel-pick-aside">
                  <div
                    className={`sc-cancel-date-tile is-tone-${index % 4}`}
                    aria-hidden="true"
                  >
                    <small>{Number(item.date.slice(5, 7))}月</small>
                    <strong>{Number(item.date.slice(8, 10))}</strong>
                  </div>
                  <ChevronRight size={16} className="sc-cancel-pick-arrow" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </Drawer>
    );
  }
  if (!lesson) return null;
  const student = data.students.find((item) => item.id === lesson.studentId);
  const report = data.reports.find((item) => item.lessonId === lesson.id);
  const changes = data.events
    .filter(
      (event) =>
        event.relatedType === "lesson" && event.relatedId === lesson.id,
    )
    .slice()
    .reverse();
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
  const editableFacts = lesson.status === "已完成" || lesson.status === "缺席";
  const canCorrect =
    lesson.date <= DEMO_TODAY &&
    lesson.status !== "未开始" &&
    can(pending ? "lesson.confirm" : "lesson.correct");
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
        : waiverMode === "leader_override" && canExtraWaive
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
    if (
      dirty ||
      (editing === "report" &&
        (reason.trim() ||
          reportMaterial !== report?.material ||
          reportFrom !== report?.from ||
          reportTo !== report?.to))
    ) {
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
    setDeduct(lesson.deducted || lesson.status === "待确认");
    setUnits(
      lesson.confirmedUnits === undefined ? "" : String(lesson.confirmedUnits),
    );
    setAttendance(lesson.attendance);
    setResult(lesson.status === "缺席" ? "缺席" : "已完成");
  }
  async function save() {
    if (!lesson || !editing || saving) return;
    if (editing === "report") {
      if (!report) return;
      if (!reportMaterial.trim() || !reportTo.trim() || !reason.trim()) {
        setError("请填写教材、结束页码和更正原因");
        return;
      }
      setError("");
      setSaving(true);
      try {
        await act({
          type: "report.correct",
          id: report.id,
          material: reportMaterial,
          from: reportFrom,
          to: reportTo,
          reason,
        });
        toast("教材进度已更正");
        setEditing(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "保存未完成，请重试");
      } finally {
        setSaving(false);
      }
      return;
    }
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
      setSaving(true);
      try {
        await act({
          type: "lesson.incident",
          id: lesson.id,
          reason: incidentReason,
          ...(timedIncident ? { minutes: Number(incidentMinutes) } : {}),
          note: reason.trim(),
        });
        if (!mounted.current) return;
        toast("课程异常已登记");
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
      } else if (pending) {
        await act({
          type: "lesson.resolve",
          ids: [lesson.id],
          decision: deduct
            ? lesson.attendance === "学员缺席"
              ? "缺席"
              : "扣课"
            : "不扣",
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
        description={showStudentInDetails ? undefined : `${student?.name || "学员"} · ${lesson.date} ${lesson.time}`}
        width={620}
        footer={
          editing ? (
            <div className={editing === "cancel" ? "sc-cancel-footer" : undefined}>
              {editing === "cancel" && (
                <div className="sc-cancel-charge-summary">
                  {effectiveWaiverMode === "entitlement" && (
                    <Badge tone="info">使用新购免扣权益</Badge>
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
                  {saving ? (editing === "cancel" ? "正在取消课程" : "正在保存") : editing === "report"
                    ? "保存教材进度"
                    : editing === "cancel"
                      ? "确认取消课程"
                      : editing === "incident"
                        ? "提交异常登记"
                        : pending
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
                    setEditing("incident");
                    setIncidentReason(lesson.incident?.reason || "学员缺席");
                    setIncidentMinutes(lesson.incident?.minutes != null ? String(lesson.incident.minutes) : "");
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
                  {pending ? "确认课时" : "更正结果"}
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
              <div className="row">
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
                <Badge tone={lesson.kind === "固定课" ? "info" : "neutral"}>{lesson.kind}</Badge>
                {requiresPostClassPhoto(lesson) && !hasPostClassPhoto(data.reports, lesson.id) ? (
                  <Badge tone="warning">待老师传图</Badge>
                ) : null}
              </div>
              {lesson.status === "已取消" && lesson.cancellation && (() => {
                const lead = studentCancellationLeadMinutes(lesson);
                const waiverText = cancellationWaiverLabel(lesson.cancellation);
                return (
                  <div className="notice">
                    <span>
                      取消记录：{lesson.cancellation.kind}
                      {lead !== null ? `（${formatCancellationLead(lead)}）` : ""}
                      {waiverText ? ` · ${waiverText}` : ""}
                    </span>
                  </div>
                );
              })()}
              {lesson.incident && (
                <div className="notice">
                  <span>
                    异常记录：{lesson.incident.reason}
                    {lesson.incident.minutes != null ? `（${lesson.incident.minutes} 分钟）` : ""} ·{" "}
                    {lesson.incident.note} · {lesson.incident.operator}
                  </span>
                </div>
              )}
              <dl className="sc-facts">
                {showStudentInDetails && (
                  <div>
                    <dt>学员</dt>
                    <dd>{student?.name || "未关联学员"}</dd>
                  </div>
                )}
                <div>
                  <dt>上课时间</dt>
                  <dd>
                    {lesson.date} {lesson.time}–
                    {lessonEnd(lesson.time, lesson.duration)}
                  </dd>
                </div>
                <div>
                  <dt>时长</dt>
                  <dd>{lesson.duration} 分钟</dd>
                </div>
                <div>
                  <dt>上课老师</dt>
                  <dd>{teacherName(data, lesson.teacherId)}</dd>
                </div>
                <div>
                  <dt>教材</dt>
                  <dd>{lesson.material || "未填写"}</dd>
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
                              ? `已豁免（${waiverText === "教务组长特批免扣" ? "教务组长特批免扣" : waiverText === "已使用新购免扣权益" ? "已使用新购免扣权益" : "免扣学员课时"}）`
                              : cancelTag === "学员缺席"
                                ? "学员缺席（课前 3 小时内取消）"
                                : "课程已取消";
                          })()
                        : lesson.attendance}
                  </dd>
                </div>
                <div>
                  <dt>课时结果</dt>
                  <dd>{lessonCharge(lesson)}</dd>
                </div>
              </dl>
            </>
          )}
          {editing === "incident" && (
            <section {...(saving ? { inert: "" } : {})} className="sc-editor">
              <h3>登记课程异常</h3>
              <Field label="异常类型" required>
                <Select value={incidentReason} onValueChange={setIncidentReason}>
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
          {editing === "report" && (
            <section {...(saving ? {inert:""}: {})} className="sc-editor">
              <h3>更正教材进度</h3>
              <Field label="更正教材" required>
                <input
                  value={reportMaterial}
                  onChange={(event) => setReportMaterial(event.target.value)}
                />
              </Field>
              <Field label="起始页码／章节">
                <input
                  value={reportFrom}
                  onChange={(event) => setReportFrom(event.target.value)}
                />
              </Field>
              <Field label="结束页码／章节" required>
                <input
                  value={reportTo}
                  onChange={(event) => setReportTo(event.target.value)}
                />
              </Field>
              <Field label="进度更正原因" required>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            </section>
          )}
          {editing === "correct" && (
            <section {...(saving ? {inert:""}: {})} className="sc-editor">
              <h3>{pending ? "确认本节课时" : "更正本节记录"}</h3>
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
              <Field label={pending ? "确认说明" : "更正原因"} required>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            </section>
          )}
          <ClassInOperationFeedback studentId={lesson.studentId}/>
          {editing === "cancel" && (
            <>
              <div className="sc-cancel-summary-card">
                <div className="sc-cancel-summary-head">
                  <div>
                    <strong>
                      {lesson.date}（{weekdayLabel(lesson.date)}）{lesson.time}–
                      {lessonEnd(lesson.time, lesson.duration)}
                    </strong>
                    <span>
                      {teacherName(data, lesson.teacherId)} ·{" "}
                      {lesson.material || "未填写教材"} · {lesson.duration} 分钟
                    </span>
                  </div>
                  <div className="row">
                    <Badge tone={lesson.kind === "固定课" ? "info" : "neutral"}>
                      {lesson.kind}
                    </Badge>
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
                </div>
              </div>
              <section {...(saving ? { inert: "" } : {})} className="sc-editor sc-cancel-editor">
                <div className="sc-cancel-grid-2">
                  <Field label="取消原因方">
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
                  <Field label="取消类型">
                    <Select
                      value={cancelKind}
                      onValueChange={(value) => {
                        setCancelKind(value);
                        if (value !== "学员请假") setWaiverMode("none");
                      }}
                    >
                      {(responsibility === "学员"
                        ? ["学员请假", "换老师", "换时间", "停课", "已核实网络故障"]
                        : responsibility === "老师"
                          ? ["老师取消", "老师缺席", "教材错误或重复", "已核实网络故障"]
                          : ["误操作", "已核实网络故障", "其他"]
                      ).map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {responsibility === "学员" && cancelKind === "学员请假" && (
                  <div
                    className={`sc-entitlement-card ${
                      !Number.isFinite(cancelLeadMinutes)
                        ? "is-within"
                        : cancelLeadMinutes >= 180
                          ? "is-free"
                          : "is-within"
                    }`}
                  >
                    {Number.isFinite(cancelLeadMinutes) && cancelLeadMinutes >= 180 ? (
                      <>
                        <div className="sc-entitlement-head">
                          <CheckCircle2 size={16} />
                          <strong>提前 3 小时以上请假 · 不扣学员课时</strong>
                        </div>
                        <p className="sc-entitlement-desc">
                          {formatCancellationLead(cancelLeadMinutes).replace(/取消$/, "")}，按规则不扣学员课时，也不消耗新购免扣权益（当前剩余 {entitlement.remaining} / {entitlement.granted} 次）。
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="sc-entitlement-head">
                          {entitlement.remaining > 0 ? (
                            <Clock3 size={16} />
                          ) : (
                            <ShieldAlert size={16} />
                          )}
                          <strong>
                            {entitlement.remaining > 0
                              ? "课前 3 小时内请假 · 按规则需扣课时或使用免扣权益"
                              : "课前 3 小时内请假 · 新购免扣权益已用完"}
                          </strong>
                        </div>
                        <p className="sc-entitlement-desc">
                          {Number.isFinite(cancelLeadMinutes)
                            ? `${formatCancellationLead(cancelLeadMinutes).replace(/取消$/, "")}，按规则需扣 ${plannedCancelUnits} 课时；`
                            : `按课前 3 小时内取消需扣 ${plannedCancelUnits} 课时；`}
                          新购累计赠送 {entitlement.granted} 次 · 已用 {entitlement.used} 次 · 剩余{" "}
                          <strong>{entitlement.remaining} 次</strong>
                          {entitlement.shared ? "（共享订单共用权益）" : ""}
                          {entitlement.overrideCount > 0
                            ? ` · 另有组长特批 ${entitlement.overrideCount} 次`
                            : ""}
                          。
                        </p>
                        <div className="sc-waiver-options" role="radiogroup" aria-label="扣课与免扣权益处理">
                          <label
                            className={`sc-waiver-option ${effectiveWaiverMode === "none" ? "is-selected" : ""}`}
                          >
                            <input
                              type="radio"
                              name={`waiver-${lesson.id}`}
                              checked={effectiveWaiverMode === "none"}
                              onChange={() => setWaiverMode("none")}
                            />
                            <div>
                              <strong>正常扣减 {plannedCancelUnits} 课时</strong>
                              <span>保留常规扣课记录，不消耗新购免扣权益</span>
                            </div>
                          </label>
                          {entitlement.remaining > 0 && (
                            <label
                              className={`sc-waiver-option ${effectiveWaiverMode === "entitlement" ? "is-selected" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`waiver-${lesson.id}`}
                                checked={effectiveWaiverMode === "entitlement"}
                                onChange={() => setWaiverMode("entitlement")}
                              />
                              <div>
                                <strong>使用 1 次新购免扣权益（本节不扣课时）</strong>
                                <span>
                                  核销后剩余 {Math.max(0, entitlement.remaining - 1)} 次
                                </span>
                              </div>
                            </label>
                          )}
                          {canExtraWaive && (
                            <label
                              className={`sc-waiver-option ${effectiveWaiverMode === "leader_override" ? "is-selected" : ""}`}
                            >
                              <input
                                type="radio"
                                name={`waiver-${lesson.id}`}
                                checked={effectiveWaiverMode === "leader_override"}
                                onChange={() => setWaiverMode("leader_override")}
                              />
                              <div>
                                <strong>教务组长特批免扣课时</strong>
                                <span>不占用新购权益额度，请在下方原因中写明特批依据</span>
                              </div>
                            </label>
                          )}
                        </div>
                        {entitlement.remaining === 0 && !canExtraWaive && (
                          <div className="sc-entitlement-readonly-note">
                            当前账号无二次及以上免扣权限；如属学员投诉或特殊客情需特批免扣，请联系教务组长或管理员操作。
                          </div>
                        )}
                        {Number.isFinite(cancelLeadMinutes) &&
                          cancelLeadMinutes < 30 &&
                          effectiveWaiverMode !== "none" && (
                            <div className="sc-entitlement-platform-note">
                              课前 30 分钟内取消，NP 老师与 SO 仍按 50% 计薪，豁免成本由平台承担。
                            </div>
                          )}
                      </>
                    )}
                  </div>
                )}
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
              <section>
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
                    {report.to ? (
                      <p>
                        {report.from
                          ? `${formatStudentProgress(report.from)} → `
                          : ""}
                        {formatStudentProgress(report.to)}
                      </p>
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
                    {can("lesson.correct") && canSubmitLessonReport(lesson) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditing("report");
                          setReportMaterial(report.material);
                          setReportFrom(report.from);
                          setReportTo(report.to);
                          setReason("");
                          setError("");
                        }}
                      >
                        更正教材进度
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="muted">尚未提交本节教材进度</p>
                )}
              </section>
              <section>
                <h3>课程备注</h3>
                <p className="sc-preserve">{lesson.note || "暂无备注"}</p>
              </section>
              {changes.length > 0 && (
                <section>
                  <h3>变更记录</h3>
                  <div className="sc-change-list">
                    {changes.map((change) => (
                      <article key={change.id}>
                        <strong>{change.type}</strong>
                        <p>{change.content}</p>
                        <small>
                          {change.operator} ·{" "}
                          {change.recordedAt
                            ? reportSubmittedAt(change.recordedAt)
                            : change.date}
                        </small>
                      </article>
                    ))}
                  </div>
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
