import type { TeacherMessage, TeacherMessageTopic } from "./model";

export type TeacherMessageLanguage = "zh" | "en";

export const TEACHER_MESSAGE_TOPICS: readonly TeacherMessageTopic[] = [
  "schedule",
  "attendance",
  "leave",
  "feedback",
  "payroll_training",
  "other",
];

type BilingualPair = readonly [zh: string, en: string];

const SYSTEM_TITLE_PAIRS: readonly BilingualPair[] = [
  ["上班打卡提醒", "Clock-in Reminder"],
  ["新课程安排", "New Lesson Scheduled"],
  ["课程时间调整", "Lesson Rescheduled"],
  ["课程已取消", "Lesson Cancelled"],
  ["批量取消课程通知", "Batch Lessons Cancelled"],
  ["排课关系变更", "Student Reassigned"],
  ["教学反馈已处理", "Feedback Completed"],
  ["教学反馈判定通知", "Feedback Verdict"],
  ["取消课记录已更新", "Lesson Cancellation Recorded"],
  ["请假记录已更新", "Leave Recorded"],
  ["取消课审批通过", "Cancellation Approved"],
  ["请假审批通过", "Leave Approved"],
  ["取消课审批未通过", "Cancellation Rejected"],
  ["请假审批未通过", "Leave Rejected"],
  ["请假已取消", "Leave Cancelled"],
  ["请假已提前结束", "Leave Shortened"],
  ["课后传图提醒", "Post-Class Photo Reminder"],
  ["离职申请已提交", "Offboarding Requested"],
  ["离职生效时间已变更", "Offboarding Date Updated"],
  ["离职申请已撤销", "Offboarding Cancelled"],
  ["离职申请已确认生效", "Offboarding Scheduled"],
  ["离职已生效通知", "Offboarding Effective"],
  ["今日课程提醒", "Upcoming Lessons"],
  ["半月薪资确认通知", "Bi-monthly Payroll Notice"],
  ["学员反馈与教学鼓励", "Student Feedback & Praise"],
  ["家长反馈与教学鼓励", "Student Feedback & Praise"],
  ["Training Kit 必修课程更新", "Required Training Kit Update"],
];

const TITLE_ZH_TO_EN = new Map<string, string>();
const TITLE_LEGACY_TO_PAIR = new Map<string, BilingualPair>();
for (const pair of SYSTEM_TITLE_PAIRS) {
  const [zh, en] = pair;
  TITLE_ZH_TO_EN.set(zh, en);
  TITLE_LEGACY_TO_PAIR.set(`${zh} / ${en}`, pair);
  TITLE_LEGACY_TO_PAIR.set(`${zh} · ${en}`, pair);
}

const KNOWN_REASON_EN: Record<string, string> = {
  老师离职: "Teacher offboarding",
  "老师离职，不扣学员课时": "Teacher offboarding",
  学员换号: "Student account change",
  学员更换账号: "Student account change",
  停课: "Course paused",
  结课: "Course completed",
  退费: "Student refund",
  老师请假: "Teacher leave",
  "老师请假/取消": "Teacher leave / cancellation",
  老师取消课: "Teacher cancellation",
  老师课表调整: "Teacher schedule update",
  学员请假: "Student leave",
  学员临时取消: "Student cancellation",
  换时间: "Schedule change",
  换老师: "Teacher change",
  同步失败清理: "Sync failure cleanup",
  "ClassIn 建课失败，取消并清理无效课节":
    "ClassIn classroom creation failed; lesson cleaned up",
  误操作: "Operational error",
  系统取消: "System cancellation",
  无原因: "No reason provided",
  未填写: "Not specified",
};

const KNOWN_VERDICT_EN: Record<string, string> = {
  老师责任: "Teacher fault",
  老师有责: "Teacher responsible",
  非老师责任: "Not teacher fault",
  老师无责: "No teacher fault",
  双方责任: "Shared responsibility",
  双方有责: "Shared responsibility",
  平台责任: "Platform responsibility",
  学员责任: "Student fault",
  无责: "No fault",
  暂不追责: "No penalty",
  核实确认: "Verified",
  无需处理: "No action needed",
  待核实: "Pending review",
};

export function translateSystemReasonToEn(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return "";
  return KNOWN_REASON_EN[trimmed] ?? trimmed;
}

export function translateFeedbackVerdictToEn(verdict: string): string {
  const trimmed = verdict.trim();
  if (!trimmed) return "";
  return KNOWN_VERDICT_EN[trimmed] ?? trimmed;
}

function pluralLessons(count: number): string {
  return count === 1 ? "lesson" : "lessons";
}

function pluralStudents(count: number): string {
  return count === 1 ? "student" : "students";
}

function translateLegacySystemTitle(
  title: string,
  language: TeacherMessageLanguage,
): string {
  const trimmed = title.trim();
  const legacyPair = TITLE_LEGACY_TO_PAIR.get(trimmed);
  if (legacyPair) {
    return language === "en" ? legacyPair[1] : legacyPair[0];
  }
  if (language === "en") {
    const mapped = TITLE_ZH_TO_EN.get(trimmed);
    if (mapped) return mapped;
  }
  return title;
}

function translateLegacySystemBodyToEn(body: string): string {
  const text = body.trim();
  if (!text) return body;

  // 1. Clock-in reminders (3 phases)
  let m = text.match(
    /^今日首节课 (\d{2}:\d{2}-\d{2}:\d{2}) 已结束，尚未检测到上班打卡，请联系教务或 TM 说明情况。$/,
  );
  if (m) {
    return `Today's first lesson (${m[1]}) has ended without a clock-in record. Please contact Ops or TM.`;
  }
  m = text.match(
    /^今日首节课 (\d{2}:\d{2}-\d{2}:\d{2}) 已开课，尚未检测到上班打卡，请尽快完成打卡。$/,
  );
  if (m) {
    return `Today's first lesson (${m[1]}) has started without a clock-in record. Please clock in as soon as possible.`;
  }
  m = text.match(
    /^今日首节课 (\d{2}:\d{2}-\d{2}:\d{2}) 即将开始，尚未检测到上班打卡，请尽快完成打卡。$/,
  );
  if (m) {
    return `Today's first lesson (${m[1]}) is starting soon and no clock-in has been detected. Please clock in as soon as possible.`;
  }

  // 2. New lesson scheduled
  m = text.match(/^(.+?) · 已安排 (\d+) 节新课(?:（首节 ([^）]+)）)?$/);
  if (m) {
    const count = Number(m[2]);
    return `${m[1]} · ${count} new ${pluralLessons(count)} scheduled${m[3] ? ` (first: ${m[3]})` : ""}.`;
  }

  // 3. Lesson rescheduled
  m = text.match(
    /^(.+?) · (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) 调至 (\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?:，([\s\S]*))?$/,
  );
  if (m) {
    const reason = translateSystemReasonToEn(m[4] ?? "");
    return `${m[1]} · Rescheduled from ${m[2]} to ${m[3]}${reason ? ` (${reason})` : ""}.`;
  }

  // 4. Lesson cancelled
  m = text.match(
    /^(.+?) · (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) 课程已取消(?:（([\s\S]*)）)?$/,
  );
  if (m) {
    const reason = translateSystemReasonToEn(m[3] ?? "");
    return `${m[1]} · Lesson on ${m[2]} was cancelled${reason ? ` (${reason})` : ""}.`;
  }

  // 5. Student reassigned / changeTeacher
  m = text.match(/^(.+?) 已更换老师，取消 (\d+) 节未开始课程(?:（([\s\S]*)）)?$/);
  if (m) {
    const count = Number(m[2]);
    const reason = translateSystemReasonToEn(m[3] ?? "");
    return `${m[1]} was reassigned to another teacher. ${count} upcoming ${pluralLessons(count)} cancelled${reason ? ` (${reason})` : ""}.`;
  }

  // 6. Feedback completed
  m = text.match(/^(\d{4}-\d{2}-\d{2}) 教学反馈已完结：([\s\S]*)$/);
  if (m) {
    return `Feedback from ${m[1]} has been closed: ${m[2].trim()}`;
  }

  // 7. Feedback verdict
  m = text.match(/^(\d{4}-\d{2}-\d{2}) · (.+?)（([\s\S]*)）$/);
  if (m) {
    const verdictEn = translateFeedbackVerdictToEn(m[2]);
    const note = m[3].trim();
    return `${m[1]} · Verdict: ${verdictEn}${note ? ` (${note})` : ""}`;
  }

  // 8. Leave / lesson cancellation recorded
  m = text.match(/^已登记取消 (\d+) 节课程(?:（([\s\S]*)）)?$/);
  if (m) {
    const count = Number(m[1]);
    const reason = translateSystemReasonToEn(m[2] ?? "");
    return `${count} ${pluralLessons(count)} marked for cancellation${reason ? ` (${reason})` : ""}.`;
  }
  m = text.match(/^(.+?) 至 (.+?) 请假已登记(?:（([\s\S]*)）)?$/);
  if (m) {
    const reason = translateSystemReasonToEn(m[3] ?? "");
    return `Leave recorded from ${m[1]} to ${m[2]}${reason ? ` (${reason})` : ""}.`;
  }

  // 9. Leave / cancellation review result
  m = text.match(
    /^(.+?) 至 (.+?) 的(取消课|请假)申请已(通过|驳回)(?:（([\s\S]*)）)?$/,
  );
  if (m) {
    const kindEn = m[3] === "取消课" ? "cancellation" : "leave";
    const decisionEn = m[4] === "通过" ? "approved" : "rejected";
    const note = translateSystemReasonToEn(m[5] ?? "");
    return `Your ${kindEn} request (${m[1]} to ${m[2]}) was ${decisionEn}${note ? ` (${note})` : ""}.`;
  }

  // 10. Leave cancelled / shortened
  m = text.match(
    /^原定 (.+?) 至 (.+?) 的(取消课|请假)已取消（([\s\S]*)），对应时段已恢复排课。$/,
  );
  if (m) {
    const kindEn = m[3] === "取消课" ? "cancellation" : "leave";
    const reason = translateSystemReasonToEn(m[4]);
    return `Your ${kindEn} (${m[1]} to ${m[2]}) was cancelled${reason ? ` (${reason})` : ""}. Affected time slots are open for scheduling again.`;
  }
  m = text.match(
    /^原定 (.+?) 至 (.+?) 的(取消课|请假)已从 (.+?) 起取消（([\s\S]*)），后续时段已恢复排课。$/,
  );
  if (m) {
    const kindEn = m[3] === "取消课" ? "cancellation" : "leave";
    const reason = translateSystemReasonToEn(m[5]);
    return `Your ${kindEn} (${m[1]} to ${m[2]}) was ended early from ${m[4]}${reason ? ` (${reason})` : ""}. Remaining time slots are open for scheduling again.`;
  }

  // 11. Post-class photo reminder
  m = text.match(
    /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}-\d{2}:\d{2})(?:\s+(.*?))?\s+尚未上传教材进度图片，请尽快补传。$/,
  );
  if (m) {
    const studentName = (m[2] ?? "").trim();
    return `Textbook progress photo is still missing for ${studentName ? `${studentName}'s lesson` : "the lesson"} on ${m[1]}. Please upload it as soon as possible.`;
  }

  // 12. Offboarding requested (pending student notices / no upcoming lessons / short)
  m = text.match(
    /^您的离职申请已提交，离职生效及薪资结算截止时间为 (\d{4}-\d{2}-\d{2})（含当天）。(?:原因：([\s\S]*?)。)?当前等待教务通知相关学员（共 (\d+) 位），全部通知完成后离职申请生效。$/,
  );
  if (m) {
    const reason = translateSystemReasonToEn(m[2] ?? "");
    const count = Number(m[3]);
    return `Your offboarding request has been submitted. Effective & payroll cutoff date: ${m[1]} (inclusive).${reason ? ` Reason: ${reason}.` : ""} Pending ops notification to ${count} ${pluralStudents(count)} before taking effect.`;
  }
  m = text.match(
    /^您的离职申请已提交，离职生效及薪资结算截止时间为 (\d{4}-\d{2}-\d{2})（含当天）。(?:原因：([\s\S]*?)。)?名下暂无未结束已排课程。$/,
  );
  if (m) {
    const reason = translateSystemReasonToEn(m[2] ?? "");
    return `Your offboarding request has been submitted. Effective & payroll cutoff date: ${m[1]} (inclusive).${reason ? ` Reason: ${reason}.` : ""} No upcoming scheduled lessons are affected.`;
  }
  m = text.match(
    /^您的离职申请已提交，离职生效及薪资结算截止时间为 (\d{4}-\d{2}-\d{2})（含当天）。$/,
  );
  if (m) {
    return `Your offboarding request has been submitted. Effective & payroll cutoff date: ${m[1]} (inclusive).`;
  }

  // 13. Offboarding date updated
  m = text.match(
    /^您的离职生效及薪资结算截止时间已由 (\d{4}-\d{2}-\d{2}) 调整为 (\d{4}-\d{2}-\d{2})（含当天）。原因：([\s\S]*?)。$/,
  );
  if (m) {
    const reason = translateSystemReasonToEn(m[3]);
    return `Your offboarding & payroll cutoff date has been updated from ${m[1]} to ${m[2]} (inclusive).${reason ? ` Reason: ${reason}.` : ""}`;
  }

  // 14. Offboarding cancelled
  m = text.match(
    /^TM 已撤销您原定于 (\d{4}-\d{2}-\d{2}) 生效的离职申请，您已恢复正常在职与排课资格。(?:说明：([\s\S]*))?$/,
  );
  if (m) {
    const note = translateSystemReasonToEn(m[2] ?? "");
    return `TM has cancelled your offboarding request scheduled for ${m[1]}. Your active status and scheduling eligibility have been restored.${note ? ` Note: ${note}` : ""}`;
  }

  // 15. Offboarding scheduled
  m = text.match(
    /^您的离职前置手续已完成，离职生效及薪资结算截止时间为 (\d{4}-\d{2}-\d{2})（含当天）。\d{4}-\d{2}-\d{2} 之后的课程已取消，\d{4}-\d{2}-\d{2} 及之前的既有课程照常进行，到期后将正式离职。$/,
  );
  if (m) {
    return `Offboarding prerequisites are complete. Effective & payroll cutoff date: ${m[1]} (inclusive). Lessons after ${m[1]} have been cancelled, while existing lessons on or before ${m[1]} will continue as scheduled.`;
  }

  // 16. Offboarding effective
  m = text.match(
    /^您的离职已正式生效，离职生效及薪资结算截止时间为 (\d{4}-\d{2}-\d{2})（含当天）。相关教学安排已解除(，老师端登录账号已同步停用)?。$/,
  );
  if (m) {
    return `Your offboarding is now effective. Effective & payroll cutoff date: ${m[1]} (inclusive). Teaching assignments have been released${m[2] ? " and your teacher portal login has been disabled" : ""}.`;
  }

  // 17. Built-in / seed notifications without explicit bodyEn
  if (
    text ===
    "请提前 1 小时内完成今日首节课前上班打卡，课后记得上传教材进度图片。"
  ) {
    return "Please clock in within 1 hour before your first lesson today, and remember to upload textbook progress photos after class.";
  }
  if (
    text ===
    "前期已确认半月薪资可在「我的薪资」页面查看明细与核算状态。"
  ) {
    return "Your confirmed bi-monthly payroll breakdown and settlement status are ready in My Pay.";
  }
  if (
    text ===
      "学员对课堂互动表现给出五星好评，请前往教学反馈查看详情。" ||
    text ===
      "家长对课堂互动表现给出五星好评，请前往教学反馈查看详情。"
  ) {
    return "A student gave your class interaction a 5-star review. View details in Feedback.";
  }
  m = text.match(/^《(.+?)》已上线，请完成学习并通过在线测验。$/);
  if (m) {
    const knownCourseEn: Record<string, string> = {
      少儿自然拼读课堂互动技巧: "Young Learner Phonics & Classroom Interaction",
      "教学 SOP 与课堂打卡规范": "Teaching SOP & Daily Check-In Guide",
    };
    const courseName = knownCourseEn[m[1]] ?? (/[\u4e00-\u9fff]/.test(m[1]) ? "" : m[1]);
    return courseName
      ? `A new required Training Kit course ("${courseName}") is now available. Please review the materials and pass the quiz.`
      : "A new required Training Kit course is now available. Please review the materials and pass the quiz.";
  }

  return body;
}

/**
 * Resolves the display title & body of a TeacherMessage for the active teacher portal language.
 * - New system messages carry explicit `titleEn` / `bodyEn` fields.
 * - Legacy historical system messages fall back to deterministic template translation so
 *   already-persisted inbox entries also render cleanly in both Chinese and English.
 * - Manual messages without `titleEn` / `bodyEn` are shown verbatim as authored.
 */
export function resolveTeacherMessageText(
  msg: Pick<TeacherMessage, "title" | "body" | "titleEn" | "bodyEn">,
  language: TeacherMessageLanguage,
): { title: string; body: string } {
  if (language === "en") {
    return {
      title: msg.titleEn?.trim() || translateLegacySystemTitle(msg.title, "en"),
      body: msg.bodyEn?.trim() || translateLegacySystemBodyToEn(msg.body),
    };
  }
  return {
    title: translateLegacySystemTitle(msg.title, "zh"),
    body: msg.body,
  };
}

const ATTENDANCE_ZH_TITLES = new Set(["上班打卡提醒", "课后传图提醒"]);
const LEAVE_ZH_TITLES = new Set([
  "取消课记录已更新",
  "请假记录已更新",
  "取消课审批通过",
  "请假审批通过",
  "取消课审批未通过",
  "请假审批未通过",
  "请假已取消",
  "请假已提前结束",
]);
const SCHEDULE_ZH_TITLES = new Set([
  "新课程安排",
  "【临近加课】新课程安排",
  "【首节前加课】新课程安排",
  "【无课日加课】新课程安排",
  "课程时间调整",
  "课程已取消",
  "批量取消课程通知",
  "排课关系变更",
  "今日课程提醒",
]);
const FEEDBACK_ZH_TITLES = new Set(["教学反馈已处理", "教学反馈判定通知"]);
const OFFBOARDING_ZH_TITLES = new Set([
  "离职申请已提交",
  "离职生效时间已变更",
  "离职申请已撤销",
  "离职申请已确认生效",
  "离职已生效通知",
]);

/**
 * Resolves the fine-grained inbox topic for both new messages (with explicit `topic`)
 * and historical persisted messages (inferred deterministically from `relatedId`,
 * `category`, `targetPath`, and standardized titles).
 */
export function resolveTeacherMessageTopic(
  msg: Pick<
    TeacherMessage,
    "category" | "topic" | "title" | "titleEn" | "targetPath" | "relatedId"
  >,
): TeacherMessageTopic {
  if (msg.topic) return msg.topic;

  const relatedId = msg.relatedId?.trim() ?? "";
  if (relatedId.startsWith("offboard")) return "other";
  if (
    relatedId.startsWith("checkin-alert:") ||
    relatedId.startsWith("missing-photo:")
  ) {
    return "attendance";
  }
  if (relatedId.startsWith("feedback-")) return "feedback";

  if (msg.category === "feedback") return "feedback";
  if (msg.category === "payroll" || msg.category === "training") {
    return "payroll_training";
  }

  const targetPath = msg.targetPath?.trim() ?? "";
  if (targetPath.endsWith("/close")) return "attendance";
  if (targetPath.startsWith("/me/attendance?tab=leave")) return "leave";
  if (targetPath.startsWith("/me/feedback")) return "feedback";
  if (targetPath.startsWith("/me/pay") || targetPath.startsWith("/me/training")) {
    return "payroll_training";
  }

  const normalizedZh = translateLegacySystemTitle(msg.title, "zh").trim();
  if (OFFBOARDING_ZH_TITLES.has(normalizedZh)) return "other";
  if (ATTENDANCE_ZH_TITLES.has(normalizedZh)) return "attendance";
  if (LEAVE_ZH_TITLES.has(normalizedZh)) return "leave";
  if (SCHEDULE_ZH_TITLES.has(normalizedZh)) return "schedule";
  if (FEEDBACK_ZH_TITLES.has(normalizedZh)) return "feedback";

  const enTitle = (msg.titleEn ?? "").trim();
  if (enTitle === "Clock-in Reminder" || enTitle === "Post-Class Photo Reminder") {
    return "attendance";
  }
  if (
    enTitle === "New Lesson Scheduled" ||
    enTitle === "[Urgent] New Lesson Scheduled" ||
    enTitle === "[Earlier Start] New Lesson Scheduled" ||
    enTitle === "[New Booking] New Lesson Scheduled" ||
    enTitle === "Lesson Rescheduled" ||
    enTitle === "Lesson Cancelled" ||
    enTitle === "Batch Lessons Cancelled" ||
    enTitle === "Student Reassigned" ||
    enTitle === "Upcoming Lessons"
  ) {
    return "schedule";
  }
  if (
    enTitle === "Leave Recorded" ||
    enTitle === "Lesson Cancellation Recorded" ||
    enTitle === "Leave Approved" ||
    enTitle === "Cancellation Approved" ||
    enTitle === "Leave Rejected" ||
    enTitle === "Cancellation Rejected" ||
    enTitle === "Leave Cancelled" ||
    enTitle === "Leave Shortened"
  ) {
    return "leave";
  }
  if (enTitle === "Feedback Completed" || enTitle === "Feedback Verdict") {
    return "feedback";
  }

  return "other";
}
