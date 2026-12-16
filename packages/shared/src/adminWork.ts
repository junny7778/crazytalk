import { formatBeijingDateTime, operationsNow } from "./clock";
import { leaveAffectsLesson } from "./availability";
import { isPendingExternalCancelVerification } from "./lessonAttendance";
import {
  isExternalScope,
  isOpsRole,
  type Account,
  type AdminTodoItem,
  type DemoState,
  type Lesson,
  type NotificationAck,
  type Student,
  type Teacher,
} from "./model";
import { studentInScope, studentOrganization } from "./organization";
import { getStateIndexes } from "./stateIndexes";
import { formatRenewalStudentNames, getRenewalCurrentBalance } from "./renewals";

export type AdminViewIdentity = {
  roleId: string;
  accountId?: string;
  can: (permission: string) => boolean;
};

export type AdminNotificationAction = {
  label: string;
  path: string;
  variant?: "primary" | "ghost";
  requiresPermission?: string;
};

export type AdminNotificationItem = {
  id: string;
  ackIds?: string[];
  kind:
    | "missed_checkin"
    | "teacher_absence"
    | "student_absence"
    | "in_class_network"
    | "offboard_notice"
    | "offboard_rebooking"
    | "teacher_leave"
    | "teacher_leave_resolved"
    | "leave_review"
    | "availability_conflict"
    | "student_frequent_cancel"
    | "student_frequent_absence"
    | "renewal_due"
    | "cancel_verify"
    | "refund_stop"
    | "sync_issue"
    | "feedback";
  categoryLabel: string;
  urgent?: boolean;
  tone?: "danger" | "warning" | "info" | "success";
  title: string;
  body: string;
  studentName?: string;
  teacherName?: string;
  detailLine: string;
  timestamp?: string;
  sortAt: number;
  hasTodo: boolean;
  todoId?: string;
  ackedByMe: boolean;
  myAck?: NotificationAck;
  acks: NotificationAck[];
  actions: AdminNotificationAction[];
};

export const ADMIN_SYNC_MANAGEMENT_PATH = "/settings?tab=classin";

function lessonEndMs(lesson: Lesson): number {
  return (
    Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) +
    lesson.duration * 60_000
  );
}

function lessonHasSyncIssue(lesson: Lesson, now: number): boolean {
  if (lesson.sync === "未同步") return true;
  if (lesson.status === "已取消" || lesson.attendance !== "无数据") return false;
  const endMs = lessonEndMs(lesson);
  return Number.isFinite(endMs) && endMs <= now;
}

function attendanceFollowUpOutcome(
  lesson: Lesson,
  person: "学员" | "老师",
  subjectName: string,
  now: number,
): {
  done: boolean;
  completedBy?: string;
  completedAt?: string;
  result?: string;
  isSystemAuto: boolean;
} {
  const handled = lesson.attendanceHandled?.[person];
  if (handled) {
    return {
      done: true,
      completedBy: handled.by,
      completedAt: handled.at,
      result: handled.note,
      isSystemAuto: false,
    };
  }
  if (lesson.status === "已取消") {
    return {
      done: true,
      completedBy: "课程已取消",
      isSystemAuto: true,
    };
  }
  const inTime = person === "老师" ? lesson.teacherIn : lesson.studentIn;
  if (inTime) {
    return {
      done: true,
      completedBy: `${subjectName}（已到堂）`,
      completedAt: lesson.attendanceUpdates?.[person],
      result: `${inTime} 已进入教室`,
      isSystemAuto: true,
    };
  }
  const endMs = lessonEndMs(lesson);
  if (
    lesson.status === "已完成" ||
    lesson.status === "缺席" ||
    Boolean(lesson.classInAttendanceReceived) ||
    Boolean(lesson.attendanceFinal?.[person]) ||
    (Number.isFinite(endMs) && now >= endMs)
  ) {
    return {
      done: true,
      completedBy: "下课自动结束",
      completedAt: Number.isFinite(endMs)
        ? new Date(endMs).toISOString()
        : undefined,
      result: "课程已结束，未再催课",
      isSystemAuto: true,
    };
  }
  return { done: false, isSystemAuto: false };
}

function isAttendanceFollowUpDone(
  lesson: Lesson,
  person: "学员" | "老师",
  now: number,
): boolean {
  return attendanceFollowUpOutcome(lesson, person, person, now).done;
}

export function effectiveAckAccountId(
  state: DemoState,
  identity: Pick<AdminViewIdentity, "roleId" | "accountId">,
): string {
  if (identity.accountId) return identity.accountId;
  if (identity.roleId === "admin") {
    return (
      state.accounts.find((a) => a.roleId === "admin" && a.enabled)?.id ?? "u1"
    );
  }
  return `role:${identity.roleId}`;
}

function resolveAccount(
  state: DemoState,
  identity: Pick<AdminViewIdentity, "roleId" | "accountId">,
): Account | undefined {
  if (identity.accountId) {
    return state.accounts.find((a) => a.id === identity.accountId);
  }
  return undefined;
}

function resolveOpsOwner(
  state: DemoState,
  student: Student | undefined,
  fallbackOwner?: string,
  fallbackAccountId?: string,
): {
  ownerName: string;
  ownerAccountIds: string[];
  team?: string;
  group?: string;
} {
  const accountId = fallbackAccountId || student?.ownerAccountId;
  const explicitAccount = accountId
    ? state.accounts.find((a) => a.id === accountId)
    : undefined;
  const ownerName =
    explicitAccount?.name ||
    fallbackOwner?.trim() ||
    student?.owner?.trim() ||
    "待分配";
  const matchedByName =
    !explicitAccount && ownerName !== "待分配"
      ? state.accounts.find(
          (a) => a.enabled && a.name === ownerName && a.roleId !== "tm",
        )
      : undefined;
  const resolvedAccount = explicitAccount || matchedByName;
  const org = student
    ? studentOrganization(
        state.accounts,
        student.owner,
        student.roster,
        student.ownerAccountId,
      )
    : {
        team: resolvedAccount?.team || "待分配",
        group: resolvedAccount?.group || "待分配",
      };
  return {
    ownerName,
    ownerAccountIds: resolvedAccount ? [resolvedAccount.id] : [],
    team: org.team !== "待分配" ? org.team : resolvedAccount?.team,
    group: org.group !== "待分配" ? org.group : resolvedAccount?.group,
  };
}

function resolveTmOwner(
  state: DemoState,
  teacher: Teacher | undefined,
): { ownerName: string; ownerAccountIds: string[] } {
  const tmAccount = teacher?.tmAccountId
    ? state.accounts.find((a) => a.id === teacher.tmAccountId)
    : undefined;
  return {
    ownerName: tmAccount?.name || "待分配 TM",
    ownerAccountIds: tmAccount ? [tmAccount.id] : [],
  };
}

function studentWithinOpsScope(
  state: DemoState,
  identity: AdminViewIdentity,
  account: Account | undefined,
  student: Student | undefined,
): boolean {
  if (!student) return identity.roleId === "admin";
  if (identity.roleId === "admin") return true;
  if (isOpsRole(identity.roleId)) {
    if (!account) return true;
    return studentInScope(state, student, account.scope, account);
  }
  if (account && account.roleId !== "tm" && account.roleId !== "teacher") {
    return studentInScope(state, student, account.scope, account);
  }
  return false;
}

function canHandleTmTeacher(
  identity: AdminViewIdentity,
  _account: Account | undefined,
  _teacher: Teacher | undefined,
): boolean {
  if (identity.roleId === "admin") return true;
  if (identity.roleId === "tm") return true;
  return false;
}

function computeIsProxyCompletion(
  ownerAccountIds: string[],
  ownerName: string,
  completedByAccountId?: string,
  completedBy?: string,
  isSystemAuto?: boolean,
): boolean {
  if (isSystemAuto || !completedBy) return false;
  if (ownerAccountIds.length > 0 && completedByAccountId) {
    return !ownerAccountIds.includes(completedByAccountId);
  }
  if (ownerName && ownerName !== "待分配") {
    return completedBy !== ownerName;
  }
  return false;
}

function sortTimestamp(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function inferTaskCreatedAt(task: DemoState["tasks"][number]): string {
  if (task.createdAt) return task.createdAt;
  if (task.dueDate) return `${task.dueDate}T09:00:00+08:00`;
  return "";
}

function shortMonthDay(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date;
}

function formatDecimalDuration(value: number): string {
  return Number(value.toFixed(1)).toString();
}

export function formatLeaveReviewSummary(params: {
  mode?: "time_range" | "lessons";
  start: string;
  end: string;
  impactedCount: number;
  lessonIdsLength?: number;
}): string {
  if ((params.mode ?? "time_range") === "lessons") {
    const count = params.impactedCount || params.lessonIdsLength || 1;
    return `申请取消 ${count} 节课`;
  }

  const s = params.start.trim().replace(" ", "T");
  const e = params.end.trim().replace(" ", "T");
  const startDate = s.slice(0, 10);
  const endDate = e.slice(0, 10);
  const startTime = s.length > 10 ? s.slice(11, 16) : "";
  const endTime = e.length > 10 ? e.slice(11, 16) : "";
  const lessonPart =
    params.impactedCount > 0 ? `涉及 ${params.impactedCount} 节课` : "无已排课";

  const isWholeDay =
    (!startTime || startTime === "00:00") && (!endTime || endTime === "23:59");

  let durationLabel = "请假";
  let windowText = "";

  if (
    isWholeDay &&
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDate)
  ) {
    const startDayMs = Date.parse(`${startDate}T00:00:00Z`);
    const endDayMs = Date.parse(`${endDate}T00:00:00Z`);
    const days =
      Number.isFinite(startDayMs) &&
      Number.isFinite(endDayMs) &&
      endDayMs >= startDayMs
        ? Math.round((endDayMs - startDayMs) / 86_400_000) + 1
        : 1;
    durationLabel = `请假 ${days} 天`;
    windowText =
      startDate === endDate
        ? shortMonthDay(startDate)
        : `${shortMonthDay(startDate)} 至 ${shortMonthDay(endDate)}`;
  } else {
    const startSec = /^\d{2}:\d{2}:\d{2}/.test(s.slice(11))
      ? s.slice(17, 19)
      : "00";
    const endSec = /^\d{2}:\d{2}:\d{2}/.test(e.slice(11))
      ? e.slice(17, 19)
      : endTime === "23:59"
        ? "59"
        : "00";
    const startMs = Date.parse(
      `${startDate}T${startTime || "00:00"}:${startSec}+08:00`,
    );
    const rawEndMs = Date.parse(
      `${endDate}T${endTime || "23:59"}:${endSec}+08:00`,
    );
    const endMs =
      Number.isFinite(rawEndMs) && endSec === "59" ? rawEndMs + 1000 : rawEndMs;

    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const rawMinutes = Math.round((endMs - startMs) / 60_000);
      if (rawMinutes < 60) {
        durationLabel = `请假 ${rawMinutes} 分钟`;
      } else if (rawMinutes < 24 * 60) {
        durationLabel = `请假 ${formatDecimalDuration(rawMinutes / 60)} 小时`;
      } else {
        durationLabel = `请假 ${formatDecimalDuration(rawMinutes / (24 * 60))} 天`;
      }
    }

    if (startDate && endDate) {
      windowText =
        startDate === endDate
          ? `${shortMonthDay(startDate)} ${startTime || "00:00"}–${endTime || "23:59"}`
          : `${shortMonthDay(startDate)}${startTime ? ` ${startTime}` : ""} 至 ${shortMonthDay(endDate)}${endTime ? ` ${endTime}` : ""}`;
    }
  }

  return windowText
    ? `${durationLabel}（${windowText}）· ${lessonPart}`
    : `${durationLabel} · ${lessonPart}`;
}

export function formatLeaveWindowSummary(start: string, end: string): string {
  const startDate = start.slice(0, 10);
  const endDate = end.slice(0, 10);
  if (startDate === endDate) {
    const startTime = start.length > 10 ? start.slice(11, 16) : "";
    const endTime = end.length > 10 ? end.slice(11, 16) : "";
    return startTime && endTime
      ? `${shortMonthDay(startDate)} ${startTime}–${endTime}`
      : shortMonthDay(startDate);
  }
  return `${shortMonthDay(startDate)} 至 ${shortMonthDay(endDate)}`;
}

function extractOffboardEffectiveDate(
  task: DemoState["tasks"][number],
  teacher: Teacher | undefined,
): string {
  if (teacher?.offboarding?.effectiveDate) {
    return teacher.offboarding.effectiveDate;
  }
  const match = task.title.match(/生效时间\s*(\d{4}-\d{2}-\d{2})/) ||
    task.note.match(/生效时间\s*(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || "";
}

function buildAffectedLessonsPath(
  studentId: string,
  lessonIds?: string[],
): string {
  const uniqueIds = [...new Set((lessonIds ?? []).filter(Boolean))];
  const params = new URLSearchParams({ student: studentId });
  if (uniqueIds.length > 0) {
    params.set("lessons", uniqueIds.join(","));
  }
  return `/lessons?${params.toString()}`;
}

function extractTeacherLeaveWindow(
  task: DemoState["tasks"][number],
  leaves: DemoState["leaves"] = [],
  indexes: ReturnType<typeof getStateIndexes>,
): string {
  if (task.sourceId?.startsWith("leave:")) {
    const rest = task.sourceId.slice("leave:".length);
    const key = rest.split(":")[0] || "";
    if (key) {
      const matchedLeave = leaves.find((lv) => lv.id === key);
      if (matchedLeave?.start && matchedLeave?.end) {
        return formatLeaveWindowSummary(matchedLeave.start, matchedLeave.end);
      }
    }
    const dates = rest.match(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?/g);
    if (dates && dates.length >= 2) {
      return formatLeaveWindowSummary(dates[0], dates[1]);
    }
    if (dates && dates.length === 1) {
      return formatLeaveWindowSummary(dates[0], dates[0]);
    }
  }
  const lessonDates = (task.lessonIds ?? [])
    .map((id) => indexes.lessonsById.get(id)?.date)
    .filter((d): d is string => Boolean(d))
    .sort();
  if (lessonDates.length > 0) {
    return formatLeaveWindowSummary(
      lessonDates[0],
      lessonDates[lessonDates.length - 1],
    );
  }
  return "";
}

function resolveNetworkAlertSides(lesson: Lesson): ("老师" | "学员")[] {
  if (lesson.networkAlertSides?.length) return lesson.networkAlertSides;
  const sides: ("老师" | "学员")[] = [];
  const summary = lesson.classInNetworkSummary;
  if (summary) {
    if (
      summary.teacherIssueCount >= 3 ||
      (summary.teacherDisconnectCount ?? 0) >= 2
    ) {
      sides.push("老师");
    }
    if (
      summary.studentIssueCount >= 3 ||
      (summary.studentDisconnectCount ?? 0) >= 2
    ) {
      sides.push("学员");
    }
  }
  return sides.length ? sides : ["学员"];
}

function networkAlertFollowUpOutcome(
  lesson: Lesson,
  now: number,
): {
  done: boolean;
  completedBy?: string;
  completedAt?: string;
  result?: string;
  isSystemAuto: boolean;
} {
  const handled = lesson.networkHandled;
  if (handled) {
    return {
      done: true,
      completedBy: handled.by,
      completedAt: handled.at,
      result: handled.note,
      isSystemAuto: false,
    };
  }
  if (lesson.status === "已取消") {
    return {
      done: true,
      completedBy: "课程已取消",
      isSystemAuto: true,
    };
  }
  const endMs = lessonEndMs(lesson);
  if (
    lesson.status === "已完成" ||
    lesson.status === "缺席" ||
    Boolean(lesson.classInAttendanceReceived) ||
    (Number.isFinite(endMs) && now >= endMs)
  ) {
    return {
      done: true,
      completedBy: "下课自动结束",
      completedAt: Number.isFinite(endMs)
        ? new Date(endMs).toISOString()
        : undefined,
      result: "课程已结束，课中网络告警已收口",
      isSystemAuto: true,
    };
  }
  return { done: false, isSystemAuto: false };
}

function parseBeijingStartMs(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return Date.parse(trimmed);
  const normalized = trimmed.replace(" ", "T");
  if (normalized.length === 10) return Date.parse(`${normalized}T00:00:00+08:00`);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
    return Date.parse(`${normalized}:00+08:00`);
  }
  return Date.parse(`${normalized.slice(0, 19)}+08:00`);
}

export function isTeacherLeaveWithin24h(
  task: DemoState["tasks"][number],
  leaves: DemoState["leaves"] = [],
  lessonsById?: Map<string, Lesson>,
): boolean {
  let matchedLeave: DemoState["leaves"][number] | undefined;
  if (task.sourceId?.startsWith("leave:")) {
    const key = task.sourceId.slice("leave:".length).split(":")[0] || "";
    if (key) {
      matchedLeave = leaves.find((lv) => lv.id === key);
    }
  }
  const refMs = Date.parse(matchedLeave?.submittedAt || task.createdAt || "");
  if (!Number.isFinite(refMs)) return false;

  const lessonStarts = (task.lessonIds ?? [])
    .map((id) => lessonsById?.get(id))
    .filter((l): l is Lesson => Boolean(l))
    .map((l) => Date.parse(`${l.date}T${l.time}:00+08:00`))
    .filter((ms) => Number.isFinite(ms));

  let earliestStartMs = lessonStarts.length
    ? Math.min(...lessonStarts)
    : Number.NaN;

  if (!Number.isFinite(earliestStartMs)) {
    if (matchedLeave?.start) {
      earliestStartMs = parseBeijingStartMs(matchedLeave.start);
    } else if (task.sourceId?.startsWith("leave:")) {
      const rest = task.sourceId.slice("leave:".length);
      const dates = rest.match(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?/g);
      if (dates?.[0]) earliestStartMs = parseBeijingStartMs(dates[0]);
    }
  }

  return (
    Number.isFinite(earliestStartMs) &&
    earliestStartMs - refMs <= 24 * 60 * 60 * 1000
  );
}

function resolveTaskTeacherId(
  task: DemoState["tasks"][number],
  indexes: ReturnType<typeof getStateIndexes>,
  leaves: DemoState["leaves"] = [],
): string | undefined {
  if (task.teacherId) return task.teacherId;
  if (task.sourceId?.startsWith("offboard-notice:")) {
    return task.sourceId.slice("offboard-notice:".length) || undefined;
  }
  if (task.sourceId?.startsWith("offboard:")) {
    return task.sourceId.slice("offboard:".length) || undefined;
  }
  if (task.sourceId?.startsWith("availability:")) {
    return task.sourceId.split(":")[1] || undefined;
  }
  if (task.sourceId?.startsWith("leave:")) {
    const key = task.sourceId.split(":")[1] || "";
    if (key) {
      if (indexes.teachersById.has(key)) return key;
      const matchedLeave = leaves.find((lv) => lv.id === key);
      if (matchedLeave) return matchedLeave.teacherId;
    }
  }
  if (task.lessonIds?.[0]) {
    return indexes.lessonsById.get(task.lessonIds[0])?.teacherId;
  }
  return undefined;
}

/**
 * Builds the global Tier-1 todo list visible to all admin staff roles.
 * Sensitive student/teacher fields (phone, balance, payroll) are never included.
 */
export function buildAdminTodos(
  state: DemoState,
  identity: AdminViewIdentity,
  now = operationsNow(),
): AdminTodoItem[] {
  const indexes = getStateIndexes(state);
  const account = resolveAccount(state, identity);
  const role = state.roles.find((r) => r.id === identity.roleId);
  if (
    isExternalScope(
      account ?? { roleId: identity.roleId, scope: role?.scope ?? "" },
      role,
    )
  ) {
    return [];
  }
  const myAccountId = effectiveAckAccountId(state, identity);
  const isAnyOpsOrAdmin =
    identity.roleId === "admin" || isOpsRole(identity.roleId);
  const todos: AdminTodoItem[] = [];

  // 1. Service tasks (excluding feedback tasks, legacy student refund tasks, and retired availability tasks)
  for (const task of state.tasks ?? []) {
    if (
      task.sourceType === "feedback" ||
      task.sourceType === "student" ||
      (task.sourceType === "teacher" &&
        Boolean(task.sourceId?.startsWith("availability:")))
    ) {
      continue;
    }

    const student = indexes.studentsById.get(task.studentId);
    const resolvedTeacherId = resolveTaskTeacherId(task, indexes, state.leaves);
    const teacher = resolvedTeacherId
      ? indexes.teachersById.get(resolvedTeacherId)
      : undefined;
    const ownerInfo = resolveOpsOwner(
      state,
      student,
      task.owner,
      task.ownerAccountId,
    );
    const isOffboardNotice =
      task.sourceType === "teacher" &&
      Boolean(task.sourceId?.startsWith("offboard-notice:"));
    const isOffboardRebooking =
      task.sourceType === "teacher" &&
      (Boolean(task.rebooking) || Boolean(task.sourceId?.startsWith("offboard:")));
    const isLeave =
      task.sourceType === "teacher" &&
      Boolean(task.sourceId?.startsWith("leave:"));
    const isAvailability =
      task.sourceType === "teacher" &&
      Boolean(task.sourceId?.startsWith("availability:"));
    const isRiskCancel =
      task.sourceType === "risk" &&
      Boolean(task.sourceId?.startsWith("student-risk:cancel:"));
    const isRiskAbsence =
      task.sourceType === "risk" &&
      Boolean(task.sourceId?.startsWith("student-risk:absence:"));

    const kind: AdminTodoItem["kind"] = isOffboardNotice
      ? "offboard_notice"
      : isOffboardRebooking
        ? "offboard_rebooking"
        : isLeave
          ? "teacher_leave"
          : isAvailability
            ? "availability_conflict"
            : isRiskCancel
              ? "student_frequent_cancel"
              : isRiskAbsence
                ? "student_frequent_absence"
                : "task_other";

    const isUrgentLeave =
      kind === "teacher_leave" &&
      isTeacherLeaveWithin24h(task, state.leaves ?? [], indexes.lessonsById);

    const categoryLabel =
      kind === "offboard_notice"
        ? "离职通知"
        : kind === "offboard_rebooking"
          ? "离职重排课"
          : kind === "teacher_leave"
            ? isUrgentLeave
              ? "24h内临时请假"
              : "老师请假"
            : kind === "availability_conflict"
              ? "可用时间冲突"
              : kind === "student_frequent_cancel"
                ? "请假频繁"
                : kind === "student_frequent_absence"
                  ? "缺席频繁"
                  : task.sourceType === "lesson"
                    ? "取消课核实"
                    : task.sourceType === "reminder"
                      ? "服务跟进"
                      : "教务跟进";

    const noticeTeacherId =
      teacher?.id ||
      (isOffboardNotice
        ? task.sourceId?.slice("offboard-notice:".length)
        : undefined);

    let actionPath: string | undefined;
    let actionLabel: string | undefined;
    let completionMode: AdminTodoItem["completionMode"] = "manual";
    let canAct = false;
    let canNavigate = false;
    let canDirectNotifyOffboard = false;
    let canVerifyExternalCancel = false;
    const taskLessonId =
      task.lessonIds?.[0] ||
      (task.sourceType === "lesson" ? task.sourceId : undefined);

    const inOpsScope = studentWithinOpsScope(state, identity, account, student);
    const isTmAllowed = canHandleTmTeacher(identity, account, teacher);
    const canNavigateStudent =
      Boolean(student) &&
      identity.can("student.view") &&
      (identity.roleId === "admin" || inOpsScope);
    const canNavigateTeacher =
      Boolean(teacher?.id || noticeTeacherId) &&
      identity.can("teacher.view") &&
      (identity.roleId === "admin" ||
        isTmAllowed ||
        identity.roleId !== "tm");

    if (kind === "offboard_notice") {
      actionPath = noticeTeacherId
        ? `/teachers/${encodeURIComponent(noticeTeacherId)}?tab=students`
        : undefined;
      actionLabel = "学员列表";
      completionMode = "auto";
      canAct = task.status === "待处理" && isAnyOpsOrAdmin;
      canDirectNotifyOffboard = canAct;
      canNavigate =
        Boolean(actionPath) &&
        identity.can("teacher.view") &&
        (identity.roleId === "admin" || inOpsScope);
    } else if (kind === "offboard_rebooking") {
      actionPath = `/schedule?student=${encodeURIComponent(task.studentId)}`;
      actionLabel = "去排课";
      completionMode = "auto";
      canAct = task.status === "待处理" && inOpsScope && identity.can("schedule.create");
      canNavigate = inOpsScope && identity.can("schedule.view");
    } else if (kind === "teacher_leave" || kind === "availability_conflict") {
      actionPath = buildAffectedLessonsPath(task.studentId, task.lessonIds);
      actionLabel = "受影响课程";
      completionMode = "manual";
      canAct =
        task.status === "待处理" &&
        isAnyOpsOrAdmin &&
        identity.can("student.edit");
      canNavigate = inOpsScope && identity.can("lesson.view");
    } else if (
      kind === "student_frequent_cancel" ||
      kind === "student_frequent_absence"
    ) {
      actionPath = buildAffectedLessonsPath(task.studentId, task.lessonIds);
      actionLabel =
        kind === "student_frequent_cancel" ? "取消课次" : "缺席课次";
      completionMode = "manual";
      canAct =
        task.status === "待处理" &&
        isAnyOpsOrAdmin &&
        identity.can("student.edit");
      canNavigate = inOpsScope && identity.can("lesson.view");
    } else {
      if (taskLessonId) {
        actionPath = `/lessons?lesson=${encodeURIComponent(taskLessonId)}`;
        actionLabel = "相关课程";
        canNavigate = inOpsScope && identity.can("lesson.view");
      }
      const targetLesson = taskLessonId
        ? indexes.lessonsById.get(taskLessonId)
        : undefined;
      canVerifyExternalCancel =
        task.status === "待处理" &&
        task.sourceType === "lesson" &&
        Boolean(
          targetLesson &&
            isPendingExternalCancelVerification(targetLesson, state.tasks),
        ) &&
        isAnyOpsOrAdmin &&
        identity.can("student.edit");
      completionMode = canVerifyExternalCancel ? "auto" : "manual";
      canAct =
        task.status === "待处理" &&
        isAnyOpsOrAdmin &&
        identity.can("student.edit");
    }

    const lessonCount =
      task.rebooking?.slots.length ?? task.lessonIds?.length ?? 0;
    let summary = task.note.trim();
    if (kind === "offboard_notice") {
      const effectiveDate = extractOffboardEffectiveDate(task, teacher);
      summary = [
        effectiveDate ? `生效日 ${shortMonthDay(effectiveDate)}` : "",
        lessonCount ? `${lessonCount} 节未结束课` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    } else if (kind === "offboard_rebooking") {
      summary = `需重排 ${lessonCount || 1} 节课`;
    } else if (kind === "teacher_leave") {
      const leaveWindow = extractTeacherLeaveWindow(
        task,
        state.leaves ?? [],
        indexes,
      );
      summary = leaveWindow
        ? `${leaveWindow} 请假 · 涉及 ${lessonCount || 1} 节已排课`
        : `涉及 ${lessonCount || 1} 节已排课`;
    } else if (kind === "availability_conflict") {
      summary = `涉及 ${lessonCount || 1} 节冲突课`;
    } else if (kind === "student_frequent_cancel") {
      summary = `近 14 天学员原因取消 ${lessonCount || 0} 次`;
    } else if (kind === "student_frequent_absence") {
      summary = `近 14 天学员缺席 ${lessonCount || 0} 次`;
    }

    const notificationId = `task:${task.id}`;
    const acks = firstAckList(state, notificationId);
    const isSystemAuto = task.completedBy === "系统";
    const mine =
      ownerInfo.ownerAccountIds.includes(myAccountId) ||
      (Boolean(account?.name) && ownerInfo.ownerName === account?.name);

    todos.push({
      id: `todo:task:${task.id}`,
      kind,
      categoryLabel,
      ...((isUrgentLeave || kind === "student_frequent_absence") &&
      task.status === "待处理"
        ? { urgent: true }
        : isUrgentLeave
          ? { urgent: true }
          : {}),
      title: task.title,
      summary,
      status: task.status,
      ownerRole: "ops",
      ownerName: ownerInfo.ownerName,
      opsOwnerName: ownerInfo.ownerName,
      ownerAccountIds: ownerInfo.ownerAccountIds,
      team: ownerInfo.team,
      group: ownerInfo.group,
      studentId: task.studentId,
      studentName: student?.name,
      teacherId: teacher?.id ?? noticeTeacherId,
      teacherName: teacher?.name,
      lessonId: taskLessonId,
      taskId: task.id,
      notificationId,
      acks,
      canDirectNotifyOffboard: canDirectNotifyOffboard || undefined,
      canVerifyExternalCancel: canVerifyExternalCancel || undefined,
      canNavigateStudent,
      canNavigateTeacher,
      createdAt: inferTaskCreatedAt(task),
      completedAt: task.completedAt || undefined,
      completedBy: task.completedBy || undefined,
      completedByAccountId: task.completedByAccountId,
      completedByRoleId: task.completedByRoleId,
      isProxyCompletion:
        task.status === "已完成"
          ? computeIsProxyCompletion(
              ownerInfo.ownerAccountIds,
              ownerInfo.ownerName,
              task.completedByAccountId,
              task.completedBy,
              isSystemAuto,
            )
          : undefined,
      result: task.result || undefined,
      actionPath,
      actionLabel,
      completionMode,
      canAct,
      canNavigate,
      mine,
    });
  }

  // 2. Teacher missed check-in follow-up (pending or resolved after alert)
  for (const chk of state.teacherCheckIns ?? []) {
    if (chk.status !== "missed" && !chk.alertSentAt) continue;
    if (chk.status !== "missed" && !chk.resolvedAt) continue;
    const teacher = indexes.teachersById.get(chk.teacherId);
    const firstLesson = indexes.lessonsById.get(chk.firstLessonId);
    const student = firstLesson
      ? indexes.studentsById.get(firstLesson.studentId)
      : undefined;
    const opsInfo = resolveOpsOwner(state, student);
    const tmInfo = resolveTmOwner(state, teacher);
    const ownerAccountIds = [
      ...new Set([
        ...chk.alertRecipientIds,
        ...opsInfo.ownerAccountIds,
        ...tmInfo.ownerAccountIds,
      ]),
    ];
    const ownerName =
      [
        opsInfo.ownerName !== "待分配" ? `CS ${opsInfo.ownerName}` : "",
        tmInfo.ownerName !== "待分配 TM" ? `TM ${tmInfo.ownerName}` : "",
      ]
        .filter(Boolean)
        .join(" / ") || "CS 与 TM";
    const resolved = Boolean(chk.resolvedAt) || chk.status !== "missed";
    const isTmAllowed = canHandleTmTeacher(identity, account, teacher);
    const inOpsScope = studentWithinOpsScope(state, identity, account, student);
    const canAct =
      !resolved &&
      (isAnyOpsOrAdmin ||
        isTmAllowed ||
        (account ? chk.alertRecipientIds.includes(account.id) : false));
    const canNavigateStudent =
      Boolean(student) &&
      identity.can("student.view") &&
      (identity.roleId === "admin" || inOpsScope);
    const canNavigateTeacher =
      identity.can("teacher.view") &&
      (identity.roleId === "admin" ||
        isTmAllowed ||
        (identity.roleId !== "tm" && inOpsScope));
    const canViewLesson =
      Boolean(firstLesson) &&
      identity.can("lesson.view") &&
      (identity.roleId === "admin" || isTmAllowed || inOpsScope);

    const notificationId = `checkin:${chk.id}`;
    const acks = firstAckList(state, notificationId);
    const isSystemAuto = !chk.resolvedBy;
    const completedBy =
      chk.resolvedBy ||
      (chk.status === "late"
        ? `${teacher?.name || "老师"}（补打卡）`
        : chk.resolvedAt
          ? "系统自动消除"
          : undefined);

    todos.push({
      id: `todo:checkin:${chk.id}`,
      kind: "missed_checkin",
      categoryLabel: "未上班打卡",
      title: `未上班打卡：${teacher?.name || chk.teacherId}`,
      summary: `${shortMonthDay(chk.date)} 首课 ${chk.firstLessonStart}–${chk.firstLessonEnd}`,
      status: resolved ? "已完成" : "待处理",
      ownerRole: "ops_and_tm",
      ownerName,
      opsOwnerName: opsInfo.ownerName !== "待分配" ? opsInfo.ownerName : undefined,
      tmOwnerName: tmInfo.ownerName !== "待分配 TM" ? tmInfo.ownerName : undefined,
      ownerAccountIds,
      team: opsInfo.team,
      group: opsInfo.group,
      studentId: student?.id,
      studentName: student?.name,
      teacherId: chk.teacherId,
      teacherName: teacher?.name,
      lessonId: firstLesson?.id,
      checkInId: chk.id,
      notificationId,
      acks,
      canNavigateStudent,
      canNavigateTeacher,
      createdAt:
        chk.alertSentAt || `${chk.date}T${chk.firstLessonStart}:00+08:00`,
      completedAt: chk.resolvedAt,
      completedBy,
      completedByAccountId: chk.resolvedByAccountId,
      completedByRoleId: chk.resolvedByRoleId,
      isProxyCompletion: resolved
        ? computeIsProxyCompletion(
            ownerAccountIds,
            ownerName,
            chk.resolvedByAccountId,
            completedBy,
            isSystemAuto,
          )
        : undefined,
      result:
        chk.resolutionNote ||
        (chk.status === "late" ? "老师已完成超时补打卡" : undefined),
      actionPath: firstLesson
        ? `/lessons?lesson=${encodeURIComponent(firstLesson.id)}`
        : undefined,
      actionLabel: firstLesson ? "首节课" : undefined,
      completionMode: "auto_or_manual",
      canAct,
      canNavigate: Boolean(firstLesson) && canViewLesson,
      mine: ownerAccountIds.includes(myAccountId),
    });
  }

  // 3. Lesson-derived Tier-1 todos: attendance messages & sync issues (NO lesson_confirm)
  for (const lesson of state.lessons) {
    const student = indexes.studentsById.get(lesson.studentId);
    const teacher = indexes.teachersById.get(lesson.teacherId);
    const opsInfo = resolveOpsOwner(state, student);
    const tmInfo = resolveTmOwner(state, teacher);
    const lessonInOpsScope = studentWithinOpsScope(
      state,
      identity,
      account,
      student,
    );
    const lessonInTmScope = canHandleTmTeacher(identity, account, teacher);
    const canNavigateStudent =
      Boolean(student) &&
      identity.can("student.view") &&
      (identity.roleId === "admin" || lessonInOpsScope);
    const canNavigateTeacher =
      Boolean(teacher) &&
      identity.can("teacher.view") &&
      (identity.roleId === "admin" ||
        lessonInTmScope ||
        (identity.roleId !== "tm" && lessonInOpsScope));

    if (lesson.attendanceMessages?.老师) {
      const handled = lesson.attendanceHandled?.老师;
      const teacherDisplayName = teacher?.name || lesson.teacherId;
      const outcome = attendanceFollowUpOutcome(
        lesson,
        "老师",
        teacherDisplayName,
        now,
      );
      const notificationId = `attendance:${lesson.id}:老师`;
      const acks = firstAckList(state, notificationId);
      const ownerAccountIds = [
        ...new Set([...opsInfo.ownerAccountIds, ...tmInfo.ownerAccountIds]),
      ];
      const ownerName =
        [
          opsInfo.ownerName !== "待分配" ? `教务 ${opsInfo.ownerName}` : "",
          tmInfo.ownerName !== "待分配 TM" ? `TM ${tmInfo.ownerName}` : "",
        ]
          .filter(Boolean)
          .join(" / ") || "教务与 TM";

      todos.push({
        id: `todo:attendance:${lesson.id}:老师`,
        kind: "teacher_absence",
        categoryLabel: "老师未到堂",
        title: `老师未到堂：${teacherDisplayName}`,
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} 开课未进教室`,
        status: outcome.done ? "已完成" : "待处理",
        ownerRole: "ops_and_tm",
        ownerName,
        opsOwnerName:
          opsInfo.ownerName !== "待分配" ? opsInfo.ownerName : undefined,
        tmOwnerName:
          tmInfo.ownerName !== "待分配 TM" ? tmInfo.ownerName : undefined,
        ownerAccountIds,
        team: opsInfo.team,
        group: opsInfo.group,
        studentId: lesson.studentId,
        studentName: student?.name,
        teacherId: lesson.teacherId,
        teacherName: teacher?.name,
        lessonId: lesson.id,
        person: "老师",
        notificationId,
        acks,
        canNavigateStudent,
        canNavigateTeacher,
        createdAt: lesson.attendanceMessages.老师,
        completedAt: outcome.completedAt,
        completedBy: outcome.completedBy,
        completedByAccountId: handled?.byAccountId,
        completedByRoleId: handled?.byRoleId,
        isProxyCompletion: outcome.done
          ? computeIsProxyCompletion(
              ownerAccountIds,
              ownerName,
              handled?.byAccountId,
              outcome.completedBy,
              outcome.isSystemAuto,
            )
          : undefined,
        result: outcome.result,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        actionLabel: "上课记录",
        completionMode: "auto_or_manual",
        canAct:
          !outcome.done &&
          (isAnyOpsOrAdmin || lessonInTmScope) &&
          identity.can("lesson.view"),
        canNavigate:
          (lessonInOpsScope || lessonInTmScope) && identity.can("lesson.view"),
        mine:
          ownerAccountIds.includes(myAccountId) ||
          (Boolean(account?.name) && opsInfo.ownerName === account?.name),
      });
    }

    if (lesson.attendanceMessages?.学员) {
      const handled = lesson.attendanceHandled?.学员;
      const studentDisplayName = student?.name || lesson.studentId;
      const outcome = attendanceFollowUpOutcome(
        lesson,
        "学员",
        studentDisplayName,
        now,
      );
      const notificationId = `attendance:${lesson.id}:学员`;
      const acks = firstAckList(state, notificationId);

      todos.push({
        id: `todo:attendance:${lesson.id}:学员`,
        kind: "student_absence",
        categoryLabel: "学员未到堂",
        title: `学员未到堂：${studentDisplayName}`,
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} 开课未进教室`,
        status: outcome.done ? "已完成" : "待处理",
        ownerRole: "ops",
        ownerName: opsInfo.ownerName,
        opsOwnerName: opsInfo.ownerName,
        ownerAccountIds: opsInfo.ownerAccountIds,
        team: opsInfo.team,
        group: opsInfo.group,
        studentId: lesson.studentId,
        studentName: student?.name,
        teacherId: lesson.teacherId,
        teacherName: teacher?.name,
        lessonId: lesson.id,
        person: "学员",
        notificationId,
        acks,
        canNavigateStudent,
        canNavigateTeacher,
        createdAt: lesson.attendanceMessages.学员,
        completedAt: outcome.completedAt,
        completedBy: outcome.completedBy,
        completedByAccountId: handled?.byAccountId,
        completedByRoleId: handled?.byRoleId,
        isProxyCompletion: outcome.done
          ? computeIsProxyCompletion(
              opsInfo.ownerAccountIds,
              opsInfo.ownerName,
              handled?.byAccountId,
              outcome.completedBy,
              outcome.isSystemAuto,
            )
          : undefined,
        result: outcome.result,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        actionLabel: "上课记录",
        completionMode: "auto_or_manual",
        canAct: !outcome.done && isAnyOpsOrAdmin && identity.can("lesson.view"),
        canNavigate: lessonInOpsScope && identity.can("lesson.view"),
        mine:
          opsInfo.ownerAccountIds.includes(myAccountId) ||
          (Boolean(account?.name) && opsInfo.ownerName === account?.name),
      });
    }

    if (lesson.networkAlertAt) {
      const handled = lesson.networkHandled;
      const outcome = networkAlertFollowUpOutcome(lesson, now);
      const sides = resolveNetworkAlertSides(lesson);
      const includesTeacher = sides.includes("老师");
      const sideLabel = sides.join("、");
      const notificationId = `network:${lesson.id}`;
      const acks = firstAckList(state, notificationId);
      const ownerAccountIds = includesTeacher
        ? [...new Set([...opsInfo.ownerAccountIds, ...tmInfo.ownerAccountIds])]
        : opsInfo.ownerAccountIds;
      const ownerName = includesTeacher
        ? [
            opsInfo.ownerName !== "待分配" ? `教务 ${opsInfo.ownerName}` : "",
            tmInfo.ownerName !== "待分配 TM" ? `TM ${tmInfo.ownerName}` : "",
          ]
            .filter(Boolean)
            .join(" / ") || "教务与 TM"
        : opsInfo.ownerName;

      todos.push({
        id: `todo:network:${lesson.id}`,
        kind: "in_class_network",
        categoryLabel: "课中网络异常",
        urgent: !outcome.done || undefined,
        title: `课中网络异常：${student?.name || lesson.studentId}`,
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} ${sideLabel}网络波动/断线，请尽快核实`,
        status: outcome.done ? "已完成" : "待处理",
        ownerRole: includesTeacher ? "ops_and_tm" : "ops",
        ownerName,
        opsOwnerName:
          opsInfo.ownerName !== "待分配" ? opsInfo.ownerName : undefined,
        tmOwnerName:
          includesTeacher && tmInfo.ownerName !== "待分配 TM"
            ? tmInfo.ownerName
            : undefined,
        ownerAccountIds,
        team: opsInfo.team,
        group: opsInfo.group,
        studentId: lesson.studentId,
        studentName: student?.name,
        teacherId: lesson.teacherId,
        teacherName: teacher?.name,
        lessonId: lesson.id,
        notificationId,
        acks,
        canNavigateStudent,
        canNavigateTeacher,
        createdAt: lesson.networkAlertAt,
        completedAt: outcome.completedAt,
        completedBy: outcome.completedBy,
        completedByAccountId: handled?.byAccountId,
        completedByRoleId: handled?.byRoleId,
        isProxyCompletion: outcome.done
          ? computeIsProxyCompletion(
              ownerAccountIds,
              ownerName,
              handled?.byAccountId,
              outcome.completedBy,
              outcome.isSystemAuto,
            )
          : undefined,
        result: outcome.result,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}&detailTab=network`,
        actionLabel: "网络明细",
        completionMode: "auto_or_manual",
        canAct:
          !outcome.done &&
          (isAnyOpsOrAdmin || (includesTeacher && lessonInTmScope)) &&
          identity.can("lesson.view"),
        canNavigate:
          (lessonInOpsScope || (includesTeacher && lessonInTmScope)) &&
          identity.can("lesson.view"),
        mine:
          ownerAccountIds.includes(myAccountId) ||
          (Boolean(account?.name) && opsInfo.ownerName === account?.name),
      });
    }
  }

  // 4. Teacher leave / lesson-cancel review todos (TM approval track)
  for (const lv of state.leaves ?? []) {
    if (lv.status === "已撤回") continue;
    if (lv.status !== "待审批" && lv.source !== "teacher" && !lv.reviewedAt) {
      continue;
    }
    const teacher = indexes.teachersById.get(lv.teacherId);
    const tmInfo = resolveTmOwner(state, teacher);
    const isLessonsMode = (lv.mode ?? "time_range") === "lessons";
    const impactedCount =
      lv.status === "待审批"
        ? state.lessons.filter(
            (item) =>
              item.teacherId === lv.teacherId &&
              item.status === "未开始" &&
              leaveAffectsLesson(lv, item),
          ).length
        : (lv.affectedLessonIds?.length ?? lv.lessonIds?.length ?? 0);
    const notificationId = `leave-review:${lv.id}`;
    const acks = firstAckList(state, notificationId);
    const canReviewLeave =
      lv.status === "待审批" &&
      identity.can("teacher.leave") &&
      canHandleTmTeacher(identity, account, teacher);
    const canNavigateTeacher =
      identity.can("teacher.view") &&
      (identity.roleId === "admin" || canHandleTmTeacher(identity, account, teacher));
    const summary = formatLeaveReviewSummary({
      mode: lv.mode,
      start: lv.start,
      end: lv.end,
      impactedCount,
      lessonIdsLength: lv.lessonIds?.length,
    });
    const isDone = lv.status !== "待审批";
    const resultText = isDone
      ? lv.status === "已取消"
        ? `已取消请假${lv.cancelReason ? `：${lv.cancelReason}` : ""}`
        : `${lv.status}${lv.waiveCancelPenalty ? "（豁免取消扣款）" : ""}${lv.reviewNote ? `：${lv.reviewNote}` : ""}`
      : undefined;

    todos.push({
      id: `todo:leave-review:${lv.id}`,
      kind: "leave_review",
      categoryLabel: isLessonsMode ? "取消课审批" : "请假审批",
      title: `${isLessonsMode ? "取消课审批" : "请假审批"}：${teacher?.name || lv.teacherId}`,
      summary,
      status: isDone ? "已完成" : "待处理",
      ownerRole: "tm",
      ownerName: tmInfo.ownerName,
      tmOwnerName: tmInfo.ownerName,
      ownerAccountIds: tmInfo.ownerAccountIds,
      teacherId: lv.teacherId,
      teacherName: teacher?.name || lv.teacherId,
      leaveId: lv.id,
      leaveMode: lv.mode ?? "time_range",
      leaveReason: lv.reason,
      affectedLessonCount: impactedCount,
      notificationId,
      acks,
      canReviewLeave,
      canNavigateTeacher,
      createdAt:
        lv.submittedAt ||
        (lv.start.length === 10
          ? `${lv.start}T09:00:00+08:00`
          : `${lv.start.slice(0, 16)}:00+08:00`),
      completedAt: lv.reviewedAt,
      completedBy: lv.reviewedBy,
      completedByAccountId: lv.reviewedByAccountId,
      completedByRoleId: lv.reviewedByRoleId,
      isProxyCompletion: isDone
        ? computeIsProxyCompletion(
            tmInfo.ownerAccountIds,
            tmInfo.ownerName,
            lv.reviewedByAccountId,
            lv.reviewedBy,
            false,
          )
        : undefined,
      result: resultText,
      actionPath: `/teachers/${encodeURIComponent(lv.teacherId)}?tab=availability`,
      actionLabel: "老师详情",
      completionMode: "auto",
      canAct: canReviewLeave,
      canNavigate: canNavigateTeacher,
      mine: tmInfo.ownerAccountIds.includes(myAccountId),
    });
  }

  // 5. Student feedback collaborative todos (CS + ClassIn 1-2 star; exclude autoArchived ClassIn 3-5 star)
  for (const fb of state.feedback ?? []) {
    if (fb.autoArchived) continue;
    const student = indexes.studentsById.get(fb.studentId);
    const teacher = fb.teacherId ? indexes.teachersById.get(fb.teacherId) : undefined;
    const opsInfo = resolveOpsOwner(state, student, fb.owner);
    const tmInfo = resolveTmOwner(state, teacher);
    const ownerAccountIds = [
      ...new Set([...opsInfo.ownerAccountIds, ...tmInfo.ownerAccountIds]),
    ];
    const ownerName =
      [
        opsInfo.ownerName !== "待分配" ? `CS ${opsInfo.ownerName}` : "",
        tmInfo.ownerName !== "待分配 TM" ? `TM ${tmInfo.ownerName}` : "",
      ]
        .filter(Boolean)
        .join(" / ") || "CS 与 TM";
    const inOpsScope = studentWithinOpsScope(state, identity, account, student);
    const inTmScope = canHandleTmTeacher(identity, account, teacher);
    const canView =
      identity.can("feedback.view") &&
      (identity.roleId === "admin" || inOpsScope || inTmScope);
    const isDone = fb.status === "已完成";
    const canAct =
      !isDone &&
      canView &&
      (identity.can("feedback.process") || identity.can("feedback.verdict"));
    const canNavigateStudent =
      Boolean(student) &&
      identity.can("student.view") &&
      (identity.roleId === "admin" || inOpsScope);
    const canNavigateTeacher =
      Boolean(teacher?.id) &&
      identity.can("teacher.view") &&
      (identity.roleId === "admin" || inTmScope || identity.roleId !== "tm");
    const isClassIn = fb.entrySource === "classin";
    const categoryLabel = isClassIn ? "ClassIn 评价" : "学员反馈";
    const starLabel =
      fb.grade ||
      (fb.classInScore
        ? ["", "一星", "二星", "三星", "四星", "五星"][fb.classInScore]
        : "");
    const studentLabel = student?.name || fb.studentId;
    const titlePrefix = isClassIn
      ? `ClassIn ${starLabel || fb.rating}评价`
      : `${fb.rating}反馈`;
    const summary =
      [starLabel, fb.rating, fb.categories?.[0] || fb.category, fb.content]
        .filter(Boolean)
        .join(" · ") || "请查看并跟进学员反馈";
    const notificationId = `feedback:${fb.id}`;
    const acks = firstAckList(state, notificationId);
    const createdAt =
      fb.createdAt ||
      fb.followUps?.[0]?.date ||
      (fb.date ? `${fb.date}T09:00:00+08:00` : "");
    const completedBy = fb.completedBy || (isDone ? "已结单" : undefined);
    const resultText = isDone
      ? [fb.customerResult, fb.processNote || fb.tmNote]
          .filter(Boolean)
          .join("：") || "已完成处理"
      : undefined;

    todos.push({
      id: `todo:feedback:${fb.id}`,
      kind: "feedback",
      categoryLabel,
      urgent: !isDone && fb.rating === "差评" ? true : undefined,
      title: `${titlePrefix}：${studentLabel}`,
      summary,
      status: isDone ? "已完成" : "待处理",
      ownerRole: "ops_and_tm",
      ownerName,
      opsOwnerName:
        opsInfo.ownerName !== "待分配" ? opsInfo.ownerName : undefined,
      tmOwnerName:
        tmInfo.ownerName !== "待分配 TM" ? tmInfo.ownerName : undefined,
      ownerAccountIds,
      team: opsInfo.team,
      group: opsInfo.group,
      studentId: fb.studentId,
      studentName: student?.name,
      teacherId: fb.teacherId || undefined,
      teacherName: teacher?.name || fb.teacherName || undefined,
      lessonId: fb.lessonId || undefined,
      feedbackId: fb.id,
      notificationId,
      acks,
      canNavigateStudent,
      canNavigateTeacher,
      createdAt,
      completedAt: isDone ? fb.completedAt || fb.tmDate : undefined,
      completedBy: isDone ? completedBy : undefined,
      completedByAccountId: isDone ? fb.completedByAccountId : undefined,
      completedByRoleId: isDone ? fb.completedByRoleId : undefined,
      isProxyCompletion:
        isDone && fb.completedBy
          ? computeIsProxyCompletion(
              ownerAccountIds,
              ownerName,
              fb.completedByAccountId,
              fb.completedBy,
              false,
            )
          : undefined,
      result: resultText,
      actionPath: `/feedback/${encodeURIComponent(fb.id)}`,
      actionLabel: "查看处理",
      completionMode: identity.can("feedback.process")
        ? "auto_or_manual"
        : "auto",
      canAct,
      canNavigate: canView,
      mine:
        ownerAccountIds.includes(myAccountId) ||
        (Boolean(account?.name) &&
          (opsInfo.ownerName === account?.name ||
            tmInfo.ownerName === account?.name)),
    });
  }

  // 5. Renewal pool todos (auto-closed on renewal recharge or service exit)
  for (const r of state.renewals ?? []) {
    if (
      r.triggerSource === "early_renewal" ||
      (r.triggerSource === "early_not_renewing" && r.status !== "待续费")
    ) {
      continue;
    }
    const student = indexes.studentsById.get(r.studentId);
    const { primaryName, displayName } = formatRenewalStudentNames(r, indexes.studentsById);
    const opsInfo = resolveOpsOwner(state, student, r.owner, r.ownerAccountId);
    const inOpsScope = studentWithinOpsScope(state, identity, account, student);
    const isAnyOpsOrAdmin =
      identity.roleId === "admin" || isOpsRole(identity.roleId);
    const currentBalance = getRenewalCurrentBalance(r, state, indexes);
    const notificationId = `renewal:${r.id}`;
    const acks = firstAckList(state, notificationId);
    const status: AdminTodoItem["status"] =
      r.status === "待续费" ? "待处理" : "已完成";
    const mine =
      opsInfo.ownerAccountIds.includes(myAccountId) ||
      (Boolean(account?.name) && opsInfo.ownerName === account?.name);

    todos.push({
      id: `todo:renewal:${r.id}`,
      kind: "renewal_due",
      categoryLabel: "待续费跟进",
      title: `待续费跟进：${displayName}`,
      summary:
        r.status === "待续费"
          ? `剩余 ${currentBalance} 课时（${r.enteredDate} 入池，入池时 ${r.enteredBalance} 课时），请及时联系家长跟进续费`
          : r.status === "已续费"
            ? `已续费 +${r.renewedUnits ?? 0} 课时（续费日期 ${r.renewedDate || ""}）`
            : r.status === "不续费"
              ? `已标记不续费（${r.notRenewedDate || ""}）：${r.notRenewedReason || ""}`
              : `已办理${r.exitReason || "停用"}，自动退出待续费池`,
      status,
      ownerRole: "ops",
      ownerName: opsInfo.ownerName,
      opsOwnerName: opsInfo.ownerName,
      ownerAccountIds: opsInfo.ownerAccountIds,
      team: r.status === "待续费" ? opsInfo.team : r.team || opsInfo.team,
      group: r.status === "待续费" ? opsInfo.group : r.group || opsInfo.group,
      studentId: r.studentId,
      studentName: primaryName,
      renewalId: r.id,
      notificationId,
      acks,
      canNavigateStudent:
        Boolean(student) &&
        identity.can("student.view") &&
        (identity.roleId === "admin" || inOpsScope),
      createdAt: r.enteredAt,
      completedAt:
        r.status === "已续费"
          ? r.renewedAt
          : r.status === "不续费"
            ? r.notRenewedAt
            : r.status === "已退池"
              ? r.exitedAt
              : undefined,
      completedBy:
        status === "已完成"
          ? r.status === "不续费"
            ? r.notRenewedBy || "教务"
            : "系统"
          : undefined,
      result:
        r.status === "已续费"
          ? `已续费 +${r.renewedUnits ?? 0} 课时（${r.renewedDate || ""}）`
          : r.status === "不续费"
            ? `已标记不续费：${r.notRenewedReason || ""}`
            : r.status === "已退池"
              ? `学员已${r.exitReason || "停用"}，自动退出待续费池`
              : undefined,
      actionPath: `/students?mode=renewal&openRenewal=${encodeURIComponent(r.studentId)}`,
      actionLabel: "去续费",
      completionMode: "auto",
      canAct:
        r.status === "待续费" &&
        isAnyOpsOrAdmin &&
        (identity.roleId === "admin" || inOpsScope) &&
        identity.can("credit.add"),
      canNavigate:
        (identity.roleId === "admin" || inOpsScope) &&
        identity.can("student.view"),
      mine,
    });
  }

  return todos.sort((a, b) => {
    if (a.status !== b.status) return a.status === "待处理" ? -1 : 1;
    if (a.status === "待处理") {
      const urgentDiff = Number(Boolean(b.urgent)) - Number(Boolean(a.urgent));
      if (urgentDiff !== 0) return urgentDiff;
    }
    const aTime = sortTimestamp(
      a.status === "已完成" ? a.completedAt || a.createdAt : a.createdAt,
    );
    const bTime = sortTimestamp(
      b.status === "已完成" ? b.completedAt || b.createdAt : b.createdAt,
    );
    return bTime - aTime || a.id.localeCompare(b.id);
  });
}

function firstAckList(
  state: DemoState,
  notificationId: string,
): NotificationAck[] | undefined {
  const first = state.notificationAcks?.[notificationId]?.[0];
  return first ? [first] : undefined;
}

function resolveNotificationAcks(
  state: DemoState,
  notificationId: string,
  myAccountId: string,
): { acks: NotificationAck[]; myAck?: NotificationAck; ackedByMe: boolean } {
  const firstAck = state.notificationAcks?.[notificationId]?.[0];
  const acks = firstAck ? [firstAck] : [];
  const myAck =
    firstAck && firstAck.accountId === myAccountId ? firstAck : undefined;
  return { acks, myAck, ackedByMe: Boolean(firstAck) };
}

function isStudentOwnerMatch(
  student: Student | undefined,
  account: Account | undefined,
  ownerFallback?: string,
  ownerAccountIdFallback?: string,
): boolean {
  if (!account) return true;
  if (ownerAccountIdFallback) return ownerAccountIdFallback === account.id;
  if (student?.ownerAccountId) return student.ownerAccountId === account.id;
  const ownerName = ownerFallback?.trim() || student?.owner?.trim();
  if (!ownerName || ownerName === "待分配") return true;
  return ownerName === account.name;
}

function isAbsenceNotificationTarget(
  state: DemoState,
  identity: AdminViewIdentity,
  account: Account | undefined,
  student: Student | undefined,
  teacher: Teacher | undefined,
  person: "学员" | "老师",
): boolean {
  if (identity.roleId === "admin") return true;
  if (identity.roleId === "tm") {
    return (
      person === "老师" && (!account || teacher?.tmAccountId === account.id)
    );
  }
  if (identity.roleId === "ops_lead") {
    return (
      !account ||
      (student !== undefined && studentInScope(state, student, account.scope, account))
    );
  }
  if (identity.roleId === "ops") {
    return isStudentOwnerMatch(student, account);
  }
  return false;
}

/**
 * Builds targeted notifications for the current admin user based on visible scoped state.
 * Bell indicator dot and notification drawer render strictly from this list.
 */
export function buildAdminNotifications(
  state: DemoState,
  identity: AdminViewIdentity,
  now = operationsNow(),
): AdminNotificationItem[] {
  const indexes = getStateIndexes(state);
  const account = resolveAccount(state, identity);
  const role = state.roles.find((r) => r.id === identity.roleId);
  if (
    isExternalScope(
      account ?? { roleId: identity.roleId, scope: role?.scope ?? "" },
      role,
    )
  ) {
    return [];
  }
  const myAccountId = effectiveAckAccountId(state, identity);
  const items: AdminNotificationItem[] = [];

  // 1. Missed teacher check-in alerts
  for (const chk of state.teacherCheckIns ?? []) {
    if (chk.status !== "missed" || chk.resolvedAt) continue;
    const isTarget =
      identity.roleId === "admin" ||
      (identity.accountId
        ? chk.alertRecipientIds.includes(identity.accountId)
        : isOpsRole(identity.roleId) || identity.roleId === "tm");
    if (!isTarget) continue;

    const teacher = indexes.teachersById.get(chk.teacherId);
    const firstLesson = indexes.lessonsById.get(chk.firstLessonId);
    const student = firstLesson
      ? indexes.studentsById.get(firstLesson.studentId)
      : undefined;
    const id = `checkin:${chk.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const actions: AdminNotificationAction[] = [];
    if (identity.can("teacher.view")) {
      actions.push({
        label: "查看老师",
        path: `/teachers/${encodeURIComponent(chk.teacherId)}`,
        variant: "primary",
      });
    }
    if (firstLesson && identity.can("lesson.view")) {
      actions.push({
        label: "查看首节课",
        path: `/lessons?lesson=${encodeURIComponent(firstLesson.id)}`,
        variant: "ghost",
      });
    }

    const detailLine = `${shortMonthDay(chk.date)} 首课 ${chk.firstLessonStart}–${chk.firstLessonEnd}`;
    items.push({
      id,
      kind: "missed_checkin",
      categoryLabel: "打卡提醒",
      title: "老师未上班打卡提醒",
      body: `${teacher?.name || chk.teacherId} · ${chk.date} 首课 ${chk.firstLessonStart}–${chk.firstLessonEnd}${student ? `（学员 ${student.name}）` : ""}${chk.alertSentAt ? `\n提醒时间：${formatBeijingDateTime(chk.alertSentAt).slice(0, 16)}` : ""}`,
      studentName: student?.name,
      teacherName: teacher?.name || chk.teacherId,
      detailLine,
      timestamp: chk.alertSentAt,
      sortAt: sortTimestamp(
        chk.alertSentAt || `${chk.date}T${chk.firstLessonStart}:00+08:00`,
      ),
      hasTodo: true,
      todoId: `todo:checkin:${chk.id}`,
      ...ackState,
      actions,
    });
  }

  // 2. Teacher/student in-class no-show alerts & post-class absence notifications (targeted to TM + student's ops)
  if (identity.can("lesson.view")) {
    for (const lesson of state.lessons) {
      const student = indexes.studentsById.get(lesson.studentId);
      const teacher = indexes.teachersById.get(lesson.teacherId);

      for (const person of ["学员", "老师"] as const) {
        if (
          !isAbsenceNotificationTarget(
            state,
            identity,
            account,
            student,
            teacher,
            person,
          )
        ) {
          continue;
        }

        const inClassAt = lesson.attendanceMessages?.[person];
        if (inClassAt && !isAttendanceFollowUpDone(lesson, person, now)) {
          const id = `attendance:${lesson.id}:${person}`;
          const ackState = resolveNotificationAcks(state, id, myAccountId);
          items.push({
            id,
            kind: person === "老师" ? "teacher_absence" : "student_absence",
            categoryLabel: person === "老师" ? "老师未到堂" : "学员未到堂",
            title:
              person === "老师" ? "老师开课未进教室" : "学员开课未进教室",
            body: `${lesson.date} ${lesson.time} · ${person === "老师" ? teacher?.name || lesson.teacherId : student?.name || lesson.studentId}`,
            studentName: student?.name || lesson.studentId,
            teacherName: teacher?.name || lesson.teacherId,
            detailLine: `${shortMonthDay(lesson.date)} ${lesson.time} 开课未进教室`,
            timestamp: inClassAt,
            sortAt: sortTimestamp(inClassAt),
            hasTodo: true,
            todoId: `todo:attendance:${lesson.id}:${person}`,
            ...ackState,
            actions: [
              {
                label: "查看上课记录",
                path: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
                variant: "primary",
              },
            ],
          });
        }

        const postClassAt = lesson.absenceNotifications?.[person];
        if (postClassAt && lesson.status !== "已取消") {
          const id = `absence:${lesson.id}:${person}`;
          const ackState = resolveNotificationAcks(state, id, myAccountId);
          items.push({
            id,
            kind: person === "老师" ? "teacher_absence" : "student_absence",
            categoryLabel: person === "老师" ? "老师缺席" : "学员缺席",
            title:
              person === "老师"
                ? "课后考勤：老师缺席"
                : "课后考勤：学员缺席",
            body: `${lesson.date} ${lesson.time} · ${person === "老师" ? teacher?.name || lesson.teacherId : student?.name || lesson.studentId}`,
            studentName: student?.name || lesson.studentId,
            teacherName: teacher?.name || lesson.teacherId,
            detailLine: `${shortMonthDay(lesson.date)} ${lesson.time} 考勤缺席`,
            timestamp: postClassAt,
            sortAt: sortTimestamp(postClassAt),
            hasTodo: false,
            ...ackState,
            actions: [
              {
                label: "查看上课记录",
                path: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
                variant: "primary",
              },
            ],
          });
        }
      }

      if (
        lesson.networkAlertAt &&
        !networkAlertFollowUpOutcome(lesson, now).done
      ) {
        const sides = resolveNetworkAlertSides(lesson);
        const includesTeacher = sides.includes("老师");
        if (
          isAbsenceNotificationTarget(
            state,
            identity,
            account,
            student,
            teacher,
            includesTeacher ? "老师" : "学员",
          )
        ) {
          const id = `network:${lesson.id}`;
          const ackState = resolveNotificationAcks(state, id, myAccountId);
          items.push({
            id,
            kind: "in_class_network",
            categoryLabel: "课中网络异常",
            urgent: true,
            tone: "danger",
            title: `课中网络异常：${student?.name || lesson.studentId}`,
            body: `${lesson.date} ${lesson.time} · ${sides.join("、")}网络波动或断线`,
            studentName: student?.name || lesson.studentId,
            teacherName: teacher?.name || lesson.teacherId,
            detailLine: `${shortMonthDay(lesson.date)} ${lesson.time} ${sides.join("、")}网络异常`,
            timestamp: lesson.networkAlertAt,
            sortAt: sortTimestamp(lesson.networkAlertAt),
            hasTodo: true,
            todoId: `todo:network:${lesson.id}`,
            ...ackState,
            actions: [
              {
                label: "查看网络明细",
                path: `/lessons?lesson=${encodeURIComponent(lesson.id)}&detailTab=network`,
                variant: "primary",
              },
            ],
          });
        }
      }
    }
  }

  // 2.5 Pending teacher leave / lesson-cancel review alerts (targeted to TM / admin)
  for (const lv of state.leaves ?? []) {
    if (lv.status !== "待审批") continue;
    const teacher = indexes.teachersById.get(lv.teacherId);
    const targeted =
      identity.roleId === "admin" ||
      (identity.roleId === "tm" &&
        identity.can("teacher.leave") &&
        (!account || teacher?.tmAccountId === account.id));
    if (!targeted) continue;

    const isLessonsMode = (lv.mode ?? "time_range") === "lessons";
    const impactedCount = state.lessons.filter(
      (item) =>
        item.teacherId === lv.teacherId &&
        item.status === "未开始" &&
        leaveAffectsLesson(lv, item),
    ).length;
    const id = `leave-review:${lv.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const detailLine = formatLeaveReviewSummary({
      mode: lv.mode,
      start: lv.start,
      end: lv.end,
      impactedCount,
      lessonIdsLength: lv.lessonIds?.length,
    });
    const actions: AdminNotificationAction[] = [
      {
        label: "去待办审批",
        path: "/todos?kind=leave_review",
        variant: "primary",
      },
    ];
    if (identity.can("teacher.view")) {
      actions.push({
        label: "查看老师",
        path: `/teachers/${encodeURIComponent(lv.teacherId)}?tab=availability`,
        variant: "ghost",
      });
    }
    items.push({
      id,
      kind: "leave_review",
      categoryLabel: isLessonsMode ? "取消课审批" : "请假审批",
      title: isLessonsMode ? "老师提交取消课申请" : "老师提交请假申请",
      body: `${teacher?.name || lv.teacherId} · ${detailLine}\n原因：${lv.reason}`,
      teacherName: teacher?.name || lv.teacherId,
      detailLine,
      timestamp: lv.submittedAt,
      sortAt: sortTimestamp(lv.submittedAt || lv.start),
      hasTodo: true,
      todoId: `todo:leave-review:${lv.id}`,
      ...ackState,
      actions,
    });
  }

  // 2.6 Teacher leave CS-closure summary notifications (1 per leave, direct TM / admin only, no todo)
  for (const lv of state.leaves ?? []) {
    if ((lv.status !== "已登记" && lv.status !== "已通过") || !lv.csResolvedAt) {
      continue;
    }
    const teacher = indexes.teachersById.get(lv.teacherId);
    const targeted =
      identity.roleId === "admin" ||
      (identity.roleId === "tm" &&
        (!account ||
          (Boolean(teacher?.tmAccountId) && teacher?.tmAccountId === account.id)));
    if (!targeted) continue;

    const isLessonsMode = (lv.mode ?? "time_range") === "lessons";
    const teacherLabel = teacher?.name || lv.teacherId;
    const leaveWindow = formatLeaveWindowSummary(lv.start, lv.end);
    const studentCount = lv.csResolvedStudentCount ?? 0;
    const lessonCount = lv.csResolvedLessonCount ?? lv.affectedLessonIds?.length ?? 0;
    const operatorsText = (lv.csResolvedOperators ?? []).join("、");
    const id = `leave-resolved:${lv.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const actions: AdminNotificationAction[] = [
      {
        label: "查看处理记录",
        path: `/todos?status=done&kind=teacher_leave&q=${encodeURIComponent(teacherLabel)}`,
        variant: "primary",
      },
    ];
    if (identity.can("teacher.view")) {
      actions.push({
        label: "查看老师",
        path: `/teachers/${encodeURIComponent(lv.teacherId)}?tab=availability`,
        variant: "ghost",
      });
    }

    items.push({
      id,
      kind: "teacher_leave_resolved",
      categoryLabel: "请假处理完成",
      tone: "success",
      title: `${teacherLabel} ${isLessonsMode ? "取消课" : "请假"}教务已全部处理完成`,
      body: `${teacherLabel} ${leaveWindow} ${isLessonsMode ? "取消课" : "请假"}涉及的 ${studentCount} 位学员（${lessonCount} 节课）已全部由教务处理完成${operatorsText ? `（处理人：${operatorsText}）` : ""}。`,
      teacherName: teacherLabel,
      detailLine: `${leaveWindow} · 共 ${studentCount} 位学员（${lessonCount} 节课）${operatorsText ? ` · ${operatorsText}` : ""}`,
      timestamp: lv.csResolvedAt,
      sortAt: sortTimestamp(lv.csResolvedAt),
      hasTodo: false,
      ...ackState,
      actions,
    });
  }

  // 3. Teacher change tasks (targeted to student owner / ops_lead / admin)
  for (const t of state.tasks ?? []) {
    if (
      t.sourceType !== "teacher" ||
      t.status !== "待处理" ||
      Boolean(t.sourceId?.startsWith("availability:"))
    ) {
      continue;
    }
    const isOffboardNotice = Boolean(t.sourceId?.startsWith("offboard-notice:"));
    if (identity.roleId === "tm" && isOffboardNotice) continue;

    const student = indexes.studentsById.get(t.studentId);
    const resolvedTeacherId = resolveTaskTeacherId(t, indexes, state.leaves);
    const teacher = resolvedTeacherId
      ? indexes.teachersById.get(resolvedTeacherId)
      : undefined;
    let targeted = false;
    if (identity.roleId === "admin") {
      targeted = true;
    } else if (identity.roleId === "ops_lead") {
      targeted =
        !account ||
        !student ||
        studentInScope(state, student, account.scope, account);
    } else if (identity.roleId === "ops") {
      if (!account) {
        targeted = true;
      } else {
        const hasExplicitOwner = Boolean(
          t.ownerAccountId ||
            student?.ownerAccountId ||
            (t.owner?.trim() && t.owner.trim() !== "待分配") ||
            (student?.owner?.trim() && student.owner.trim() !== "待分配"),
        );
        targeted = hasExplicitOwner
          ? isStudentOwnerMatch(student, account, t.owner, t.ownerAccountId)
          : !student || studentInScope(state, student, account.scope, account);
      }
    }
    if (!targeted) continue;

    const noticeTeacherId =
      t.teacherId ||
      (isOffboardNotice ? t.sourceId?.slice("offboard-notice:".length) : "");
    const isRebooking =
      Boolean(t.rebooking) || Boolean(t.sourceId?.startsWith("offboard:"));
    const isLeave = Boolean(t.sourceId?.startsWith("leave:"));
    const kind: AdminNotificationItem["kind"] = isOffboardNotice
      ? "offboard_notice"
      : isRebooking
        ? "offboard_rebooking"
        : isLeave
          ? "teacher_leave"
          : "availability_conflict";

    const actions: AdminNotificationAction[] = [];
    if (isOffboardNotice && noticeTeacherId) {
      if (identity.can("teacher.view")) {
        actions.push({
          label: "去勾选离职通知",
          path: `/teachers/${encodeURIComponent(noticeTeacherId)}?tab=students`,
          variant: "primary",
        });
      }
    } else if (isRebooking) {
      if (identity.can("schedule.view")) {
        actions.push({
          label: "去重新排课",
          path: `/schedule?student=${encodeURIComponent(t.studentId)}`,
          variant: "primary",
        });
      }
      if (identity.can("lesson.view")) {
        actions.push({
          label: "查看受影响课程",
          path: buildAffectedLessonsPath(t.studentId, t.lessonIds),
          variant: "ghost",
        });
      }
    } else if (identity.can("lesson.view")) {
      actions.push({
        label: "查看受影响课程",
        path: buildAffectedLessonsPath(t.studentId, t.lessonIds),
        variant: "primary",
      });
    }

    const id = `task:${t.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const lessonCount = t.rebooking?.slots.length ?? t.lessonIds?.length ?? 0;
    const effectiveDate = extractOffboardEffectiveDate(t, teacher);
    const leaveWindow = isLeave
      ? extractTeacherLeaveWindow(t, state.leaves ?? [], indexes)
      : "";
    const isUrgentLeave =
      isLeave &&
      isTeacherLeaveWithin24h(t, state.leaves ?? [], indexes.lessonsById);
    const detailLine = isOffboardNotice
      ? [
          effectiveDate ? `生效时间 ${effectiveDate}` : "",
          lessonCount ? `${lessonCount} 节未结束课` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : isRebooking
        ? `需重排 ${lessonCount || 1} 节课`
        : isLeave
          ? leaveWindow
            ? `${leaveWindow} 请假 · 涉及 ${lessonCount || 1} 节已排课`
            : `涉及 ${lessonCount || 1} 节已排课`
          : `涉及 ${lessonCount || 1} 节冲突课`;

    items.push({
      id,
      kind,
      categoryLabel: isOffboardNotice
        ? "离职通知"
        : isRebooking
          ? "离职重排课"
          : isLeave
            ? isUrgentLeave
              ? "24h内临时请假"
              : "老师请假"
            : "排课冲突",
      ...(isUrgentLeave ? { urgent: true, tone: "danger" as const } : {}),
      title: t.title,
      body: `${t.owner} · ${t.note}`,
      studentName: student?.name,
      teacherName: teacher?.name,
      detailLine,
      timestamp: t.createdAt,
      sortAt: sortTimestamp(t.createdAt),
      hasTodo: true,
      todoId: `todo:task:${t.id}`,
      ...ackState,
      actions,
    });
  }

  // 3.5 Student risk tasks (targeted to student owner / ops_lead / admin)
  for (const t of state.tasks ?? []) {
    if (t.sourceType !== "risk" || t.status !== "待处理") continue;
    const isAbsence = Boolean(t.sourceId?.startsWith("student-risk:absence:"));
    const isCancel = Boolean(t.sourceId?.startsWith("student-risk:cancel:"));
    if (!isAbsence && !isCancel) continue;

    const student = indexes.studentsById.get(t.studentId);
    let targeted = false;
    if (identity.roleId === "admin") {
      targeted = true;
    } else if (identity.roleId === "ops_lead") {
      targeted =
        !account ||
        !student ||
        studentInScope(state, student, account.scope, account);
    } else if (identity.roleId === "ops") {
      if (!account) {
        targeted = true;
      } else {
        const hasExplicitOwner = Boolean(
          t.ownerAccountId ||
            student?.ownerAccountId ||
            (t.owner?.trim() && t.owner.trim() !== "待分配") ||
            (student?.owner?.trim() && student.owner.trim() !== "待分配"),
        );
        targeted = hasExplicitOwner
          ? isStudentOwnerMatch(student, account, t.owner, t.ownerAccountId)
          : !student || studentInScope(state, student, account.scope, account);
      }
    }
    if (!targeted) continue;

    const id = `task:${t.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const lessonCount = t.lessonIds?.length ?? 0;
    const actions: AdminNotificationAction[] = [];
    if (student && identity.can("student.view")) {
      actions.push({
        label: "查看学员档案",
        path: `/students/${encodeURIComponent(student.id)}?tab=courses`,
        variant: "primary",
      });
    }
    if (identity.can("lesson.view")) {
      actions.push({
        label: "查看涉及课次",
        path: buildAffectedLessonsPath(t.studentId, t.lessonIds),
        variant: "ghost",
      });
    }

    items.push({
      id,
      kind: isAbsence ? "student_frequent_absence" : "student_frequent_cancel",
      categoryLabel: isAbsence ? "缺席频繁" : "请假频繁",
      ...(isAbsence
        ? { urgent: true, tone: "danger" as const }
        : { tone: "warning" as const }),
      title: t.title,
      body: `${t.owner} · ${t.note}`,
      studentName: student?.name,
      detailLine: isAbsence
        ? `近 14 天学员缺席 ${lessonCount} 次`
        : `近 14 天学员原因取消 ${lessonCount} 次`,
      timestamp: t.createdAt,
      sortAt: sortTimestamp(t.createdAt),
      hasTodo: true,
      todoId: `todo:task:${t.id}`,
      ...ackState,
      actions,
    });
  }

  // 3.6 Lesson cancel verification tasks (targeted to student owner / ops_lead / admin)
  for (const t of state.tasks ?? []) {
    if (t.sourceType !== "lesson" || t.status !== "待处理") continue;

    const student = indexes.studentsById.get(t.studentId);
    let targeted = false;
    if (identity.roleId === "admin") {
      targeted = true;
    } else if (identity.roleId === "ops_lead") {
      targeted =
        !account ||
        !student ||
        studentInScope(state, student, account.scope, account);
    } else if (identity.roleId === "ops") {
      if (!account) {
        targeted = true;
      } else {
        const hasExplicitOwner = Boolean(
          t.ownerAccountId ||
            student?.ownerAccountId ||
            (t.owner?.trim() && t.owner.trim() !== "待分配") ||
            (student?.owner?.trim() && student.owner.trim() !== "待分配"),
        );
        targeted = hasExplicitOwner
          ? isStudentOwnerMatch(student, account, t.owner, t.ownerAccountId)
          : !student || studentInScope(state, student, account.scope, account);
      }
    }
    if (!targeted) continue;

    const lessonId = t.lessonIds?.[0] || t.sourceId;
    const lesson = lessonId ? indexes.lessonsById.get(lessonId) : undefined;
    const resolvedTeacherId = resolveTaskTeacherId(t, indexes, state.leaves);
    const teacher = resolvedTeacherId
      ? indexes.teachersById.get(resolvedTeacherId)
      : lesson
        ? indexes.teachersById.get(lesson.teacherId)
        : undefined;
    const id = `task:${t.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const actions: AdminNotificationAction[] = [
      {
        label: "去核实课时",
        path: "/todos?kind=cancel_verify",
        variant: "primary",
      },
    ];
    if (identity.can("lesson.view") && (lesson || t.lessonIds?.length)) {
      actions.push({
        label: "查看上课记录",
        path: buildAffectedLessonsPath(
          t.studentId,
          lesson ? [lesson.id] : t.lessonIds,
        ),
        variant: "ghost",
      });
    }

    items.push({
      id,
      kind: "cancel_verify",
      categoryLabel: "取消课核实",
      tone: "warning",
      title: t.title || "核实取消课程课时",
      body: `${t.owner} · ${t.note}`,
      studentName: student?.name,
      teacherName: teacher?.name,
      detailLine: lesson
        ? `${lesson.date} ${lesson.time} · 请核实是否扣课`
        : "请核实取消课程是否扣课",
      timestamp: t.createdAt,
      sortAt: sortTimestamp(t.createdAt),
      hasTodo: true,
      todoId: `todo:task:${t.id}`,
      ...ackState,
      actions,
    });
  }

  // 3.7 Refund service-stop notifications (targeted to student owner / ops_lead / admin, no todo created)
  for (const student of state.students ?? []) {
    if (student.status !== "退费") continue;

    let latestRefundEvent: DemoState["events"][number] | undefined;
    let latestRefundAt = -1;
    for (const ev of state.events ?? []) {
      if (ev.studentId !== student.id || ev.type !== "退费") continue;
      const ts = sortTimestamp(ev.recordedAt || ev.date);
      if (!latestRefundEvent || ts >= latestRefundAt) {
        latestRefundEvent = ev;
        latestRefundAt = ts;
      }
    }

    const stopResults = student.serviceStopResults?.length
      ? student.serviceStopResults
      : (latestRefundEvent?.serviceStopResults ?? []);
    if (!stopResults.length && !latestRefundEvent) continue;

    let targeted = false;
    if (identity.roleId === "admin") {
      targeted = true;
    } else if (identity.roleId === "ops_lead") {
      targeted =
        !account || studentInScope(state, student, account.scope, account);
    } else if (identity.roleId === "ops") {
      if (!account) {
        targeted = true;
      } else {
        const hasExplicitOwner = Boolean(
          student.ownerAccountId ||
            (student.owner?.trim() && student.owner.trim() !== "待分配"),
        );
        targeted = hasExplicitOwner
          ? isStudentOwnerMatch(student, account)
          : studentInScope(state, student, account.scope, account);
      }
    }
    if (!targeted) continue;

    const pendingSteps = stopResults.filter((r) => r.status === "待处理");
    const hasPendingStop = pendingSteps.length > 0;
    const eventKey = latestRefundEvent?.id || "current";
    const id = hasPendingStop
      ? `refund:${student.id}:${eventKey}:pending`
      : `refund:${student.id}:${eventKey}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const timestamp =
      latestRefundEvent?.recordedAt ||
      (latestRefundEvent?.date
        ? `${latestRefundEvent.date}T09:00:00+08:00`
        : undefined);
    const detailLine = hasPendingStop
      ? pendingSteps.map((r) => `${r.step}（${r.detail}）`).join("；")
      : stopResults.find((r) => r.step === "未来课程")?.detail ||
        latestRefundEvent?.content ||
        "已登记退费并停用未来教学服务";
    const actions: AdminNotificationAction[] = [];
    if (identity.can("student.view")) {
      actions.push({
        label: "查看学员档案",
        path: `/students/${encodeURIComponent(student.id)}`,
        variant: "primary",
      });
    }

    items.push({
      id,
      kind: "refund_stop",
      categoryLabel: "退费停用",
      ...(hasPendingStop
        ? { urgent: true, tone: "danger" as const }
        : { tone: "warning" as const }),
      title: hasPendingStop
        ? `学员退费停用待处理：${student.name}`
        : `学员退费停用：${student.name}`,
      body: latestRefundEvent?.content || detailLine,
      studentName: student.name,
      detailLine,
      timestamp,
      sortAt: sortTimestamp(timestamp || "") || (hasPendingStop ? now : 1),
      hasTodo: false,
      ...ackState,
      actions,
    });
  }

  // 4. Sync issues summary (only when user has classin.view permission)
  if (identity.can("classin.view")) {
    const syncIssueLessons = state.lessons.filter((l) =>
      lessonHasSyncIssue(l, now),
    );
    if (syncIssueLessons.length > 0) {
      const ackIds = syncIssueLessons.map((l) => `sync:${l.id}`).sort();
      const perLessonFirstAcks = ackIds.map(
        (key) => state.notificationAcks?.[key]?.[0],
      );
      const acknowledgedFirstAcks = perLessonFirstAcks.filter(
        (a): a is NotificationAck => Boolean(a),
      );
      const unackedSyncCount =
        perLessonFirstAcks.length - acknowledgedFirstAcks.length;
      const ackedByMe = unackedSyncCount === 0;
      const dedupByAccount = new Map<string, NotificationAck>();
      for (const ack of acknowledgedFirstAcks) {
        const prev = dedupByAccount.get(ack.accountId);
        if (!prev || sortTimestamp(ack.at) > sortTimestamp(prev.at)) {
          dedupByAccount.set(ack.accountId, ack);
        }
      }
      const acks = [...dedupByAccount.values()].sort(
        (a, b) => sortTimestamp(a.at) - sortTimestamp(b.at),
      );
      const myAck =
        ackedByMe &&
        acknowledgedFirstAcks.length > 0 &&
        acknowledgedFirstAcks.every((a) => a.accountId === myAccountId)
          ? [...acknowledgedFirstAcks].sort(
              (a, b) => sortTimestamp(b.at) - sortTimestamp(a.at),
            )[0]
          : undefined;
      const unackedSyncLessons = syncIssueLessons.filter(
        (l) => !state.notificationAcks?.[`sync:${l.id}`]?.[0],
      );
      const pickSource = unackedSyncLessons.length
        ? unackedSyncLessons
        : syncIssueLessons;
      const lessonClockTs = (lesson: Lesson): string =>
        lesson.date && lesson.time ? `${lesson.date}T${lesson.time}:00+08:00` : "";
      const latestLesson = [...pickSource].sort((a, b) => {
        const diff =
          sortTimestamp(lessonClockTs(b)) - sortTimestamp(lessonClockTs(a));
        return diff || b.id.localeCompare(a.id);
      })[0];
      const latestLessonTs = latestLesson ? lessonClockTs(latestLesson) : "";
      const latestAckAt = acks[acks.length - 1]?.at || "";
      const latestStudent = latestLesson
        ? indexes.studentsById.get(latestLesson.studentId)
        : undefined;
      const latestBrief = latestLesson
        ? `最新：${latestStudent?.name || latestLesson.studentId} ${latestLesson.date.slice(5)} ${latestLesson.time}`
        : "";
      const id =
        ackIds.length === 1
          ? ackIds[0]
          : `sync:${syncIssueLessons
              .map((l) => l.id)
              .sort()
              .join(",")}`;
      const detailLine =
        unackedSyncCount > 0 && unackedSyncCount < syncIssueLessons.length
          ? `有 ${syncIssueLessons.length} 节课存在同步问题（${unackedSyncCount} 节待知晓）${latestBrief ? ` · ${latestBrief}` : ""}`
          : `有 ${syncIssueLessons.length} 节课存在同步问题${latestBrief ? ` · ${latestBrief}` : ""}`;
      const sortAt =
        unackedSyncCount > 0
          ? Math.max(sortTimestamp(latestLessonTs), now)
          : Math.max(sortTimestamp(latestAckAt), sortTimestamp(latestLessonTs), 1);
      items.push({
        id,
        ackIds,
        kind: "sync_issue",
        categoryLabel: "同步异常",
        ...(unackedSyncCount > 0 ? { tone: "danger" as const } : {}),
        title: "课程同步需要处理",
        body: `有 ${syncIssueLessons.length} 节课存在同步问题，请前往同步管理查看。`,
        detailLine,
        timestamp: latestLessonTs || undefined,
        sortAt,
        hasTodo: false,
        acks,
        myAck,
        ackedByMe,
        actions: [
          {
            label: "去同步管理",
            path: ADMIN_SYNC_MANAGEMENT_PATH,
            variant: "ghost",
          },
        ],
      });
    }
  }

  // 5. Pending feedback notifications (targeted to student's ops + teacher's TM + admin)
  if (identity.can("feedback.view")) {
    for (const fb of state.feedback ?? []) {
      if (fb.status === "已完成" || fb.autoArchived) continue;
      const student = indexes.studentsById.get(fb.studentId);
      const teacher = fb.teacherId
        ? indexes.teachersById.get(fb.teacherId)
        : undefined;
      let targeted = false;
      if (identity.roleId === "admin") {
        targeted = true;
      } else if (identity.roleId === "tm") {
        targeted = !account || teacher?.tmAccountId === account.id;
      } else if (identity.roleId === "ops_lead") {
        targeted =
          !account ||
          !student ||
          studentInScope(state, student, account.scope, account);
      } else if (identity.roleId === "ops") {
        targeted = !account || isStudentOwnerMatch(student, account, fb.owner);
      }
      if (!targeted) continue;

      const isClassIn = fb.entrySource === "classin";
      const starLabel =
        fb.grade ||
        (fb.classInScore
          ? ["", "一星", "二星", "三星", "四星", "五星"][fb.classInScore]
          : "");
      const categoryLabel = isClassIn ? "ClassIn 评价" : "学员反馈";
      const notifId = `feedback:${fb.id}`;
      const ackState = resolveNotificationAcks(state, notifId, myAccountId);
      const timestamp =
        fb.createdAt ||
        fb.followUps?.[0]?.date ||
        (fb.date ? `${fb.date}T09:00:00+08:00` : undefined);
      const actions: AdminNotificationAction[] = [
        {
          label: "查看反馈处理",
          path: `/feedback/${encodeURIComponent(fb.id)}`,
          variant: "primary",
        },
      ];
      if (fb.lessonId && identity.can("lesson.view")) {
        actions.push({
          label: "查看关联课程",
          path: `/lessons?lesson=${encodeURIComponent(fb.lessonId)}`,
          variant: "ghost",
        });
      }
      const detailLine = [
        starLabel || fb.rating,
        fb.categories?.[0] || fb.category,
      ]
        .filter(Boolean)
        .join(" · ");

      items.push({
        id: notifId,
        kind: "feedback",
        categoryLabel,
        urgent: fb.rating === "差评" ? true : undefined,
        tone: fb.rating === "差评" ? "danger" : "warning",
        title: isClassIn
          ? `ClassIn ${starLabel || fb.rating}评价：${student?.name || fb.studentId}`
          : `学员反馈待处理：${student?.name || fb.studentId}`,
        body: fb.content || detailLine || "请查看并处理学员反馈",
        studentName: student?.name || fb.studentId,
        teacherName: teacher?.name || fb.teacherName || undefined,
        detailLine: detailLine || fb.date,
        timestamp,
        sortAt: sortTimestamp(
          timestamp || (fb.date ? `${fb.date}T09:00:00+08:00` : ""),
        ),
        hasTodo: true,
        todoId: `todo:feedback:${fb.id}`,
        ...ackState,
        actions,
      });
    }
  }

  // 3.8 Renewal pool entry notifications (targeted to student owner / ops_lead / admin; exclude historical init)
  for (const r of state.renewals ?? []) {
    if (r.status !== "待续费" || r.triggerSource === "init") continue;
    const student = indexes.studentsById.get(r.studentId);
    let targeted = false;
    if (identity.roleId === "admin") {
      targeted = true;
    } else if (identity.roleId === "ops_lead") {
      targeted =
        !account ||
        !student ||
        studentInScope(state, student, account.scope, account);
    } else if (identity.roleId === "ops") {
      if (!account) {
        targeted = true;
      } else {
        const hasExplicitOwner = Boolean(
          r.ownerAccountId ||
            student?.ownerAccountId ||
            (r.owner?.trim() && r.owner.trim() !== "待分配") ||
            (student?.owner?.trim() && student.owner.trim() !== "待分配"),
        );
        targeted = hasExplicitOwner
          ? isStudentOwnerMatch(student, account, r.owner, r.ownerAccountId)
          : !student || studentInScope(state, student, account.scope, account);
      }
    }
    if (!targeted) continue;

    const { primaryName, displayName } = formatRenewalStudentNames(r, indexes.studentsById);
    const currentBalance = getRenewalCurrentBalance(r, state, indexes);
    const id = `renewal:${r.id}`;
    const ackState = resolveNotificationAcks(state, id, myAccountId);
    const actions: AdminNotificationAction[] = [];
    if (identity.can("credit.add")) {
      actions.push({
        label: "去续费",
        path: `/students?mode=renewal&openRenewal=${encodeURIComponent(r.studentId)}`,
        variant: "primary",
      });
    }
    if (identity.can("student.view")) {
      actions.push({
        label: "查看待续费池",
        path: "/students?mode=renewal&poolStatus=待续费",
        variant: "ghost",
      });
    }

    items.push({
      id,
      kind: "renewal_due",
      categoryLabel: "待续费提醒",
      tone: "warning",
      title: `学员进入待续费池：${displayName}`,
      body: `${r.owner || "待分配"} · 当前剩余 ${currentBalance} 课时（入池日期 ${r.enteredDate}），请及时联系家长确认续费。`,
      studentName: primaryName,
      detailLine: `剩余 ${currentBalance} 课时 · ${r.enteredDate} 入池`,
      timestamp: r.enteredAt,
      sortAt: sortTimestamp(r.enteredAt),
      hasTodo: true,
      todoId: `todo:renewal:${r.id}`,
      ...ackState,
      actions,
    });
  }

  return items.sort((a, b) => b.sortAt - a.sortAt || a.id.localeCompare(b.id));
}
