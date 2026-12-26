import { BookOpen } from "lucide-react";
import { operationsNow } from "@crazytalk/shared";
import ClassInOperationFeedback from "./ClassInOperationFeedback";
import CourseSyncLink from "./CourseSyncLink";
import LessonDetailView from "./LessonDetailView";
import { hasSyncIssue, lessonSyncCategory, lessonSyncReason } from "../lib/lessonSync";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useDemo } from "@crazytalk/shared/react";
import {
  CS_BUSINESS_ADJUST_CATEGORIES,
  DEMO_TODAY,
  LESSON_CANCEL_CATEGORY_META,
  LESSON_FINALIZED_PRIMARIES,
  LESSON_OUTCOME_CODES_BY_PRIMARY,
  LESSON_OUTCOME_META,
  type Lesson,
  type LessonCancelCategory,
  type LessonFinalizedPrimary,
  type LessonOutcomeCode,
  cancellationCharge,
  canChangeStudentLesson,
  computeLeadMinutes,
  defaultCancelCategoryForCode,
  deriveCancelOutcome,
  deriveStudentCancelOutcomeCode,
  deriveTeacherCancelOutcomeCode,
  isDemoClockEnabled,
  isClassInCreateFailed,
  isLessonInClassInChangeLockWindow,
  isLessonWithin3hCutoff,
  isPreCancelOutcomeCode,
  isStudentCancelOutcomeCode,
  isTeacherCancelOutcomeCode,
  lessonAttendanceBlocker,
  lessonChangeLockMessage,
  lessonPayPeriod,
  mapCancelKindToCategory,
  needsLessonOutcomeReview,
  normalizeCancelCategoryForCode,
  resolveLessonOutcome,
  schedulingNow,
  teacherName,
  isPendingExternalCancelVerification,
  getStudentCancelEntitlement,
  scheduleUnits,
  findMatchingEffectiveLeaveForLesson,
  formatBeijingDateTime,
  validCancelCategoriesForCode,
  validateTeacherTimingMinutes,
} from "@crazytalk/shared";
import { ImageLightbox } from "./ImageLightbox";
import {
  LessonReviewDrawer,
  lessonReviewLabel,
  shouldShowLessonReviewAction,
} from "./LessonReviewModal";
import { VerifyExternalCancelModal } from "./VerifyExternalCancelModal";
import { StudentWaiverCard } from "./StudentWaiverCard";
import { recordAttendance as lessonRecordAttendance } from "../lib/lessonAttendance";
import { useStudentEvents } from "../lib/useStudentEvents";
import { isOverdueLesson, lessonStart } from "../lib/lessonOrder";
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

const IN_CLASS_INCIDENT_CODES = LESSON_OUTCOME_CODES_BY_PRIMARY["课中异常"];

function initialCorrectCode(lesson: Lesson): LessonOutcomeCode {
  return resolveLessonOutcome(lesson).code ?? "completed";
}

function initialCorrectMinutes(lesson: Lesson): string {
  const raw =
    lesson.outcome?.minutes ??
    lesson.incident?.minutes ??
    lesson.classInTeacherExceptionMinutes;
  return raw !== undefined ? String(raw) : "";
}

function initialCorrectCancelAt(lesson: Lesson): string {
  const raw = lesson.outcome?.cancelledAt ?? lesson.cancellation?.at ?? "";
  const ms = Date.parse(raw);
  return Number.isFinite(ms)
    ? new Date(ms + 8 * 3600_000).toISOString().slice(0, 16)
    : "";
}

function defaultDeductForCode(code: LessonOutcomeCode): boolean {
  return LESSON_OUTCOME_META[code].defaultDeduct;
}

export function StudentLessonDrawer({
  lessonId,
  studentId,
  candidateLessonIds,
  initialTab = "overview",
  now: propNow,
  onClose,
  cancelDirectly = false,
  showStudentInDetails: _showStudentInDetails = false,
}: {
  lessonId: string | null;
  studentId?: string | null;
  candidateLessonIds?: string[];
  initialTab?: "overview" | "network";
  now?: number;
  onClose: () => void;
  cancelDirectly?: boolean;
  showStudentInDetails?: boolean;
}) {
  const { data, can, act } = useDemo();
  const toast = useToast();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [pickedLessonId, setPickedLessonId] = useState<string | null>(lessonId);
  const [editing, setEditing] = useState<
    "correct" | "cancel" | "incident" | null
  >(null);
  const [incidentCode, setIncidentCode] =
    useState<LessonOutcomeCode>("in_student_absent");
  const [incidentMinutes, setIncidentMinutes] = useState("");
  const [incidentDeduct, setIncidentDeduct] = useState(true);
  const [incidentUnits, setIncidentUnits] = useState("1");
  const [incidentWaiverMode, setIncidentWaiverMode] = useState<
    "none" | "entitlement" | "leader_override"
  >("none");
  const [deduct, setDeduct] = useState(true);
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [verifyingExternalCancel, setVerifyingExternalCancel] = useState(false);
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
  const [correctPrimary, setCorrectPrimary] =
    useState<LessonFinalizedPrimary>("完课");
  const [correctCode, setCorrectCode] =
    useState<LessonOutcomeCode>("completed");
  const [correctCategory, setCorrectCategory] = useState<
    LessonCancelCategory | ""
  >("");
  const [correctMinutes, setCorrectMinutes] = useState("");
  const [correctCancelledAt, setCorrectCancelledAt] = useState("");
  const [correctWaiverMode, setCorrectWaiverMode] = useState<
    "none" | "entitlement" | "leader_override"
  >("none");
  const [discard, setDiscard] = useState<"close" | "back" | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(schedulingNow);
  const [opsNow, setOpsNow] = useState(operationsNow);
  useEffect(() => {
    if (isDemoClockEnabled()) return;
    const timer = window.setInterval(() => {
      setNowMs(schedulingNow());
      setOpsNow(operationsNow());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);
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
  const matchingTeacherLeave =
    lesson?.leaveFlag
      ? findMatchingEffectiveLeaveForLesson(data.leaves, lesson)
      : undefined;

  const computeCancelDefaults = (
    target: Lesson | undefined,
    matchingLeave: ReturnType<typeof findMatchingEffectiveLeaveForLesson>,
    nowMs: number,
  ): {
    responsibility: "学员" | "老师" | "平台";
    cancelKind: string;
    reason: string;
  } => {
    if (!target) {
      return { responsibility: "学员", cancelKind: "学员请假", reason: "" };
    }
    const createFailed =
      target.status === "未开始" && isClassInCreateFailed(target);
    if (createFailed) {
      return {
        responsibility: "平台",
        cancelKind: "同步失败清理",
        reason: "ClassIn 建课失败，取消并清理无效课节",
      };
    }
    const within3h = isLessonWithin3hCutoff(target, nowMs);
    if (!within3h && matchingLeave) {
      return {
        responsibility: "老师",
        cancelKind: "老师请假/取消",
        reason: matchingLeave.reason || "",
      };
    }
    return {
      responsibility: "学员",
      cancelKind: within3h ? "学员取消" : "学员请假",
      reason: "",
    };
  };

  useEffect(() => {
    const defaults =
      cancelDirectly && pickedLessonId
        ? computeCancelDefaults(lesson, matchingTeacherLeave, effectiveOpsNow)
        : { responsibility: "学员" as const, cancelKind: "学员请假", reason: "" };
    setEditing(cancelDirectly && pickedLessonId ? "cancel" : null);
    setCancelKind(defaults.cancelKind);
    setWaiverMode("none");
    setResponsibility(defaults.responsibility);
    setCancelledAt("");
    setIncidentCode("in_student_absent");
    setIncidentMinutes("");
    setIncidentWaiverMode("none");
    setError("");
    setReason(defaults.reason);
    setUnits("");
    setDiscard(null);
    setReviewing(false);
    setVerifyingExternalCancel(false);
    setCorrectPrimary("完课");
    setCorrectCode("completed");
    setCorrectCategory("");
    setCorrectMinutes("");
    setCorrectCancelledAt("");
    setCorrectWaiverMode("none");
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
                          const itemLeave = findMatchingEffectiveLeaveForLesson(
                            data.leaves,
                            item,
                          );
                          const itemEndMs =
                            lessonStart(item) + item.duration * 60_000;
                          const itemNow =
                            propNow ??
                            (item.status === "未开始" &&
                            nowMs < itemEndMs &&
                            !isDemoClockEnabled()
                              ? nowMs
                              : opsNow);
                          const defaults = computeCancelDefaults(
                            item,
                            itemLeave,
                            itemNow,
                          );
                          setPickedLessonId(item.id);
                          setEditing("cancel");
                          setCancelKind(defaults.cancelKind);
                          setWaiverMode("none");
                          setResponsibility(defaults.responsibility);
                          setCancelledAt("");
                          setReason(defaults.reason);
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
  const lessonStartMs = lessonStart(lesson);
  const lessonEndMs = lessonStartMs + lesson.duration * 60_000;
  const effectiveOpsNow =
    propNow ??
    (lesson.status === "未开始" &&
    nowMs < lessonEndMs &&
    !isDemoClockEnabled()
      ? nowMs
      : opsNow);
  const student = data.students.find((item) => item.id === lesson.studentId);
  const report = data.reports.find((item) => item.lessonId === lesson.id);
  const detailBlocker = lessonAttendanceBlocker(lesson, effectiveOpsNow, data.reports);
  const currentResolved = resolveLessonOutcome(lesson, effectiveOpsNow, data.tasks);
  const canExtraWaive = can("lesson.waive_extra");
  const entitlement = getStudentCancelEntitlement(
    data,
    lesson.studentId,
    lesson.id,
  );
  const plannedCancelUnits =
    lesson.plannedUnits ?? scheduleUnits(lesson.duration) ?? 1;

  // Correct mode derived state
  const correctCancelIso = correctCancelledAt
    ? correctCancelledAt.length === 16
      ? `${correctCancelledAt}:00+08:00`
      : correctCancelledAt
    : undefined;
  const effectiveCorrectCode: LessonOutcomeCode = correctCode;
  const correctMeta = LESSON_OUTCOME_META[effectiveCorrectCode];
  const correctAvailableCategories =
    validCancelCategoriesForCode(effectiveCorrectCode);
  const effectiveCorrectCategory = normalizeCancelCategoryForCode(
    effectiveCorrectCode,
    correctCategory || undefined,
  );
  const isCorrectTimed = editing === "correct" && correctMeta.requiresMinutes;
  const correctMinuteError =
    isCorrectTimed && correctMinutes.trim() !== ""
      ? validateTeacherTimingMinutes(
          effectiveCorrectCode,
          Number(correctMinutes),
          lesson,
        )
      : "";
  const isCorrectCancelTime =
    editing === "correct" &&
    (isTeacherCancelOutcomeCode(effectiveCorrectCode) ||
      isStudentCancelOutcomeCode(effectiveCorrectCode));
  const effectiveCorrectWaiverMode: "none" | "entitlement" | "leader_override" =
    !correctMeta.supportsWaiver
      ? "none"
      : correctWaiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : correctWaiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";
  const isCorrectForcedNoDeduct =
    effectiveCorrectCode === "in_teacher_absent" ||
    effectiveCorrectCode === "in_teacher_early" ||
    effectiveCorrectCode === "in_teacher_network" ||
    effectiveCorrectCode === "in_teacher_material" ||
    effectiveCorrectCode.startsWith("post_error_") ||
    (isPreCancelOutcomeCode(effectiveCorrectCode) &&
      effectiveCorrectCode !== "pre_student_cancel_lt_3h") ||
    effectiveCorrectWaiverMode !== "none";
  const effectiveCorrectDeduct = isCorrectForcedNoDeduct
    ? false
    : effectiveCorrectCode === "pre_student_cancel_lt_3h"
      ? true
      : deduct;
  const beforeDeducted = lesson.deducted ? lesson.confirmedUnits : 0;
  const newDeducted = effectiveCorrectDeduct
    ? units.trim() === ""
      ? undefined
      : Number(units)
    : 0;
  const beforeCompUnits = lesson.outcome?.compensatedUnits ?? 0;
  const nextCompUnits =
    effectiveCorrectCode === "in_teacher_absent"
      ? beforeCompUnits || plannedCancelUnits
      : 0;
  const compDelta = nextCompUnits - beforeCompUnits;
  const currentBalance = lesson.orderId
    ? data.orders?.find(pack => pack.id === lesson.orderId)?.balance
    : student?.balance;
  const previewBalance =
    currentBalance !== undefined &&
    beforeDeducted !== undefined &&
    newDeducted !== undefined &&
    Number.isFinite(newDeducted)
      ? Math.round(
          (currentBalance + beforeDeducted - newDeducted + compDelta) * 1e8,
        ) / 1e8
      : undefined;
  const payPeriodForLesson = lessonPayPeriod(lesson.date);
  const payrollRecordForLesson = data.halfMonthPayroll?.find(
    (item) =>
      item.teacherId === lesson.teacherId && item.period === payPeriodForLesson,
  );
  const payrollLocked = Boolean(
    payrollRecordForLesson && payrollRecordForLesson.status !== "待确认",
  );

  // Incident mode derived state
  const incidentMeta = LESSON_OUTCOME_META[incidentCode];
  const effectiveIncidentWaiverMode: "none" | "entitlement" | "leader_override" =
    !incidentMeta.supportsWaiver
      ? "none"
      : incidentWaiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : incidentWaiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";
  const isIncidentForcedNoDeduct =
    incidentCode === "in_teacher_absent" ||
    incidentCode === "in_teacher_early" ||
    incidentCode === "in_teacher_network" ||
    incidentCode === "in_teacher_material" ||
    effectiveIncidentWaiverMode !== "none";
  const incidentMinuteError =
    editing === "incident" &&
    incidentMeta.requiresMinutes &&
    incidentMinutes.trim() !== ""
      ? !Number.isInteger(Number(incidentMinutes)) ||
        Number(incidentMinutes) < 0
        ? "请填写非负整数异常分钟数"
        : incidentCode === "in_teacher_early" && Number(incidentMinutes) < 5
          ? "老师早退不足 5 分钟应归类为「完课 - 老师早退」"
          : ""
      : "";
  const effectiveIncidentDeduct = isIncidentForcedNoDeduct
    ? false
    : incidentDeduct;

  const overdueUnstarted = isOverdueLesson(lesson, effectiveOpsNow);
  const isCreateFailedCleanup =
    lesson.status === "未开始" && isClassInCreateFailed(lesson);
  const lockedByClassInWindow =
    lesson.status === "未开始" &&
    !overdueUnstarted &&
    !isCreateFailedCleanup &&
    isLessonInClassInChangeLockWindow(lesson, nowMs);
  const within3hCutoff =
    lesson.status === "未开始" &&
    !overdueUnstarted &&
    !isCreateFailedCleanup &&
    !lockedByClassInWindow &&
    isLessonWithin3hCutoff(lesson, nowMs);
  const isAwaitingReturn =
    lesson.status === "待确认" &&
    lessonRecordAttendance(lesson, effectiveOpsNow).includes("等待回传");
  const canChange =
    can("student.reschedule") &&
    (!overdueUnstarted || isCreateFailedCleanup) &&
    canChangeStudentLesson(student, lesson, nowMs);
  const canCancelIn3hWindow =
    !within3hCutoff || entitlement.remaining > 0 || canExtraWaive;
  const canCancelLesson =
    canChange && (isCreateFailedCleanup || canCancelIn3hWindow);
  const studentStatusBlockedChange =
    lesson.status === "未开始" &&
    !overdueUnstarted &&
    !lockedByClassInWindow &&
    Boolean(student && ["停课", "结课", "退费"].includes(student.status));
  const canRegisterIncident =
    lesson.attendance !== "账号待关联" &&
    (lockedByClassInWindow || isAwaitingReturn) &&
    can("lesson.correct");
  const canRegisterFeedback =
    lesson.status !== "已取消" &&
    lesson.attendance !== "账号待关联" &&
    Boolean(lesson.studentId) &&
    !lockedByClassInWindow &&
    !isAwaitingReturn &&
    (lesson.status !== "未开始" || overdueUnstarted) &&
    can("feedback.create");
  const showReview =
    shouldShowLessonReviewAction(lesson, effectiveOpsNow) &&
    (lesson.attendance === "账号待关联"
      ? can("classin_account.link")
      : can("lesson.confirm"));
  const canVerifyExternalCancel =
    isPendingExternalCancelVerification(lesson, data.tasks) &&
    can("student.edit");
  const canCorrect =
    ["已完成", "缺席", "已取消"].includes(lesson.status) &&
    !isPendingExternalCancelVerification(lesson, data.tasks) &&
    !lesson.classInAttendanceIssue &&
    !needsLessonOutcomeReview(lesson, effectiveOpsNow) &&
    can("lesson.correct");
  const cancelAtIso = cancelledAt
    ? cancelledAt.length === 16
      ? `${cancelledAt}:00+08:00`
      : cancelledAt
    : matchingTeacherLeave?.submittedAt && responsibility === "老师"
      ? matchingTeacherLeave.submittedAt
      : new Date(nowMs).toISOString();
  const cancelLeadMinutes =
    (Date.parse(lesson.date + "T" + lesson.time + ":00+08:00") -
      Date.parse(cancelAtIso)) /
    60000;
  const isCancelWithin3h =
    Number.isFinite(cancelLeadMinutes) && cancelLeadMinutes < 180;
  const cancelCategory = mapCancelKindToCategory(
    cancelKind,
    responsibility,
    cancelLeadMinutes,
  );
  const isCsBusinessAdjustCancel =
    CS_BUSINESS_ADJUST_CATEGORIES.includes(cancelCategory);
  const isStudentLeaveWithin3h =
    responsibility === "学员" &&
    !isCsBusinessAdjustCancel &&
    isCancelWithin3h;
  const effectiveWaiverMode: "none" | "entitlement" | "leader_override" =
    !isStudentLeaveWithin3h
      ? "none"
      : entitlement.remaining > 0
        ? "entitlement"
        : waiverMode === "leader_override" && canExtraWaive
          ? "leader_override"
          : "none";
  const cancelBlockedReason =
    editing === "cancel" && !isCreateFailedCleanup && isCancelWithin3h
      ? responsibility === "老师"
        ? "距离开课不足 3 小时，老师侧不允许取消课程"
        : responsibility === "平台"
          ? "距离开课不足 3 小时，不允许取消课程"
          : isCsBusinessAdjustCancel
            ? "距离开课不足 3 小时，不支持因换老师/换时间/停课/退费取消课程"
            : effectiveWaiverMode === "none"
              ? canExtraWaive
                ? "距离开课不足 3 小时且无可用免扣权益，请勾选教务组长/管理员特批免扣后取消"
                : "距离开课不足 3 小时且学员无可用免扣权益，不可取消（如需特批请联系教务组长或管理员）"
              : ""
      : "";
  const cancelDerived =
    editing === "cancel"
      ? deriveCancelOutcome(lesson, {
          responsibility,
          kind: cancelKind,
          category: cancelCategory,
          at: cancelAtIso,
        })
      : undefined;
  const cancelDerivedMeta = cancelDerived
    ? LESSON_OUTCOME_META[cancelDerived.code]
    : undefined;
  const cancelDerivedCategoryLabel = cancelDerived?.category
    ? LESSON_CANCEL_CATEGORY_META[cancelDerived.category].label
    : undefined;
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
  const cancelDefaults = computeCancelDefaults(
    lesson,
    matchingTeacherLeave,
    effectiveOpsNow,
  );
  const defaultCancelReason = cancelDefaults.reason;
  const defaultCancelResponsibility = cancelDefaults.responsibility;
  const defaultCancelKind = cancelDefaults.cancelKind;
  const dirty =
    editing === "cancel"
      ? reason !== defaultCancelReason ||
        responsibility !== defaultCancelResponsibility ||
        waiverMode !== "none" ||
        cancelKind !== defaultCancelKind
      : editing === "incident"
        ? !!reason.trim() || !!incidentMinutes.trim() || incidentWaiverMode !== "none"
        : editing === "correct" &&
          (!!reason.trim() ||
            effectiveCorrectDeduct !== lesson.deducted ||
            effectiveCorrectCode !== initialCorrectCode(lesson) ||
            correctMinutes !== initialCorrectMinutes(lesson) ||
            units !==
              (lesson.confirmedUnits === undefined
                ? String(plannedCancelUnits)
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
    const resolved = resolveLessonOutcome(lesson);
    const nextCode = initialCorrectCode(lesson);
    const nextMeta = LESSON_OUTCOME_META[nextCode];
    setEditing("correct");
    setError("");
    setReason("");
    setCorrectPrimary(nextMeta.primary);
    setCorrectCode(nextCode);
    setCorrectCategory(
      normalizeCancelCategoryForCode(nextCode, resolved.category) ?? "",
    );
    setDeduct(
      nextCode === "in_teacher_absent" ? false : lesson.deducted,
    );
    setUnits(
      lesson.confirmedUnits === undefined
        ? String(plannedCancelUnits)
        : String(lesson.confirmedUnits),
    );
    setCorrectMinutes(initialCorrectMinutes(lesson));
    setCorrectCancelledAt(initialCorrectCancelAt(lesson));
    const existingWaiver =
      lesson.outcome?.waiverType ?? lesson.cancellation?.waiverType;
    setCorrectWaiverMode(
      lesson.outcome?.waived || lesson.cancellation?.waived
        ? (existingWaiver ?? "entitlement")
        : "none",
    );
  }
  async function save() {
    if (!lesson || !editing || saving) return;
    setError("");
    if (editing === "incident") {
      const timedIncident = incidentMeta.requiresMinutes;
      if (!reason.trim()) {
        setError("请填写异常核实说明");
        return;
      }
      if (
        timedIncident &&
        (!incidentMinutes.trim() || Boolean(incidentMinuteError))
      ) {
        setError(incidentMinuteError || "请填写非负整数异常分钟数");
        return;
      }
      if (
        effectiveIncidentDeduct &&
        (!incidentUnits.trim() ||
          !Number.isFinite(Number(incidentUnits)) ||
          Number(incidentUnits) <= 0)
      ) {
        setError("请填写大于 0 的扣课数量");
        return;
      }
      setSaving(true);
      try {
        const res = await act({
          type: "lesson.incident",
          id: lesson.id,
          outcomeCode: incidentCode,
          reason: incidentMeta.subLabel,
          ...(timedIncident ? { minutes: Number(incidentMinutes) } : {}),
          note: reason.trim(),
          deduct: effectiveIncidentDeduct,
          waived: effectiveIncidentWaiverMode !== "none",
          waiverMode: effectiveIncidentWaiverMode,
          ...(effectiveIncidentDeduct ? { units: Number(incidentUnits) } : {}),
        });
        if (!mounted.current) return;
        toast(res.message);
        setEditing(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "异常登记失败");
      } finally {
        setSaving(false);
      }
      return;
    }
    if (editing === "correct") {
      if (!reason.trim()) {
        setError("请填写更正原因");
        return;
      }
      if (
        isCorrectTimed &&
        (!correctMinutes.trim() || Boolean(correctMinuteError))
      ) {
        setError(correctMinuteError || "请填写非负整数异常分钟数");
        return;
      }
      if (
        effectiveCorrectDeduct &&
        (!units.trim() || !Number.isFinite(Number(units)) || Number(units) <= 0)
      ) {
        setError("请填写已核实的扣课数量");
        return;
      }
      setSaving(true);
      try {
        await act({
          type: "lesson.correct",
          id: lesson.id,
          outcomeCode: effectiveCorrectCode,
          ...(effectiveCorrectCategory
            ? { outcomeCategory: effectiveCorrectCategory }
            : {}),
          deduct: effectiveCorrectDeduct,
          reason: reason.trim(),
          ...(isCorrectTimed ? { minutes: Number(correctMinutes) } : {}),
          ...(isCorrectCancelTime && correctCancelIso
            ? { cancelledAt: correctCancelIso }
            : {}),
          waived: effectiveCorrectWaiverMode !== "none",
          waiverMode: effectiveCorrectWaiverMode,
          ...(effectiveCorrectDeduct ? { units: Number(units) } : {}),
        });
        if (!mounted.current) return;
        toast("课程结果已更正");
        setEditing(null);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "操作未完成，请检查填写内容",
        );
      } finally {
        setSaving(false);
      }
      return;
    }
    if (editing === "cancel" && cancelBlockedReason) {
      setError(cancelBlockedReason);
      return;
    }
    if (!reason.trim()) {
      setError("请填写取消原因");
      return;
    }
    setSaving(true);
    try {
      if (editing === "cancel") {
        const liveNow = schedulingNow();
        if (!canChangeStudentLesson(student, lesson, liveNow)) {
          throw new Error(
            isLessonInClassInChangeLockWindow(lesson, liveNow)
              ? lessonChangeLockMessage("cancel")
              : "这节课当前无法取消",
          );
        }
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
          outcomeCategory: cancelCategory,
          waived: effectiveWaiverMode !== "none",
          waiverMode: effectiveWaiverMode,
          ...(cancelledIso ? { cancelledAt: cancelledIso } : {}),
        });
        if (!mounted.current) return;
        toast(`${student?.name} ${lesson.date} ${lesson.time} 的课程已取消`);
        if (cancelDirectly) onClose();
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
        open={!reviewing && !verifyingExternalCancel}
        onClose={() => saving ? onClose() : requestClose("close")}
        title={cancelDirectly ? "取消课程" : "课程详情"}
        width={640}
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
                  disabled={editing === "cancel" && Boolean(cancelBlockedReason)}
                  variant={editing === "cancel" ? "danger-solid" : "primary"}
                  onClick={save}
                >
                  {saving ? (editing === "cancel" ? "正在取消课程" : "正在保存") : editing === "cancel"
                      ? cancelBlockedReason ? "不可取消" : "确认取消课程"
                      : editing === "incident"
                        ? "提交异常登记"
                        : "保存更正"}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {canChange && (
                <Button
                  variant="danger"
                  disabled={!canCancelLesson}
                  onClick={() => {
                    const defaults = computeCancelDefaults(
                      lesson,
                      matchingTeacherLeave,
                      effectiveOpsNow,
                    );
                    setEditing("cancel");
                    setError("");
                    setResponsibility(defaults.responsibility);
                    setCancelKind(defaults.cancelKind);
                    setReason(defaults.reason);
                    setWaiverMode("none");
                    setCancelledAt("");
                  }}
                >
                  {canCancelLesson ? "取消课程" : "不可取消"}
                </Button>
              )}
              {canRegisterIncident && (
                <Button
                  onClick={() => {
                    const initialCode: LessonOutcomeCode =
                      lesson.outcome?.code &&
                      IN_CLASS_INCIDENT_CODES.includes(lesson.outcome.code)
                        ? lesson.outcome.code
                        : "in_student_absent";
                    setEditing("incident");
                    setIncidentCode(initialCode);
                    setIncidentMinutes(
                      lesson.outcome?.minutes != null
                        ? String(lesson.outcome.minutes)
                        : lesson.incident?.minutes != null
                          ? String(lesson.incident.minutes)
                          : "",
                    );
                    setIncidentDeduct(defaultDeductForCode(initialCode));
                    setIncidentWaiverMode("none");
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
              {canRegisterFeedback && (
                <Link
                  to={`/feedback?new=1&student=${lesson.studentId}&lesson=${lesson.id}`}
                >
                  <Button>登记反馈</Button>
                </Link>
              )}
              {showReview && (
                <Button
                  variant="primary"
                  onClick={() => setReviewing(true)}
                >
                  {lessonReviewLabel(lesson, effectiveOpsNow, data.reports)}
                </Button>
              )}
              {canCorrect && (
                <Button variant="primary" onClick={startCorrect}>
                  更正结果
                </Button>
              )}
              {canVerifyExternalCancel && (
                <Button
                  variant="primary"
                  onClick={() => setVerifyingExternalCancel(true)}
                >
                  核实外部取消
                </Button>
              )}
              <Button onClick={() => requestClose("close")}>关闭</Button>
            </>
          )
        }
      >
        <div className="stack sc-lesson-drawer">
          {!editing && (
            <>
              <LessonDetailView
                lesson={lesson}
                data={data}
                allData={data}
                now={effectiveOpsNow}
                events={lessonEvents}
                blockerDetail={detailBlocker?.dataStatus ? detailBlocker.detail : undefined}
                initialTab={initialTab}
                canViewFeedback={can("feedback.view")}
                onNavigateFeedback={() => requestClose("close")}
                onImageZoom={(src) => setLightboxSrc(src)}
                extraTopContent={
                  <ClassInOperationFeedback
                    studentId={lesson.studentId}
                    lessonId={lesson.id}
                  />
                }
              />
              {lockedByClassInWindow && (
                <div className="notice" role="status">
                  距开课不足 20 分钟或已开课，ClassIn 已锁定课节，不可取消；请使用「异常登记」处理，如需补课请手动补课时。
                </div>
              )}
              {within3hCutoff && !studentStatusBlockedChange && (
                <div className="notice" role="status">
                  {canCancelIn3hWindow
                    ? "距离开课不足 3 小时，老师侧不可取消；学员侧仅可使用新购免扣权益或由教务组长/管理员特批免扣取消。"
                    : "距离开课不足 3 小时且无可用免扣权益，不可取消（老师侧 3h 内亦不可取消；如需特批请联系教务组长或管理员）。"}
                </div>
              )}
              {studentStatusBlockedChange && student && (
                <div className="notice" role="status">
                  学员当前为{student.status}状态，不可取消课程。
                </div>
              )}
            </>
          )}
          {editing === "incident" && (
            <section {...(saving ? { inert: "" } : {})} className="sc-editor">
              <h3>登记课中异常</h3>
              <Field label="异常类型（课中异常二级状态）" required>
                <Select
                  aria-label="异常类型"
                  value={incidentCode}
                  onValueChange={(value) => {
                    const nextCode = value as LessonOutcomeCode;
                    setIncidentCode(nextCode);
                    setIncidentDeduct(defaultDeductForCode(nextCode));
                    setIncidentWaiverMode("none");
                  }}
                >
                  {IN_CLASS_INCIDENT_CODES.map((code) => (
                    <option key={code} value={code}>
                      {LESSON_OUTCOME_META[code].uiLabel}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone={incidentMeta.tone}>
                  一级：{incidentMeta.primary}
                </Badge>
                <Badge tone={incidentMeta.tone}>
                  二级：{incidentMeta.subLabel}
                </Badge>
                {incidentMeta.autoCompensate && (
                  <Badge tone="success">
                    将自动补偿 +{plannedCancelUnits} 课时
                  </Badge>
                )}
              </div>
              {incidentMeta.requiresMinutes && (
                <Field
                  label="异常分钟数"
                  required
                  error={incidentMinuteError || undefined}
                  hint={
                    incidentCode === "in_teacher_early"
                      ? "≥5 分钟归类课中-老师早退（返还学员课时，老师不计薪）"
                      : undefined
                  }
                >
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
              {incidentMeta.supportsWaiver && (
                <StudentWaiverCard
                  scenario={
                    incidentCode === "in_both_absent"
                      ? "both_absent"
                      : "student_absent"
                  }
                  entitlement={entitlement}
                  plannedUnits={plannedCancelUnits}
                  waiverMode={incidentWaiverMode}
                  canExtraWaive={canExtraWaive}
                  onChange={(next) => {
                    setIncidentWaiverMode(next);
                    setIncidentDeduct(next === "none");
                  }}
                />
              )}
              {!isIncidentForcedNoDeduct && !incidentMeta.supportsWaiver && (
                <Field
                  label="课时处理"
                  required
                  hint="登记异常时同步定论扣课结果，提交后不再停留「待确认」"
                >
                  <Select
                    value={effectiveIncidentDeduct ? "扣课" : "不扣"}
                    onValueChange={(value) => setIncidentDeduct(value === "扣课")}
                  >
                    <option value="扣课">扣课</option>
                    <option value="不扣">不扣课时</option>
                  </Select>
                </Field>
              )}
              {effectiveIncidentDeduct && (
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
              <div className="sc-editor-head">
                <h3>更正本节记录</h3>
                <p className="sc-caption">
                  原记录：{currentResolved.uiLabel}
                  {currentResolved.waived ? "（已豁免）" : ""}
                  {currentResolved.compensatedUnits
                    ? `（已自动补偿 +${currentResolved.compensatedUnits} 课时）`
                    : ""}
                </p>
              </div>
              {payrollLocked && (
                <div className="notice" role="status">
                  该课所属半月工资单（{payPeriodForLesson}）已确认锁定，本次更正仅调整课程状态与学员课时，老师薪资差额请在工资单中通过人工调整补录。
                </div>
              )}
              <div className="sc-cancel-grid-2">
                <Field label="一级状态" required>
                  <Select
                    aria-label="一级状态"
                    value={correctPrimary}
                    onValueChange={(value) => {
                      const nextPrimary = value as LessonFinalizedPrimary;
                      setCorrectPrimary(nextPrimary);
                      const firstCode =
                        LESSON_OUTCOME_CODES_BY_PRIMARY[nextPrimary][0];
                      setCorrectCode(firstCode);
                      setCorrectCategory(
                        defaultCancelCategoryForCode(firstCode) ?? "",
                      );
                      setDeduct(defaultDeductForCode(firstCode));
                      setCorrectWaiverMode("none");
                      if (
                        !isTeacherCancelOutcomeCode(firstCode) &&
                        !isStudentCancelOutcomeCode(firstCode)
                      ) {
                        setCorrectCancelledAt("");
                      }
                    }}
                  >
                    {LESSON_FINALIZED_PRIMARIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="二级状态" required>
                  <Select
                    aria-label="二级状态"
                    value={correctCode}
                    onValueChange={(value) => {
                      const nextCode = value as LessonOutcomeCode;
                      setCorrectCode(nextCode);
                      setCorrectPrimary(LESSON_OUTCOME_META[nextCode].primary);
                      setCorrectCategory(
                        normalizeCancelCategoryForCode(
                          nextCode,
                          correctCategory || undefined,
                        ) ?? "",
                      );
                      setDeduct(defaultDeductForCode(nextCode));
                      setCorrectWaiverMode("none");
                      // Clear stale pre-filled cancellation time if it conflicts with the explicitly chosen tier
                      if (correctCancelIso) {
                        const lead = computeLeadMinutes(lesson, correctCancelIso);
                        if (
                          lead !== null &&
                          ((isTeacherCancelOutcomeCode(nextCode) &&
                            deriveTeacherCancelOutcomeCode(lead) !== nextCode) ||
                            (isStudentCancelOutcomeCode(nextCode) &&
                              deriveStudentCancelOutcomeCode(lead) !== nextCode))
                        ) {
                          setCorrectCancelledAt("");
                        }
                      }
                    }}
                  >
                    {LESSON_OUTCOME_CODES_BY_PRIMARY[correctPrimary].map(
                      (code) => (
                        <option key={code} value={code}>
                          {LESSON_OUTCOME_META[code].subLabel}
                        </option>
                      ),
                    )}
                  </Select>
                </Field>
              </div>
              {correctAvailableCategories.length > 0 && (
                <Field label="业务分类（三级）" required>
                  <Select
                    aria-label="业务分类"
                    value={effectiveCorrectCategory ?? ""}
                    onValueChange={(value) =>
                      setCorrectCategory(value as LessonCancelCategory)
                    }
                  >
                    {correctAvailableCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {LESSON_CANCEL_CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone={correctMeta.tone}>
                  一级：{correctMeta.primary}
                </Badge>
                <Badge tone={correctMeta.tone}>
                  二级：{correctMeta.subLabel}
                </Badge>
                {effectiveCorrectCategory && (
                  <Badge tone="neutral">
                    业务分类：
                    {LESSON_CANCEL_CATEGORY_META[effectiveCorrectCategory].label}
                  </Badge>
                )}
                {compDelta > 0 && (
                  <Badge tone="success">将自动补偿 +{compDelta} 课时</Badge>
                )}
                {compDelta < 0 && (
                  <Badge tone="warning">将自动收回原补偿 {compDelta} 课时</Badge>
                )}
              </div>
              {isCorrectCancelTime && (
                <Field
                  label="实际取消时间（北京时间，选填）"
                  hint="填写后系统按时间差自动归类取消档位；留空沿用原记录或当前所选档位。"
                >
                  <input
                    aria-label="实际取消时间"
                    type="datetime-local"
                    value={correctCancelledAt}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      setCorrectCancelledAt(nextVal);
                      const nextIso = nextVal
                        ? nextVal.length === 16
                          ? `${nextVal}:00+08:00`
                          : nextVal
                        : undefined;
                      if (nextIso) {
                        const lead = computeLeadMinutes(lesson, nextIso);
                        if (lead !== null) {
                          if (isTeacherCancelOutcomeCode(correctCode)) {
                            const derived = deriveTeacherCancelOutcomeCode(lead);
                            setCorrectCode(derived);
                            setDeduct(defaultDeductForCode(derived));
                          } else if (isStudentCancelOutcomeCode(correctCode)) {
                            const derived = deriveStudentCancelOutcomeCode(lead);
                            setCorrectCode(derived);
                            setDeduct(defaultDeductForCode(derived));
                            if (derived !== "pre_student_cancel_lt_3h") {
                              setCorrectWaiverMode("none");
                            }
                          }
                        }
                      }
                    }}
                  />
                </Field>
              )}
              {isCorrectTimed && (
                <Field
                  label="异常分钟数"
                  required
                  error={correctMinuteError || undefined}
                  hint={
                    effectiveCorrectCode === "completed_teacher_late"
                      ? "1~9 分钟归类完课-老师迟到（≥10 分钟请选课中-老师缺席）"
                      : effectiveCorrectCode === "completed_teacher_early"
                        ? "1~4 分钟归类完课-老师早退（≥5 分钟请选课中-老师早退）"
                        : "≥5 分钟归类课中-老师早退（返还学员课时，老师不计薪）"
                  }
                >
                  <input
                    aria-label="异常分钟数"
                    type="number"
                    min="0"
                    step="1"
                    value={correctMinutes}
                    onChange={(event) => setCorrectMinutes(event.target.value)}
                  />
                </Field>
              )}
              {(correctMeta.supportsWaiver ||
                effectiveCorrectCode === "pre_student_cancel_gt_3h") && (
                <StudentWaiverCard
                  scenario={
                    effectiveCorrectCode === "pre_student_cancel_gt_3h"
                      ? "over_3h"
                      : effectiveCorrectCode === "in_student_absent"
                        ? "student_absent"
                        : effectiveCorrectCode === "in_both_absent"
                          ? "both_absent"
                          : "within_3h"
                  }
                  entitlement={entitlement}
                  plannedUnits={plannedCancelUnits}
                  waiverMode={correctWaiverMode}
                  canExtraWaive={canExtraWaive}
                  onChange={(next) => {
                    setCorrectWaiverMode(next);
                    setDeduct(next === "none");
                  }}
                />
              )}
              {!isCorrectForcedNoDeduct &&
                !isPreCancelOutcomeCode(effectiveCorrectCode) &&
                !correctMeta.supportsWaiver && (
                  <Field label="课时处理" required>
                    <Select
                      value={effectiveCorrectDeduct ? "扣课" : "不扣"}
                      onValueChange={(value) => setDeduct(value === "扣课")}
                    >
                      <option value="扣课">扣课</option>
                      <option value="不扣">不扣课时</option>
                    </Select>
                  </Field>
                )}
              {effectiveCorrectDeduct && (
                <Field
                  label="本节扣课数量"
                  required
                  hint="按已核实的数量填写。"
                >
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={units}
                    onChange={(event) => setUnits(event.target.value)}
                  />
                </Field>
              )}
              <p className="sc-balance">
                原结果：{lessonCharge(lesson)}
                {beforeCompUnits > 0 ? `（含补偿 +${beforeCompUnits}）` : ""}
                {previewBalance === undefined
                  ? "；余额尚无法核算"
                  : `；确认后余额 ${previewBalance} 课时（当前 ${currentBalance}）`}
              </p>
              <Field label="更正原因" required>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            </section>
          )}
          {editing && editing !== "cancel" && (
            <ClassInOperationFeedback studentId={lesson.studentId} lessonId={lesson.id} />
          )}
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
                  <Field label="取消发起方" required>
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
                              ? isCancelWithin3h
                                ? "学员取消"
                                : "学员请假"
                              : value === "老师"
                                ? "老师请假/取消"
                                : "同步失败清理",
                          );
                          setWaiverMode("none");
                        }
                      }}
                    >
                      {(isCreateFailedCleanup || responsibility === "平台") && (
                        <option value="平台">平台 / 同步失败清理</option>
                      )}
                      <option value="学员">CS / 学员发起</option>
                      <option value="老师">TM / 老师发起</option>
                    </Select>
                  </Field>
                  <Field label="业务分类（三级）" required>
                    <Select
                      value={cancelKind}
                      onValueChange={(value) => {
                        setCancelKind(value);
                        if (value !== "学员请假" && value !== "学员取消") {
                          setWaiverMode("none");
                        }
                      }}
                    >
                      {(responsibility === "平台"
                        ? ["同步失败清理", "误操作"]
                        : responsibility === "学员"
                          ? isCancelWithin3h
                            ? ["学员取消"]
                            : ["学员请假", "换老师", "换时间", "停课", "退费"]
                          : ["老师请假/取消", "老师离职", "老师课表调整"]
                      ).map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {cancelBlockedReason && (
                  <p className="danger" role="alert">
                    {cancelBlockedReason}
                  </p>
                )}
                {cancelDerivedMeta && !cancelBlockedReason && (
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Badge tone={cancelDerivedMeta.tone}>
                      一级：{cancelDerivedMeta.primary}
                    </Badge>
                    <Badge tone={cancelDerivedMeta.tone}>
                      二级：{cancelDerivedMeta.subLabel}
                    </Badge>
                    {cancelDerivedCategoryLabel && (
                      <Badge tone="neutral">
                        业务分类：{cancelDerivedCategoryLabel}
                      </Badge>
                    )}
                    {responsibility === "老师" &&
                      matchingTeacherLeave?.waiveCancelPenalty && (
                        <Badge tone="info">TM 已豁免扣款</Badge>
                      )}
                  </div>
                )}
                {responsibility === "学员" && !isCsBusinessAdjustCancel && (
                  <StudentWaiverCard
                    scenario={isCancelWithin3h ? "within_3h" : "over_3h"}
                    strictWithin3hCancel={isCancelWithin3h}
                    entitlement={entitlement}
                    plannedUnits={plannedCancelUnits}
                    waiverMode={effectiveWaiverMode}
                    canExtraWaive={canExtraWaive}
                    onChange={setWaiverMode}
                  />
                )}
                <Field
                  label="实际取消时间（北京时间，选填）"
                  hint={
                    responsibility === "老师" && matchingTeacherLeave?.submittedAt
                      ? `留空默认按老师请假提交时间 ${formatBeijingDateTime(matchingTeacherLeave.submittedAt).slice(0, 16)} 计算，如需覆盖可手动填写。`
                      : "补录取消或核对课前时间差时填写，留空按当前操作时间计算。"
                  }
                >
                  <input
                    aria-label="实际取消时间"
                    type="datetime-local"
                    value={cancelledAt}
                    onChange={(event) => {
                      const nextVal = event.target.value;
                      setCancelledAt(nextVal);
                      if (responsibility === "学员") {
                        const nextIso = nextVal
                          ? nextVal.length === 16
                            ? `${nextVal}:00+08:00`
                            : nextVal
                          : new Date(effectiveOpsNow).toISOString();
                        const nextLead = computeLeadMinutes(lesson, nextIso);
                        const nextWithin3h =
                          nextLead !== null ? nextLead < 180 : within3hCutoff;
                        if (nextWithin3h) {
                          if (cancelKind !== "学员取消") {
                            setCancelKind("学员取消");
                          }
                        } else if (cancelKind === "学员取消") {
                          setCancelKind("学员请假");
                        }
                      }
                    }}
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
        </div>
      </Drawer>
      <ImageLightbox
        src={lightboxSrc}
        caption={report ? `${report.material} · ${lesson.date} ${lesson.time}` : undefined}
        onClose={() => setLightboxSrc(null)}
      />
      <Modal
        open={discard !== null}
        width={400}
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
                setWaiverMode("none");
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
      <LessonReviewDrawer
        lesson={reviewing ? lesson : null}
        now={effectiveOpsNow}
        onClose={() => setReviewing(false)}
      />
      <VerifyExternalCancelModal
        lesson={verifyingExternalCancel ? lesson : null}
        onClose={() => setVerifyingExternalCancel(false)}
      />
    </>
  );
}
