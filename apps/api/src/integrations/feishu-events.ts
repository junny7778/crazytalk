import type { Prisma } from "@prisma/client";
import {
  isTeacherAccount,
  type Account,
  type DemoState,
  type Lesson,
  type ServiceTask,
  type Student,
  type Teacher,
} from "../../../../packages/shared/src/model";
import { operationsNow } from "../../../../packages/shared/src/clock";
import { formatEndClock } from "../../../../packages/shared/src/checkIn";
import { formatBookingLeadTime } from "../../../../packages/shared/src/bookingRules";
import {
  formatLeaveReviewSummary,
  formatLeaveWindowSummary,
  isTeacherLeaveWithin24h,
} from "../../../../packages/shared/src/adminWork";
import {
  formatRenewalStudentNames,
  getRenewalCurrentBalance,
} from "../../../../packages/shared/src/renewals";
import {
  loadFeishuConfiguration,
  resolveEventRoute,
  type FeishuEventType,
} from "./feishu-config";
import { buildFeishuInteractiveCard } from "./feishu-client";

export interface DetectedFeishuEvent {
  eventType: FeishuEventType;
  sourceKey: string;
  title: string;
  categoryLabel: string;
  severity: "danger" | "warning" | "info" | "success";
  summary: string;
  studentName?: string;
  teacherName?: string;
  ownerLabel: string;
  recipientAccountIds: string[];
  actionPath: string;
  occurredAt: string;
}

function isLessonSyncIssue(lesson: Lesson, now: number): boolean {
  if (lesson.sync === "未同步") return true;
  if (lesson.status === "已取消" || lesson.attendance !== "无数据") return false;
  const endMs =
    Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) +
    lesson.duration * 60_000;
  return Number.isFinite(endMs) && endMs <= now;
}

function shortMonthDay(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date;
}

function isAdminAccount(state: DemoState, accountId?: string): boolean {
  if (!accountId) return false;
  return state.accounts.find((a) => a.id === accountId)?.roleId === "admin";
}

function isNonAdminStaff(account: Account): boolean {
  return account.enabled && !isTeacherAccount(account) && account.roleId !== "admin";
}

function resolveStaffIdsByName(accounts: Account[], name?: string): string[] {
  const trimmed = name?.trim();
  if (!trimmed || trimmed === "待分配" || trimmed === "待分配 TM") return [];
  return accounts
    .filter((a) => isNonAdminStaff(a) && a.name === trimmed)
    .map((a) => a.id);
}

function resolveCsRecipients(
  state: DemoState,
  student: Student | undefined,
  fallbackOwnerName?: string,
  fallbackOwnerAccountId?: string,
): { accountIds: string[]; ownerLabel: string } {
  const ids = new Set<string>();
  const names: string[] = [];

  const pushAccountId = (id?: string) => {
    if (!id) return;
    const acc = state.accounts.find((a) => a.id === id && isNonAdminStaff(a));
    if (acc) {
      ids.add(acc.id);
      if (!names.includes(acc.name)) names.push(acc.name);
    }
  };

  pushAccountId(fallbackOwnerAccountId);
  pushAccountId(student?.ownerAccountId);

  if (ids.size === 0) {
    for (const candidateName of [fallbackOwnerName, student?.owner]) {
      for (const accId of resolveStaffIdsByName(state.accounts, candidateName)) {
        pushAccountId(accId);
      }
      if (ids.size > 0) break;
    }
  }

  const label =
    names.join(" / ") ||
    fallbackOwnerName?.trim() ||
    student?.owner?.trim() ||
    "教务（待分配）";

  return { accountIds: [...ids], ownerLabel: label };
}

function resolveTmRecipients(
  state: DemoState,
  teacher: Teacher | undefined,
): { accountIds: string[]; ownerLabel: string } {
  const ids = new Set<string>();
  const names: string[] = [];

  const tmAccount = teacher?.tmAccountId
    ? state.accounts.find((a) => a.id === teacher.tmAccountId)
    : undefined;
  if (tmAccount && isNonAdminStaff(tmAccount)) {
    ids.add(tmAccount.id);
    names.push(tmAccount.name);
  }

  const label = names.join(" / ") || tmAccount?.name || "TM（待分配）";
  return { accountIds: [...ids], ownerLabel: label };
}

function resolveTaskTeacher(
  task: ServiceTask,
  state: DemoState,
  teachersById: Map<string, Teacher>,
  lessonsById: Map<string, Lesson>,
): Teacher | undefined {
  if (task.teacherId) return teachersById.get(task.teacherId);
  if (task.sourceId?.startsWith("leave:")) {
    const key = task.sourceId.slice("leave:".length).split(":")[0] || "";
    const lv = (state.leaves ?? []).find((item) => item.id === key);
    if (lv) return teachersById.get(lv.teacherId);
  }
  if (task.sourceId?.startsWith("offboard-notice:")) {
    return teachersById.get(task.sourceId.slice("offboard-notice:".length));
  }
  if (task.lessonIds?.[0]) {
    const lesson = lessonsById.get(task.lessonIds[0]);
    if (lesson) return teachersById.get(lesson.teacherId);
  }
  return undefined;
}

export function detectFeishuNotificationEvents(
  before: DemoState,
  after: DemoState,
  now = operationsNow(),
): DetectedFeishuEvent[] {
  const events: DetectedFeishuEvent[] = [];
  const nowIso = new Date(now).toISOString();

  const afterStudentsById = new Map(after.students.map((s) => [s.id, s]));
  const beforeStudentsById = new Map(before.students.map((s) => [s.id, s]));
  const afterTeachersById = new Map(after.teachers.map((t) => [t.id, t]));
  const afterLessonsById = new Map(after.lessons.map((l) => [l.id, l]));
  const beforeLessonsById = new Map(before.lessons.map((l) => [l.id, l]));

  // 1. Missed teacher check-in
  const beforeMissedCheckInIds = new Set(
    (before.teacherCheckIns ?? [])
      .filter((chk) => chk.status === "missed")
      .map((chk) => chk.id),
  );
  for (const chk of after.teacherCheckIns ?? []) {
    if (chk.status !== "missed" || beforeMissedCheckInIds.has(chk.id)) continue;
    const teacher = afterTeachersById.get(chk.teacherId);
    const firstLesson = afterLessonsById.get(chk.firstLessonId);
    const student = firstLesson ? afterStudentsById.get(firstLesson.studentId) : undefined;
    const cs = resolveCsRecipients(stateOrFallback(after), student);
    const tm = resolveTmRecipients(after, teacher);
    const recipients = [
      ...new Set([
        ...chk.alertRecipientIds.filter((id) =>
          after.accounts.some((a) => a.id === id && isNonAdminStaff(a)),
        ),
        ...cs.accountIds,
        ...tm.accountIds,
      ]),
    ];
    const ownerLabel =
      [
        cs.ownerLabel !== "教务（待分配）" ? `教务 ${cs.ownerLabel}` : "",
        tm.ownerLabel !== "TM（待分配）" ? `TM ${tm.ownerLabel}` : "",
      ]
        .filter(Boolean)
        .join(" / ") || "教务与 TM";

    events.push({
      eventType: "missed_checkin",
      sourceKey: chk.id,
      title: `老师未上班打卡：${teacher?.name || chk.teacherId}`,
      categoryLabel: "未上班打卡",
      severity: "warning",
      summary: `${shortMonthDay(chk.date)} 首课 ${chk.firstLessonStart}–${chk.firstLessonEnd}（开课前 30 分钟仍未打卡）`,
      studentName: student?.name,
      teacherName: teacher?.name || chk.teacherId,
      ownerLabel,
      recipientAccountIds: recipients,
      actionPath: firstLesson
        ? `/lessons?lesson=${encodeURIComponent(firstLesson.id)}`
        : "/todos?kind=missed_checkin",
      occurredAt: chk.alertSentAt || nowIso,
    });
  }

  // 2 & 3 & 9. Lesson-derived events (teacher_absence, student_absence, sync_issue)
  for (const lesson of after.lessons) {
    const prevLesson = beforeLessonsById.get(lesson.id);
    const student = afterStudentsById.get(lesson.studentId);
    const teacher = afterTeachersById.get(lesson.teacherId);

    if (lesson.attendanceMessages?.老师 && !prevLesson?.attendanceMessages?.老师) {
      const tm = resolveTmRecipients(after, teacher);
      const cs = resolveCsRecipients(after, student);
      const recipients = [...new Set([...tm.accountIds, ...cs.accountIds])];
      const ownerLabel =
        [
          cs.ownerLabel !== "教务（待分配）" ? `教务 ${cs.ownerLabel}` : "",
          tm.ownerLabel !== "TM（待分配）" ? `TM ${tm.ownerLabel}` : "",
        ]
          .filter(Boolean)
          .join(" / ") || "教务与 TM";
      events.push({
        eventType: "teacher_absence",
        sourceKey: `${lesson.id}:老师`,
        title: `老师开课未进教室：${teacher?.name || lesson.teacherId}`,
        categoryLabel: "老师未到堂",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time}（${lesson.duration} 分钟）开课尚未进入课堂`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel,
        recipientAccountIds: recipients,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        occurredAt: lesson.attendanceMessages.老师,
      });
    }

    if (lesson.attendanceMessages?.学员 && !prevLesson?.attendanceMessages?.学员) {
      const cs = resolveCsRecipients(after, student);
      events.push({
        eventType: "student_absence",
        sourceKey: `${lesson.id}:学员`,
        title: `学员开课未进教室：${student?.name || lesson.studentId}`,
        categoryLabel: "学员未到堂",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time}（${lesson.duration} 分钟）开课尚未进入课堂`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel: cs.ownerLabel,
        recipientAccountIds: cs.accountIds,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        occurredAt: lesson.attendanceMessages.学员,
      });
    }

    if (
      lesson.absenceNotifications?.老师 &&
      !prevLesson?.absenceNotifications?.老师 &&
      lesson.status !== "已取消"
    ) {
      const tm = resolveTmRecipients(after, teacher);
      const cs = resolveCsRecipients(after, student);
      const recipients = [...new Set([...tm.accountIds, ...cs.accountIds])];
      const ownerLabel =
        [
          cs.ownerLabel !== "教务（待分配）" ? `教务 ${cs.ownerLabel}` : "",
          tm.ownerLabel !== "TM（待分配）" ? `TM ${tm.ownerLabel}` : "",
        ]
          .filter(Boolean)
          .join(" / ") || "教务与 TM";
      events.push({
        eventType: "teacher_absence",
        sourceKey: `${lesson.id}:老师:absence`,
        title: `课后考勤：老师缺席（${teacher?.name || lesson.teacherId}）`,
        categoryLabel: "老师缺席",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} 课后考勤判定老师缺席`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel,
        recipientAccountIds: recipients,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        occurredAt: lesson.absenceNotifications.老师,
      });
    }

    if (
      lesson.absenceNotifications?.学员 &&
      !prevLesson?.absenceNotifications?.学员 &&
      lesson.status !== "已取消"
    ) {
      const cs = resolveCsRecipients(after, student);
      events.push({
        eventType: "student_absence",
        sourceKey: `${lesson.id}:学员:absence`,
        title: `课后考勤：学员缺席（${student?.name || lesson.studentId}）`,
        categoryLabel: "学员缺席",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} 课后考勤判定学员缺席`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel: cs.ownerLabel,
        recipientAccountIds: cs.accountIds,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
        occurredAt: lesson.absenceNotifications.学员,
      });
    }

    const syncNow = isLessonSyncIssue(lesson, now);
    const syncBefore = prevLesson ? isLessonSyncIssue(prevLesson, now) : false;
    if (syncNow && !syncBefore) {
      const issueKind = lesson.sync === "未同步" ? "unsynced" : "missing_attendance";
      events.push({
        eventType: "sync_issue",
        sourceKey: `${lesson.id}:${issueKind}`,
        title: `课程同步异常：${student?.name || lesson.studentId}`,
        categoryLabel: "同步异常",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time} · ${lesson.syncReason.trim() || "ClassIn 同步或考勤回传异常"}`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel: "技术/系统管理员",
        recipientAccountIds: [],
        actionPath: `/settings?tab=classin&lesson=${encodeURIComponent(lesson.id)}`,
        occurredAt: nowIso,
      });
    }

    if (
      lesson.networkAlertAt &&
      !prevLesson?.networkAlertAt &&
      lesson.status !== "已取消" &&
      lesson.status !== "已完成" &&
      lesson.status !== "缺席" &&
      !lesson.networkHandled
    ) {
      const sides = lesson.networkAlertSides?.length
        ? lesson.networkAlertSides
        : ["学员"];
      const includesTeacher = sides.includes("老师");
      const cs = resolveCsRecipients(after, student);
      const tm = includesTeacher
        ? resolveTmRecipients(after, teacher)
        : { accountIds: [], ownerLabel: "" };
      const recipients = [...new Set([...cs.accountIds, ...tm.accountIds])];
      const ownerLabel = includesTeacher
        ? [
            cs.ownerLabel !== "教务（待分配）" ? `教务 ${cs.ownerLabel}` : "",
            tm.ownerLabel && tm.ownerLabel !== "TM（待分配）" ? `TM ${tm.ownerLabel}` : "",
          ]
            .filter(Boolean)
            .join(" / ") || "教务与 TM"
        : cs.ownerLabel;

      events.push({
        eventType: "in_class_network",
        sourceKey: lesson.id,
        title: `课中网络异常：${student?.name || lesson.studentId}`,
        categoryLabel: "课中网络异常",
        severity: "danger",
        summary: `${shortMonthDay(lesson.date)} ${lesson.time}（${lesson.duration} 分钟）${sides.join("、")}网络波动/断线，请尽快核实`,
        studentName: student?.name || lesson.studentId,
        teacherName: teacher?.name || lesson.teacherId,
        ownerLabel,
        recipientAccountIds: recipients,
        actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}&detailTab=network`,
        occurredAt: lesson.networkAlertAt,
      });
    }
  }

  // 4. Leave review (teacher submitted -> pending TM approval)
  const beforeLeavesById = new Map((before.leaves ?? []).map((lv) => [lv.id, lv]));
  for (const lv of after.leaves ?? []) {
    if (lv.status !== "待审批") continue;
    const prevLeave = beforeLeavesById.get(lv.id);
    if (prevLeave?.status === "待审批") continue;

    const teacher = afterTeachersById.get(lv.teacherId);
    const tm = resolveTmRecipients(after, teacher);
    const isLessonsMode = (lv.mode ?? "time_range") === "lessons";
    const impactedCount =
      lv.affectedLessonIds?.length ?? lv.lessonIds?.length ?? 0;
    const detailLine = formatLeaveReviewSummary({
      mode: lv.mode,
      start: lv.start,
      end: lv.end,
      impactedCount,
      lessonIdsLength: lv.lessonIds?.length,
    });
    const summary = `${detailLine} · 原因：${lv.reason}`;

    events.push({
      eventType: "leave_review",
      sourceKey: lv.id,
      title: `${isLessonsMode ? "老师取消课待审批" : "老师请假待审批"}：${teacher?.name || lv.teacherId}`,
      categoryLabel: isLessonsMode ? "取消课审批" : "请假审批",
      severity: "warning",
      summary,
      teacherName: teacher?.name || lv.teacherId,
      ownerLabel: tm.ownerLabel,
      recipientAccountIds: tm.accountIds,
      actionPath: "/todos?kind=leave_review",
      occurredAt: lv.submittedAt || nowIso,
    });
  }

  // 5, 6, 7, 8, 10 (9-A). Service tasks created as 待处理
  const beforeTasksById = new Map((before.tasks ?? []).map((t) => [t.id, t]));
  for (const task of after.tasks ?? []) {
    if (task.status !== "待处理") continue;
    const prevTask = beforeTasksById.get(task.id);
    if (prevTask?.status === "待处理") continue;

    if (task.sourceType === "feedback" || task.sourceType === "student") {
      continue;
    }

    const student = afterStudentsById.get(task.studentId);
    const teacher = resolveTaskTeacher(task, after, afterTeachersById, afterLessonsById);
    const cs = resolveCsRecipients(after, student, task.owner, task.ownerAccountId);

    const isOffboardNotice =
      task.sourceType === "teacher" &&
      Boolean(task.sourceId?.startsWith("offboard-notice:"));
    const isOffboardRebooking =
      task.sourceType === "teacher" &&
      (Boolean(task.rebooking) || Boolean(task.sourceId?.startsWith("offboard:")));
    const isLeave =
      task.sourceType === "teacher" && Boolean(task.sourceId?.startsWith("leave:"));
    const isCancelVerify = task.sourceType === "lesson";
    const isRiskCancel =
      task.sourceType === "risk" &&
      Boolean(task.sourceId?.startsWith("student-risk:cancel:"));
    const isRiskAbsence =
      task.sourceType === "risk" &&
      Boolean(task.sourceId?.startsWith("student-risk:absence:"));

    let eventType: FeishuEventType | null = null;
    let categoryLabel = "";
    let severity: DetectedFeishuEvent["severity"] = "info";
    let actionPath = "/todos";

    if (isOffboardNotice) {
      eventType = "offboard_notice";
      categoryLabel = "离职通知";
      severity = "warning";
      actionPath = "/todos?kind=offboard_notice";
    } else if (isOffboardRebooking) {
      eventType = "offboard_rebooking";
      categoryLabel = "离职重排课";
      severity = "info";
      actionPath = `/schedule?student=${encodeURIComponent(task.studentId)}`;
    } else if (isLeave) {
      const isUrgentLeave = isTeacherLeaveWithin24h(
        task,
        after.leaves ?? [],
        afterLessonsById,
      );
      eventType = "teacher_leave";
      categoryLabel = isUrgentLeave ? "24h内临时请假" : "老师请假";
      severity = isUrgentLeave ? "danger" : "info";
      actionPath = isUrgentLeave
        ? "/todos?kind=teacher_leave_urgent"
        : "/todos?kind=teacher_leave_advance";
    } else if (isCancelVerify) {
      eventType = "cancel_verify";
      categoryLabel = "取消课核实";
      severity = "warning";
      actionPath = "/todos?kind=cancel_verify";
    } else if (isRiskCancel) {
      eventType = "student_frequent_cancel";
      categoryLabel = "请假频繁";
      severity = "warning";
      actionPath = "/todos?kind=student_frequent_cancel";
    } else if (isRiskAbsence) {
      eventType = "student_frequent_absence";
      categoryLabel = "缺席频繁";
      severity = "danger";
      actionPath = "/todos?kind=student_frequent_absence";
    }

    if (!eventType) continue;

    events.push({
      eventType,
      sourceKey: task.id,
      title: `${categoryLabel}：${student?.name || task.studentId}`,
      categoryLabel,
      severity,
      summary: task.note.trim() || task.title,
      studentName: student?.name || task.studentId,
      teacherName: teacher?.name,
      ownerLabel: cs.ownerLabel,
      recipientAccountIds: cs.accountIds,
      actionPath,
      occurredAt: task.createdAt || nowIso,
    });
  }

  // 11 (9-B). Student refund / service-stop tracking
  for (const student of after.students) {
    const prevStudent = beforeStudentsById.get(student.id);
    if (student.status !== "退费") continue;

    const latestRefundEvent = after.events.find(
      (ev) => ev.studentId === student.id && ev.type === "退费",
    );
    const futureStep = student.serviceStopResults.find(
      (item) => item.step === "未来课程",
    );
    const prevFutureStep = prevStudent?.serviceStopResults.find(
      (item) => item.step === "未来课程",
    );
    const cs = resolveCsRecipients(after, student);

    if (prevStudent?.status !== "退费") {
      const hasPendingIssue = futureStep?.status === "待处理";
      const stopSummary = student.serviceStopResults
        .map((s) => `${s.step}（${s.status}）`)
        .join("、");
      events.push({
        eventType: "refund_stop",
        sourceKey: `refund:${student.id}:${latestRefundEvent?.id ?? after.revision}`,
        title: `退费停用跟进：${student.name}`,
        categoryLabel: "退费停用",
        severity: hasPendingIssue ? "danger" : "warning",
        summary: stopSummary
          ? `已办理退费停课 · ${stopSummary}`
          : "学员已办理退费，请跟进外部平台候课名单与服务权限停用范围。",
        studentName: student.name,
        ownerLabel: cs.ownerLabel,
        recipientAccountIds: cs.accountIds,
        actionPath: `/students/${encodeURIComponent(student.id)}`,
        occurredAt: latestRefundEvent?.recordedAt || nowIso,
      });
    } else if (futureStep?.status === "待处理" && prevFutureStep?.status !== "待处理") {
      events.push({
        eventType: "refund_stop",
        sourceKey: `refund-sync-fail:${student.id}:${latestRefundEvent?.id ?? "latest"}`,
        title: `退费未来课程取消异常：${student.name}`,
        categoryLabel: "退费停用",
        severity: "danger",
        summary: futureStep.detail || "部分未来课程在 ClassIn 取消未完成，请尽快核实。",
        studentName: student.name,
        ownerLabel: cs.ownerLabel,
        recipientAccountIds: cs.accountIds,
        actionPath: `/students/${encodeURIComponent(student.id)}`,
        occurredAt: nowIso,
      });
    }
  }

  // 12. Renewal pool entry notifications (personal DM to responsible ops; skip historical init)
  const beforeRenewalIds = new Set((before.renewals ?? []).map((r) => r.id));
  for (const r of after.renewals ?? []) {
    if (r.status !== "待续费" || r.triggerSource === "init") continue;
    if (beforeRenewalIds.has(r.id)) continue;
    const student = afterStudentsById.get(r.studentId);
    const cs = resolveCsRecipients(after, student, r.owner, r.ownerAccountId);
    const { displayName } = formatRenewalStudentNames(r, afterStudentsById);
    const currentBalance = getRenewalCurrentBalance(r, after);
    events.push({
      eventType: "renewal_due",
      sourceKey: r.id,
      title: `待续费提醒：${displayName}`,
      categoryLabel: "待续费池",
      severity: "warning",
      summary: `当前剩余 ${currentBalance} 课时（${r.enteredDate} 自动入池），请及时联系学员确认续费。`,
      studentName: displayName,
      ownerLabel: cs.ownerLabel,
      recipientAccountIds: cs.accountIds,
      actionPath: `/students?mode=renewal&openRenewal=${encodeURIComponent(r.studentId)}`,
      occurredAt: r.enteredAt || nowIso,
    });
  }

  // 13. Teacher leave CS-closure summary (1 personal DM to direct TM when all affected student tasks close)
  for (const lv of after.leaves ?? []) {
    if ((lv.status !== "已登记" && lv.status !== "已通过") || !lv.csResolvedAt) {
      continue;
    }
    if (beforeLeavesById.get(lv.id)?.csResolvedAt) continue;

    const teacher = afterTeachersById.get(lv.teacherId);
    const tm = resolveTmRecipients(after, teacher);
    const isLessonsMode = (lv.mode ?? "time_range") === "lessons";
    const teacherLabel = teacher?.name || lv.teacherId;
    const leaveWindow = formatLeaveWindowSummary(lv.start, lv.end);
    const studentCount = lv.csResolvedStudentCount ?? 0;
    const lessonCount = lv.csResolvedLessonCount ?? lv.affectedLessonIds?.length ?? 0;
    const operatorsText = (lv.csResolvedOperators ?? []).join("、");

    events.push({
      eventType: "teacher_leave_resolved",
      sourceKey: lv.id,
      title: `${isLessonsMode ? "取消课" : "请假"}教务已全部处理：${teacherLabel}`,
      categoryLabel: "请假处理完成",
      severity: "success",
      summary: `${leaveWindow} ${isLessonsMode ? "取消课" : "请假"}涉及的 ${studentCount} 位学员（${lessonCount} 节课）已全部由教务处理完成${operatorsText ? `（处理人：${operatorsText}）` : ""}。`,
      teacherName: teacherLabel,
      ownerLabel: tm.ownerLabel,
      recipientAccountIds: tm.accountIds,
      actionPath: `/todos?status=done&kind=teacher_leave&q=${encodeURIComponent(teacherLabel)}`,
      occurredAt: lv.csResolvedAt || nowIso,
    });
  }

  // 14. Near-term / admin-override booking notification to responsible TM
  for (const lesson of after.lessons) {
    if (lesson.status === "已取消") continue;
    if (beforeLessonsById.has(lesson.id)) continue;
    const meta = lesson.bookingRuleMeta;
    if (
      !meta ||
      (!meta.nearTerm &&
        !meta.overrideWithin30m &&
        !meta.overridePreFirstLesson &&
        !meta.overrideNoLessonAfterCutoff)
    ) {
      continue;
    }

    const teacher = afterTeachersById.get(lesson.teacherId);
    const student = afterStudentsById.get(lesson.studentId);
    const tm = resolveTmRecipients(after, teacher);
    const teacherLabel = teacher?.name || lesson.teacherId;
    const studentLabel = student?.name || lesson.studentId;
    const endTime = formatEndClock(lesson.time, lesson.duration);
    const leadText =
      meta.leadMinutes !== undefined
        ? formatBookingLeadTime(meta.leadMinutes)
        : "2 小时内";

    const extraRuleClause = meta.overridePreFirstLesson && meta.firstLessonTime
      ? `，且早于当日首节已约课 ${meta.firstLessonTime}`
      : meta.overrideNoLessonAfterCutoff
        ? "，且该老师当日原无已约课"
        : "";

    let severity: DetectedFeishuEvent["severity"] = "warning";
    let categoryLabel = "临近约课提醒";
    let title = `临近约课提醒：${teacherLabel}（${shortMonthDay(lesson.date)} ${lesson.time}）`;
    let summary = `${lesson.date} ${lesson.time}–${endTime}（距开课约 ${leadText}，由 ${meta.operator} 约课${extraRuleClause}），开课时间临近，请及时确认并通知老师。`;

    if (meta.overrideWithin30m) {
      severity = "danger";
      categoryLabel = "临近加课（特批）";
      title = `紧急约课提醒：${teacherLabel}（${shortMonthDay(lesson.date)} ${lesson.time}）`;
      summary = `${lesson.date} ${lesson.time}–${endTime}（距开课约 ${leadText}，管理员 ${meta.operator} 特批约课${extraRuleClause}），请立即通知老师准备上课。`;
    } else if (meta.overridePreFirstLesson && !meta.nearTerm) {
      severity = "warning";
      categoryLabel = "特批约课提醒";
      title = `首节前特批约课提醒：${teacherLabel}（${shortMonthDay(lesson.date)} ${lesson.time}）`;
      summary = `${lesson.date} ${lesson.time}–${endTime} 早于原当日首节已约课（${meta.firstLessonTime || "已约首课"}），已由管理员 ${meta.operator} 特批约课，请及时通知老师调整上线与打卡时间。`;
    } else if (meta.overrideNoLessonAfterCutoff && !meta.nearTerm) {
      severity = "warning";
      categoryLabel = "特批约课提醒";
      title = `无课日特批约课提醒：${teacherLabel}（${shortMonthDay(lesson.date)} ${lesson.time}）`;
      summary = `${lesson.date} ${lesson.time}–${endTime} 原为该老师当日无课时段（前一日 18:00 后全天禁约），已由管理员 ${meta.operator} 特批约课，请及时通知老师准备上课与上班打卡。`;
    }

    events.push({
      eventType: "near_term_booking",
      sourceKey: lesson.id,
      title,
      categoryLabel,
      severity,
      summary,
      studentName: studentLabel,
      teacherName: teacherLabel,
      ownerLabel: tm.ownerLabel,
      recipientAccountIds: tm.accountIds,
      actionPath: `/lessons?lesson=${encodeURIComponent(lesson.id)}`,
      occurredAt: meta.at || nowIso,
    });
  }

  return events;
}

function stateOrFallback(state: DemoState): DemoState {
  return state;
}

type PrismaDeliveryClient = Pick<
  Prisma.TransactionClient,
  "feishuBinding" | "feishuDelivery"
>;

export async function enqueueFeishuNotificationsForTransition(
  tx: PrismaDeliveryClient,
  before: DemoState,
  after: DemoState,
  now = operationsNow(),
): Promise<number> {
  const detected = detectFeishuNotificationEvents(before, after, now);
  if (!detected.length) return 0;

  const config = await loadFeishuConfiguration();
  if (!config || !config.enabled) return 0;

  const allAccountIds = [
    ...new Set(detected.flatMap((event) => event.recipientAccountIds)),
  ];
  const bindings = allAccountIds.length
    ? await tx.feishuBinding.findMany({
        where: { accountId: { in: allAccountIds } },
      })
    : [];
  const bindingByAccountId = new Map(bindings.map((b) => [b.accountId, b]));

  const rows: Prisma.FeishuDeliveryCreateManyInput[] = [];
  const seenDedupeKeys = new Set<string>();

  for (const event of detected) {
    const route = resolveEventRoute(config, event.eventType);
    if (!route.enabled) continue;

    const actionUrl = `${config.adminBaseUrl}${event.actionPath.startsWith("/") ? event.actionPath : `/${event.actionPath}`}`;
    const cardPayload = buildFeishuInteractiveCard({
      title: event.title,
      categoryLabel: event.categoryLabel,
      severity: event.severity,
      summary: event.summary,
      studentName: event.studentName,
      teacherName: event.teacherName,
      ownerLabel: event.ownerLabel,
      actionUrl,
      occurredAt: event.occurredAt,
    }) as Prisma.InputJsonValue;

    if (route.personal) {
      const seenOpenIds = new Set<string>();
      for (const accountId of event.recipientAccountIds) {
        if (isAdminAccount(after, accountId)) continue;
        const binding = bindingByAccountId.get(accountId);
        if (!binding || seenOpenIds.has(binding.openId)) continue;
        seenOpenIds.add(binding.openId);

        const dedupeKey = `${event.eventType}:${event.sourceKey}:open_id:${binding.openId}`;
        if (seenDedupeKeys.has(dedupeKey)) continue;
        seenDedupeKeys.add(dedupeKey);

        rows.push({
          dedupeKey,
          eventType: event.eventType,
          sourceKey: event.sourceKey,
          targetType: "open_id",
          targetId: binding.openId,
          recipientName: binding.feishuName,
          accountId: binding.accountId,
          title: event.title,
          payload: cardPayload,
        });
      }
    }

    for (const chatId of route.chatIds) {
      const dedupeKey = `${event.eventType}:${event.sourceKey}:chat_id:${chatId}`;
      if (seenDedupeKeys.has(dedupeKey)) continue;
      seenDedupeKeys.add(dedupeKey);

      rows.push({
        dedupeKey,
        eventType: event.eventType,
        sourceKey: event.sourceKey,
        targetType: "chat_id",
        targetId: chatId,
        recipientName: "群通知",
        title: event.title,
        payload: cardPayload,
      });
    }
  }

  if (!rows.length) return 0;
  const created = await tx.feishuDelivery.createMany({
    data: rows,
    skipDuplicates: true,
  });
  return created.count;
}
