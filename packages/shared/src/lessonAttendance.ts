import { operationsNow } from "./clock";
import {
  canSubmitLessonReport,
  isClassInCreateFailed,
  isClassInStartTimePastError,
  type DemoState,
  type Lesson,
  type Report,
  type ServiceTask,
} from "./model";
import {
  deriveAttendanceOutcomeCode,
  isCompletedOutcomeCode,
  isPreCancelOutcomeCode,
  resolveLessonOutcome,
} from "./lessonOutcome";
export const cancellationAttendanceConflict = "课程已取消，但最终考勤显示师生均已到堂，请核实本节实际上课结果";

/**
 * 代码开关：新排课程是否强制要求老师上传课后教材进度图后才允许自动完课及计薪。
 * 当前老师端尚未正式上线，默认关闭（false），仅依据 ClassIn 回传考勤自动结课与计薪；
 * 后续老师端上线启用强制传图时，改为 true 即可对此后新排课程生效，不影响历史已完结课程。
 */
export const DEFAULT_REQUIRE_POST_CLASS_PHOTO = false;

export function lessonPayPeriod(date: string): string {
  return `${date.slice(0, 7)}-${Number(date.slice(8, 10)) <= 15 ? 1 : 2}`;
}

export function hasPostClassPhoto(reports: Report[] | undefined, lessonId: string): boolean {
  return Boolean(reports?.some((report) => report.lessonId === lessonId && Boolean(report.screenshot)));
}

export function requiresPostClassPhoto(
  lesson: Lesson,
  studentCancelMinutes = 30,
): boolean {
  if (!lesson.requiresScreenshot) return false;
  if (lesson.status === "已取消" || lesson.status === "未开始" || lesson.status === "缺席") {
    return false;
  }
  if (lesson.incident?.networkOutcome === "取消") return false;
  if (lesson.outcome) {
    if (
      isPreCancelOutcomeCode(lesson.outcome.code) ||
      !isCompletedOutcomeCode(lesson.outcome.code)
    ) {
      return false;
    }
  } else if (lesson.classInAttendanceReceived && !lesson.classInAttendanceIssue) {
    if (!isCompletedOutcomeCode(deriveAttendanceOutcomeCode(lesson))) {
      return false;
    }
  }
  if (
    lesson.attendance === "老师缺席" ||
    lesson.attendance === "学员缺席" ||
    lesson.teacherAttendance?.includes("缺席") ||
    lesson.studentAttendance?.includes("缺席") ||
    isTeacherStudentAbsent(lesson, studentCancelMinutes)
  ) {
    return false;
  }
  return true;
}

export function canEditReportInPayPeriod(state: DemoState, lesson: Lesson): boolean {
  if (!canSubmitLessonReport(lesson)) return false;
  const period = lessonPayPeriod(lesson.date);
  const payrollRecord = state.halfMonthPayroll?.find(
    (item) => item.teacherId === lesson.teacherId && item.period === period,
  );
  if (!payrollRecord) return true;
  return payrollRecord.status !== "已确认" && payrollRecord.status !== "已发放";
}
export function bothAttendedInClassIn(lesson: Lesson): boolean {
  return !!(lesson.classInAttendanceReceived && !lesson.classInAttendanceIssue &&
    lesson.teacherIn && lesson.teacherOut && lesson.studentIn && lesson.studentOut &&
    [lesson.teacherAttendance, lesson.studentAttendance].every(tags =>
      tags?.length && tags.every(tag => tag === "正常" || tag === "迟到" || tag === "早退")));
}
export function cancellationParty(conclusion: string) {
  if (["学员取消", "学员提前3小时取消", "学员3小时内取消"].includes(conclusion)) return "学员";
  if (["老师取消", "老师24小时内取消", "老师1–5天取消", "老师超过5天请假"].includes(conclusion)) return "老师";
}
function needsLessonDecisionRepair(lesson: Lesson) {
  const reason = lesson.incident?.reason ?? "";
  if (lesson.status === "已取消") {
    if (lesson.classInAttendanceIssue) return true;
    if (lesson.outcome) return false;
    const cancellation = lesson.cancellation;
    if (!cancellation)
      return !!cancellationParty(reason) || [reason, lesson.note].some(text => /^(?:学员|老师)(?:请假|取消|原因)/.test(text));
    const partyCancellation = /学员|老师/.test(cancellation.kind) ||
      ["老师", "学员"].includes(cancellation.responsibility);
    return partyCancellation && (!cancellation.responsibility || !Number.isFinite(Date.parse(cancellation.at)));
  }
  if (lesson.outcome) return Boolean(lesson.classInAttendanceIssue);
  return lesson.status === "已完成" && Boolean(cancellationParty(reason));
}
export function halfMonthLastDay(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return day <= 15 ? 15 : new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function lessonAttendanceBlocker(
  l: Lesson,
  now: number,
  reports?: Report[],
  studentCancelMinutes = 30,
):
  { category: "等待" | "待核"; title: string; detail: string; dataStatus?: "等待回传" | "数据缺失" | "未建课堂"; nextChangeAt?: number } | undefined {
  const start = Date.parse(l.date + "T" + l.time + ":00+08:00");
  const end = start + l.duration * 60000;
  if (l.status !== "已取消" && now < end) {
    const upcoming = now < start;
    return {
      category: "等待", title: upcoming ? "课程尚未开始" : "正在上课",
      detail: "课程结束并收到最终考勤后自动计薪",
      nextChangeAt: upcoming ? start : end,
    };
  }
  if (needsLessonDecisionRepair(l)) {
    return { category: "待核", title: "原课程结果待补核",
      detail: l.classInAttendanceIssue || "请从上课记录补齐实际取消时间、责任方或最终上课结果" };
  }
  if (l.status === "已取消") return;
  if (l.status === "已完成" && (l.outcome || l.incident)) return;
  if (isClassInCreateFailed(l)) {
    return {
      category: "待核",
      title: "ClassIn 建课失败",
      dataStatus: "未建课堂",
      detail: isClassInStartTimePastError(l.syncReason)
        ? "ClassIn 建课失败（开课时间已过），未生成外部课堂，不会收到考勤回传；请取消该课节后重新排课"
        : "ClassIn 建课失败，未生成外部课堂，不会收到考勤回传；请前往同步管理核查或取消重排",
    };
  }
  if (l.classInAttendanceIssue) {
    return { category: "待核", title: "课程考勤待核", dataStatus: /缺少|数据缺失/.test(l.classInAttendanceIssue) ? "数据缺失" : undefined, detail: l.classInAttendanceIssue };
  }
  if (l.attendance === "账号待关联") {
    return { category: "待核", title: "上课账号待关联", detail: "请关联本节学员的 ClassIn 账号并核实最终考勤" };
  }
  if (l.classInAttendanceReceived) {
    if (!hasFinalPayrollAttendance(l)) {
      return { category: "待核", title: "课程考勤待核", dataStatus: "数据缺失", detail: "数据缺失：请核实最终摘要中的双方考勤及老师异常分钟数" };
    }
    if (
      reports &&
      !l.incident &&
      requiresPostClassPhoto(l, studentCancelMinutes) &&
      !hasPostClassPhoto(reports, l.id)
    ) {
      return {
        category: "待核",
        title: "待老师下课打卡传图",
        dataStatus: "数据缺失",
        detail: "该节已正常授课但老师尚未上传教材进度图片，需老师补传后方可自动完课计薪",
      };
    }
    return;
  }
  if (l.status === "未开始" || l.status === "待确认") {
    const lastDay = halfMonthLastDay(l.date);
    const last = l.date.slice(0, 8) + lastDay;
    const deadline = Date.parse(last + "T00:00:00+08:00") + (l.date === last ? 86400000 : 0);
    return now < deadline
      ? { category: "等待", title: "等待最终考勤", dataStatus: "等待回传", detail: "等待回传：收到 ClassIn 课后考勤摘要后自动计薪", nextChangeAt: deadline }
      : { category: "待核", title: "课程结果待核", dataStatus: "数据缺失", detail: "数据缺失：结算时仍未收到 ClassIn 最终考勤，请核定课程结果" };
  }
  const teacher = personAttendance(l, "老师");
  if (!teacher.includes("缺席") && (teacher.includes("待核实") || personAttendance(l, "学员").includes("待核实"))) {
    return { category: "待核", title: "课程结果待核", dataStatus: "数据缺失", detail: "请在上课记录补齐双方考勤并核实课程结果" };
  }
}

export function needsLessonOutcomeReview(lesson: Lesson, now = operationsNow()) {
  return lessonAttendanceBlocker(lesson, now)?.category === "待核";
}

export const attendanceOptions = [
  "正常",
  "老师迟到",
  "老师早退",
  "老师缺席",
  "学员迟到",
  "学员早退",
  "学员缺席",
  "待核实",
];
export function attendanceIssue(lesson: Lesson): string | undefined {
  if (lesson.classInAttendanceIssue) return lesson.classInAttendanceIssue;
  if (lesson.status === "已取消") return;
  if (lesson.attendance === "无数据") return "未收到考勤数据";
  if (lesson.attendance === "账号待关联") return "上课账号尚未关联学员";
}
export function personAttendance(
  lesson: Lesson,
  person: "老师" | "学员",
): string[] {
  if (lesson.status === "未开始" || lesson.status === "已取消") return [];
  if (attendanceIssue(lesson)) return ["待核实"];
  const tags =
    person === "老师" ? lesson.teacherAttendance : lesson.studentAttendance;
  if (tags) return tags;
  if (lesson.attendance.startsWith(person)) return [lesson.attendance.slice(2)];
  if (person === "学员" && lesson.status === "缺席") return ["缺席"];
  const hasTimes =
    person === "老师"
      ? lesson.teacherIn && lesson.teacherOut
      : lesson.studentIn && lesson.studentOut;
  return hasTimes ? ["正常"] : ["待核实"];
}
export function attendanceLabels(lesson: Lesson): string[] {
  const teacher = personAttendance(lesson, "老师");
  const student = personAttendance(lesson, "学员");
  if (!teacher.length && !student.length) return [];
  const labels = [
    ...teacher
      .filter((tag) => tag !== "正常")
      .map((tag) => (tag === "待核实" ? tag : `老师${tag}`)),
    ...student
      .filter((tag) => tag !== "正常")
      .map((tag) => (tag === "待核实" ? tag : `学员${tag}`)),
  ];
  return labels.length ? [...new Set(labels)] : ["正常"];
}

export function isAwaitingAttendanceReceipt(lesson: Lesson): boolean {
  return (
    lesson.status === "待确认" &&
    lesson.attendance === "正常" &&
    !isClassInCreateFailed(lesson) &&
    !lesson.classInAttendanceReceived &&
    !lesson.teacherIn &&
    !lesson.studentIn
  );
}

export function pendingConfirmationReasons(
  lesson: Lesson,
  reports?: Report[],
  studentCancelMinutes = 30,
): string[] {
  if (lesson.status !== "待确认") return [];
  const reasons: string[] = [];
  const labels = attendanceLabels(lesson);
  const abnormalTags = labels.filter(
    (tag) =>
      tag !== "正常" &&
      tag !== "无数据" &&
      tag !== "账号待关联" &&
      tag !== "待核实",
  );
  if (abnormalTags.length > 0) {
    reasons.push(
      `考勤存在异常（${abnormalTags.join("、")}），需人工核实并确认课时`,
    );
  }
  if (lesson.attendance === "无数据") {
    reasons.push("未收到 ClassIn 考勤数据，请核实本节上课情况");
  } else if (isClassInCreateFailed(lesson)) {
    reasons.push(
      isClassInStartTimePastError(lesson.syncReason)
        ? "ClassIn 建课失败（开课时间已过），未生成外部课堂，不会收到考勤回传；请取消该课节后重新排课"
        : "ClassIn 建课失败，未生成外部课堂，不会收到考勤回传；请前往同步管理核查或取消重排",
    );
  } else if (!lesson.classInAttendanceReceived && abnormalTags.length === 0) {
    reasons.push("尚未收到 ClassIn 课后考勤回传，收到正常考勤后将自动完课");
  } else if (
    lesson.classInAttendanceReceived &&
    abnormalTags.length === 0 &&
    labels.includes("待核实")
  ) {
    reasons.push("考勤数据不完整，需人工核实并确认课时");
  }
  if (lesson.classInAttendanceIssue) {
    reasons.push(`考勤数据待核：${lesson.classInAttendanceIssue}`);
  }
  if (
    requiresPostClassPhoto(lesson, studentCancelMinutes) &&
    !hasPostClassPhoto(reports, lesson.id)
  ) {
    reasons.push("老师尚未上传课后教材进度截图，上传后将自动完课并计入薪资");
  }
  if (lesson.autoSettlementPaused && !lesson.incident && reasons.length === 0) {
    reasons.push("此前已撤销本节课时确认，请重新核定课时结果");
  }
  return reasons;
}

export function hasFinalPayrollAttendance(lesson: Lesson) {
  if (!lesson.classInAttendanceReceived || lesson.classInAttendanceIssue ||
      lesson.attendance === "无数据" || lesson.attendance === "账号待关联") return false;
  const { teacherAttendance, studentAttendance } = lesson;
  if (!teacherAttendance || !studentAttendance ||
      teacherAttendance.includes("待核实") || studentAttendance.includes("待核实")) return false;
  if (lesson.attendance !== "正常") {
    const tags = lesson.attendance.startsWith("老师") ? teacherAttendance : studentAttendance;
    if (!tags.some(tag => lesson.attendance.endsWith(tag))) return false;
  }
  return !teacherAttendance.some(tag => tag === "迟到" || tag === "早退") ||
    lesson.classInTeacherExceptionMinutes !== undefined;
}

export function studentCancellationLeadMinutes(lesson: Lesson): number | null {
  if (lesson.status !== "已取消" || !lesson.cancellation) return null;
  const { kind, responsibility, at } = lesson.cancellation;
  if (/教材|网络/.test(kind)) return null;
  const isStudentLeave =
    kind === "学员请假" ||
    kind === "学员取消" ||
    (responsibility === "学员" && !["换老师", "换时间", "停课", "退费", "结课"].includes(kind));
  if (!isStudentLeave) return null;
  const leadMinutes =
    (Date.parse(lesson.date + "T" + lesson.time + ":00+08:00") - Date.parse(at)) / 60000;
  return Number.isFinite(leadMinutes) ? leadMinutes : null;
}

export function adminCancellationAbsenceTag(
  lesson: Lesson,
): "学员缺席" | "已豁免" | undefined {
  const lead = studentCancellationLeadMinutes(lesson);
  if (lead === null || lead >= 180) return undefined;
  return lesson.cancellation?.waived ? "已豁免" : "学员缺席";
}

export function isTeacherStudentAbsent(
  lesson: Lesson,
  _studentCancelMinutes = 0,
): boolean {
  if (lesson.status === "已取消") {
    return false;
  }
  if (lesson.outcome) {
    return lesson.outcome.code === "in_student_absent";
  }
  if (
    lesson.attendance === "老师缺席" ||
    personAttendance(lesson, "老师").includes("缺席")
  ) {
    return false;
  }
  return (
    lesson.attendance === "学员缺席" ||
    personAttendance(lesson, "学员").includes("缺席")
  );
}

export function isTeacherAbsent(lesson: Lesson): boolean {
  if (lesson.status === "已取消" || lesson.status === "未开始") return false;
  if (lesson.outcome) {
    return (
      lesson.outcome.code === "in_teacher_absent" ||
      lesson.outcome.code === "in_both_absent"
    );
  }
  return (
    lesson.attendance === "老师缺席" ||
    personAttendance(lesson, "老师").includes("缺席")
  );
}

export function formatCancellationLead(leadMinutes: number): string {
  if (leadMinutes <= 0) return "开课后取消";
  const rounded = Math.max(1, Math.round(leadMinutes));
  if (rounded < 60) return `课前 ${rounded} 分钟取消`;
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  return minutes
    ? `课前 ${hours} 小时 ${minutes} 分钟取消`
    : `课前 ${hours} 小时取消`;
}

export function isPendingExternalCancelVerification(
  lesson: Pick<Lesson, "id" | "status" | "cancellation" | "outcome" | "note">,
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
): boolean {
  if (lesson.status !== "已取消" || Boolean(lesson.cancellation) || Boolean(lesson.outcome)) return false;
  if (lesson.note.includes("ClassIn 外部取消")) return true;
  return Boolean(
    tasks?.some(
      (task) =>
        task.sourceType === "lesson" &&
        task.status === "待处理" &&
        (task.sourceId === lesson.id || task.lessonIds?.includes(lesson.id)),
    ),
  );
}

export function studentAbsenceWaivedTag(lesson: Lesson): "已豁免" | undefined {
  const resolved = resolveLessonOutcome(lesson);
  if (
    (resolved.code === "pre_student_cancel_lt_3h" ||
      resolved.code === "in_student_absent" ||
      resolved.code === "in_both_absent") &&
    resolved.waived
  ) {
    return "已豁免";
  }
  return undefined;
}
