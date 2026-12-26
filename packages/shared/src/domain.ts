import { operationsNow } from "./clock";
import {
  DEFAULT_REQUIRE_POST_CLASS_PHOTO,
  bothAttendedInClassIn,
  canEditReportInPayPeriod,
  cancellationAttendanceConflict,
  cancellationParty,
  lessonPayPeriod,
  needsLessonOutcomeReview,
  requiresPostClassPhoto,
} from "./lessonAttendance";
import {
  CS_BUSINESS_ADJUST_CATEGORIES,
  LESSON_CANCEL_CATEGORY_META,
  LESSON_OUTCOME_META,
  TEACHER_CANCEL_CATEGORIES,
  computeLeadMinutes,
  deriveAttendanceOutcomeCode,
  deriveCancelOutcome,
  deriveStudentCancelOutcomeCode,
  deriveTeacherCancelOutcomeCode,
  isPreCancelOutcomeCode,
  isStudentCancelOutcomeCode,
  isTeacherCancelOutcomeCode,
  mapCancelKindToCategory,
  mapLegacyConclusionToOutcome,
  mapLegacyConclusionToOutcomeCode,
  normalizeCancelCategoryForCode,
  resolveLessonOutcome,
  supportsStudentWaiverCode,
  validateTeacherTimingMinutes,
  type LessonCancelCategory,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import { schedulingBookingIssue } from "./schedulingAccounts";
import { matchingSurveyOptions, normalizeStudentLevel, studentSurveyPrefill } from "./studentSurvey";
import { applyHalfMonthCommand, changeTeacherOfficeRate, changeTeacherRate, rememberLessonPay, rulesForPeriod } from "./halfMonthPayroll";
import { beijingDateString, checkInWindowStatus, formatEndClock, resolveCheckInRecipients } from "./checkIn";
import { autoSettleLessons } from "./autoLessonSettlement";
import { syncStudentRiskTasks } from "./studentRisk";
import {
  createEarlyNotRenewingRecord,
  findActiveNotRenewingForStudent,
  findActivePendingRenewalForStudent,
  getRenewalRecordOrganization,
  syncRenewalPool,
} from "./renewals";
import {
  STUDENT_FEEDBACK_MIN_WORDS,
  countFeedbackWords,
  feedbackPeriodForDate,
  formatCutoffOption,
  isFutureFeedbackPeriod,
} from "./studentFeedback";
import { initializeTeacherNumbers, newTeacherNumber } from "./teacherNumbers";
import { materialMatchIssue, studentMaterials } from "./materials";
import {
  cancelTeacherLessonsAfterEffectiveDate,
  confirmTeacherOffboard,
  finalizeTeacherOffboard,
  pushOffboardTeacherMessage,
  refreshOffboardRebooking,
  teacherOffboardImpactDetails,
} from "./teacherOffboard";
import {
  resolveTeacherMessageTopic,
  translateFeedbackVerdictToEn,
  translateSystemReasonToEn,
} from "./teacherMessageLocale";
import { getStudentScheduleProgress } from "./scheduling";
import { isUnstartedBooking, cancelForRebooking } from "./classInChanges";
import { migrateStudentOwners, teacherTeamMatchIssue } from "./organization";
import { teacherFit } from "./teacherMatch";
import {
  accountBalanceAlignmentIssue,
  accountBalanceReviewIssue,
  sharedClassIn,
  mergeBalanceSources,
  sharedBalanceGroup,
  createOpeningPackage,
  migratePackageBalances,
  refreshPackageBalances,
  getStudentCancelEntitlement,
  refundMemberIds,
} from "./packageBalances";
import {accountAvatarSchema, isClassInCreateFailed, studentSurveyAnswers} from "./model";
import { getScheduleCredits, scheduleUnits } from "./scheduleCredits";
import {
  formatMaterialProgress,
  formatStudentProgress,
} from "./studentProgress";
import {
  saveFeedbackCategory,
  trackFeedbackCategoryUsage,
  feedbackCategoryDeletionError,
} from "./feedbackCatalog";
import {
  scheduleIntentSchema,
  studentEditableSchema,
  studentHistorySchema,
  feedbackSchema,
  studentSchema,
  teacherSchema,
  studentProfileSchema,
  feedbackDetailsInputSchema,
  type Feedback,
  type FeedbackDetailsInput,
  type Command,
  type DemoState,
  type StudentProfileInput,
  type Student,
  type Teacher,
  type Lesson,
  type TeacherMessage,
  type TrainingAttempt,
  type TrainingCourse,
  type StudentFeedback,
  DEMO_TODAY,
  schedulingNow,
  addDays,
  studentOrderStatus,
  serviceStatusForOrder,
  canSubmitLessonReport,
  isChannelScope,
  isOpsRole,
  isSoaScope,
  isSystemRole,
  isTeacherAccount,
  teacherRole,
} from "./model";
import { teacherLoginSchema } from "./accountPassword";
import {
  isRegularTime,
  isScheduleDate,
  availabilityError,
  overlapsLeave,
  isEffectiveLeave,
  isBlockingTimeRangeLeave,
  leaveAffectsLesson,
  findMatchingEffectiveLeaveForLesson,
  deriveLeaveWindowFromLessons,
  findTeacherAvailabilityChangeConflicts,
  validateLeaveCancelAt,
  halfMonthPeriodsInRange,
  halfMonthPeriodsForLeaveCancellation,
} from "./availability";
export { overlapsLeave };
import { nextStudentId } from "./studentIds";
import {
  VISIT_TAGS,
  applyVisitEventToSummary,
  isValidVisitMonth,
  normalizeVisitTags,
} from "./studentVisits";
import {
  bookingSlotStartMs,
  canAccountOverrideBookingRules,
  evaluateBookingTimeRulesForSlots,
} from "./bookingRules";
import {
  applyLockSlots,
  applyReleaseSlots,
  applyRelockSlots,
  applyUnlockAssignSlots,
  buildSlotLockMetaFromEvaluation,
  dedupeSlotCoords,
  evaluateTeacherSlotLocksForSlots,
  halfHourSlotsForLesson,
  hasActiveLessonAtSlot,
  isHalfHourClock,
  pruneSlotLocksAfterAvailabilityChange,
  validateSlotLockAssignee,
} from "./teacherSlotLocks";
const id = () => globalThis.crypto.randomUUID();
const teacherIdentity = (name: string) =>
  name
    .trim()
    .replace(/^T\.\s*/i, "")
    .toLowerCase();
function parseStudentLevelInput(value: string): "" | "L1" | "L2" | "L3" {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = normalizeStudentLevel(trimmed);
  if (!normalized) throw new Error("学员等级仅支持 L1、L2、L3");
  return normalized;
}
export const CLASSIN_CHANGE_LOCK_MINUTES = 20;
export const CLASSIN_CHANGE_LOCK_MS = CLASSIN_CHANGE_LOCK_MINUTES * 60_000;
export const LESSON_CANCEL_CUTOFF_MINUTES = 180;
export const LESSON_CANCEL_CUTOFF_MS = LESSON_CANCEL_CUTOFF_MINUTES * 60_000;

function lessonChangeStartMs(lesson: Pick<Lesson, "date" | "time">) {
  return Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
}

export function isLessonInClassInChangeLockWindow(
  lesson: Pick<Lesson, "date" | "time">,
  nowMs = schedulingNow(),
) {
  const startMs = lessonChangeStartMs(lesson);
  return Number.isFinite(startMs) && startMs - nowMs <= CLASSIN_CHANGE_LOCK_MS;
}

export function isLessonWithin3hCutoff(
  lesson: Pick<Lesson, "date" | "time">,
  nowMs = schedulingNow(),
) {
  const startMs = lessonChangeStartMs(lesson);
  return Number.isFinite(startMs) && startMs - nowMs < LESSON_CANCEL_CUTOFF_MS;
}

export function lessonChangeLockMessage(action: "cancel" | "reschedule") {
  return action === "cancel"
    ? `距离开课不足 ${CLASSIN_CHANGE_LOCK_MINUTES} 分钟（或已开课），ClassIn 已锁定课节无法取消；请改用「异常登记」处理，如需补课请手动补课时`
    : `距离开课不足 ${CLASSIN_CHANGE_LOCK_MINUTES} 分钟（或已开课），ClassIn 已锁定课节无法调课；请改用「异常登记」处理`;
}

export function findBlockingUnstartedLessons(
  data: Pick<DemoState, "lessons">,
  studentIds: Iterable<string>,
  teacherId?: string,
  nowMs = schedulingNow(),
): Lesson[] {
  const idSet = new Set(studentIds);
  return data.lessons
    .filter(
      (l) =>
        idSet.has(l.studentId) &&
        (!teacherId || l.teacherId === teacherId) &&
        isUnstartedBooking(l, nowMs),
    )
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export function findChangeTeacherBlockingLessons(
  data: Pick<DemoState, "lessons">,
  studentId: string,
  teacherId: string,
  nowMs = schedulingNow(),
): Lesson[] {
  return findBlockingUnstartedLessons(data, [studentId], teacherId, nowMs);
}

export function findStudentLifecycleBlockingLessons(
  data: DemoState,
  studentId: string,
  status: Student["status"],
  nowMs = schedulingNow(),
): Lesson[] {
  if (!["停课", "结课", "退费"].includes(status)) return [];
  const members =
    status === "退费" ? [...refundMemberIds(data, studentId)] : [studentId];
  return findBlockingUnstartedLessons(data, members, undefined, nowMs);
}

export function canChangeStudentLesson(
  student: Student | undefined,
  lesson: Lesson,
  nowMs = schedulingNow(),
) {
  if (
    !student ||
    ["停课", "结课", "退费"].includes(student.status) ||
    lesson.status !== "未开始"
  ) {
    return false;
  }
  if (isClassInCreateFailed(lesson)) return true;
  return (
    lesson.date >= DEMO_TODAY &&
    !isLessonInClassInChangeLockWindow(lesson, nowMs)
  );
}

export type BatchCancelSlotGroup = {
  studentId: string;
  teacherId: string;
  weekday: number;
  time: string;
  count: number;
  firstDate: string;
  lastDate: string;
  releasedUnits: number;
  lessonIds: string[];
};

export type BatchCancelBlockedItem = {
  lessonId: string;
  lesson?: Lesson;
  reason: string;
};

export type BatchCancelEvaluation = {
  eligible: Lesson[];
  blocked: BatchCancelBlockedItem[];
  totalReleasedUnits: number;
  slotGroups: BatchCancelSlotGroup[];
  studentIds: string[];
  teacherIds: string[];
};

export function evaluateBatchCancelLessons(
  data: Pick<DemoState, "lessons" | "students">,
  lessonIds: Iterable<string>,
  nowMs = schedulingNow(),
): BatchCancelEvaluation {
  const uniqueIds = [...new Set(lessonIds)].filter(Boolean);
  const lessonsById = new Map(data.lessons.map((item) => [item.id, item]));
  const studentsById = new Map(data.students.map((item) => [item.id, item]));
  const eligible: Lesson[] = [];
  const blocked: BatchCancelBlockedItem[] = [];
  for (const lessonId of uniqueIds) {
    const item = lessonsById.get(lessonId);
    if (!item) {
      blocked.push({ lessonId, reason: "找不到该课程" });
      continue;
    }
    if (item.status === "已取消") {
      blocked.push({ lessonId, lesson: item, reason: "课程已取消" });
      continue;
    }
    if (item.status !== "未开始") {
      blocked.push({ lessonId, lesson: item, reason: "课程已开始或已结束，不可取消" });
      continue;
    }
    const targetStudent = studentsById.get(item.studentId);
    if (!targetStudent) {
      blocked.push({ lessonId, lesson: item, reason: "找不到对应学员" });
      continue;
    }
    if (["停课", "结课", "退费"].includes(targetStudent.status)) {
      blocked.push({
        lessonId,
        lesson: item,
        reason: `学员当前为${targetStudent.status}状态，不可取消`,
      });
      continue;
    }
    const startMs = lessonChangeStartMs(item);
    if (Number.isFinite(startMs) && startMs <= nowMs) {
      blocked.push({ lessonId, lesson: item, reason: "已到或已过上课时间，不可取消" });
      continue;
    }
    if (isLessonInClassInChangeLockWindow(item, nowMs)) {
      blocked.push({
        lessonId,
        lesson: item,
        reason: `距开课不足 ${CLASSIN_CHANGE_LOCK_MINUTES} 分钟（ClassIn 锁定期），不可取消`,
      });
      continue;
    }
    if (isLessonWithin3hCutoff(item, nowMs)) {
      blocked.push({
        lessonId,
        lesson: item,
        reason: "距开课不足 3 小时，不支持批量取消（如需特批免扣请单节处理）",
      });
      continue;
    }
    eligible.push(item);
  }
  eligible.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  blocked.sort((a, b) =>
    `${a.lesson?.date || ""} ${a.lesson?.time || ""}`.localeCompare(
      `${b.lesson?.date || ""} ${b.lesson?.time || ""}`,
    ),
  );
  const groupMap = new Map<string, BatchCancelSlotGroup>();
  let totalReleasedUnits = 0;
  for (const item of eligible) {
    const units = item.plannedUnits ?? scheduleUnits(item.duration) ?? 1;
    totalReleasedUnits += units;
    const weekday = new Date(`${item.date}T12:00:00+08:00`).getUTCDay();
    const key = `${item.studentId}|${item.teacherId}|${weekday}|${item.time}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.lastDate = item.date > existing.lastDate ? item.date : existing.lastDate;
      existing.firstDate = item.date < existing.firstDate ? item.date : existing.firstDate;
      existing.releasedUnits = Math.round((existing.releasedUnits + units) * 100) / 100;
      existing.lessonIds.push(item.id);
    } else {
      groupMap.set(key, {
        studentId: item.studentId,
        teacherId: item.teacherId,
        weekday,
        time: item.time,
        count: 1,
        firstDate: item.date,
        lastDate: item.date,
        releasedUnits: Math.round(units * 100) / 100,
        lessonIds: [item.id],
      });
    }
  }
  const slotGroups = [...groupMap.values()].sort(
    (a, b) =>
      a.studentId.localeCompare(b.studentId) ||
      a.teacherId.localeCompare(b.teacherId) ||
      ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) ||
      a.time.localeCompare(b.time),
  );
  return {
    eligible,
    blocked,
    totalReleasedUnits: Math.round(totalReleasedUnits * 100) / 100,
    slotGroups,
    studentIds: [...new Set(eligible.map((item) => item.studentId))],
    teacherIds: [...new Set(eligible.map((item) => item.teacherId))],
  };
}

export function cancellationCharge(lesson: Lesson, responsibility: string, kind: string, waived: boolean, at: string) {
  const leadMinutes = (Date.parse(lesson.date + "T" + lesson.time + ":00+08:00") - Date.parse(at)) / 60000;
  if (!Number.isFinite(leadMinutes)) throw new Error("取消时间无效");
  const normalizedCategory = mapCancelKindToCategory(
    kind,
    responsibility === "老师" || responsibility === "学员" ? responsibility : "平台",
    leadMinutes,
  );
  if (
    responsibility === "学员" &&
    (kind === "学员请假" ||
      kind === "学员取消" ||
      normalizedCategory === "student_leave" ||
      normalizedCategory === "student_cancel")
  )
    return leadMinutes < 180 && !waived ? lesson.plannedUnits ?? scheduleUnits(lesson.duration) : 0;
  if (
    responsibility === "老师" ||
    responsibility === "平台" ||
    ["教材错误或重复", "老师缺席", "已核实网络故障", "换老师", "换时间", "停课", "退费", "结课", "老师离职", "老师课表调整", "老师请假/取消"].includes(kind)
  ) return 0;
  return undefined;
}

export function isAvailable(
  data: DemoState,
  teacherId: string,
  date: string,
  time: string,
  duration: number,
  studentId?: string,
  ignoreId?: string,
  allowOutsideRegular = false,
  timeOnly = false,
  dayLessonsOverride?: Lesson[],
): string[] {
  const teacher = data.teachers.find((t) => t.id === teacherId);
  if (!teacher) return ["请选择老师"];
  const reasons: string[] = [];
  const start = minutes(time);
  if (!isScheduleDate(date)) reasons.push("请选择有效的上课日期");
  if (
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    start + duration > 24 * 60
  )
    reasons.push("请选择有效的上课时间和时长");
  else if (start % 30 !== 0) reasons.push("上课开始时间须为整点或半点");
  if (teacher.status === "已离职") reasons.push("老师已离职");
  else if (teacher.status === "待离职" || teacher.offboarding)
    reasons.push("老师已发起离职，不可参与排课");
  if (!timeOnly && data.rules.trainingRequired && !teacher.trained)
    reasons.push("老师尚未完成必修培训");
  if (!allowOutsideRegular && !isRegularTime(teacher, date, time, duration))
    reasons.push("不在老师的可上课时间内");
  if (
    data.leaves.some(
      (l) =>
        l.teacherId === teacherId &&
        isBlockingTimeRangeLeave(l) &&
        overlapsLeave(date, time, duration, l.start, l.end),
    )
  )
    reasons.push("老师这段时间请假");
  if(data.slotLocks?.some(lock=>lock.date===date && Date.parse(lock.expiresAt)>operationsNow() &&
    (lock.teacherId===teacherId || lock.studentId===studentId) &&
    !(lock.studentId===studentId && lock.teacherId===teacherId && lock.time===time && lock.duration===duration) &&
    start<minutes(lock.time)+lock.duration && minutes(lock.time)<start+duration)) reasons.push("时段已锁定");
  for (const l of dayLessonsOverride ?? data.lessons) {
    if (l.id === ignoreId || (l.status === "已取消" && (!l.syncState || l.syncState === "completed"))) continue;
    for (const slot of [l, ...(l.classInPreviousSlot ? [l.classInPreviousSlot] : [])]) {
      if (slot.date !== date) continue;
      const a = minutes(slot.time);
      if (start < a + slot.duration && a < start + duration) {
        if (slot.teacherId === teacherId) reasons.push("老师这个时间已经有课");
        if (studentId && l.studentId === studentId) reasons.push("学员这个时间已经有课");
      }
    }
  }
  return [...new Set(reasons)];
}
export function lessonConflictReasons(data: DemoState, lesson: Lesson): string[] {
  if (!lesson.conflict) return [];
  return isAvailable(
    data,
    lesson.teacherId,
    lesson.date,
    lesson.time,
    lesson.duration,
    lesson.studentId,
    lesson.id,
    false,
    true,
  );
}
export function lessonConflictLabel(data: DemoState, lesson: Lesson): string {
  if (!lesson.conflict) return "";
  const reasons = lessonConflictReasons(data, lesson);
  if (reasons.some((r) => r.includes("已经有课"))) return "排课时间冲突";
  if (reasons.some((r) => r.includes("请假"))) return "老师请假";
  if (reasons.some((r) => r.includes("可上课时间"))) return "超出老师可授时间";
  return reasons[0] || "时间冲突";
}
export function cleanupStaleLessonConflicts(data: DemoState): boolean {
  let changed = false;
  const carol = data.teachers.find((t) => t.id === "t1" && t.name === "T. Carol");
  if (
    carol &&
    !carol.pendingSchedule &&
    carol.availability.length === 6 &&
    carol.availability.every((s) => s.start === "10:00" && s.end === "18:00")
  ) {
    carol.availability = [
      ...carol.availability,
      ...[1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, start: "18:00", end: "21:00" })),
    ];
    changed = true;
  }
  for (const lesson of data.lessons) {
    if (!lesson.conflict) continue;
    if (lesson.status === "已取消") {
      lesson.conflict = false;
      changed = true;
      continue;
    }
    if (lesson.status === "未开始") {
      const stillConflicted =
        isAvailable(
          data,
          lesson.teacherId,
          lesson.date,
          lesson.time,
          lesson.duration,
          lesson.studentId,
          lesson.id,
          false,
          true,
        ).length > 0;
      if (!stillConflicted) {
        lesson.conflict = false;
        changed = true;
      }
    }
  }
  return changed;
}
export function migrateDemoLessonConflicts(data: DemoState): boolean {
  const batch = "demo-conflict-cleanup-v1";
  if (data.importedBatches?.includes(batch)) return false;
  const changed = cleanupStaleLessonConflicts(data);
  (data.importedBatches ??= []).push(batch);
  return changed || true;
}
export function minutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
export function teacherName(data: DemoState, teacherId: string) {
  return data.teachers.find((t) => t.id === teacherId)?.name || "待安排";
}
export function studentName(data: DemoState, studentId: string) {
  const s = data.students.find((s) => s.id === studentId);
  return s ? s.name : "待关联学员";
}
export function openingImportIssue(profile: StudentProfileInput) {
  const row = profile.roster?.row;
  const prefix = `${row ? "第 " + row + " 行 · " : ""}${profile.name}：`;
  if (profile.openingBalance === undefined) return prefix + "请填写剩余课时，余额为零请填 0";
  if (!Number.isFinite(profile.openingBalance) || profile.openingBalance < 0) return prefix + "剩余课时须为非负数";
  if (!/^(正常|已开课|未开课|待排课|在读|退款|退费|停课|已结课|结课)\s*(?:[（(].*[）)])?$/.test(profile.orderStatus.trim()))
    return prefix + "请填写有效订单状态（正常、已开课、未开课、在读、待排课、停课、结课或退费）";
  if (Number.parseInt(profile.roster?.fields["套餐共用"] ?? "", 10) > 1 && !profile.openingGroup)
    return prefix + "请填写共享课包编号，以免重复入账";
  return "";
}
export function studentImportMatches(
  students: Student[],
  profile: StudentProfileInputLike,
): Student[] {
  if (profile.importStudentId !== undefined) return students.filter(s => s.id === profile.importStudentId && !!profile.importStudentId);
  if (profile.roster) return students.filter(s=>s.roster?.key===profile.roster?.key);
  return [];
}
type StudentProfileInputLike = {importStudentId?: string; roster?:Student["roster"]};

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}
const validatedImmutableRecords = new WeakSet<object>();

export function markValidatedImmutableRecords(state: DemoState) {
  for (const t of state.teachers) validatedImmutableRecords.add(t);
  for (const s of state.students) validatedImmutableRecords.add(s);
  for (const f of state.feedback) validatedImmutableRecords.add(f);
}

function cloneMatching<T>(list: T[], match: (item: T) => boolean): T[] {
  let changed = false;
  const next = list.map((item) => {
    if (!match(item)) return item;
    changed = true;
    return structuredClone(item);
  });
  return changed ? next : [...list];
}

function cloneStateForCommand(current: DemoState, command: Command): DemoState {
  if ((current.packageBalanceVersion ?? 0) < 2) {
    return structuredClone(current);
  }
  const base: DemoState = {
    ...current,
  };

  switch (command.type) {
    case "service.add":
      base.students = cloneMatching(current.students, (s) => s.id === command.studentId);
      if (command.markNotRenewing) {
        base.renewals = cloneMatching(
          current.renewals ?? [],
          (r) =>
            r.status === "待续费" &&
            (r.studentId === command.studentId ||
              r.studentIds.includes(command.studentId)),
        );
      }
      return base;
    case "renewal.markNotRenewing":
    case "renewal.restorePending":
      base.renewals = cloneMatching(
        current.renewals ?? [],
        (r) => r.id === command.renewalId,
      );
      return base;
    case "student.reminder.preview":
    case "student.courseReminder.preview":
    case "language.set":
      return base;

    case "task.add":
      base.tasks = [...(current.tasks ?? [])];
      return base;
    case "task.complete": {
      const targetTask = (current.tasks ?? []).find((t) => t.id === command.id);
      base.tasks = cloneMatching(current.tasks ?? [], (t) => t.id === command.id);
      if (
        targetTask?.sourceType === "teacher" &&
        targetTask.sourceId?.startsWith("leave:")
      ) {
        const leaveKey = targetTask.sourceId.slice("leave:".length).split(":")[0] || "";
        if (leaveKey) {
          base.leaves = cloneMatching(current.leaves ?? [], (lv) => lv.id === leaveKey);
        }
      }
      return base;
    }

    case "referral.add":
      base.referrals = [...(current.referrals ?? [])];
      return base;

    case "slot.lock":
    case "slot.release":
      base.slotLocks = structuredClone(current.slotLocks ?? []);
      return base;

    case "teacherSlotLock.lock":
    case "teacherSlotLock.unlockAssign":
    case "teacherSlotLock.relock":
    case "teacherSlotLock.release":
      base.teacherSlotLocks = structuredClone(current.teacherSlotLocks ?? []);
      base.teacherSlotLockLogs = [...(current.teacherSlotLockLogs ?? [])];
      return base;

    case "lesson.resolve":
    case "lesson.correct":
    case "lesson.incident":
    case "lesson.attendance":
    case "lesson.notice":
    case "lesson.plannedUnits.update":
    case "lesson.link":
    case "lesson.retry": {
      const lessonIds = new Set(
        command.type === "lesson.resolve" ? command.ids : [command.id],
      );
      const studentIds = new Set<string>();
      const teacherIds = new Set<string>();
      if (command.type === "lesson.link") studentIds.add(command.studentId);
      base.lessons = cloneMatching(current.lessons, (l) => {
        if (!lessonIds.has(l.id)) return false;
        studentIds.add(l.studentId);
        teacherIds.add(l.teacherId);
        return true;
      });
      base.students = cloneMatching(current.students, (s) => studentIds.has(s.id));
      base.orders = current.orders
        ? cloneMatching(current.orders, (o) => o.studentIds.some((id) => studentIds.has(id)))
        : undefined;
      base.credits = [...current.credits];
      base.payroll = cloneMatching(current.payroll, (p) => teacherIds.has(p.teacherId));
      base.lessonPayBasis = current.lessonPayBasis ? { ...current.lessonPayBasis } : undefined;
      if (current.tasks?.some((t) => t.rebooking)) {
        base.tasks = structuredClone(current.tasks);
      }
      return base;
    }

    case "lesson.schedule": {
      base.lessons = [...current.lessons];
      base.students = cloneMatching(current.students, (s) => s.id === command.studentId);
      base.orders = current.orders
        ? cloneMatching(current.orders, (o) => o.studentIds.includes(command.studentId))
        : undefined;
      base.slotLocks = structuredClone(current.slotLocks ?? []);
      base.credits = [...current.credits];
      base.lessonPayBasis = current.lessonPayBasis
        ? { ...current.lessonPayBasis }
        : undefined;
      if (current.tasks?.some((t) => t.rebooking)) {
        base.tasks = structuredClone(current.tasks);
      }
      return base;
    }

    case "lesson.cancelBatch": {
      const idSet = new Set(command.ids);
      const studentIdSet = new Set(
        current.lessons
          .filter((l) => idSet.has(l.id))
          .map((l) => l.studentId),
      );
      base.lessons = cloneMatching(
        current.lessons,
        (l) => idSet.has(l.id) || studentIdSet.has(l.studentId),
      );
      base.students = studentIdSet.size
        ? cloneMatching(current.students, (s) => studentIdSet.has(s.id))
        : structuredClone(current.students);
      base.orders = current.orders
        ? studentIdSet.size
          ? cloneMatching(current.orders, (o) =>
              o.studentIds.some((sid) => studentIdSet.has(sid)),
            )
          : structuredClone(current.orders)
        : undefined;
      base.slotLocks = structuredClone(current.slotLocks ?? []);
      base.credits = [...current.credits];
      base.lessonPayBasis = current.lessonPayBasis
        ? { ...current.lessonPayBasis }
        : undefined;
      base.tasks = structuredClone(current.tasks ?? []);
      return base;
    }

    case "lesson.reschedule":
    case "lesson.cancel":
    case "lesson.verifyCancel":
    case "lesson.changeTeacher": {
      const targetId = "id" in command ? command.id : undefined;
      const targetStudentId = "studentId" in command ? command.studentId : current.lessons.find((l) => l.id === targetId)?.studentId;
      base.lessons = cloneMatching(current.lessons, (l) =>
        (targetId && l.id === targetId) || (targetStudentId ? l.studentId === targetStudentId : false),
      );
      base.students = targetStudentId
        ? cloneMatching(current.students, (s) => s.id === targetStudentId)
        : structuredClone(current.students);
      base.orders = current.orders
        ? targetStudentId
          ? cloneMatching(current.orders, (o) => o.studentIds.includes(targetStudentId))
          : structuredClone(current.orders)
        : undefined;
      base.slotLocks = structuredClone(current.slotLocks ?? []);
      base.credits = [...current.credits];
      base.lessonPayBasis = current.lessonPayBasis
        ? { ...current.lessonPayBasis }
        : undefined;
      if (
        current.tasks?.some((t) => t.rebooking || t.sourceType === "lesson") ||
        command.type === "lesson.changeTeacher" ||
        command.type === "lesson.cancel" ||
        command.type === "lesson.verifyCancel"
      ) {
        base.tasks = structuredClone(current.tasks ?? []);
      }
      return base;
    }

    case "credit.add":
    case "credit.deduct":
    case "order.buy":
    case "order.join": {
      const targetIds = new Set(
        command.type === "order.buy" ? command.studentIds : [command.studentId],
      );
      const sourceOrderIds = new Set<string>();
      base.orders = current.orders
        ? cloneMatching(current.orders, (o) => {
            const match =
              ("orderId" in command && o.id === command.orderId) ||
              o.studentIds.some((id) => targetIds.has(id));
            if (match) {
              sourceOrderIds.add(o.id);
              for (const id of o.studentIds) targetIds.add(id);
            }
            return match;
          })
        : undefined;
      for (const o of base.orders ?? []) {
        if (o.studentIds.some((id) => targetIds.has(id))) {
          sourceOrderIds.add(o.id);
          for (const id of o.studentIds) targetIds.add(id);
        }
      }
      base.students = cloneMatching(current.students, (s) => targetIds.has(s.id));
      const needsMergeClone =
        command.type === "order.buy" ||
        command.type === "order.join" ||
        command.type === "credit.add" ||
        command.type === "credit.deduct";
      base.credits = needsMergeClone
        ? cloneMatching(
            current.credits,
            (c) =>
              targetIds.has(c.studentId) ||
              !c.orderId ||
              sourceOrderIds.has(c.orderId),
          )
        : [...current.credits];
      if (needsMergeClone) {
        base.lessons = cloneMatching(
          current.lessons,
          (l) =>
            targetIds.has(l.studentId) ||
            !l.orderId ||
            sourceOrderIds.has(l.orderId),
        );
      }
      if (command.type === "order.join" || command.type === "order.buy") {
        base.classInAccounts = structuredClone(current.classInAccounts);
      }
      return base;
    }

    case "student.create":
    case "student.edit":
    case "student.profile":
    case "student.details.update":
    case "student.history.update":
    case "student.scheduleIntent.update":
    case "student.bindClassIn":
    case "survey.issue":
    case "survey.submit": {
      const targetStudentId =
        command.type === "student.scheduleIntent.update"
          ? command.studentId
          : command.type === "survey.submit"
            ? current.students.find((s) => s.surveyToken === command.token)?.id
            : command.type === "student.create"
              ? undefined
              : command.id;
      base.students = targetStudentId
        ? cloneMatching(current.students, (s) => s.id === targetStudentId)
        : [...current.students];
      if (command.type === "student.bindClassIn") {
        base.classInAccounts = structuredClone(current.classInAccounts);
        base.orders = structuredClone(current.orders);
        base.lessons = cloneMatching(current.lessons, (l) => l.studentId === command.id);
        base.students = structuredClone(current.students);
      } else if (targetStudentId) {
        base.tasks = cloneMatching(current.tasks ?? [], (t) => t.studentId === targetStudentId);
      }
      return base;
    }

    case "feedback.create":
    case "feedback.edit":
    case "feedback.customer":
    case "feedback.tm":
    case "feedback.offset":
    case "feedback.followUp":
    case "feedback.measures":
    case "feedback.process":
    case "feedback.verdict": {
      const fid = "id" in command ? command.id : undefined;
      base.feedback = fid
        ? cloneMatching(current.feedback, (f) => f.id === fid)
        : [...current.feedback];
      base.tasks = fid
        ? cloneMatching(
            current.tasks ?? [],
            (t) => t.sourceType === "feedback" && t.sourceId === fid,
          )
        : [...(current.tasks ?? [])];
      base.actions = [...current.actions];
      base.catalog = structuredClone(current.catalog);
      return base;
    }

    case "action.confirm":
      base.actions = cloneMatching(current.actions, (a) => a.id === command.id);
      return base;

    case "studentFeedback.save":
      base.studentFeedbacks = cloneMatching(
        current.studentFeedbacks ?? [],
        (sf) =>
          sf.studentId === command.feedback.studentId &&
          sf.teacherId === command.feedback.teacherId &&
          sf.period === command.feedback.period,
      );
      return base;

    case "report.save": {
      const targetLesson = current.lessons.find((l) => l.id === command.report.lessonId);
      const targetStudentId = targetLesson?.studentId || command.report.studentId;
      base.reports = cloneMatching(current.reports, (r) => r.lessonId === command.report.lessonId);
      base.lessons = cloneMatching(current.lessons, (l) => l.id === command.report.lessonId);
      if (targetStudentId) {
        base.students = cloneMatching(current.students, (s) => s.id === targetStudentId);
      }
      return base;
    }

    case "report.correct": {
      const rep = current.reports.find((r) => r.id === command.id);
      base.reports = cloneMatching(current.reports, (r) => r.id === command.id);
      if (rep) {
        const targetLesson = current.lessons.find((l) => l.id === rep.lessonId);
        const targetStudentId = targetLesson?.studentId || rep.studentId;
        base.lessons = cloneMatching(current.lessons, (l) => l.id === rep.lessonId);
        if (targetStudentId) {
          base.students = cloneMatching(current.students, (s) => s.id === targetStudentId);
        }
      }
      return base;
    }

    case "teacher.save":
      base.teachers = cloneMatching(current.teachers, (t) => t.id === command.teacher.id);
      base.accounts = cloneMatching(current.accounts, (a) => a.teacherId === command.teacher.id);
      base.lessons = cloneMatching(current.lessons, (l) => l.teacherId === command.teacher.id);
      base.teacherSlotLocks = structuredClone(current.teacherSlotLocks ?? []);
      base.teacherSlotLockLogs = [...(current.teacherSlotLockLogs ?? [])];
      return base;

    case "teacher.account.create":
    case "teacher.account.status":
      base.teachers = cloneMatching(current.teachers, (t) => t.id === command.teacherId);
      base.accounts = cloneMatching(current.accounts, (a) => a.teacherId === command.teacherId);
      return base;

    case "teacher.leave":
    case "leave.request": {
      const targetTeacherId =
        command.type === "leave.request" ? command.leave.teacherId : command.teacherId;
      base.teachers = cloneMatching(current.teachers, (t) => t.id === targetTeacherId);
      base.leaves = [...current.leaves];
      if (command.type === "teacher.leave") {
        base.lessons = cloneMatching(current.lessons, (l) => l.teacherId === targetTeacherId);
        base.tasks = cloneMatching(
          current.tasks ?? [],
          (t) => t.sourceType === "teacher",
        );
        base.teacherMessages = [...(current.teacherMessages ?? [])];
      }
      return base;
    }

    case "leave.review": {
      const targetLeave = current.leaves.find((l) => l.id === command.id);
      base.leaves = cloneMatching(current.leaves, (l) => l.id === command.id);
      if (targetLeave) {
        base.teachers = cloneMatching(current.teachers, (t) => t.id === targetLeave.teacherId);
        base.lessons = cloneMatching(current.lessons, (l) => l.teacherId === targetLeave.teacherId);
        base.tasks = cloneMatching(
          current.tasks ?? [],
          (t) =>
            t.sourceType === "teacher" &&
            (!t.sourceId || t.sourceId === `leave:${command.id}`),
        );
        base.teacherMessages = [...(current.teacherMessages ?? [])];
      }
      return base;
    }

    case "leave.withdraw": {
      base.leaves = cloneMatching(current.leaves, (l) => l.id === command.id);
      return base;
    }

    case "leave.cancel": {
      const targetLeave = current.leaves.find((l) => l.id === command.id);
      base.leaves = cloneMatching(current.leaves, (l) => l.id === command.id);
      if (targetLeave) {
        base.teachers = cloneMatching(
          current.teachers,
          (t) => t.id === targetLeave.teacherId,
        );
        base.lessons = cloneMatching(
          current.lessons,
          (l) => l.teacherId === targetLeave.teacherId,
        );
        base.tasks = cloneMatching(
          current.tasks ?? [],
          (t) =>
            t.sourceType === "teacher" &&
            (!t.sourceId || t.sourceId.startsWith(`leave:${command.id}`)),
        );
        base.teacherMessages = [...(current.teacherMessages ?? [])];
      }
      return base;
    }

    case "checkin.submit":
      base.teacherCheckIns = cloneMatching(
        current.teacherCheckIns ?? [],
        (c) => c.teacherId === command.teacherId && c.date === command.date,
      );
      return base;

    case "announcement.save":
    case "announcement.delete":
      base.announcements = cloneMatching(current.announcements ?? [], (a) => a.id === ("id" in command ? command.id : command.announcement.id));
      return base;

    case "teacherMessage.send":
      base.teacherMessages = [...(current.teacherMessages ?? [])];
      return base;

    case "teacherMessage.read":
      base.teacherMessages = cloneMatching(current.teacherMessages ?? [], (m) => m.id === command.id);
      return base;

    case "teacherMessage.readAll":
      base.teacherMessages = cloneMatching(current.teacherMessages ?? [], (m) => m.teacherId === command.teacherId);
      return base;

    case "trainingCourse.save":
      base.trainingCourses = cloneMatching(current.trainingCourses ?? [], (c) => c.id === command.course.id);
      return base;

    case "training.attempt.submit":
      base.trainingAttempts = [...(current.trainingAttempts ?? [])];
      base.teachers = cloneMatching(current.teachers, (t) => t.id === command.teacherId);
      return base;

    case "account.avatar.update":
      base.accounts = cloneMatching(
        current.accounts,
        (a) => a.id === command.operatorAccountId,
      );
      return base;

    case "notification.ack":
    case "notification.ackAll":
      base.notificationAcks = current.notificationAcks
        ? Object.fromEntries(
            Object.entries(current.notificationAcks).map(([k, list]) => [k, [...list]]),
          )
        : {};
      return base;

    case "checkin.resolve":
      base.teacherCheckIns = cloneMatching(
        current.teacherCheckIns ?? [],
        (c) => c.id === command.id,
      );
      return base;

    case "lesson.attendanceFollowUp.resolve":
    case "lesson.networkAlert.resolve":
      base.lessons = cloneMatching(
        current.lessons,
        (l) => l.id === command.lessonId,
      );
      return base;

    default:
      return structuredClone(current);
  }
}

export function transition(
  current: DemoState,
  command: Command,
): { data: DemoState; message: string } {
  const data = cloneStateForCommand(current, command);
  const parseIfNeeded = <T extends object>(list: T[], schema: { parse: (v: unknown) => T }) => {
    let changed = false;
    const mapped = list.map((record) => {
      if (validatedImmutableRecords.has(record)) return record;
      changed = true;
      return schema.parse(record);
    });
    return changed ? mapped : list;
  };
  data.teachers = parseIfNeeded(data.teachers, teacherSchema);
  data.students = parseIfNeeded(data.students, studentSchema);
  migrateStudentOwners(data);
  data.feedback = parseIfNeeded(data.feedback, feedbackSchema);
  data.catalog = trackFeedbackCategoryUsage(data);
  data.tasks ??= [];
  data.referrals ??= [];
  data.teacherCheckIns ??= [];
  data.announcements ??= [];
  data.teacherMessages ??= [];
  data.trainingCourses ??= [];
  data.trainingAttempts ??= [];
  let message = "已保存";
  const student = (s: string) =>
    required(
      data.students.find((x) => x.id === s),
      "找不到这位学员",
    );
  const teacher = (t: string) =>
    required(
      data.teachers.find((x) => x.id === t),
      "找不到这位老师",
    );
  const lesson = (l: string) =>
    required(
      data.lessons.find((x) => x.id === l),
      "找不到这节课",
    );
  const confirmation = (note = "") => ({
    operator: command.operator || "教务",
    at: new Date(operationsNow()).toISOString(),
    note: note.trim() || "已与老师确认授课时间",
  });
  function requireOutsideTimeConfirmation(outside: boolean) {
    if (outside) throw new Error("只能安排在老师可上课时间内");
  }
  const recordedAt = new Date(operationsNow()).toISOString();
  function markRenewalRecordNotRenewing(
    record: NonNullable<DemoState["renewals"]>[number],
    reason: string,
    studentId: string,
    auditDetail: string,
  ) {
    const org = getRenewalRecordOrganization(data, record);
    record.status = "不续费";
    record.owner = org.owner;
    record.ownerAccountId = org.ownerAccountId;
    record.team = org.team;
    record.group = org.group;
    record.notRenewedAt = recordedAt;
    record.notRenewedDate = DEMO_TODAY;
    record.notRenewedMonth = DEMO_TODAY.slice(0, 7);
    record.notRenewedReason = reason;
    record.notRenewedBy = command.operator || "教务";
    record.notRenewedByAccountId = command.operatorAccountId;
    record.reentryAfterBalance = -1;
    event("标记不续费", auditDetail, studentId, "", {
      relatedType: "student",
      relatedId: studentId,
    });
  }
  function pushTeacherMessage(
    teacherId: string,
    category: TeacherMessage["category"],
    title: string,
    body: string,
    targetPath?: string,
    relatedId?: string,
    i18n?: { titleEn?: string; bodyEn?: string; topic?: TeacherMessage["topic"] },
  ) {
    if (relatedId && data.teacherMessages.some((m) => m.relatedId === relatedId)) {
      return;
    }
    if (data.teacherMessages === current.teacherMessages) {
      data.teacherMessages = [...data.teacherMessages];
    }
    const topic =
      i18n?.topic ??
      resolveTeacherMessageTopic({
        category,
        title,
        titleEn: i18n?.titleEn,
        targetPath,
        relatedId,
      });
    data.teacherMessages.unshift({
      id: id(),
      teacherId,
      category,
      topic,
      title,
      ...(i18n?.titleEn ? { titleEn: i18n.titleEn } : {}),
      body,
      ...(i18n?.bodyEn ? { bodyEn: i18n.bodyEn } : {}),
      createdAt: recordedAt,
      targetPath,
      relatedId,
      createdBy: command.operator || "系统",
    });
  }
  function event(
    type: string,
    content: string,
    studentId = "",
    teacherId = "",
    relation?: {
      relatedType: NonNullable<DemoState["events"][number]["relatedType"]>;
      relatedId: string;
    },
  ) {
    const inferred =
      relation ??
      (command.type === "credit.add"
        ? {
            relatedType: "credit" as const,
            relatedId: data.credits[0]?.id || "",
          }
        : command.type === "referral.add"
          ? {
              relatedType: "referral" as const,
              relatedId: data.referrals[0]?.id || "",
            }
          : command.type === "lesson.resolve" || command.type === "lesson.cancelBatch"
            ? undefined
            : command.type.startsWith("lesson.") && "id" in command
              ? { relatedType: "lesson" as const, relatedId: command.id }
              : undefined);
    if (data.events === current.events) {
      data.events = [...data.events];
    }
    data.events.unshift({
      id: id(),
      type,
      content,
      studentId,
      teacherId,
      date: DEMO_TODAY,
      operator: command.operator || "教务",
      recordedAt,
      ...(inferred?.relatedId ? inferred : {}),
    });
  }
  function addTask(input: {
    studentId: string;
    title: string;
    owner?: string;
    ownerAccountId?: string;
    dueDate?: string;
    note?: string;
    sourceType: NonNullable<DemoState["tasks"][number]["sourceType"]>;
    sourceId?: string;
    teacherId?: string;
    lessonIds?: string[];
    rebooking?: DemoState["tasks"][number]["rebooking"];
  }) {
    if (
      input.sourceId &&
      data.tasks.some(
        (task) =>
          task.studentId === input.studentId &&
          task.sourceType === input.sourceType &&
          task.sourceId === input.sourceId,
      )
    )
      return undefined;
    const learner = student(input.studentId);
    const task = {
      id: id(),
      studentId: input.studentId,
      title: input.title,
      owner: input.owner?.trim() || learner.owner || "待分配",
      ownerAccountId: input.ownerAccountId ?? learner.ownerAccountId,
      dueDate: input.dueDate || "",
      note: input.note || "",
      status: "待处理" as const,
      result: "",
      completedAt: "",
      createdAt: recordedAt,
      createdBy: command.operator || "教务",
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      teacherId: input.teacherId,
      lessonIds: input.lessonIds,
      rebooking: input.rebooking,
    };
    if (data.tasks === current.tasks) {
      data.tasks = [...data.tasks];
    }
    data.tasks.unshift(task);
    return task;
  }
  function teacherTasks(
    t: Teacher,
    impacted: Lesson[],
    title: string,
    sourceId: string,
  ) {
    for (const studentId of new Set(impacted.map((item) => item.studentId))) {
      const courses = impacted.filter((item) => item.studentId === studentId);
      addTask({
        studentId,
        title: `${t.name}${title}`,
        sourceType: "teacher",
        sourceId,
        teacherId: t.id,
        lessonIds: courses.map((item) => item.id),
        note: `涉及 ${courses.length} 节课，请核对安排并联系学员。`,
      });
    }
  }
  const feedback = (feedbackId: string) =>
    required(
      data.feedback.find((record) => record.id === feedbackId),
      "找不到这条反馈",
    );
  function businessDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
      throw new Error("请填写有效的业务日期");
    const parsed = new Date(`${value}T12:00:00Z`);
    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    )
      throw new Error("请填写有效的业务日期");
    return value;
  }
  function followUp(
    record: Feedback,
    section: Feedback["followUps"][number]["section"],
    content: string,
    changes?: { field: string; before: string; after: string }[],
  ) {
    record.followUps.push({
      id: id(),
      date: new Date(operationsNow()).toISOString(),
      operator: command.operator || "操作人未记录",
      section,
      content,
      ...(changes ? { changes } : {}),
    });
    event(section, content, record.studentId, record.teacherId);
  }
  function details(input: FeedbackDetailsInput) {
    const parsed = feedbackDetailsInputSchema.parse(input);
    const learner = student(parsed.studentId);
    teacher(parsed.teacherId);
    if (parsed.lessonId) {
      const related = lesson(parsed.lessonId);
      if (
        related.studentId !== learner.id ||
        related.teacherId !== parsed.teacherId
      )
        throw new Error("关联课程与学员或老师不一致，请重新选择");
    }
    const date = new Date(`${parsed.date}T12:00:00+08:00`);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== parsed.date
    )
      throw new Error("反馈日期无效");
    return {
      ...parsed,
      categories: [
        ...new Set(parsed.categories.filter((value) => value.trim())),
      ],
    };
  }
  function addMeasures(
    record: Feedback,
    command: {
      measures: string[];
      amount: number;
      separateDeduction?: boolean;
      deductionConfirmed: boolean;
      note: string;
    },
  ) {
    if (!command.note.trim()) throw new Error("请填写处理措施说明");
    if (!command.measures.length) throw new Error("请选择处理措施");
    if (
      !Number.isFinite(command.amount) ||
      command.amount < 0 ||
      (command.measures.includes("扣款") && command.amount <= 0)
    )
      throw new Error("请填写有效的扣款金额");
    const selected = [...new Set(command.measures)];
    const recorded: string[] = [];
    for (const measure of selected) {
      if (
        measure === "扣款" &&
        !command.separateDeduction &&
        data.actions.some(
          (action) =>
            action.teacherId === record.teacherId &&
            action.date === record.date &&
            action.type === "扣款" &&
            action.status !== "已作废",
        )
      )
        continue;
      data.actions.unshift({
        id: id(),
        teacherId: record.teacherId,
        feedbackId: record.id,
        date: record.date,
        type: measure,
        amount: measure === "扣款" ? command.amount : 0,
        reason: command.note.trim(),
        status:
          measure === "扣款" && !command.deductionConfirmed
            ? "待确认"
            : "已确认",
      });
      recorded.push(measure);
    }
    record.measures = [...new Set([...record.measures, ...recorded])];
    followUp(
      record,
      "处理措施",
      `${recorded.length ? recorded.join("、") : "同一事件已有扣款，本次不重复扣款"}：${command.note.trim()}`,
    );
  }
  function packageFor(s: Student, orderId?: string) {
    migratePackageBalances(data);
    const alignmentIssue = accountBalanceAlignmentIssue(data, s.id);
    if (alignmentIssue) throw new Error(alignmentIssue);
    const packages = (data.orders ?? []).filter(item => item.studentIds.includes(s.id));
    if (orderId) return required(packages.find(item => item.id === orderId), "学员不属于该套餐");
    if (packages.length > 1) throw new Error("请选择本次操作的套餐");
    return packages[0];
  }
  function credit(
    s: Student,
    units: number,
    type: string,
    note: string,
    metadata: {
      date?: string;
      amount?: number;
      feedbackId?: string;
      orderId?: string;
      referralId?: string;
      lessonId?: string;
      occurredAt?: string;
    } = {},
  ) {
    migratePackageBalances(data);
    const linkedLesson = metadata.lessonId ? lesson(metadata.lessonId) : undefined;
    let order = linkedLesson?.orderId ? required(data.orders?.find(o => o.id === linkedLesson.orderId), "原课程课时来源不存在") : packageFor(s, metadata.orderId);
    if (!order) {
      order = createOpeningPackage(data, s, s.balance);
      const account = data.classInAccounts?.find(account => account.studentIds.includes(s.id));
      order.studentIds = account?.studentIds.slice() ?? [s.id];
      order.classInAccountId = account?.id;
    }
    const nextBalance = Math.round((order.balance + units) * 1e8) / 1e8;
    if (nextBalance < 0) throw new Error("套餐余额不足");
    order.balance = nextBalance;
    if (linkedLesson) linkedLesson.orderId = order.id;
    const creditId = id();
    data.credits.unshift({
      id: creditId,
      studentId: s.id,
      date: metadata.date || DEMO_TODAY,
      type,
      units,
      balance: order.balance,
      orderId: order.id,
      note,
      operator: command.operator || "教务",
      recordedAt,
      ...(metadata.occurredAt ? { occurredAt: metadata.occurredAt } : {}),
      ...(s.channel ? { channel: s.channel } : {}),
      ...(s.project ? { project: s.project } : {}),
      ...(metadata.lessonId ? { lessonId: metadata.lessonId } : {}),
      ...(metadata.amount !== undefined ? { amount: metadata.amount } : {}),
      ...(metadata.feedbackId ? { feedbackId: metadata.feedbackId } : {}),
      ...(metadata.referralId ? { referralId: metadata.referralId } : {}),
    });
    return creditId;
  }
  function deduct(l: Lesson, shouldDeduct: boolean, confirmedUnits?: number) {
    const s = student(l.studentId);
    const previousUnits = l.deducted ? l.confirmedUnits : 0;
    const nextUnits = shouldDeduct ? (confirmedUnits ?? l.confirmedUnits) : 0;
    if (
      (l.deducted &&
        (previousUnits === undefined ||
          !Number.isFinite(previousUnits) ||
          previousUnits <= 0)) ||
      (shouldDeduct &&
        (nextUnits === undefined ||
          !Number.isFinite(nextUnits) ||
          nextUnits <= 0))
    )
      throw new Error("请由教务明确确认本节扣课数量，不按上课分钟数自动折算");
    const change = (previousUnits ?? 0) - (nextUnits ?? 0);
    if (change !== 0)
      credit(
        s,
        change,
        l.deducted ? (shouldDeduct ? "扣课更正" : "扣课退回") : "上课扣课",
        `${l.date} ${l.time} · ${command.type === "lesson.correct" ? command.reason : `${nextUnits} 课时`}`,
        { lessonId: l.id },
      );
    l.deducted = shouldDeduct;
    if (shouldDeduct) l.confirmedUnits = nextUnits;
  }
  function syncTeacherAbsenceCompensation(
    l: Lesson,
    shouldCompensate: boolean,
  ) {
    const s = student(l.studentId);
    const existingCreditId = l.outcome?.compensatedCreditId;
    const existingUnits = l.outcome?.compensatedUnits;
    if (shouldCompensate) {
      if (existingCreditId) return { compensated: false, units: existingUnits ?? 0 };
      const compUnits = l.plannedUnits ?? scheduleUnits(l.duration) ?? 1;
      const creditId = credit(
        s,
        compUnits,
        "补偿",
        `${l.date} ${l.time} 老师缺席自动补偿 ${compUnits} 课时`,
        { lessonId: l.id },
      );
      if (l.outcome) {
        l.outcome.compensatedCreditId = creditId;
        l.outcome.compensatedUnits = compUnits;
      }
      event(
        "自动补偿",
        `${l.date} ${l.time} 老师缺席自动补偿 ${compUnits} 课时`,
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
      return { compensated: true, units: compUnits };
    }
    if (existingCreditId && existingUnits && existingUnits > 0) {
      try {
        credit(
          s,
          -existingUnits,
          "补偿退回",
          `${l.date} ${l.time} 更正课程结果收回原老师缺席补偿 ${existingUnits} 课时`,
          { lessonId: l.id },
        );
      } catch (err) {
        if (err instanceof Error && err.message === "套餐余额不足") {
          throw new Error(
            "套餐余额不足，无法收回原老师缺席补偿课时，请先核对课包与预约",
          );
        }
        throw err;
      }
      if (l.outcome) {
        delete l.outcome.compensatedCreditId;
        delete l.outcome.compensatedUnits;
      }
      event(
        "补偿退回",
        `${l.date} ${l.time} 更正课程结果收回原补偿 ${existingUnits} 课时`,
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
      return { reclaimed: true, units: existingUnits };
    }
    return { compensated: false, units: 0 };
  }
  function resolveStudentWaiver(
    l: Lesson,
    params: {
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
    },
  ) {
    const wantsWaiver =
      params.waiverMode === "entitlement" ||
      params.waiverMode === "leader_override" ||
      (params.waiverMode === undefined && Boolean(params.waived));
    if (!wantsWaiver) {
      return {
        waived: false,
        waiverType: undefined as "entitlement" | "leader_override" | undefined,
        waivedBy: undefined as string | undefined,
        waiverSummary: "",
      };
    }
    const entitlement = getStudentCancelEntitlement(data, l.studentId, l.id);
    if (params.waiverMode === "entitlement" && entitlement.remaining <= 0) {
      throw new Error("当前学员没有可用的新购免扣权益");
    }
    if (params.waiverMode !== "leader_override" && entitlement.remaining <= 0) {
      throw new Error(
        "当前学员新购免扣权益已用完，二次及以上免扣需教务组长或管理员特批",
      );
    }
    const waiverType: "entitlement" | "leader_override" =
      params.waiverMode === "leader_override"
        ? "leader_override"
        : "entitlement";
    const waivedBy = command.operator || "教务";
    const entitlementAfter =
      waiverType === "entitlement"
        ? Math.max(0, entitlement.remaining - 1)
        : undefined;
    const waiverSummary =
      waiverType === "entitlement"
        ? `（使用新购免扣权益，剩余 ${entitlementAfter} 次）`
        : "（教务组长特批免扣）";
    return {
      waived: true,
      waiverType,
      waivedBy,
      waiverSummary,
    };
  }
  function settleCancellation(
    l: Lesson,
    cancellation: NonNullable<Lesson["cancellation"]>,
    explicitCode?: LessonOutcomeCode,
    note?: string,
    explicitCategory?: LessonCancelCategory,
  ) {
    const { kind, responsibility, at, waived } = cancellation;
    const charge = cancellationCharge(l, responsibility, kind, waived, at);
    if (charge !== undefined && (charge > 0 || l.deducted)) deduct(l, charge > 0, charge || undefined);
    rememberLessonPay(data, l, recordedAt);
    const prevCompId = l.outcome?.compensatedCreditId;
    const prevCompUnits = l.outcome?.compensatedUnits;
    const derived = deriveCancelOutcome(l, {
      responsibility:
        responsibility === "老师" || responsibility === "学员"
          ? responsibility
          : "平台",
      kind,
      category: explicitCategory,
      at,
    });
    const code = explicitCode ?? derived.code;
    const category = normalizeCancelCategoryForCode(
      code,
      explicitCategory ?? derived.category,
    );
    l.cancellation = cancellation;
    l.status = "已取消";
    l.outcome = {
      code,
      ...(category ? { category } : {}),
      source:
        isTeacherCancelOutcomeCode(code) || isStudentCancelOutcomeCode(code)
          ? "system"
          : "manual",
      cancelledAt: at,
      ...(waived ? { waived: true } : {}),
      ...(cancellation.waiverType ? { waiverType: cancellation.waiverType } : {}),
      ...(waived && cancellation.waivedBy ? { waivedBy: cancellation.waivedBy } : {}),
      ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
      ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
      ...(note ? { note } : {}),
      updatedAt: recordedAt,
      updatedBy: command.operator || "教务",
    };
    syncTeacherAbsenceCompensation(l, false);
    return charge;
  }
  function resolveCancellationSettlement(
    l: Lesson,
    params: {
      responsibility: "学员" | "老师" | "平台";
      kind?: string;
      outcomeCategory?: LessonCancelCategory;
      cancelledAt?: string;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
      note?: string;
      strictWithin3h?: boolean;
    },
  ) {
    const matchingLeave =
      params.responsibility === "老师"
        ? findMatchingEffectiveLeaveForLesson(data.leaves, l)
        : undefined;
    const cancelAt =
      params.cancelledAt ||
      matchingLeave?.submittedAt ||
      new Date(schedulingNow()).toISOString();
    const leadMinutes =
      (Date.parse(l.date + "T" + l.time + ":00+08:00") - Date.parse(cancelAt)) /
      60000;
    if (!Number.isFinite(leadMinutes)) throw new Error("取消时间无效");

    const resolvedCategory =
      params.outcomeCategory ??
      mapCancelKindToCategory(params.kind, params.responsibility, leadMinutes);
    const effectiveResponsibility: "学员" | "老师" | "平台" =
      TEACHER_CANCEL_CATEGORIES.includes(resolvedCategory)
        ? "老师"
        : params.responsibility;
    const isCsBusinessAdjust = CS_BUSINESS_ADJUST_CATEGORIES.includes(resolvedCategory);
    const effectiveKind =
      params.kind ||
      LESSON_CANCEL_CATEGORY_META[resolvedCategory]?.legacyKind ||
      (effectiveResponsibility === "老师" ? "老师请假" : "学员请假");

    if (params.strictWithin3h && leadMinutes < LESSON_CANCEL_CUTOFF_MINUTES) {
      if (effectiveResponsibility === "老师") {
        throw new Error("距离开课不足 3 小时，老师侧不允许取消课程");
      }
      if (effectiveResponsibility === "平台") {
        throw new Error("距离开课不足 3 小时，不允许取消课程");
      }
      if (isCsBusinessAdjust) {
        throw new Error("距离开课不足 3 小时，不支持因换老师/换时间/停课/退费取消课程");
      }
      if (params.waiverMode === "none") {
        throw new Error(
          "距离开课不足 3 小时，学员取消仅支持使用新购免扣权益或教务组长/管理员特批免扣，不可扣课取消",
        );
      }
      const entitlement = getStudentCancelEntitlement(data, l.studentId, l.id);
      if (
        params.waiverMode === undefined &&
        !params.waived &&
        entitlement.remaining <= 0
      ) {
        throw new Error(
          "距离开课不足 3 小时且学员无可用免扣权益，不可取消（如需特批请联系教务组长或管理员）",
        );
      }
    }

    const isWithin3hStudentLeave =
      effectiveResponsibility === "学员" &&
      !isCsBusinessAdjust &&
      (resolvedCategory === "student_leave" ||
        resolvedCategory === "student_cancel") &&
      leadMinutes < LESSON_CANCEL_CUTOFF_MINUTES;

    const effectiveWaiverMode =
      params.strictWithin3h &&
      isWithin3hStudentLeave &&
      params.waiverMode === undefined &&
      !params.waived
        ? ("entitlement" as const)
        : params.waiverMode;

    const wantsWaiver =
      effectiveWaiverMode === "entitlement" ||
      effectiveWaiverMode === "leader_override" ||
      (effectiveWaiverMode === undefined && Boolean(params.waived));

    let waived = false;
    let waiverType: "entitlement" | "leader_override" | undefined;
    let waivedBy: string | undefined;
    let waiverSummary = "";
    if (isWithin3hStudentLeave && wantsWaiver) {
      const resolvedWaiver = resolveStudentWaiver(l, {
        waived: params.waived,
        waiverMode: effectiveWaiverMode,
      });
      waived = resolvedWaiver.waived;
      waiverType = resolvedWaiver.waiverType;
      waivedBy = resolvedWaiver.waiverType ? resolvedWaiver.waivedBy : undefined;
      waiverSummary = resolvedWaiver.waiverSummary;
    } else if (
      effectiveResponsibility !== "学员" &&
      !isWithin3hStudentLeave &&
      wantsWaiver
    ) {
      waived = Boolean(params.waived);
      if (waived) waivedBy = command.operator || "TM";
    } else if (
      effectiveResponsibility === "老师" &&
      matchingLeave?.waiveCancelPenalty
    ) {
      waived = true;
      waivedBy = matchingLeave.reviewedBy || matchingLeave.submittedBy || "TM";
    }
    const charge = params.kind || params.outcomeCategory
      ? settleCancellation(
          l,
          {
            kind: effectiveKind,
            at: cancelAt,
            responsibility: effectiveResponsibility,
            waived,
            ...(waiverType ? { waiverType } : {}),
            ...(waived && waivedBy ? { waivedBy } : {}),
          },
          undefined,
          params.note,
          resolvedCategory,
        )
      : undefined;
    return {
      charge,
      waiverType,
      waiverSummary,
    };
  }
  function applyStructuredLessonOutcome(
    l: Lesson,
    opts: {
      code: LessonOutcomeCode;
      category?: LessonCancelCategory;
      deduct?: boolean;
      units?: number;
      minutes?: number;
      cancelledAt?: string;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
      reason: string;
      incidentReason?: string;
      networkOutcome?: "正常完课" | "取消";
      source: "system" | "manual";
      preserveNote?: boolean;
    },
  ) {
    let code = opts.code;
    const prevCompId = l.outcome?.compensatedCreditId;
    const prevCompUnits = l.outcome?.compensatedUnits;
    const operator = command.operator || "教务";
    const trimmedReason = opts.reason.trim();

    if (
      opts.minutes !== undefined &&
      (!Number.isInteger(opts.minutes) || opts.minutes < 0)
    ) {
      throw new Error("请填写非负整数分钟");
    }
    if (code === "in_teacher_absent" && opts.deduct === true) {
      throw new Error("老师缺席不能扣课");
    }
    const timingErr = validateTeacherTimingMinutes(code, opts.minutes, l);
    if (timingErr) {
      throw new Error(timingErr);
    }

    // Re-derive tier if explicit cancellation timestamp is provided for teacher/student pre-cancel
    if (
      (isTeacherCancelOutcomeCode(code) || isStudentCancelOutcomeCode(code)) &&
      opts.cancelledAt &&
      !(opts.category && CS_BUSINESS_ADJUST_CATEGORIES.includes(opts.category))
    ) {
      const lead = computeLeadMinutes(l, opts.cancelledAt);
      if (lead === null) throw new Error("取消时间无效");
      code = isTeacherCancelOutcomeCode(code)
        ? deriveTeacherCancelOutcomeCode(lead)
        : deriveStudentCancelOutcomeCode(lead);
    }

    const meta = LESSON_OUTCOME_META[code];
    const resolvedCategory = normalizeCancelCategoryForCode(
      code,
      opts.category ?? l.outcome?.category,
    );
    delete l.classInAttendanceIssue;

    // 1. Pre-class cancellation outcomes
    if (isPreCancelOutcomeCode(code)) {
      const categoryMeta = resolvedCategory
        ? LESSON_CANCEL_CATEGORY_META[resolvedCategory]
        : undefined;
      const responsibility: "学员" | "老师" | "平台" =
        categoryMeta?.responsibility ??
        (isTeacherCancelOutcomeCode(code) ? "老师" : "学员");
      const kind =
        categoryMeta?.legacyKind ??
        (isTeacherCancelOutcomeCode(code) ? "老师请假" : "学员请假");
      const matchingLeave =
        responsibility === "老师"
          ? findMatchingEffectiveLeaveForLesson(data.leaves, l)
          : undefined;
      const fallbackLeadMs =
        code === "pre_teacher_cancel_24h"
          ? 12 * 3600_000
          : code === "pre_teacher_cancel_1_5d"
            ? 48 * 3600_000
            : code === "pre_teacher_leave_gt_5d"
              ? 6 * 24 * 3600_000
              : code === "pre_student_cancel_lt_3h"
                ? 60 * 60_000
                : 4 * 3600_000;
      const syntheticAt = new Date(
        Date.parse(`${l.date}T${l.time}:00+08:00`) - fallbackLeadMs,
      ).toISOString();
      const cancelAt =
        opts.cancelledAt ||
        (l.cancellation?.responsibility === responsibility && l.cancellation.at
          ? l.cancellation.at
          : matchingLeave?.submittedAt || syntheticAt);

      let waived = false;
      let waiverType: "entitlement" | "leader_override" | undefined;
      let waivedBy: string | undefined;
      let waiverSummary = "";
      if (code === "pre_student_cancel_lt_3h") {
        const preservedWaiver =
          opts.waiverMode === undefined &&
          opts.waived === undefined &&
          opts.deduct === undefined &&
          l.cancellation?.responsibility === "学员" &&
          l.cancellation.waived;
        if (preservedWaiver) {
          waived = true;
          waiverType = l.cancellation?.waiverType;
          waivedBy = l.cancellation?.waivedBy;
        } else if (
          opts.waiverMode === "entitlement" ||
          opts.waiverMode === "leader_override" ||
          opts.waived === true ||
          opts.deduct === false
        ) {
          if (opts.waiverMode === "none") {
            throw new Error(
              "学员 3 小时内取消默认扣课，不扣课必须使用新购免扣权益或教务组长特批",
            );
          }
          const w = resolveStudentWaiver(l, {
            waived: true,
            waiverMode: opts.waiverMode,
          });
          waived = w.waived;
          waiverType = w.waiverType;
          waivedBy = w.waivedBy;
          waiverSummary = w.waiverSummary;
        }
      } else if (responsibility === "老师") {
        const preserveTeacherWaiver =
          (l.cancellation?.responsibility === "老师" && l.cancellation.waived) ||
          Boolean(matchingLeave?.waiveCancelPenalty) ||
          Boolean(opts.waived);
        if (preserveTeacherWaiver) {
          waived = true;
          waivedBy =
            l.cancellation?.waivedBy ||
            matchingLeave?.reviewedBy ||
            operator;
        }
      }

      delete l.incident;
      const shouldDeduct =
        code === "pre_student_cancel_lt_3h" ? !waived : false;
      const chargeUnits = shouldDeduct
        ? (opts.units ?? l.plannedUnits ?? scheduleUnits(l.duration) ?? 1)
        : undefined;
      if (shouldDeduct || l.deducted) {
        deduct(l, shouldDeduct, chargeUnits);
      }
      rememberLessonPay(data, l, recordedAt);
      l.cancellation = {
        kind,
        responsibility,
        at: cancelAt,
        waived,
        ...(waiverType ? { waiverType } : {}),
        ...(waived && waivedBy ? { waivedBy } : {}),
      };
      l.status = "已取消";
      l.outcome = {
        code,
        ...(resolvedCategory ? { category: resolvedCategory } : {}),
        source: opts.source,
        cancelledAt: cancelAt,
        ...(waived ? { waived: true } : {}),
        ...(waiverType ? { waiverType } : {}),
        ...(waived && waivedBy ? { waivedBy } : {}),
        ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
        ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
        note: trimmedReason,
        updatedAt: recordedAt,
        updatedBy: operator,
      };
      syncTeacherAbsenceCompensation(l, false);
      if (!opts.preserveNote && trimmedReason) {
        l.note = `${trimmedReason}${waiverSummary}`;
      }
      return { code, category: resolvedCategory, waiverSummary, compensatedUnits: 0 };
    }

    // 2. Finalized non-cancelled outcomes ("完课", "课中异常", "课后异常")
    delete l.cancellation;
    let waived = false;
    let waiverType: "entitlement" | "leader_override" | undefined;
    let waivedBy: string | undefined;
    let waiverSummary = "";
    let shouldDeduct = supportsStudentWaiverCode(code)
      ? true
      : (opts.deduct ?? meta.defaultDeduct);

    if (
      code === "completed" ||
      code === "completed_student_late" ||
      code === "completed_student_early"
    ) {
      l.attendance =
        code === "completed_student_late"
          ? "学员迟到"
          : code === "completed_student_early"
            ? "学员早退"
            : "正常";
      l.attendanceFinal = { 老师: true, 学员: true };
      l.teacherAttendance = ["正常"];
      l.studentAttendance = [
        code === "completed_student_late"
          ? "迟到"
          : code === "completed_student_early"
            ? "早退"
            : "正常",
      ];
      delete l.incident;
      delete l.classInTeacherExceptionMinutes;
      delete l.classInTeacherLateMinutes;
      delete l.classInTeacherEarlyMinutes;
    } else if (
      code === "completed_teacher_late" ||
      code === "completed_teacher_early" ||
      code === "in_teacher_early"
    ) {
      if (code === "in_teacher_early") {
        shouldDeduct = opts.deduct ?? false;
      }
      const isLate = code === "completed_teacher_late";
      const label = isLate ? "老师迟到" : "老师早退";
      const tag = isLate ? "迟到" : "早退";
      (l.attendanceFinal ??= {}).老师 = true;
      (l.attendanceFinal ??= {}).学员 = true;
      l.attendance = label;
      l.teacherAttendance = [tag];
      if (!l.studentAttendance?.length || l.studentAttendance.includes("缺席")) {
        l.studentAttendance = ["正常"];
      }
      const resolvedMinutes =
        opts.minutes ??
        l.outcome?.minutes ??
        l.incident?.minutes ??
        (isLate ? l.classInTeacherLateMinutes : l.classInTeacherEarlyMinutes) ??
        l.classInTeacherExceptionMinutes;
      if (opts.source === "manual") {
        delete l.classInTeacherLateMinutes;
        delete l.classInTeacherEarlyMinutes;
        if (resolvedMinutes !== undefined) {
          l.classInTeacherExceptionMinutes = resolvedMinutes;
          if (isLate) l.classInTeacherLateMinutes = resolvedMinutes;
          else l.classInTeacherEarlyMinutes = resolvedMinutes;
        } else {
          delete l.classInTeacherExceptionMinutes;
        }
        l.incident = {
          reason: opts.incidentReason || meta.uiLabel,
          minutes: resolvedMinutes,
          note: trimmedReason,
          at: recordedAt,
          operator,
        };
      } else if (
        resolvedMinutes !== undefined &&
        l.classInTeacherExceptionMinutes === undefined
      ) {
        l.classInTeacherExceptionMinutes = resolvedMinutes;
      }
    } else if (code === "in_teacher_absent") {
      shouldDeduct = false;
      (l.attendanceFinal ??= {}).老师 = true;
      (l.attendanceFinal ??= {}).学员 = true;
      l.autoSettlementPaused = true;
      l.attendance = "老师缺席";
      l.teacherAttendance = ["缺席"];
      if (!l.studentAttendance?.length || l.studentAttendance.includes("缺席")) {
        l.studentAttendance = ["正常"];
      }
      if (opts.source === "manual") {
        delete l.classInTeacherExceptionMinutes;
        delete l.classInTeacherLateMinutes;
        delete l.classInTeacherEarlyMinutes;
        l.incident = {
          reason: opts.incidentReason || "老师缺席",
          note: trimmedReason,
          at: recordedAt,
          operator,
        };
      }
    } else if (code === "in_student_absent" || code === "in_both_absent") {
      const isBoth = code === "in_both_absent";
      (l.attendanceFinal ??= {}).老师 = true;
      (l.attendanceFinal ??= {}).学员 = true;
      l.autoSettlementPaused = true;
      l.attendance = isBoth ? "老师缺席" : "学员缺席";
      l.studentAttendance = ["缺席"];
      if (isBoth) {
        l.teacherAttendance = ["缺席"];
      } else if (
        !l.teacherAttendance?.length ||
        (opts.source === "manual"
          ? l.teacherAttendance.some((t) => t === "缺席" || t === "迟到" || t === "早退")
          : l.teacherAttendance.includes("缺席"))
      ) {
        l.teacherAttendance = ["正常"];
      }
      if (opts.source === "manual") {
        delete l.classInTeacherExceptionMinutes;
        delete l.classInTeacherLateMinutes;
        delete l.classInTeacherEarlyMinutes;
      }
      l.absenceNotice = "已送达";
      if (
        opts.waiverMode === "entitlement" ||
        opts.waiverMode === "leader_override" ||
        opts.waived === true ||
        opts.deduct === false
      ) {
        if (opts.waiverMode === "none") {
          throw new Error(
            "学员缺席默认扣课，不扣课必须使用新购免扣权益或教务组长特批",
          );
        }
        const w = resolveStudentWaiver(l, {
          waived: true,
          waiverMode: opts.waiverMode,
        });
        waived = w.waived;
        waiverType = w.waiverType;
        waivedBy = w.waivedBy;
        waiverSummary = w.waiverSummary;
        shouldDeduct = false;
      }
      if (opts.source === "manual") {
        l.incident = {
          reason: opts.incidentReason || (isBoth ? "老师学员缺席" : "学员缺席"),
          note: trimmedReason,
          at: recordedAt,
          operator,
        };
      }
    } else {
      // in_teacher_network | in_teacher_material | completed_student_network | post_error_*
      if (
        code === "in_teacher_network" ||
        code === "in_teacher_material" ||
        code.startsWith("post_error_")
      ) {
        shouldDeduct = opts.deduct ?? false;
      }
      l.attendance = "正常";
      l.attendanceFinal = { 老师: true, 学员: true };
      l.teacherAttendance = ["正常"];
      l.studentAttendance = ["正常"];
      delete l.classInTeacherExceptionMinutes;
      delete l.classInTeacherLateMinutes;
      delete l.classInTeacherEarlyMinutes;
      const derivedNetworkOutcome =
        code === "in_teacher_network" || code === "completed_student_network"
          ? opts.networkOutcome ?? (shouldDeduct ? "正常完课" : "取消")
          : undefined;
      l.incident = {
        reason: opts.incidentReason || meta.subLabel,
        note: trimmedReason,
        at: recordedAt,
        operator,
        ...(derivedNetworkOutcome ? { networkOutcome: derivedNetworkOutcome } : {}),
      };
    }

    const deductUnits = shouldDeduct
      ? (opts.units ?? l.confirmedUnits ?? l.plannedUnits ?? scheduleUnits(l.duration) ?? 1)
      : undefined;
    deduct(l, shouldDeduct, deductUnits);
    rememberLessonPay(data, l, recordedAt);
    l.status = "已完成";
    l.outcome = {
      code,
      source: opts.source,
      ...(opts.minutes !== undefined
        ? { minutes: opts.minutes }
        : code === "completed_teacher_late" ||
            code === "completed_teacher_early" ||
            code === "in_teacher_early"
          ? l.classInTeacherExceptionMinutes !== undefined
            ? { minutes: l.classInTeacherExceptionMinutes }
            : {}
          : {}),
      ...(waived ? { waived: true } : {}),
      ...(waiverType ? { waiverType } : {}),
      ...(waived && waivedBy ? { waivedBy } : {}),
      ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
      ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
      note: trimmedReason,
      updatedAt: recordedAt,
      updatedBy: operator,
    };
    const compResult = syncTeacherAbsenceCompensation(
      l,
      code === "in_teacher_absent",
    );
    const s = student(l.studentId);
    if (s.status === "待排课") s.status = "在读";
    s.lastLesson = l.date;
    if (!opts.preserveNote && trimmedReason) {
      l.note = `${trimmedReason}${waiverSummary}`;
    }
    return {
      code,
      category: undefined,
      waiverSummary,
      compensatedUnits: compResult.compensated ? compResult.units : 0,
    };
  }
  function notifyAbsence(l: Lesson, person: "学员" | "老师", at: string) {
    l.attendanceMessages ??= {};
    l.attendanceMessages[person] ??= at;
    if (person === "学员") l.absenceNotice = "已送达";
  }
  function notifyPostClassAbsence(l: Lesson, person: "学员" | "老师", at: string) {
    l.absenceNotifications ??= {};
    l.absenceNotifications[person] ??= at;
    if (person === "学员") l.absenceNotice = "已送达";
  }
  function canDeductLessonUnits(l: Lesson, targetUnits: number): boolean {
    if (!Number.isFinite(targetUnits) || targetUnits <= 0) return false;
    const previousUnits = l.deducted ? (l.confirmedUnits ?? 0) : 0;
    const needed = Math.round((targetUnits - previousUnits) * 1e8) / 1e8;
    if (needed <= 0) return true;
    const s = student(l.studentId);
    migratePackageBalances(data);
    if (l.orderId) {
      const order = data.orders?.find((o) => o.id === l.orderId);
      return Boolean(
        order && Math.round((order.balance - needed) * 1e8) / 1e8 >= 0,
      );
    }
    if (accountBalanceAlignmentIssue(data, s.id)) return false;
    const packages = (data.orders ?? []).filter((item) =>
      item.studentIds.includes(s.id),
    );
    if (packages.length > 1) return false;
    if (packages.length === 1) {
      return Math.round((packages[0].balance - needed) * 1e8) / 1e8 >= 0;
    }
    return Math.round((s.balance - needed) * 1e8) / 1e8 >= 0;
  }
  function finalizeAbsentLessonBySystem(
    l: Lesson,
    code: "in_student_absent" | "in_both_absent",
  ) {
    // 绝不发放老师缺席补偿课时（如之前曾判老师单缺席，收回补偿）
    syncTeacherAbsenceCompensation(l, false);
    const alreadySame = l.status === "已完成" && l.outcome?.code === code;
    const targetUnits =
      l.confirmedUnits ?? l.plannedUnits ?? scheduleUnits(l.duration) ?? 1;
    if (!canDeductLessonUnits(l, targetUnits)) {
      if (l.status === "未开始" || l.status === "已完成") l.status = "待确认";
      if (l.outcome?.code === "in_teacher_absent") delete l.outcome;
      l.autoSettlementPaused = false;
      return;
    }
    deduct(l, true, targetUnits);
    rememberLessonPay(data, l, recordedAt);
    l.status = "已完成";
    l.autoSettlementPaused = true;
    const label = LESSON_OUTCOME_META[code].uiLabel;
    const reasonText = `收到 ClassIn 最终考勤，系统自动判定为「${label}」并按默认规则扣课`;
    l.outcome = {
      code,
      source: command.operator === "ClassIn 回调" ? "system" : "manual",
      note: reasonText,
      updatedAt: recordedAt,
      updatedBy: command.operator || "系统",
    };
    const s = student(l.studentId);
    if (s.status === "待排课") s.status = "在读";
    s.lastLesson = l.date;
    if (!alreadySame) {
      event(
        "确认上课",
        [l.date + " " + l.time, "扣课", label, reasonText].join(" · "),
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
    }
  }
  function confirmAbsence(l: Lesson, person: "学员" | "老师") {
    (l.attendanceFinal ??= {})[person] = true;
    l.autoSettlementPaused = true;
    if (person === "老师") {
      l.teacherAttendance = ["缺席"];
      rememberLessonPay(data, l, recordedAt);
      const studentAlsoAbsent =
        l.studentAttendance?.includes("缺席") || l.attendance === "学员缺席";
      l.attendance = "老师缺席";
      if (studentAlsoAbsent) {
        // 师生双缺席：系统直接判定并按默认规则扣课（不发放老师缺席补偿），人工后续可更正免扣
        finalizeAbsentLessonBySystem(l, "in_both_absent");
        return;
      }
      deduct(l, false);
      l.status = "已完成";
      const prevCompId = l.outcome?.compensatedCreditId;
      const prevCompUnits = l.outcome?.compensatedUnits;
      l.outcome = {
        code: "in_teacher_absent",
        source: command.operator === "ClassIn 回调" ? "system" : "manual",
        ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
        ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
        updatedAt: recordedAt,
        updatedBy: command.operator || "系统",
      };
      syncTeacherAbsenceCompensation(l, true);
    } else {
      l.studentAttendance = ["缺席"];
      const teacherAlsoAbsent =
        l.teacherAttendance?.includes("缺席") || l.attendance === "老师缺席";
      l.attendance = teacherAlsoAbsent ? "老师缺席" : "学员缺席";
      if (teacherAlsoAbsent) {
        finalizeAbsentLessonBySystem(l, "in_both_absent");
      } else {
        // 学员缺席：系统直接判定并按默认规则扣课，人工后续可更正使用套餐免扣或特批免扣
        finalizeAbsentLessonBySystem(l, "in_student_absent");
      }
    }
  }
  switch (command.type) {
    case "lesson.attendance": {
      const l = lesson(command.id);
      const at = Date.parse(command.at);
      if (!Number.isFinite(at)) throw new Error("考勤时间无效");
      const previous = l.attendanceUpdates?.[command.person];
      if (l.attendanceFinal?.[command.person] || l.status === "已取消" || (previous && Date.parse(previous) >= at)) break;
      (l.attendanceUpdates ??= {})[command.person] = new Date(at).toISOString();
      if (command.result === "到堂") {
        const key = command.person === "老师" ? "teacherIn" : "studentIn";
        if (l.attendanceMessages?.[command.person]) {
          const tags = command.person === "老师" ? "teacherAttendance" : "studentAttendance";
          if (l[tags]?.includes("缺席")) delete l[tags];
          if (l.attendance === command.person + "缺席") l.attendance = "正常";
        }
        l[key] ||= new Date(at + 8 * 3600000).toISOString().slice(11, 16);
      } else if (command.result === "缺席") {
        notifyPostClassAbsence(l, command.person, command.at);
        confirmAbsence(l, command.person);
      } else {
        notifyAbsence(l, command.person, command.at);
      }
      break;
    }
    case "student.create": {
      const chineseName = command.student.chineseName.trim();
      if (!chineseName) throw new Error("请填写学生中文名");
      const profile = studentProfileSchema.parse({ ...command.student, chineseName, name: chineseName });
      profile.level = parseStudentLevelInput(profile.level);
      if ((profile.materialIds?.length ?? 0) > 1) throw new Error("每位学员仅支持选择一本学习教材");
      if (profile.materialIds?.some(id => !data.catalog.some(c => c.id === id && c.type === "教材" && c.enabled))) throw new Error("请选择教材目录中启用的教材");
      const activeBookName = profile.materialIds?.[0]
        ? data.catalog.find(c => c.id === profile.materialIds![0] && c.type === "教材")?.name || profile.material
        : profile.material;
      const s = studentSchema.parse({
        ...profile,
        material: activeBookName,
        id: nextStudentId(data.students),
        createdAt: DEMO_TODAY,
        balance: 0,
        historyStartDate: DEMO_TODAY,
        totalUnits: 0,
        legacyComplaints: "0",
        legacyCompensations: "0",
        legacyMissed: "0",
        orderStatus: "正常",
        status: "待排课",
        lastLesson: "",
      });
      data.students.unshift(s);
      event("新建学员", `为 ${s.name} 建立档案`, s.id);
      message = "学员档案已建立";
      break;
    }
    case "student.details.update": {
      const existing = student(command.id);
      const patch = studentEditableSchema
        .partial()
        .strict()
        .parse(command.patch);
      if (patch.level !== undefined) patch.level = parseStudentLevelInput(patch.level);
      for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
        if (
          JSON.stringify(existing[key]) !==
            JSON.stringify(command.expected[key])
        )
          throw new Error("这项资料已更新，请重新打开后核对再保存");
      }
      if (
        data.reports.some((report) => report.studentId === existing.id) &&
        ("material" in patch || "unit" in patch) &&
        !("materialIds" in patch)
      )
        throw new Error("已有课后进度，请更正对应课后记录");
      if (patch.chineseName !== undefined && !patch.chineseName.trim()) throw new Error("请填写学生中文名");
      if ((patch.materialIds?.length ?? 0) > 1) throw new Error("每位学员仅支持选择一本学习教材");
      if (patch.materialIds?.some(id => !existing.materialIds?.includes(id) && !data.catalog.some(c => c.id === id && c.type === "教材" && c.enabled))) throw new Error("请选择教材目录中启用的教材");
      const previousBookId = existing.materialIds?.[0] ?? "";
      const previousBookName = previousBookId
        ? data.catalog.find(c => c.id === previousBookId && c.type === "教材")?.name || existing.material
        : existing.material;
      Object.assign(existing, patch);
      if ("materialIds" in patch) {
        const nextBookId = patch.materialIds?.[0] ?? "";
        const nextBookName = nextBookId
          ? data.catalog.find(c => c.id === nextBookId && c.type === "教材")?.name || ""
          : "";
        existing.material = nextBookName;
        if (nextBookId !== previousBookId && previousBookId) {
          event("更换教材", `学习教材由「${previousBookName || "未设置"}」更换为「${nextBookName || "未设置"}」`, existing.id);
        }
      }
      existing.name = existing.chineseName || existing.englishName || existing.name;
      event("修改资料", "更新了学员资料", existing.id);
      break;
    }
    case "student.history.update": {
      const existing = student(command.id);
      if (!command.reason.trim()) throw new Error("请填写更正原因");
      const history = studentHistorySchema.parse(command.history);
      if (
        history.historyStartDate &&
        (!isScheduleDate(history.historyStartDate) ||
          history.historyStartDate > DEMO_TODAY)
      )
        throw new Error("统计起算日期不能晚于今天");
      const months = history.monthlyRecords.map((item) => item.month.trim());
      if (months.some((month) => !month))
        throw new Error("请填写历史记录的月份");
      if (new Set(months).size !== months.length)
        throw new Error("同一月份不能重复登记");
      const before = studentHistorySchema.parse(existing);
      Object.assign(existing, history);
      event(
        "更正历史资料",
        `${command.reason.trim()}；${(
          Object.keys(history) as (keyof typeof history)[]
        )
          .filter(
            (key) =>
              JSON.stringify(before[key]) !== JSON.stringify(history[key]),
          )
          .map((key) => {
            const labels: Record<keyof typeof history, string> = {
              historyStartDate: "统计起算日期",
              sourceSequence: "序号",
              purchaseDate: "买单日期",
              totalUnits: "历史购课课时",
              renewalStatus: "是否续课",
              scheduleText: "历史上课时间",
              frequencyText: "历史上课频次",
              firstLessonDate: "历史首课日期",
              legacyComplaints: "历史投诉次数",
              legacyCompensations: "历史补偿次数",
              legacyMissed: "历史被缺席次数",
              originalTeacher: "原老师",
              firstChangedTeacher: "首次换老师",
              secondChangedTeacher: "二次换老师",
              monthlyRecords: "历史月度记录",
            };
            const display = (value: unknown) => {
              if (Array.isArray(value))
                return (
                  value
                    .map(
                      (item) =>
                        `${item.month || "未填写月份"}：应上${item.planned ?? "未提供"}节、实上${item.actual ?? "未提供"}节${item.note ? `，${item.note}` : ""}`,
                    )
                    .join("；") || "未提供"
                );
              return value === "" || value == null ? "未提供" : String(value);
            };
            return `${labels[key]}：${display(before[key])} → ${display(history[key])}`;
          })
          .join("；")}`,
        existing.id,
        "",
        { relatedType: "student", relatedId: existing.id },
      );
      break;
    }
    case "student.profile": {
      const profile = studentProfileSchema.parse(command.profile);
      const existing = student(command.id);
      if (
        existing.teacherId &&
        teacherIdentity(profile.teacherName) !==
          teacherIdentity(existing.teacherName) &&
        teacherIdentity(profile.teacherName) !==
          teacherIdentity(
            data.teachers.find((teacher) => teacher.id === existing.teacherId)
              ?.name || "",
          )
      )
        throw new Error(
          "请通过办理换老师调整任课老师和后续课程，不能直接修改已关联的老师姓名",
        );
      if (
        profile.orderStatus !== existing.orderStatus &&
        serviceStatusForOrder(profile.orderStatus) !== existing.status
      )
        throw new Error("请通过停课、复课、结课或退款服务停用操作变更订单状态");
      if (profile.status !== existing.status)
        throw new Error("请通过停课、复课或结课操作变更学员状态");
      if (profile.teacherId !== existing.teacherId)
        throw new Error("请通过换老师操作调整任课老师和后续课程");
      const safe = studentEditableSchema.parse(profile);
      if (safe.level !== existing.level) safe.level = parseStudentLevelInput(safe.level);
      if (data.reports.some((report) => report.studentId === existing.id)) {
        safe.material = existing.material;
        safe.unit = existing.unit;
      }
      Object.assign(existing, safe);
      existing.name = existing.chineseName || existing.englishName || existing.name;
      event("修改资料", "更新了学员资料", command.id);
      break;
    }
    case "student.bindClassIn": {
      const learner = student(command.id);
      const phone = command.phone.trim(), uid = command.uid.trim();
      if (phone && !(/^1\d{10}$/.test(phone) || /^00\d{1,4}-\d+$/.test(phone) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(phone))) throw new Error("请填写有效的 ClassIn 注册手机号或邮箱");
      if (!/^[1-9]\d*$/.test(uid)) throw new Error("请填写有效的 ClassIn UID，并核实账号归属");
      const accounts = data.classInAccounts ??= [];
      let account = accounts.find(item => item.uid === uid) || (phone ? accounts.find(item => item.phone === phone) : undefined);

      if (phone && accounts.some(item => item !== account && item.phone === phone)) throw new Error("账号对应的 UID 不一致，请先核实");
      if (account?.uid && uid && account.uid !== uid) throw new Error("账号对应的 UID 不一致，请先核实");
      const source = accounts.find(a => a.studentIds.includes(learner.id));
      if (learner.classInChange) {
        if (learner.classInChange.error && learner.classInChange.uid === uid) { delete learner.classInChange.error; message = "已恢复账号更换处理"; break; }
        throw new Error("该学员正在更换账号，请先完成已有处理");
      }
      if (source?.uid && source.uid !== uid) {
        const issue = accountBalanceAlignmentIssue(data,learner.id) || (account?.studentIds[0] ? accountBalanceAlignmentIssue(data,account.studentIds[0]) : "");
        if (issue) throw new Error(issue);
        const lessonIds = cancelForRebooking(data, learner.id, "更换 ClassIn 账号，取消后重新排课");
        learner.classInChange = {phase:"canceling",uid,phone,lessonIds,sourceUid:source.uid,operator:command.operator || "教务"};
        event("更换 ClassIn 账号", `取消 ${lessonIds.length} 节原预约，确认取消后更换为 UID ${uid}；${source.studentIds.length > 1 ? "剩余课时留在原共享账号" : "剩余课时转入新账号"}`, learner.id);
        message = "已提交账号更换，等待原预约取消确认";
        break;
      }
      const { members } = sharedBalanceGroup(data, command.id);
      migratePackageBalances(data);
      const combinedMembers = [...new Set([...members, ...(account?.studentIds ?? [])])];
      const balanceIssue = accountBalanceReviewIssue(data, combinedMembers);
      if (balanceIssue) throw new Error(balanceIssue);
      if (!account) {account = {id:id(),phone,uid,studentIds:[]}; accounts.push(account);}
      if (phone) account.phone = phone;
      if (uid) account.uid = uid;
      for (const item of accounts) item.studentIds = item.studentIds.filter(id => !members.includes(id));
      account.studentIds.push(...members);
      migratePackageBalances(data);
      const sources = (data.orders ?? []).filter(order => order.studentIds.some(id => account!.studentIds.includes(id)));
      if (sources.some(order => order.studentIds.some(id => !account!.studentIds.includes(id)))) throw new Error("历史共享成员与账号不一致，请先核实历史余额");
      if (sources.length) {
        mergeBalanceSources(data, sources[0], sources, account.studentIds);
        sources[0].classInAccountId = account.id;
      }

      for (const id of members) event("ClassIn 账号", "更新学员账号绑定", id);
      break;
    }
    case "student.import": {
      if (command.batchId && data.importedBatches?.includes(command.batchId)) { message = "该批次已导入"; break; }
      const profiles = command.students.map((value) => {
        const parsed = studentProfileSchema.parse(value);
        parsed.level = normalizeStudentLevel(parsed.level);
        return parsed;
      });
      const keys = new Set<string>();
      for (const profile of profiles) {
        if (profile.importStudentId && !data.students.some(s => s.id === profile.importStudentId)) throw new Error("学员 ID 不存在，请核对");
        const key = profile.importStudentId || profile.roster?.key;
        if (key && keys.has(key))
          throw new Error(
            `导入文件中的学生「${profile.name}」标识重复，请先核对，避免重复导入`,
          );
        if (key) keys.add(key);
        const matches = studentImportMatches(data.students, profile);
        if (matches.length > 1)
          throw new Error(
            `学生「${profile.name}」匹配到多份档案，请先人工核对，未导入或覆盖任何资料`,
          );
        const existing = matches[0];
        if (!existing) {
          const issue = openingImportIssue(profile);
          if (issue) throw new Error(issue);
        }
        if (!existing && profile.roster && !profile.chineseName.trim())
          throw new Error(`学生「${profile.name}」缺少中文名，请核对后再导入`);
        if (existing && command.mode === "update") {
          const currentTeacherName = existing.teacherId
            ? data.teachers.find((teacher) => teacher.id === existing.teacherId)
                ?.name || existing.teacherName
            : existing.teacherName;
          if (
            teacherIdentity(currentTeacherName) !==
              teacherIdentity(profile.teacherName) &&
            (existing.teacherId ||
              existing.teacherName.trim() ||
              data.lessons.some(
                (lesson) =>
                  lesson.studentId === existing.id &&
                  lesson.status === "未开始",
              ))
          )
            throw new Error(
              `学生「${profile.name}」的上课老师发生变更，请先在档案办理换老师并核对后续课程，再重新导入；本次未覆盖任何资料`,
            );
        }
        if (
          matches.length &&
          command.mode === "update" &&
          profile.orderStatus &&
          profile.orderStatus !== matches[0].orderStatus &&
          (profile.roster ? profile.status : serviceStatusForOrder(profile.orderStatus)) !== matches[0].status
        )
          throw new Error(
            `学生「${profile.name}」的订单状态发生变更，请先通过服务操作处理，不能用导入覆盖`,
          );
      }
      const workbookFields = [
        "name",
        "phone",
        "material",
        "age",
        "preferences",
        "ageText",
        "sourceSequence",
        "groupName",
        "orderStatus",
        "purchaseDate",
        "teacherName",
        "scheduleText",
        "frequencyText",
        "firstLessonDate",
        "gender",
        "personality",
        "foreignTeacherExperience",
        "renewalStatus",
        "legacyComplaints",
        "legacyCompensations",
        "legacyMissed",
        "originalTeacher",
        "firstChangedTeacher",
        "secondChangedTeacher",
        "totalUnits",
      ] as const;
      const openingGroups = new Map((data.orders ?? []).flatMap(order =>
        order.openingGroup ? [[order.openingGroup, order] as const] : []));
      let added = 0,
        updated = 0,
        skipped = 0;
      for (const profile of profiles) {
        const existing = studentImportMatches(data.students, profile)[0];
        if (existing) {
          if (command.mode === "skip") {
            skipped++;
            continue;
          }
          if (!profile.orderStatus) profile.orderStatus = existing.orderStatus;
          if(profile.roster){
            existing.roster={...profile.roster, key: existing.roster?.key ?? profile.roster.key};
            existing.chineseName = profile.chineseName || existing.chineseName;
            existing.englishName = profile.englishName ?? existing.englishName;
            existing.name = existing.chineseName || existing.englishName || profile.name;
            for(const field of ["owner","teacherName","scheduleText","frequencyText","firstLessonDate","orderStatus","renewalStatus","phone","gender","age","ageText","level","personality","interests","foreignTeacherExperience","preferences","totalUnits"] as const)
              Object.assign(existing,{[field]:profile[field]});
            if (profile.ageGroup) existing.ageGroup = profile.ageGroup;
            if(!data.reports.some(report=>report.studentId===existing.id))existing.material=profile.material;
            updated++;continue;
          }
          const workbook = Object.fromEntries(
            workbookFields.map((key) => [key, profile[key]]),
          );
          if (data.reports.some((report) => report.studentId === existing.id))
            workbook.material = existing.material;
          Object.assign(existing, workbook);
          const importedMonths = new Set(
            profile.monthlyRecords.map((record) => record.month),
          );
          existing.monthlyRecords = [
            ...existing.monthlyRecords.filter(
              (record) => !importedMonths.has(record.month),
            ),
            ...profile.monthlyRecords,
          ];
          updated++;
        } else {
          migratePackageBalances(data);
          data.students.push(
            studentSchema.parse({
              ...profile,
              status: serviceStatusForOrder(profile.orderStatus),
              id: nextStudentId(data.students),
              balance: 0,
              createdAt: DEMO_TODAY,
              lastLesson: "",
            }),
          );
          const learner = data.students[data.students.length - 1];
          const balance = profile.openingBalance!;
          const shared = profile.openingGroup && openingGroups.get(profile.openingGroup);
          if (shared) {
            if (shared.balance !== balance) throw new Error(`共享课包「${profile.openingGroup}」的剩余课时不一致`);
            if (shared.classInAccountId) throw new Error(`共享课包「${profile.openingGroup}」已绑定账号，请通过学员账号绑定办理成员变更`);
            shared.studentIds.push(learner.id);
          } else {
            const order = createOpeningPackage(data, learner, balance);
            if (profile.openingGroup) {
              order.openingGroup = profile.openingGroup;
              openingGroups.set(profile.openingGroup, order);
            }
            data.credits.push({id: id(), studentId: learner.id, orderId: order.id, date: DEMO_TODAY,
              type: "期初余额", units: balance, balance, note: "学员导入登记期初课时", operator: command.operator || "教务"});
          }
          learner.balance = balance;
          added++;
        }
      }
      event(
        "导入学员",
        `新增 ${added} 位，更新 ${updated} 位，跳过 ${skipped} 位`,
      );
      if (command.batchId) (data.importedBatches ??= []).push(command.batchId);
      message = `已导入：新增 ${added} 位，更新 ${updated} 位，跳过 ${skipped} 位`;
      break;
    }
    case "student.scheduleIntent.update": {
      const intent = scheduleIntentSchema.parse(command.intent);
      if (!isScheduleDate(intent.startDate) || intent.startDate < DEMO_TODAY)
        throw new Error("请选择今天或以后的有效开始日期");
      if (
        intent.windows.some(
          (w) => minutes(w.end) - minutes(w.start) < intent.duration,
        )
      )
        throw new Error("意向时间范围需能容纳一节完整课程");
      if (intent.materialIds && intent.materialIds.length > 1) throw new Error("本次排课只能选择一本教材");
      if (intent.materialIds && (!intent.materialIds.length || intent.materialIds.some(id => !studentMaterials(data, student(command.studentId)).some(c => c.id === id)))) throw new Error("请选择学员登记的学习教材");
      if (intent.unlimited || intent.dailyLimit) intent.planId = id();
      if (intent.unlimited) {
        const units = scheduleUnits(intent.duration, intent.unitsPerLesson);
        if (!units) throw new Error("请填写每节预计扣课数");
        const credits = getScheduleCredits(data, command.studentId, 0, units);
        if (credits.error) throw new Error(credits.error);
        if (credits.affordableLessons < 1) throw new Error("剩余课时不足一节");
        intent.targetLessons = credits.affordableLessons;
        intent.weeks = Math.ceil(intent.targetLessons / intent.frequency);
      } else delete intent.targetLessons;
      student(command.studentId).scheduleIntent = intent;
      event(
        "更新排课意向",
        "保存了学员独立的意向时间与排课需求",
        command.studentId,
      );
      message = "排课意向已保存";
      break;
    }
    case "student.edit": {
      if (
        data.reports.some((report) => report.studentId === command.id) &&
        ("material" in command.patch || "unit" in command.patch)
      )
        throw new Error("已有课后进度，请更正对应课后记录");
      const existing = student(command.id);
      const patch =
        command.patch.level !== undefined
          ? { ...command.patch, level: parseStudentLevelInput(command.patch.level) }
          : command.patch;
      Object.assign(existing, patch);
      existing.name = existing.chineseName || existing.englishName || existing.name;
      event("修改资料", "更新了学员资料", command.id);
      break;
    }
    case "credit.deduct": {
      const s = student(command.studentId);
      const order = packageFor(s, command.orderId);
      const before = order?.balance ?? s.balance;
      if (s.status === "退费")
        throw new Error("退费学员的课包已冻结，请先办理复课");
      if (!Number.isFinite(command.units) || command.units <= 0)
        throw new Error("扣减课时必须为大于 0 的有效数值");
      if (!command.reason.trim()) throw new Error("请填写扣减原因");
      const credits = getScheduleCredits(data, s.id, 0, 1, order?.id);
      if (credits.error) throw new Error(credits.error);
      if (command.units > credits.available)
        throw new Error(`扣减课时不能超过可排课余额：剩余 ${before} 课时，已预约占用 ${credits.reserved} 课时，可扣减 ${credits.available} 课时`);
      const after = Math.round((before - command.units) * 1e8) / 1e8;
      const creditId = credit(
        s,
        -command.units,
        "手动扣减",
        command.reason.trim(),
        { orderId: order?.id },
      );
      event(
        "手动扣减",
        `扣减 ${command.units} 课时，余额 ${before} → ${after}；${command.reason.trim()}`,
        s.id,
        "",
        { relatedType: "credit", relatedId: creditId },
      );
      message = `已扣减 ${command.units} 课时，剩余 ${after} 课时`;
      break;
    }
    case "survey.issue": {
      const s = student(command.id);
      if (s.surveyToken) throw new Error("学员已有固定问卷链接");
      s.surveyToken = command.token || crypto.randomUUID();
      s.surveySecret = command.secret;
      if (s.surveySubmittedAt) s.surveyPreviousSubmittedAt = s.surveySubmittedAt;
      delete s.surveySubmittedAt;
      break;
    }
    case "survey.submit": {
      const s = required(data.students.find(s=>s.surveyToken===command.token && !!command.token),"问卷链接已失效");
      if(s.surveySubmittedAt && (!command.revision || !command.submittedAt || command.submittedAt <= s.surveySubmittedAt)) throw new Error("问卷已提交");
      const answers=studentSurveyAnswers.parse(command.answers);
      const previousProfile = studentSurveyPrefill(s);
      s.surveyOriginal = answers;
      s.surveySubmittedAt = command.submittedAt || recordedAt;
      delete s.surveyPreviousSubmittedAt;
      s.personality = answers.personality;
      if ("chineseName" in answers) {
        if (command.nameEdited !== false || !s.chineseName) {
          s.chineseName = answers.chineseName;
          s.name = answers.chineseName;
        }
        s.gender = answers.gender;
        s.level = normalizeStudentLevel(answers.level);
        s.ageGroup = answers.ageGroup;
        s.membershipDuration = answers.membership;
        s.listeningHours = answers.listening;
        s.preferredLessonTime = answers.times;
        s.learningNotes = answers.needs;
        if (s.age == null && (!s.ageText || matchingSurveyOptions.ageGroup.some((option) => option === s.ageText)))
          s.ageText = answers.ageGroup;
        if (answers.interests.length || previousProfile.interests.length)
          s.interests = answers.interests.join("、");
        if (answers.experience || previousProfile.experience)
          s.foreignTeacherExperience = answers.experience === "没有" ? "无" : answers.experience;
      } else {
        Object.assign(s, {age: answers.age, ageText: String(answers.age), level: normalizeStudentLevel(answers.level),
          interests: answers.interests, foreignTeacherExperience: answers.experience, preferences: answers.needs});
        if (answers.material && !data.reports.some(r => r.studentId === s.id)) s.material = answers.material;
      }
      event("学员问卷","收到学员资料",s.id);
      break;
    }
    case "slot.release": {
      data.slotLocks=data.slotLocks?.filter(lock=>lock.studentId!==command.studentId); break;
    }
    case "slot.lock": {
      student(command.studentId);
      if(!command.slots.length || !Number.isFinite(Date.parse(command.expiresAt)) || Date.parse(command.expiresAt)<=operationsNow())throw new Error("请设置有效的保留时间");
      const canOverrideLock = canAccountOverrideBookingRules(
        data,
        command.operatorAccountId,
      );
      if (command.overrideBookingRules && !canOverrideLock) {
        throw new Error("你没有突破约课时间限制的权限");
      }
      const lockRuleSummary = evaluateBookingTimeRulesForSlots(
        data,
        command.slots,
        { nowMs: schedulingNow(), canOverride: canOverrideLock },
      );
      if (lockRuleSummary.blockedItems.length > 0) {
        const firstBlocked = lockRuleSummary.blockedItems[0]!;
        throw new Error(
          `${firstBlocked.date} ${firstBlocked.time}：${firstBlocked.evaluation.blockReason}`,
        );
      }
      if (lockRuleSummary.requiresOverride && !command.overrideBookingRules) {
        const firstOverride = lockRuleSummary.overrideItems[0]!;
        throw new Error(
          `${firstOverride.date} ${firstOverride.time}：${firstOverride.evaluation.reasons[0]}，请确认特批后再保留档期`,
        );
      }
      const slotLockCheck = evaluateTeacherSlotLocksForSlots(data, command.slots, {
        duration: command.duration,
        actorAccountId: command.operatorAccountId,
      });
      if (slotLockCheck.blockedItems.length > 0) {
        const firstBlocked = slotLockCheck.blockedItems[0]!;
        throw new Error(
          `${firstBlocked.date} ${firstBlocked.time}：${firstBlocked.evaluation.blockReason}`,
        );
      }
      data.slotLocks=(data.slotLocks||[]).filter(lock=>Date.parse(lock.expiresAt)>operationsNow() && lock.studentId!==command.studentId);
      for(const slot of command.slots){
        const reasons=isAvailable(data,slot.teacherId,slot.date,slot.time,command.duration,command.studentId,undefined,false,command.manual);
        if(reasons.length)throw new Error(reasons[0]);
        data.slotLocks.push({...slot,studentId:command.studentId,duration:command.duration,expiresAt:command.expiresAt,operator:command.operator||"教务"});
      }
      const expiresBeijing = new Date(Date.parse(command.expiresAt) + 8 * 3600_000)
        .toISOString()
        .slice(0, 16)
        .replace("T", " ");
      event("锁定档期",`保留 ${command.slots.length} 个时段至 ${expiresBeijing}`,command.studentId);
      break;
    }
    case "teacherSlotLock.lock": {
      const t = teacher(command.teacherId);
      if (t.status === "已离职" || t.status === "待离职" || t.offboarding) {
        throw new Error("该老师已发起离职或已离职，不可设置锁课");
      }
      const uniqueSlots = dedupeSlotCoords(command.slots);
      if (!uniqueSlots.length) throw new Error("请至少选择一个需要锁定的课节");
      const nowMs = schedulingNow();
      for (const slot of uniqueSlots) {
        if (!isScheduleDate(slot.date) || !isHalfHourClock(slot.time)) {
          throw new Error(`课节时间格式无效：${slot.date} ${slot.time}`);
        }
        if (slot.date < DEMO_TODAY || bookingSlotStartMs(slot.date, slot.time) <= nowMs) {
          throw new Error(`${slot.date} ${slot.time} 已过开课时间，不可锁课`);
        }
        if (!isRegularTime(t, slot.date, slot.time, 30)) {
          throw new Error(`${slot.date} ${slot.time} 不在 ${t.name} 的开放上课时间内，无法锁课`);
        }
        if (hasActiveLessonAtSlot(data.lessons, t.id, slot.date, slot.time)) {
          throw new Error(`${slot.date} ${slot.time} 已有排课，不可锁课`);
        }
      }
      const applyFollowing = Boolean(command.applyFollowing);
      const note = command.note?.trim() ?? "";
      const minLockDate = uniqueSlots[0]!.date;
      const bookedSlots = applyFollowing
        ? data.lessons
            .filter(
              (l) =>
                l.teacherId === t.id &&
                l.status !== "已取消" &&
                l.date >= minLockDate,
            )
            .flatMap((l) =>
              halfHourSlotsForLesson(l.time, l.duration).map((blockTime) => ({
                date: l.date,
                time: blockTime,
              })),
            )
        : undefined;
      const result = applyLockSlots(data.teacherSlotLocks ?? [], {
        teacherId: t.id,
        slots: uniqueSlots,
        applyFollowing,
        note,
        operator: command.operator || "管理员",
        operatorAccountId: command.operatorAccountId,
        at: recordedAt,
        createId: id,
        bookedSlots,
      });
      data.teacherSlotLocks = result.locks;
      data.teacherSlotLockLogs = [
        {
          id: id(),
          teacherId: t.id,
          action: "lock",
          applyFollowing,
          slots: uniqueSlots,
          note,
          operator: command.operator || "管理员",
          operatorAccountId: command.operatorAccountId,
          at: recordedAt,
        },
        ...(data.teacherSlotLockLogs ?? []),
      ];
      const slotPreview = uniqueSlots
        .slice(0, 3)
        .map((s) => `${s.date} ${s.time}`)
        .join("、");
      const suffix = uniqueSlots.length > 3 ? ` 等 ${uniqueSlots.length} 节` : "";
      event(
        "锁课",
        `锁定 ${t.name} ${slotPreview}${suffix}${applyFollowing ? "（含后续同一时段）" : ""}${note ? `；${note}` : ""}`,
        "",
        t.id,
      );
      const skipParts: string[] = [];
      if (result.skippedBooked.length) {
        skipParts.push(`已自动跳过 ${result.skippedBooked.length} 节已排课程`);
      }
      if (result.skippedAssigned.length) {
        skipParts.push(`已保留 ${result.skippedAssigned.length} 处既有分配未覆盖`);
      }
      const skippedHint = skipParts.length ? `（${skipParts.join("，")}）` : "";
      message = `已锁定 ${uniqueSlots.length} 节课程${applyFollowing ? "（含后续同一时段）" : ""}${skippedHint}`;
      break;
    }
    case "teacherSlotLock.unlockAssign": {
      const t = teacher(command.teacherId);
      if (t.status === "已离职" || t.status === "待离职" || t.offboarding) {
        throw new Error("该老师已发起离职或已离职，不可解锁分配课节");
      }
      const uniqueSlots = dedupeSlotCoords(command.slots);
      if (!uniqueSlots.length) throw new Error("请至少选择一个课节");
      const nowMs = schedulingNow();
      for (const slot of uniqueSlots) {
        if (!isScheduleDate(slot.date) || !isHalfHourClock(slot.time)) {
          throw new Error(`课节时间格式无效：${slot.date} ${slot.time}`);
        }
        if (slot.date < DEMO_TODAY || bookingSlotStartMs(slot.date, slot.time) <= nowMs) {
          throw new Error(`${slot.date} ${slot.time} 已过开课时间，不可解锁分配`);
        }
        if (!isRegularTime(t, slot.date, slot.time, 30)) {
          throw new Error(`${slot.date} ${slot.time} 不在 ${t.name} 的开放上课时间内`);
        }
      }
      const assigneeCheck = validateSlotLockAssignee(
        data,
        t,
        command.assignedToAccountId,
      );
      if (!assigneeCheck.ok) throw new Error(assigneeCheck.error);
      const mode = command.mode ?? "unlock";
      const applyFollowing = Boolean(command.applyFollowing);
      const note = command.note?.trim() ?? "";
      const result = applyUnlockAssignSlots(data.teacherSlotLocks ?? [], {
        teacherId: t.id,
        slots: uniqueSlots,
        applyFollowing,
        mode,
        assignedToAccountId: assigneeCheck.account.id,
        assignedToName: assigneeCheck.account.name,
        note,
        operator: command.operator || "管理员",
        operatorAccountId: command.operatorAccountId,
        at: recordedAt,
        createId: id,
      });
      data.teacherSlotLocks = result.locks;
      data.teacherSlotLockLogs = [
        {
          id: id(),
          teacherId: t.id,
          action: mode === "reassign" ? "reassign" : "unlock_assign",
          applyFollowing,
          slots: uniqueSlots,
          ...(result.sourceAccountId ? { fromAccountId: result.sourceAccountId } : {}),
          ...(result.sourceAccountName ? { fromAccountName: result.sourceAccountName } : {}),
          toAccountId: assigneeCheck.account.id,
          toAccountName: assigneeCheck.account.name,
          note,
          operator: command.operator || "管理员",
          operatorAccountId: command.operatorAccountId,
          at: recordedAt,
        },
        ...(data.teacherSlotLockLogs ?? []),
      ];
      const slotPreview = uniqueSlots
        .slice(0, 3)
        .map((s) => `${s.date} ${s.time}`)
        .join("、");
      const suffix = uniqueSlots.length > 3 ? ` 等 ${uniqueSlots.length} 节` : "";
      const eventType = mode === "reassign" ? "改派锁课" : "解锁分配";
      event(
        eventType,
        `${mode === "reassign" ? "改派" : "解锁并分配"} ${t.name} ${slotPreview}${suffix}${applyFollowing ? "（含后续同一时段）" : ""} → ${assigneeCheck.account.name}${note ? `；${note}` : ""}`,
        "",
        t.id,
      );
      const skippedHint = result.skippedOtherAssigned.length
        ? `（已跳过 ${result.skippedOtherAssigned.length} 处已分配给其他人员的课节）`
        : "";
      message =
        mode === "reassign"
          ? `已改派 ${uniqueSlots.length} 节课程给 ${assigneeCheck.account.name}${applyFollowing ? "（含后续同一时段）" : ""}`
          : `已解锁 ${uniqueSlots.length} 节课程并分配给 ${assigneeCheck.account.name}${applyFollowing ? "（含后续同一时段）" : ""}${skippedHint}`;
      break;
    }
    case "teacherSlotLock.relock": {
      const t = teacher(command.teacherId);
      const uniqueSlots = dedupeSlotCoords(command.slots);
      if (!uniqueSlots.length) throw new Error("请至少选择一个已分配课节");
      const nowMs = schedulingNow();
      for (const slot of uniqueSlots) {
        if (!isScheduleDate(slot.date) || !isHalfHourClock(slot.time)) {
          throw new Error(`课节时间格式无效：${slot.date} ${slot.time}`);
        }
        if (slot.date < DEMO_TODAY || bookingSlotStartMs(slot.date, slot.time) <= nowMs) {
          throw new Error(`${slot.date} ${slot.time} 已过开课时间，不可操作`);
        }
      }
      const applyFollowing = Boolean(command.applyFollowing);
      const note = command.note?.trim() ?? "";
      const result = applyRelockSlots(data.teacherSlotLocks ?? [], {
        teacherId: t.id,
        slots: uniqueSlots,
        applyFollowing,
        note,
        operator: command.operator || "管理员",
        operatorAccountId: command.operatorAccountId,
        at: recordedAt,
        createId: id,
      });
      data.teacherSlotLocks = result.locks;
      data.teacherSlotLockLogs = [
        {
          id: id(),
          teacherId: t.id,
          action: "relock",
          applyFollowing,
          slots: uniqueSlots,
          ...(result.sourceAccountId ? { fromAccountId: result.sourceAccountId } : {}),
          ...(result.sourceAccountName ? { fromAccountName: result.sourceAccountName } : {}),
          note,
          operator: command.operator || "管理员",
          operatorAccountId: command.operatorAccountId,
          at: recordedAt,
        },
        ...(data.teacherSlotLockLogs ?? []),
      ];
      const slotPreview = uniqueSlots
        .slice(0, 3)
        .map((s) => `${s.date} ${s.time}`)
        .join("、");
      const suffix = uniqueSlots.length > 3 ? ` 等 ${uniqueSlots.length} 节` : "";
      event(
        "收回锁课",
        `取消分配并重新锁定 ${t.name} ${slotPreview}${suffix}${applyFollowing ? "（含后续同一时段）" : ""}${note ? `；${note}` : ""}`,
        "",
        t.id,
      );
      message = `已取消分配并重新锁定 ${uniqueSlots.length} 节课程${applyFollowing ? "（含后续同一时段）" : ""}`;
      break;
    }
    case "teacherSlotLock.release": {
      const t = teacher(command.teacherId);
      const uniqueSlots = dedupeSlotCoords(command.slots);
      if (!uniqueSlots.length) throw new Error("请至少选择一个已锁定课节");
      const nowMs = schedulingNow();
      for (const slot of uniqueSlots) {
        if (!isScheduleDate(slot.date) || !isHalfHourClock(slot.time)) {
          throw new Error(`课节时间格式无效：${slot.date} ${slot.time}`);
        }
        if (slot.date < DEMO_TODAY || bookingSlotStartMs(slot.date, slot.time) <= nowMs) {
          throw new Error(`${slot.date} ${slot.time} 已过开课时间，不可操作`);
        }
      }
      const applyFollowing = Boolean(command.applyFollowing);
      const note = command.note?.trim() ?? "";
      const result = applyReleaseSlots(data.teacherSlotLocks ?? [], {
        teacherId: t.id,
        slots: uniqueSlots,
        applyFollowing,
        note,
        operator: command.operator || "管理员",
        operatorAccountId: command.operatorAccountId,
        at: recordedAt,
        createId: id,
      });
      data.teacherSlotLocks = result.locks;
      data.teacherSlotLockLogs = [
        {
          id: id(),
          teacherId: t.id,
          action: "release",
          applyFollowing,
          slots: uniqueSlots,
          note,
          operator: command.operator || "管理员",
          operatorAccountId: command.operatorAccountId,
          at: recordedAt,
        },
        ...(data.teacherSlotLockLogs ?? []),
      ];
      const slotPreview = uniqueSlots
        .slice(0, 3)
        .map((s) => `${s.date} ${s.time}`)
        .join("、");
      const suffix = uniqueSlots.length > 3 ? ` 等 ${uniqueSlots.length} 节` : "";
      event(
        "释放锁课",
        `取消锁课并恢复公开可约 ${t.name} ${slotPreview}${suffix}${applyFollowing ? "（含后续同一时段）" : ""}${note ? `；${note}` : ""}`,
        "",
        t.id,
      );
      message = `已取消 ${uniqueSlots.length} 节锁课并恢复公开可约${applyFollowing ? "（含后续同一时段）" : ""}`;
      break;
    }
    case "order.join": {
      migratePackageBalances(data);
      const member = student(command.studentId);
      const order = required(data.orders?.find(item => item.id === command.orderId), "找不到套餐订单");
      if (member.status === "退费") throw new Error("退费学员不能共享课时");
      const group = sharedBalanceGroup(data, member.id, order.id);
      const { account, issue, unbound } = sharedClassIn(data, group.members);
      if (issue) throw new Error(issue);
      if (!account || unbound.length) throw new Error("请通过关联同一个 ClassIn 账号共享课时");
      const reviewIssue = accountBalanceReviewIssue(data, group.members);
      if (reviewIssue) throw new Error(reviewIssue);
      if (group.sources.length === 1 && order.studentIds.includes(member.id)) {
        message = "已共享这份课时余额";
        break;
      }
      mergeBalanceSources(data, order, group.sources, group.members);
      event("共享课时", `共享余额 ${group.balance} 课时，共 ${group.members.length} 位学员`, member.id);
      message = "已共享课时余额";
      break;
    }
    case "order.buy": {
      migratePackageBalances(data);
      const buyer = student(command.studentId);
      const alignmentIssue = accountBalanceAlignmentIssue(data, buyer.id);
      if (alignmentIssue) throw new Error(alignmentIssue);
      const members = [...new Set(data.classInAccounts?.find(account => account.studentIds.includes(buyer.id))?.studentIds ?? command.studentIds)];
      if (!command.id.trim() || !members.includes(buyer.id)) throw new Error("请选择学员和套餐");
      const isNewPurchase = ["新购", "购课"].includes(command.kind);
      if (isNewPurchase ? ![72, 144].includes(command.units) : !Number.isFinite(command.units) || command.units <= 0)
        throw new Error(isNewPurchase ? "新购请选择 72 或 144 课时套餐" : "请填写大于 0 的有效课时数");
      const date = businessDate(command.date);
      if (members.length > 1) {
        const { account, unbound, issue } = sharedClassIn(data, members);
        if (!account || unbound.length) throw new Error("请先关联同一个 ClassIn 账号，再共同购课");
        if (issue) throw new Error(issue);
      }
      for (const member of members) {
        const s = student(member);
        if (s.status === "退费") throw new Error("退费学员不能加入新订单");
      }
      const orders = data.orders ??= [];
      if (orders.some(o => o.id === command.id) || data.credits.some(row => row.purchaseId === command.id)) { message = "订单已登记"; break; }
      orders.push({id:command.id,studentIds:members,units:command.units,balance:command.units,date,kind:command.kind,channel:buyer.channel,project:buyer.project});
      data.credits.unshift({
        id:id(),studentId:buyer.id,orderId:command.id,purchaseId:command.id,purchaseStudentIds:[...members],
        date,type:command.kind,units:command.units,balance:command.units,note:command.note,operator:command.operator || "教务",recordedAt,
        ...(buyer.channel ? { channel: buyer.channel } : {}),
        ...(buyer.project ? { project: buyer.project } : {}),
        ...(command.amount !== undefined ? { amount: command.amount } : {}),
        ...(command.occurredAt ? { occurredAt: command.occurredAt } : {}),
      });
      if (command.kind === "续费") data.credits[0].renewalPayRuleVersion = data.payRuleChanges?.length ?? 0;
      const sources = orders.filter(order => order.studentIds.some(id => members.includes(id)));
      if (sources.length > 1) mergeBalanceSources(data, sources[0], sources, members);
      event("套餐订单", `登记 ${command.units} 课时，${members.length} 位学员共用`, buyer.id);
      break;
    }
    case "credit.add": {
      const s = student(command.studentId);
      const purchase = ["购课", "新购", "充值", "续费"].includes(command.kind);
      if (purchase && command.purchaseId && data.credits.some(row => row.purchaseId === command.purchaseId)) {
        message = "订单已登记";
        break;
      }
      const source = packageFor(s, command.orderId);
      if (!Number.isFinite(command.units) || command.units <= 0)
        throw new Error("课时数需为大于 0 的有效数值");
      if (["补偿", "赠送"].includes(command.kind) && !command.note.trim())
        throw new Error("请填写补偿或赠送的原因");
      if (s.status === "退费")
        throw new Error("退费学员的课包已冻结，请先办理复课");
      if (
        command.amount !== undefined &&
        (!Number.isFinite(command.amount) || command.amount < 0)
      )
        throw new Error("充值金额需为非负数，未知可留空");
      const date = businessDate(command.date || DEMO_TODAY);
      if (command.feedbackId) {
        const related = feedback(command.feedbackId);
        if (related.studentId !== s.id)
          throw new Error("补偿关联的反馈不属于这位学生");
        if (
          command.kind === "补偿" &&
          data.credits.some(
            (entry) =>
              entry.studentId === s.id &&
              entry.type === "补偿" &&
              entry.feedbackId === related.id,
          )
        )
          throw new Error("这条反馈已有补偿记录，请先核对，避免重复加课时");
      }
      if (
        command.referralId &&
        !data.referrals.some(
          (referral) =>
            referral.id === command.referralId &&
            (referral.studentId === s.id ||
              referral.referrerStudentId === s.id),
        )
      )
        throw new Error("关联转介绍关系不属于这位学生");
      const creditId = credit(s, command.units, command.kind, command.note, {
        date,
        orderId:source?.id, amount: command.amount,
        feedbackId: command.feedbackId,
        referralId: command.referralId,
        occurredAt: command.occurredAt,
      });
      const entry = data.credits[0];
      if (purchase) {
        if (command.kind === "续费") entry.renewalPayRuleVersion = data.payRuleChanges?.length ?? 0;
        entry.purchaseId = command.purchaseId || entry.id;
        entry.purchaseStudentIds = [...(source?.studentIds ?? [s.id])];
      }
      event(
        command.kind,
        `增加 ${command.units} 课时，剩余 ${entry.balance} 课时`,
        s.id,
        "",
        { relatedType: "credit", relatedId: creditId },
      );
      message = `已加 ${command.units} 课时，剩余 ${entry.balance} 课时`;
      break;
    }
    case "student.lifecycle": {
      const s = student(command.studentId);
      if (!command.reason.trim()) throw new Error("请填写本次变更原因");
      s.status = command.status;
      s.orderStatus = studentOrderStatus(command.status);
      if (command.status === "在读" && s.serviceStopResults.length) {
        event(
          "历史停用结果",
          s.serviceStopResults
            .map(
              (result) => `${result.step}：${result.status}，${result.detail}`,
            )
            .join("；"),
          s.id,
        );
        s.serviceStopResults = [];
      }
      if (["退费", "停课", "结课"].includes(command.status)) {
        const blocking = findStudentLifecycleBlockingLessons(
          data,
          s.id,
          command.status,
          schedulingNow(),
        );
        if (blocking.length > 0) {
          const preview = blocking
            .slice(0, 3)
            .map((l) => `${l.date} ${l.time}`)
            .join("、");
          throw new Error(
            `${command.status === "退费" ? "当前学员（含共享账号关联学员）" : "当前学员"}仍有 ${blocking.length} 节未开始课程（如 ${preview}），请先取消相关课程后再办理${command.status}`,
          );
        }
      }
      if (command.status === "退费") {
        s.serviceStopResults = [
          {
            step: "固定安排",
            status: "本地模拟完成",
            detail: "该学员已停止继续排课，原表上课安排保留供历史查询。",
          },
          {
            step: "未来课程",
            status: "本地模拟完成",
            detail: "已确认无未开始课程。",
          },
          {
            step: "候课名单",
            status: "待确认范围",
            detail: "外部候课名单待核实，需确认停用范围。",
          },
          {
            step: "服务权限",
            status: "待确认范围",
            detail: "已停止本地排课，外部账号权限待核实。",
          },
        ];
      }
      event(command.status, command.reason, s.id);
      if (command.status === "退费")
        data.events[0].serviceStopResults = structuredClone(
          s.serviceStopResults,
        );
      message = `已${command.status}${command.simulateFailure ? "，部分课程尚未更新，请到上课记录重新更新" : ""}`;
      break;
    }
    case "referral.add": {
      const referred = student(command.studentId);
      const referrer = student(command.referrerStudentId);
      if (referred.id === referrer.id)
        throw new Error("介绍人与被介绍学生不能是同一人");
      if (
        data.referrals.some(
          (item) =>
            item.studentId === referred.id &&
            item.referrerStudentId === referrer.id,
        )
      )
        throw new Error("这组转介绍关系已经登记，请勿重复添加");
      data.referrals.unshift({
        id: id(),
        studentId: referred.id,
        referrerStudentId: referrer.id,
        date: businessDate(command.date),
        note: command.note.trim(),
        operator: command.operator || "教务",
        recordedAt,
      });
      event(
        "转介绍",
        `${referrer.name} 介绍 ${referred.name}${command.note ? `，${command.note}` : ""}`,
        referred.id,
      );
      message = "转介绍关系已登记，未自动增加课时";
      break;
    }
    case "task.add": {
      student(command.studentId);
      if (!command.title.trim()) throw new Error("请填写待办事项");
      const task = addTask({
        studentId: command.studentId,
        title: command.title.trim(),
        owner: command.owner,
        dueDate: command.dueDate ? businessDate(command.dueDate) : "",
        note: command.note?.trim(),
        sourceType: "manual",
      });
      if (task)
        event("新增待办", task.title, task.studentId, "", {
          relatedType: "task",
          relatedId: task.id,
        });
      message = "待办已登记";
      break;
    }
    case "task.complete": {
      const task = required(
        data.tasks.find((item) => item.id === command.id),
        "找不到这条待办",
      );
      if (task.status === "已完成")
        throw new Error("这条待办已经完成，请勿重复提交");
      if (task.sourceType === "teacher" && task.sourceId?.startsWith("offboard-notice:"))
        throw new Error("请前往老师学员列表勾选「老师离职通知」完成此待办");
      if (task.rebooking) throw new Error("请先完成对应课程的重新安排，系统会自动完成此待办");
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      task.status = "已完成";
      task.result = command.result?.trim() || "";
      task.completedAt = recordedAt;
      task.completedBy = command.operator || "教务";
      task.completedByAccountId = command.operatorAccountId;
      task.completedByRoleId = actorAccount?.roleId;
      if (task.sourceType === "teacher" && task.sourceId?.startsWith("leave:")) {
        const leaveId = task.sourceId.slice("leave:".length).split(":")[0] || "";
        const leaveRecord = leaveId
          ? data.leaves.find(
              (lv) =>
                lv.id === leaveId &&
                (lv.status === "已登记" || lv.status === "已通过"),
            )
          : undefined;
        if (leaveRecord && !leaveRecord.csResolvedAt) {
          const siblingTasks = data.tasks.filter(
            (item) =>
              item.sourceType === "teacher" &&
              item.sourceId === `leave:${leaveRecord.id}`,
          );
          if (
            siblingTasks.length > 0 &&
            siblingTasks.every((item) => item.status === "已完成")
          ) {
            const csHandledTasks = siblingTasks.filter(
              (item) => item.result !== "后台已取消老师请假，无需按请假处理",
            );
            if (csHandledTasks.length > 0) {
              const handledStudentIds = new Set(
                csHandledTasks.map((item) => item.studentId).filter(Boolean),
              );
              const handledLessonIds = new Set(
                csHandledTasks
                  .flatMap((item) => item.lessonIds ?? [])
                  .filter(Boolean),
              );
              const operators = [
                ...new Set(
                  csHandledTasks
                    .map((item) => item.completedBy?.trim())
                    .filter((name): name is string => Boolean(name)),
                ),
              ];
              leaveRecord.csResolvedAt = recordedAt;
              leaveRecord.csResolvedBy = command.operator || "教务";
              leaveRecord.csResolvedStudentCount =
                handledStudentIds.size || csHandledTasks.length;
              leaveRecord.csResolvedLessonCount =
                handledLessonIds.size || leaveRecord.affectedLessonIds?.length || 0;
              if (operators.length > 0) {
                leaveRecord.csResolvedOperators = operators;
              }
            }
          }
        }
      }
      event(
        "完成待办",
        `${task.title}${task.result ? `：${task.result}` : ""}`,
        task.studentId,
        "",
        { relatedType: "task", relatedId: task.id },
      );
      message = "待办已完成";
      break;
    }
    case "student.courseReminder.preview": {
      const learner = student(command.studentId);
      const course = lesson(command.lessonId);
      if (course.studentId !== learner.id)
        throw new Error("这节课不属于当前学员");
      if (["停课", "结课", "退费"].includes(learner.status)) {
        message = "当前服务已暂停，不生成课程提醒";
        break;
      }
      if (
        command.kind === "before" &&
        (course.status !== "未开始" || course.date < DEMO_TODAY)
      )
        throw new Error("请选择尚未开始的后续课程");
      if (command.kind === "feedback" && !canSubmitLessonReport(course))
        throw new Error("请选择已经结束的课程");
      const title = command.kind === "before" ? "课前准备提醒" : "跟进课后反馈";
      const tutor = teacher(course.teacherId);
      const task = addTask({
        studentId: learner.id,
        title,
        sourceType: "reminder",
        sourceId: `course:${command.kind}:${course.id}`,
        lessonIds: [course.id],
        note: `${course.date} ${course.time} · ${tutor.name}${course.material ? ` · ${course.material}` : ""}。${command.kind === "before" ? "请核对教材与上课安排。" : "请核对教学反馈并跟进学员。"}`,
      });
      if (task)
        event("课程服务提醒", task.note, learner.id, tutor.id, {
          relatedType: "task",
          relatedId: task.id,
        });
      message = task ? "课程跟进待办已生成" : "已有相同课程待办，请勿重复生成";
      break;
    }
    case "student.reminder.preview": {
      const learner = student(command.studentId);
      if (!Number.isFinite(command.threshold) || command.threshold < 0)
        throw new Error("请填写提醒条件");
      if (["停课", "结课", "退费"].includes(learner.status)) {
        message = "当前服务已暂停，不生成跟进提醒";
        break;
      }
      let basis = "",
        courseIds: string[] = [];
      if (command.kind === "balance") {
        if (learner.balance > command.threshold) {
          message = "当前课时未达到本次提醒条件";
          break;
        }
        basis = `剩余 ${learner.balance} 课时，提醒阈值为 ${command.threshold} 课时。`;
      } else {
        if (
          !Number.isInteger(command.lookbackDays) ||
          !command.lookbackDays ||
          command.lookbackDays < 1 ||
          !Number.isInteger(command.threshold) ||
          command.threshold < 1
        )
          throw new Error("请填写观察天数和缺席节数");
        const start = addDays(DEMO_TODAY, -command.lookbackDays + 1);
        const missed = data.lessons.filter(
          (item) =>
            item.studentId === learner.id &&
            item.date >= start &&
            item.date <= DEMO_TODAY &&
            ["已完成", "缺席"].includes(item.status) &&
            item.attendance === "学员缺席",
        );
        if (missed.length < command.threshold) {
          message = "已确认出勤未达到本次提醒条件";
          break;
        }
        courseIds = missed.map((item) => item.id);
        basis = `最近 ${command.lookbackDays} 天已确认缺席 ${missed.length} 节，提醒阈值为 ${command.threshold} 节。请核实原因。`;
      }
      const task = addTask({
        studentId: learner.id,
        title: command.kind === "balance" ? "跟进剩余课时" : "核实近期出勤",
        note: basis,
        sourceType: "reminder",
        sourceId: `${DEMO_TODAY}:${command.kind}:${command.threshold}:${command.lookbackDays || ""}`,
        lessonIds: courseIds,
      });
      if (task)
        event("跟进提醒", basis, learner.id, "", {
          relatedType: "task",
          relatedId: task.id,
        });
      message = task ? "跟进待办已生成" : "已有相同跟进待办，请勿重复生成";
      break;
    }
    case "service.add": {
      if (!command.content.trim()) throw new Error("请填写回访内容");
      const learner = student(command.studentId);
      const pendingRenewalForVisit = command.markNotRenewing
        ? findActivePendingRenewalForStudent(data, command.studentId)
        : undefined;
      const notRenewedReasonForVisit = command.notRenewedReason?.trim() || "";
      let earlyNotRenewingRecord:
        | ReturnType<typeof createEarlyNotRenewingRecord>
        | undefined;
      if (command.markNotRenewing) {
        if (!notRenewedReasonForVisit) {
          throw new Error("请填写不续费原因");
        }
        if (!pendingRenewalForVisit) {
          if (findActiveNotRenewingForStudent(data, command.studentId)) {
            throw new Error("当前学员本轮已标记为不续费");
          }
          earlyNotRenewingRecord = createEarlyNotRenewingRecord(
            data,
            command.studentId,
            {
              reason: notRenewedReasonForVisit,
              operator: command.operator || "教务",
              operatorAccountId: command.operatorAccountId,
              recordedAt,
              today: DEMO_TODAY,
            },
          );
        }
      }
      if (command.stars !== undefined) {
        if (!Number.isInteger(command.stars) || command.stars < 1 || command.stars > 5)
          throw new Error("请评 1 至 5 星");
        if (
          command.classStatusStars !== undefined &&
          (!Number.isInteger(command.classStatusStars) ||
            command.classStatusStars < 1 ||
            command.classStatusStars > 5)
        )
          throw new Error("上课状态请评 1 至 5 星");
        const screenshots = command.screenshots ?? [];
        const legacyEvidence = command.evidence?.trim() || "";
        if (
          [1, 2, 5].includes(command.stars) &&
          screenshots.length === 0 &&
          !legacyEvidence
        ) {
          throw new Error("1、2、5 星回访请至少上传 1 张反馈截图");
        }
        const stage = command.stage?.trim() || "月度回访";
        const visitMonth = command.month?.trim() || DEMO_TODAY.slice(0, 7);
        if (!isValidVisitMonth(visitMonth)) {
          throw new Error("请选择有效的回访月份");
        }
        if (
          command.tags?.some(
            (tag) => !(VISIT_TAGS as readonly string[]).includes(tag.trim()),
          )
        ) {
          throw new Error("包含无效的回访标签");
        }
        const normalizedTags = normalizeVisitTags(command.tags);
        const summaryLabel =
          command.stage && !command.tags
            ? stage
            : `${visitMonth}${normalizedTags.length ? `（${normalizedTags.join("、")}）` : ""}`;
        event(
          "回访",
          `${summaryLabel} · 综合 ${command.stars} 星${command.classStatusStars !== undefined ? ` · 上课状态 ${command.classStatusStars} 星` : ""} · ${command.content}`,
          command.studentId,
        );
        data.events[0].visit = {
          stars: command.stars,
          ...(command.classStatusStars !== undefined
            ? { classStatusStars: command.classStatusStars }
            : {}),
          stage,
          month: visitMonth,
          ...(normalizedTags.length ? { tags: normalizedTags } : {}),
          text: command.content,
          evidence: screenshots[0]?.dataUrl || legacyEvidence,
          ...(screenshots.length ? { screenshots } : {}),
        };
        learner.visitSummary = applyVisitEventToSummary(
          learner.visitSummary,
          data.events[0],
        );
      } else {
        event(
          "回访",
          command.content +
            (command.satisfaction ? ` · 满意度：${command.satisfaction}` : ""),
          command.studentId,
        );
      }
      message = "回访已记录";
      if (command.markNotRenewing && pendingRenewalForVisit) {
        markRenewalRecordNotRenewing(
          pendingRenewalForVisit,
          notRenewedReasonForVisit,
          command.studentId,
          `回访后标记本轮不续费（原因：${notRenewedReasonForVisit}）`,
        );
        message = "已添加回访并标记为不续费";
      } else if (command.markNotRenewing && earlyNotRenewingRecord) {
        (data.renewals ??= []).unshift(earlyNotRenewingRecord);
        event(
          "标记不续费",
          `回访后提前标记本轮不续费（原因：${notRenewedReasonForVisit}）`,
          command.studentId,
          "",
          { relatedType: "student", relatedId: command.studentId },
        );
        message = "已添加回访并标记为不续费";
      }
      break;
    }
    case "renewal.markNotRenewing": {
      const reason = command.reason.trim();
      if (!reason) throw new Error("请填写不续费原因");
      student(command.studentId);
      const record = (data.renewals ?? []).find((r) => r.id === command.renewalId);
      if (
        !record ||
        (record.studentId !== command.studentId &&
          !record.studentIds.includes(command.studentId))
      ) {
        throw new Error("找不到对应的续费记录");
      }
      if (record.status !== "待续费") {
        throw new Error("仅待续费状态的学员可标记不续费");
      }
      markRenewalRecordNotRenewing(
        record,
        reason,
        command.studentId,
        `第 ${record.cycleNo} 轮标记为不续费（原因：${reason}）`,
      );
      message = "已标记为不续费";
      break;
    }
    case "renewal.restorePending": {
      student(command.studentId);
      const record = (data.renewals ?? []).find((r) => r.id === command.renewalId);
      if (
        !record ||
        (record.studentId !== command.studentId &&
          !record.studentIds.includes(command.studentId))
      ) {
        throw new Error("找不到对应的续费记录");
      }
      if (record.status !== "不续费") {
        throw new Error("仅不续费状态的记录可恢复待续费");
      }
      const memberIds = record.studentIds.length ? record.studentIds : [record.studentId];
      const hasActiveMember = memberIds.some((sid) => {
        const member = data.students.find((item) => item.id === sid);
        return Boolean(member && !["停课", "结课", "退费"].includes(member.status));
      });
      if (!hasActiveMember) {
        throw new Error("当前学员已停课/结课/退费，请先恢复在读后再恢复待续费");
      }
      record.status = "待续费";
      delete record.notRenewedAt;
      delete record.notRenewedDate;
      delete record.notRenewedMonth;
      delete record.notRenewedReason;
      delete record.notRenewedBy;
      delete record.notRenewedByAccountId;
      delete record.reentryAfterBalance;
      event(
        "恢复待续费",
        `第 ${record.cycleNo} 轮从不续费恢复为待续费`,
        command.studentId,
        "",
        { relatedType: "student", relatedId: command.studentId },
      );
      message = "已恢复为待续费";
      break;
    }
    case "lesson.plannedUnits.update": {
      const item = lesson(command.id);
      if (item.deducted || !["未开始", "待确认", "缺席"].includes(item.status))
        throw new Error("仅可核实尚未扣课的课程占用");
      const units = scheduleUnits(item.duration, command.plannedUnits);
      if (units === undefined || !Number.isFinite(units) || units <= 0)
        throw new Error("请填写有效的预计扣课数");
      item.plannedUnits = units;
      event(
        "核实排课占用",
        `预计占用 ${units} 课时`,
        item.studentId,
        item.teacherId,
      );
      message = "课程占用课时已核实";
      break;
    }
    case "lesson.schedule": {
      const accountIssue = schedulingBookingIssue(data, command.studentId, command.slots.map(slot => slot.teacherId ?? command.teacherId));
      if (accountIssue) throw new Error(accountIssue);
      migratePackageBalances(data);
      const s = student(command.studentId);
      if ((command.scheduleRevision ?? 0) !== (s.scheduleRevision ?? 0)) throw new Error("排课关系已变更，请重新生成课程计划");
      if (command.schedulePlanId || (command.selectionMode && s.scheduleIntent?.planId)) {
        const plan = s.scheduleIntent;
        if (!plan?.planId || command.schedulePlanId !== plan.planId) throw new Error("排课方案已更新，请重新打开方案");
        if (command.selectionMode !== "manual") {
          const counts = new Map<string, number>();
          const booked = data.lessons.filter(l => l.schedulePlanId === plan.planId && l.studentId === s.id && l.status !== "已取消");
          for (const l of booked) counts.set(l.date, (counts.get(l.date) ?? 0) + 1);
          for (const slot of command.slots) {
            const count = (counts.get(slot.date) ?? 0) + 1;
            if (plan.dailyLimit && count > plan.dailyLimit) throw new Error(`${slot.date} 已达到本方案每天最多 ${plan.dailyLimit} 节的限制`);
            counts.set(slot.date, count);
          }
          if (plan.unlimited && booked.length + command.slots.length > plan.targetLessons!) throw new Error("已超过本方案的新增目标");
        }
      }
      const timeOnly = command.schedulingMode === "flex" || command.selectionMode === "manual";
      if (["停课", "结课", "退费"].includes(s.status))
        throw new Error("请先为学员办理复课，再安排课程");
      if (!command.slots.length) throw new Error("请至少选择一个上课时间");
      if (![25, 50, 55, 120].includes(command.duration))
        throw new Error("请选择可用的上课时长");
      const plannedUnits = scheduleUnits(
        command.duration,
        command.plannedUnits,
      );
      const credits = getScheduleCredits(
        data,
        s.id,
        command.slots.length,
        plannedUnits ?? NaN,
      );
      if (credits.error) throw new Error(credits.error);
      const unique = new Set(command.slots.map((s) => s.date + s.time));
      if (unique.size !== command.slots.length)
        throw new Error("选择的时间有重复");
      if (new Set(command.slots.map(slot => slot.material ?? command.material)).size > 1)
        throw new Error("本次排课只能选择一本教材");
      const scheduleNowMs = schedulingNow();
      const canOverrideBooking = canAccountOverrideBookingRules(
        data,
        command.operatorAccountId,
      );
      if (command.overrideBookingRules && !canOverrideBooking) {
        throw new Error("你没有突破约课时间限制的权限");
      }
      const bookingRuleSummary = evaluateBookingTimeRulesForSlots(
        data,
        command.slots.map((slot) => ({
          teacherId: slot.teacherId ?? command.teacherId,
          date: slot.date,
          time: slot.time,
        })),
        { nowMs: scheduleNowMs, canOverride: canOverrideBooking },
      );
      if (bookingRuleSummary.blockedItems.length > 0) {
        const firstBlocked = bookingRuleSummary.blockedItems[0]!;
        throw new Error(
          `${firstBlocked.date} ${firstBlocked.time}：${firstBlocked.evaluation.blockReason}`,
        );
      }
      if (bookingRuleSummary.requiresOverride && !command.overrideBookingRules) {
        const firstOverride = bookingRuleSummary.overrideItems[0]!;
        throw new Error(
          `${firstOverride.date} ${firstOverride.time}：${firstOverride.evaluation.reasons[0]}，请确认特批后再约课`,
        );
      }
      if (
        bookingRuleSummary.requiresNearTermAck &&
        !command.nearTermAcknowledged
      ) {
        throw new Error(
          "所选课程距开课不足 2 小时，时间很临近，请务必通知 TM 和老师确认后再约课",
        );
      }
      const slotLockSummary = evaluateTeacherSlotLocksForSlots(
        data,
        command.slots.map((slot) => ({
          teacherId: slot.teacherId ?? command.teacherId,
          date: slot.date,
          time: slot.time,
        })),
        {
          duration: command.duration,
          actorAccountId: command.operatorAccountId,
        },
      );
      if (slotLockSummary.blockedItems.length > 0) {
        const firstBlocked = slotLockSummary.blockedItems[0]!;
        throw new Error(
          `${firstBlocked.date} ${firstBlocked.time}：${firstBlocked.evaluation.blockReason}`,
        );
      }
      for (const [slotIndex,slot] of command.slots.entries()) {
        const t = teacher(slot.teacherId ?? command.teacherId);
        const teamIssue = teacherTeamMatchIssue(data, s, t);
        if (teamIssue) throw new Error(teamIssue);
        const material = slot.material ?? command.material;
        const materialIssue = materialMatchIssue(data, s, t, material);
        if (materialIssue) throw new Error(materialIssue);
        if (command.selectionMode === "recommended") {
          const blocked = teacherFit(data, s, t).blocked;
          if (blocked.length) throw new Error(blocked[0]);
        }
        const outside = !isRegularTime(
          t,
          slot.date,
          slot.time,
          command.duration,
        );
        const confirmed = slot.confirmedTeacher ?? command.confirmedTeacher;
        requireOutsideTimeConfirmation(outside);
        if (slot.date < DEMO_TODAY) throw new Error("不能安排已经过去的课程");
        const reasons = isAvailable(
          data,
          t.id,
          slot.date,
          slot.time,
          command.duration,
          s.id,
          undefined,
          false,
          timeOnly,
        );
        if (reasons.length)
          throw new Error(`${slot.date} ${slot.time}：${reasons[0]}`);
        const slotRuleEval = bookingRuleSummary.items[slotIndex]?.evaluation;
        const slotLockEval = slotLockSummary.items[slotIndex]?.evaluation;
        const slotLockMeta = slotLockEval
          ? buildSlotLockMetaFromEvaluation(slotLockEval, command.operator)
          : undefined;
        const hasRuleNotice = Boolean(
          slotRuleEval &&
            (slotRuleEval.nearTerm ||
              slotRuleEval.within30m ||
              slotRuleEval.preFirstLesson ||
              slotRuleEval.noLessonAfterCutoff),
        );
        const made: Lesson = {
          id: id(),
          studentId: s.id,
          orderId: credits.allocations[slotIndex],
          requiresScreenshot: DEFAULT_REQUIRE_POST_CLASS_PHOTO,
          schedulePlanId: command.schedulePlanId,
          teacherId: t.id,
          ...(command.kind === "固定课" && !slot.extra
            ? {
                fixedOrigin: slot.fixedOrigin || {
                  date: slot.date,
                  time: slot.time,
                },
              }
            : {}),
          date: slot.date,
          time: slot.time,
          duration: command.duration,
          kind: slot.extra ? "临时课" : command.kind,
          ...(slot.extra ? { scheduleExtra: true } : {}),
          status: "未开始",
          attendance: "正常",
          deducted: false,
          plannedUnits,
          sync: "已同步",
          syncReason: "",
          material,
          note: "",
          teacherIn: "",
          teacherOut: "",
          studentIn: "",
          studentOut: "",
          leaveFlag: false,
          conflict: false,
          ...(t.needConfirm && confirmed
            ? { confirmation: confirmation(command.confirmationNote) }
            : {}),
          ...(hasRuleNotice && slotRuleEval
            ? {
                bookingRuleMeta: {
                  ...(slotRuleEval.nearTerm ? { nearTerm: true } : {}),
                  ...(slotRuleEval.within30m
                    ? { overrideWithin30m: true }
                    : {}),
                  ...(slotRuleEval.preFirstLesson
                    ? {
                        overridePreFirstLesson: true,
                        firstLessonTime: slotRuleEval.firstLessonTime,
                      }
                    : {}),
                  ...(slotRuleEval.noLessonAfterCutoff
                    ? { overrideNoLessonAfterCutoff: true }
                    : {}),
                  leadMinutes: Math.max(1, Math.ceil(slotRuleEval.leadMinutes)),
                  at: recordedAt,
                  operator: command.operator || "教务",
                  operatorAccountId: command.operatorAccountId,
                },
              }
            : {}),
          ...(slotLockMeta ? { slotLockMeta } : {}),
        };
        data.lessons.push(made);
        const replacement = data.tasks.filter(task => task.studentId === s.id)
          .flatMap(task => task.rebooking?.slots ?? [])
          .find(slot => slot.duration === made.duration && (!slot.lessonId || data.lessons.some(l => l.id === slot.lessonId && l.status === "已取消")));
        if (replacement) replacement.lessonId = made.id;
        if(data.slotLocks)data.slotLocks=data.slotLocks.filter(lock=>!(lock.studentId===s.id && lock.teacherId===t.id && lock.date===slot.date && lock.time===slot.time));
      }
      if (command.kind === "固定课") {
        s.teacherId = command.slots[0].teacherId ?? command.teacherId;
        s.teacherName = teacher(s.teacherId).name;
      }
      const bookingAuditNotes: string[] = [];
      if (bookingRuleSummary.overrideItems.length > 0) {
        bookingAuditNotes.push(
          `管理员特批突破约课限制 ${bookingRuleSummary.overrideItems.length} 节`,
        );
      }
      if (bookingRuleSummary.nearTermItems.length > 0) {
        bookingAuditNotes.push(
          `含 ${bookingRuleSummary.nearTermItems.length} 节临近开课确认`,
        );
      }
      const assignedUsedCount = slotLockSummary.items.filter(
        (item) => item.evaluation.isAssignedToSelf,
      ).length;
      if (assignedUsedCount > 0) {
        bookingAuditNotes.push(`使用已解锁分配课节 ${assignedUsedCount} 节`);
      }
      event(
        "排课",
        `安排 ${command.slots.length} 节${command.kind}${bookingAuditNotes.length ? `（${bookingAuditNotes.join("；")}）` : ""}`,
        s.id,
        command.teacherId,
      );
      for (const tid of new Set(command.slots.map((slot) => slot.teacherId ?? command.teacherId))) {
        const teacherItems = bookingRuleSummary.items.filter(
          (item) => item.teacherId === tid,
        );
        const count = teacherItems.length;
        const first = teacherItems[0];
        const hasUrgent = teacherItems.some(
          (item) => item.evaluation.within30m || item.evaluation.nearTerm,
        );
        const hasPreFirst = teacherItems.some(
          (item) => item.evaluation.preFirstLesson,
        );
        const hasNoLessonOverride = teacherItems.some(
          (item) => item.evaluation.noLessonAfterCutoff,
        );
        const title = hasUrgent
          ? "【临近加课】新课程安排"
          : hasPreFirst
            ? "【首节前加课】新课程安排"
            : hasNoLessonOverride
              ? "【无课日加课】新课程安排"
              : "新课程安排";
        const body = hasUrgent
          ? `${s.name} · 已安排 ${count} 节临近新课${first ? `（首节 ${first.date} ${first.time}）` : ""}，请尽快确认上课准备`
          : hasPreFirst
            ? `${s.name} · 已安排 ${count} 节新课${first ? `（首节 ${first.date} ${first.time}，早于原当日首节课）` : ""}，请注意调整上线与打卡时间`
            : hasNoLessonOverride
              ? `${s.name} · 已安排 ${count} 节新课${first ? `（首节 ${first.date} ${first.time}，当日原无已约课）` : ""}，请注意查收并按时上线打卡`
              : `${s.name} · 已安排 ${count} 节新课${first ? `（首节 ${first.date} ${first.time}）` : ""}`;
        const titleEn = hasUrgent
          ? "[Urgent] New Lesson Scheduled"
          : hasPreFirst
            ? "[Earlier Start] New Lesson Scheduled"
            : hasNoLessonOverride
              ? "[New Booking] New Lesson Scheduled"
              : "New Lesson Scheduled";
        const bodyEn = hasUrgent
          ? `${s.name} · ${count} urgent new ${count === 1 ? "lesson" : "lessons"} scheduled${first ? ` (first: ${first.date} ${first.time})` : ""}. Please prepare as soon as possible.`
          : hasPreFirst
            ? `${s.name} · ${count} new ${count === 1 ? "lesson" : "lessons"} scheduled${first ? ` (first: ${first.date} ${first.time}, earlier than your previous first lesson)` : ""}. Please adjust your clock-in time accordingly.`
            : hasNoLessonOverride
              ? `${s.name} · ${count} new ${count === 1 ? "lesson" : "lessons"} scheduled${first ? ` (first: ${first.date} ${first.time}; you previously had no lessons scheduled for that day)` : ""}. Please check your schedule and clock in on time.`
              : `${s.name} · ${count} new ${count === 1 ? "lesson" : "lessons"} scheduled${first ? ` (first: ${first.date} ${first.time})` : ""}.`;
        pushTeacherMessage(
          tid,
          "academic",
          title,
          body,
          "/schedule",
          undefined,
          {
            topic: "schedule",
            titleEn,
            bodyEn,
          },
        );
      }
      message = `已为 ${s.name} 安排 ${command.slots.length} 节课`;
      break;
    }
    case "lesson.reschedule": {
      throw new Error("系统已取消单节调课功能，请先取消原课程，再重新排课");
    }
    case "lesson.incident": {
      const l = lesson(command.id);
      if (!command.note.trim() || !command.reason.trim())
        throw new Error("请填写核实依据");
      if (
        command.minutes !== undefined &&
        (!Number.isInteger(command.minutes) || command.minutes < 0)
      )
        throw new Error("请填写非负整数分钟");
      const mappedIncident = command.outcomeCode
        ? { code: command.outcomeCode, category: command.outcomeCategory }
        : mapLegacyConclusionToOutcome(command.reason, l, undefined, command.minutes);
      const targetCode = mappedIncident?.code;
      if ((command.reason === "老师缺席" || targetCode === "in_teacher_absent") && command.deduct === true)
        throw new Error("老师缺席不能扣课");
      if (command.deduct !== undefined || command.outcomeCode !== undefined) {
        const hadNote = Boolean(l.note);
        const applied = applyStructuredLessonOutcome(l, {
          code: targetCode ?? "completed",
          category: command.outcomeCategory ?? mappedIncident?.category,
          deduct: command.deduct,
          units: command.units,
          minutes: command.minutes,
          waived: command.waived,
          waiverMode: command.waiverMode,
          reason: command.note,
          incidentReason: command.reason,
          source: "manual",
          preserveNote: hadNote,
        });
        if (!hadNote) {
          l.note = `${command.reason}：${command.note.trim()}${applied.waiverSummary}`;
        }
        event(
          "考勤核实",
          `${command.reason} · ${command.note}${applied.waiverSummary}`,
          l.studentId,
          l.teacherId,
          { relatedType: "lesson", relatedId: l.id },
        );
        message = applied.compensatedUnits
          ? `课程异常已登记，本节不扣课时并已自动补偿 ${applied.compensatedUnits} 课时`
          : l.deducted
            ? "课程异常已登记并完成扣课处理"
            : applied.waiverSummary
              ? `课程异常已登记${applied.waiverSummary}，本节不扣课时`
              : "课程异常已登记，本节不扣课时";
      } else {
        l.incident = {
          minutes: command.minutes,
          reason: command.reason,
          note: command.note.trim(),
          at: recordedAt,
          operator: command.operator || "教务",
        };
        event("考勤核实", command.reason + " · " + command.note, l.studentId, l.teacherId);
        if (command.reason === "学员缺席" || command.reason === "老师缺席") {
          const person = command.reason === "老师缺席" ? "老师" : "学员";
          if (person === "学员" && l.teacherAttendance?.some((tag) => tag === "缺席" || tag === "迟到" || tag === "早退")) {
            l.teacherAttendance = ["正常"];
          }
          if (person === "老师" && l.studentAttendance?.includes("缺席")) {
            l.studentAttendance = ["正常"];
          }
          delete l.classInTeacherExceptionMinutes;
          delete l.classInTeacherLateMinutes;
          delete l.classInTeacherEarlyMinutes;
          confirmAbsence(l, person);
          if (person === "学员") l.absenceNotice = "已送达";
        }
        l.autoSettlementPaused = true;
      }
      break;
    }
    case "lesson.notice": {
      const l=lesson(command.id);if(!l.absenceNotice)throw new Error("没有缺席通知");
      l.absenceNotice=command.sent?"已送达":"发送失败";l.noticeError=command.error;break;
    }
    case "lesson.cancel": {
      const l = lesson(command.id);
      if (l.status === "已取消") throw new Error("这节课已经取消");
      if (!command.reason.trim()) throw new Error("请选择取消原因");
      const isClassInInboundCancel =
        command.operator === "ClassIn 同步" && !command.operatorAccountId;
      const isCreateFailedCleanup = isClassInCreateFailed(l);
      if (!isClassInInboundCancel) {
        if (l.status !== "未开始") {
          throw new Error("只能取消尚未开始的课程；已开课或已结束课程请改用「异常登记」或更正结果");
        }
        if (
          !isCreateFailedCleanup &&
          isLessonInClassInChangeLockWindow(l, schedulingNow())
        ) {
          throw new Error(lessonChangeLockMessage("cancel"));
        }
      }
      if (bothAttendedInClassIn(l)) l.classInAttendanceIssue = cancellationAttendanceConflict;
      const { charge, waiverType, waiverSummary } = resolveCancellationSettlement(
        l,
        {
          ...command,
          strictWithin3h: !isClassInInboundCancel && !isCreateFailedCleanup,
        },
      );
      l.status = "已取消";
      l.note = `${command.responsibility}原因：${command.reason}${waiverSummary}`;
      if (charge === undefined) addTask({
        studentId: l.studentId,
        title: "核实取消课程课时",
        sourceType: "lesson",
        sourceId: l.id,
        lessonIds: [l.id],
        note: `${l.date} ${l.time}：${l.note}。请核实是否扣课，当前余额未改变。`,
      });
      event("取消课程", l.note, l.studentId, l.teacherId, {
        relatedType: "lesson",
        relatedId: l.id,
      });
      const cancelledStudent = student(l.studentId);
      const cancelReasonEn = translateSystemReasonToEn(command.reason);
      pushTeacherMessage(
        l.teacherId,
        "academic",
        "课程已取消",
        `${cancelledStudent.name} · ${l.date} ${l.time} 课程已取消（${command.reason}）`,
        `/lessons/${l.id}`,
        undefined,
        {
          titleEn: "Lesson Cancelled",
          bodyEn: `${cancelledStudent.name} · Lesson on ${l.date} ${l.time} was cancelled${cancelReasonEn ? ` (${cancelReasonEn})` : ""}.`,
        },
      );
      message =
        charge === undefined
          ? "课程已取消，扣课处理已生成核实待办"
          : charge === 0
            ? waiverType === "entitlement"
              ? "课程已取消，已使用 1 次新购免扣权益，本节不扣课时"
              : waiverType === "leader_override"
                ? "课程已取消，已由教务组长特批免扣课时"
                : "课程已取消，本节不扣课时"
            : `课程已取消，本节扣 ${charge} 课时`;
      break;
    }
    case "lesson.cancelBatch": {
      if (!command.reason.trim()) throw new Error("请填写取消原因");
      const batchNow = schedulingNow();
      const evaluation = evaluateBatchCancelLessons(data, command.ids, batchNow);
      if (!evaluation.eligible.length) {
        throw new Error(evaluation.blocked[0]?.reason || "没有可取消的课程");
      }
      const weekdayLabels = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const weekdayLabelsEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const cancelReasonEn = translateSystemReasonToEn(command.reason);
      const byPair = new Map<
        string,
        {
          studentId: string;
          teacherId: string;
          lessons: Lesson[];
          slotLabels: Set<string>;
          slotLabelsEn: Set<string>;
        }
      >();
      for (const target of evaluation.eligible) {
        const l = lesson(target.id);
        if (bothAttendedInClassIn(l)) l.classInAttendanceIssue = cancellationAttendanceConflict;
        const { charge, waiverSummary } = resolveCancellationSettlement(l, {
          responsibility: command.responsibility,
          kind: command.kind,
          outcomeCategory: command.outcomeCategory,
          strictWithin3h: true,
        });
        l.status = "已取消";
        l.note = `${command.responsibility}原因：${command.reason}${waiverSummary}`;
        if (charge === undefined) {
          addTask({
            studentId: l.studentId,
            title: "核实取消课程课时",
            sourceType: "lesson",
            sourceId: l.id,
            lessonIds: [l.id],
            note: `${l.date} ${l.time}：${l.note}。请核实是否扣课，当前余额未改变。`,
          });
        }
        const pairKey = `${l.studentId}|${l.teacherId}`;
        const weekday = new Date(`${l.date}T12:00:00+08:00`).getUTCDay();
        const entry = byPair.get(pairKey) ?? {
          studentId: l.studentId,
          teacherId: l.teacherId,
          lessons: [],
          slotLabels: new Set<string>(),
          slotLabelsEn: new Set<string>(),
        };
        entry.lessons.push(l);
        entry.slotLabels.add(`${weekdayLabels[weekday]} ${l.time}`);
        entry.slotLabelsEn.add(`${weekdayLabelsEn[weekday]} ${l.time}`);
        byPair.set(pairKey, entry);
      }
      for (const pair of byPair.values()) {
        const sorted = [...pair.lessons].sort((a, b) =>
          `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`),
        );
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const slotsText = [...pair.slotLabels].join("、");
        const slotsTextEn = [...pair.slotLabelsEn].join(", ");
        const dateRange =
          first.date === last.date ? first.date : `${first.date} 至 ${last.date}`;
        const dateRangeEn =
          first.date === last.date ? first.date : `${first.date} to ${last.date}`;
        const cancelledStudent = student(pair.studentId);
        event(
          "取消课程",
          `批量取消 ${sorted.length} 节课程（${slotsText}，${dateRange}；${command.responsibility}原因：${command.reason}）`,
          pair.studentId,
          pair.teacherId,
          {
            relatedType: "lesson",
            relatedId: first.id,
          },
        );
        pushTeacherMessage(
          pair.teacherId,
          "academic",
          "批量取消课程通知",
          `${cancelledStudent.name} · 已批量取消 ${sorted.length} 节课程（${slotsText}，${dateRange}；${command.reason}）`,
          `/lessons/${first.id}`,
          undefined,
          {
            titleEn: "Batch Lessons Cancelled",
            bodyEn: `${cancelledStudent.name} · ${sorted.length} ${sorted.length === 1 ? "lesson" : "lessons"} cancelled (${slotsTextEn}, ${dateRangeEn})${cancelReasonEn ? ` (${cancelReasonEn})` : ""}.`,
          },
        );
      }
      const skippedText = evaluation.blocked.length
        ? `（已自动跳过 ${evaluation.blocked.length} 节不可取消课程）`
        : "";
      message = `已批量取消 ${evaluation.eligible.length} 节课程${skippedText}，已释放 ${evaluation.totalReleasedUnits} 课时占用`;
      break;
    }
    case "lesson.verifyCancel": {
      const l = lesson(command.id);
      if (l.status !== "已取消") {
        throw new Error("仅支持核实已取消课程");
      }
      if (l.cancellation) {
        throw new Error("这节课的取消原因已核实");
      }
      if (!command.kind.trim()) {
        throw new Error("请选择取消类型");
      }
      if (!command.reason.trim()) {
        throw new Error("请填写核实说明");
      }
      const { charge, waiverType, waiverSummary } = resolveCancellationSettlement(
        l,
        {
          ...command,
          strictWithin3h: false,
        },
      );
      if (charge === undefined) {
        throw new Error("请选择有效的取消类型");
      }
      l.note = `${command.responsibility}原因（外部取消核实）：${command.reason.trim()}${waiverSummary}`;
      const resultSummary = `${command.responsibility}（${command.kind}）${waiverSummary}：${command.reason.trim()}${charge > 0 ? `；补扣 ${charge} 课时` : "；不扣课时"}`;
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      for (const t of data.tasks ?? []) {
        if (
          t.status === "待处理" &&
          t.sourceType === "lesson" &&
          (t.sourceId === l.id || t.lessonIds?.includes(l.id))
        ) {
          t.status = "已完成";
          t.completedAt = recordedAt;
          t.completedBy = command.operator || "教务";
          t.completedByAccountId = command.operatorAccountId;
          t.completedByRoleId = actorAccount?.roleId;
          t.result = resultSummary;
        }
      }
      event("核实外部取消", l.note, l.studentId, l.teacherId, {
        relatedType: "lesson",
        relatedId: l.id,
      });
      message =
        charge === 0
          ? waiverType === "entitlement"
            ? "外部取消已核实，已使用 1 次新购免扣权益，本节不扣课时"
            : waiverType === "leader_override"
              ? "外部取消已核实，已由教务组长特批免扣课时"
              : "外部取消已核实，本节不扣课时"
          : `外部取消已核实，本节补扣 ${charge} 课时`;
      break;
    }
    case "lesson.changeTeacher": {
      const s = student(command.studentId);
      if (["停课", "结课", "退费"].includes(s.status)) throw new Error("请先办理复课，再更换老师");
      const original = teacher(command.originalTeacherId);
      if (s.classInChange) throw new Error("请先完成账号更换");
      const nowMs = schedulingNow();
      const blocking = findChangeTeacherBlockingLessons(data, s.id, original.id, nowMs);
      if (blocking.length > 0) {
        const preview = blocking
          .slice(0, 3)
          .map((l) => `${l.date} ${l.time}`)
          .join("、");
        throw new Error(
          `该学员在原老师 ${original.name} 名下仍有 ${blocking.length} 节未开始课程（如 ${preview}），请先取消相关课程后再办理换老师`,
        );
      }
      const hadLock = Boolean(
        data.slotLocks?.some(
          (l) => l.studentId === s.id && l.teacherId === original.id,
        ),
      );
      if (s.teacherId !== original.id && !hadLock) {
        message = "该老师已没有需要解除的排课关系";
        break;
      }
      data.slotLocks = data.slotLocks?.filter(
        (lock) => lock.studentId !== s.id || lock.teacherId !== original.id,
      );
      if (s.teacherId === original.id) { s.teacherId = ""; s.teacherName = ""; }
      s.scheduleRevision = (s.scheduleRevision ?? 0) + 1;
      s.teacherChanges.push({id:id(),date:DEMO_TODAY,fromTeacher:original.name,toTeacher:"待重新排课",reason:command.reason});
      event("换老师", `结束与 ${original.name} 的排课关系；${command.reason}`,s.id,original.id);
      const changeReasonEn = translateSystemReasonToEn(command.reason);
      pushTeacherMessage(
        original.id,
        "academic",
        "排课关系变更",
        `${s.name} 已更换老师（${command.reason}）`,
        "/schedule",
        undefined,
        {
          titleEn: "Student Reassigned",
          bodyEn: `${s.name} was reassigned to another teacher${changeReasonEn ? ` (${changeReasonEn})` : ""}.`,
        },
      );
      message = "已解除原老师排课关系，可重新选择老师和时间";
      break;
    }
    case "lesson.resolve": {
      if (!command.ids.length) throw new Error("请选择需要确认的课程");
      for (const lessonId of command.ids) {
        const l = lesson(lessonId);
        const endedUnstarted =
          l.status === "未开始" &&
          Date.parse(`${l.date}T${l.time}:00+08:00`) + l.duration * 60_000 <=
            Date.parse(recordedAt);
        const hasExplicitOutcome = Boolean(command.outcomeCode || command.conclusion);
        if (
          l.status !== "待确认" &&
          !(hasExplicitOutcome && (needsLessonOutcomeReview(l) || endedUnstarted))
        )
          throw new Error("这节课已经处理，请刷新后查看");
        if (l.attendance === "账号待关联") throw new Error("请先关联学员账号");
        if (l.classInAttendanceIssue && !hasExplicitOutcome)
          throw new Error("请先核定课程的实际上课结果");
        if (command.decision === "不扣" && !command.reason.trim())
          throw new Error("请填写不扣课时的原因");

        if (hasExplicitOutcome) {
          if (!command.reason.trim()) throw new Error("请填写核实依据");
          const party = command.conclusion
            ? cancellationParty(command.conclusion)
            : undefined;
          if (party && !command.cancelledAt && !command.outcomeCode) {
            throw new Error("请填写实际取消时间");
          }
          const mappedConclusion = command.conclusion
            ? mapLegacyConclusionToOutcome(
                command.conclusion,
                l,
                command.cancelledAt,
                command.minutes,
              )
            : undefined;
          const targetCode =
            command.outcomeCode ??
            (command.networkOutcome === "正常完课"
              ? "completed"
              : mappedConclusion?.code) ??
            "completed";
          const targetCategory =
            command.outcomeCategory ?? mappedConclusion?.category;
          if (targetCode === "in_teacher_absent" && command.decision !== "不扣") {
            throw new Error("老师缺席不能扣课");
          }
          const shouldDeduct = isPreCancelOutcomeCode(targetCode)
            ? targetCode === "pre_student_cancel_lt_3h"
              ? command.decision !== "不扣"
              : false
            : targetCode === "in_teacher_absent" ||
                targetCode === "in_teacher_early" ||
                targetCode === "in_teacher_network" ||
                targetCode === "in_teacher_material" ||
                targetCode.startsWith("post_error_")
              ? false
              : command.decision !== "不扣";

          const applied = applyStructuredLessonOutcome(l, {
            code: targetCode,
            category: targetCategory,
            deduct: shouldDeduct,
            units: command.units,
            minutes: command.minutes,
            cancelledAt: command.cancelledAt,
            waived: command.waived,
            waiverMode: command.waiverMode,
            reason: command.reason,
            incidentReason:
              command.conclusion || LESSON_OUTCOME_META[targetCode].subLabel,
            networkOutcome: command.networkOutcome,
            source:
              command.operator === "系统自动扣课" ||
              command.operator === "系统自动判定"
                ? "system"
                : "manual",
            preserveNote:
              command.operator === "系统自动扣课" ||
              command.operator === "系统自动判定",
          });
          if (isPreCancelOutcomeCode(applied.code)) {
            event(
              "核实取消课程",
              `${command.conclusion || LESSON_OUTCOME_META[applied.code].uiLabel} · ${command.reason}${applied.waiverSummary}`,
              l.studentId,
              l.teacherId,
              { relatedType: "lesson", relatedId: l.id },
            );
          } else {
            event(
              "确认上课",
              [
                l.date + " " + l.time,
                command.decision,
                command.conclusion || LESSON_OUTCOME_META[applied.code].uiLabel,
                command.reason,
              ]
                .filter(Boolean)
                .join(" · "),
              l.studentId,
              l.teacherId,
              { relatedType: "lesson", relatedId: l.id },
            );
          }
          continue;
        }

        // Credit-only confirmation or auto-settlement from ClassIn final attendance
        const derivedFromAttendance = deriveAttendanceOutcomeCode(l);
        const inferredCode: LessonOutcomeCode =
          command.decision === "缺席" &&
          derivedFromAttendance !== "in_both_absent" &&
          derivedFromAttendance !== "in_teacher_absent"
            ? "in_student_absent"
            : derivedFromAttendance;
        let shouldDeduct = command.decision !== "不扣";
        let waived = false;
        let waiverType: "entitlement" | "leader_override" | undefined;
        let waivedBy: string | undefined;
        let waiverSummary = "";
        if (
          (inferredCode === "in_student_absent" ||
            inferredCode === "in_both_absent") &&
          (command.waiverMode === "entitlement" ||
            command.waiverMode === "leader_override" ||
            command.waived === true ||
            command.decision === "不扣")
        ) {
          if (command.waiverMode === "none") {
            throw new Error(
              "学员缺席默认扣课，不扣课必须使用新购免扣权益或教务组长特批",
            );
          }
          const w = resolveStudentWaiver(l, {
            waived: true,
            waiverMode: command.waiverMode,
          });
          waived = w.waived;
          waiverType = w.waiverType;
          waivedBy = w.waivedBy;
          waiverSummary = w.waiverSummary;
          shouldDeduct = false;
        }
        if (
          inferredCode === "in_teacher_absent" ||
          inferredCode === "in_teacher_early" ||
          inferredCode === "in_teacher_network" ||
          inferredCode === "in_teacher_material"
        ) {
          shouldDeduct = false;
        }
        deduct(l, shouldDeduct, shouldDeduct ? command.units : undefined);
        rememberLessonPay(data, l, recordedAt);
        l.status = "已完成";
        if (
          command.decision === "缺席" ||
          inferredCode === "in_student_absent" ||
          inferredCode === "in_both_absent"
        ) {
          l.attendance = inferredCode === "in_both_absent" ? "老师缺席" : "学员缺席";
          l.studentAttendance = ["缺席"];
          if (inferredCode === "in_both_absent") l.teacherAttendance = ["缺席"];
          l.absenceNotice = "已送达";
        }
        const prevCompId = l.outcome?.compensatedCreditId;
        const prevCompUnits = l.outcome?.compensatedUnits;
        const resolvedMinutes =
          inferredCode === "completed_teacher_late"
            ? (l.classInTeacherLateMinutes ?? l.classInTeacherExceptionMinutes)
            : inferredCode === "completed_teacher_early" ||
                inferredCode === "in_teacher_early"
              ? (l.classInTeacherEarlyMinutes ?? l.classInTeacherExceptionMinutes)
              : undefined;
        l.outcome = {
          code: inferredCode,
          source:
            command.operator === "系统自动扣课" ||
            command.operator === "系统自动判定"
              ? "system"
              : "manual",
          ...(resolvedMinutes !== undefined ? { minutes: resolvedMinutes } : {}),
          ...(waived ? { waived: true } : {}),
          ...(waiverType ? { waiverType } : {}),
          ...(waived && waivedBy ? { waivedBy } : {}),
          ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
          ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
          updatedAt: recordedAt,
          updatedBy: command.operator || "教务",
        };
        syncTeacherAbsenceCompensation(l, inferredCode === "in_teacher_absent");
        if (
          command.operator !== "系统自动扣课" &&
          command.operator !== "系统自动判定"
        ) {
          l.note = `${command.reason}${waiverSummary}`;
        }
        const s = student(l.studentId);
        if (s.status === "待排课") s.status = "在读";
        s.lastLesson = l.date;
        event(
          "确认上课",
          [
            l.date + " " + l.time,
            command.decision,
            command.conclusion,
            `${command.reason}${waiverSummary}`,
          ]
            .filter(Boolean)
            .join(" · "),
          l.studentId,
          l.teacherId,
          { relatedType: "lesson", relatedId: l.id },
        );
      }
      message = `已核定 ${command.ids.length} 节课`;
      break;
    }
    case "lesson.correct": {
      const l = lesson(command.id);
      if (!command.reason.trim()) throw new Error("请填写更正原因");
      if (command.outcomeCode) {
        if (!["已完成", "缺席", "已取消"].includes(l.status)) {
          throw new Error("仅能更正已结束或已取消课程的结果，请先完成课后确认");
        }
        if (l.classInAttendanceIssue) {
          throw new Error("请在核实上课记录中核定实际结果");
        }
        const prevResolved = resolveLessonOutcome(l);
        const prevUnits = l.deducted ? l.confirmedUnits : 0;
        const prevComp = l.outcome?.compensatedUnits ?? 0;
        const applied = applyStructuredLessonOutcome(l, {
          code: command.outcomeCode,
          category: command.outcomeCategory,
          deduct: command.deduct,
          units: command.units,
          minutes: command.minutes,
          cancelledAt: command.cancelledAt,
          waived: command.waived,
          waiverMode: command.waiverMode,
          reason: command.reason,
          source: "manual",
          preserveNote: true,
        });
        const nextLabel = LESSON_OUTCOME_META[applied.code].uiLabel;
        const nextUnits = l.deducted ? l.confirmedUnits : 0;
        const nextComp = l.outcome?.compensatedUnits ?? 0;
        const changes = [
          prevResolved.uiLabel !== nextLabel
            ? `课程状态 ${prevResolved.uiLabel} → ${nextLabel}`
            : "",
          prevUnits !== nextUnits
            ? `扣课 ${prevUnits ?? "未记录"} → ${nextUnits} 课时`
            : "",
          prevComp !== nextComp
            ? nextComp > prevComp
              ? `自动补偿 +${nextComp} 课时`
              : `收回补偿 -${prevComp} 课时`
            : "",
          applied.waiverSummary ? applied.waiverSummary.replace(/^（|）$/g, "") : "",
        ].filter(Boolean);
        l.note = `更正：${command.reason}${changes.length ? `；${changes.join("；")}` : ""}`;
        event("更正结果", l.note, l.studentId, l.teacherId, {
          relatedType: "lesson",
          relatedId: l.id,
        });
        message = "已更正上课结果和课时流水";
        break;
      }

      if (
        (command.attendance !== undefined || command.result !== undefined) &&
        !["已完成", "缺席"].includes(l.status)
      )
        throw new Error("仅能更正已结束课程的结果和出勤，请先完成课后确认");
      if (l.classInAttendanceIssue && (command.attendance !== undefined || command.result !== undefined))
        throw new Error("请在核实上课记录中核定实际结果");
      const previous = {
        status: l.status,
        attendance: l.attendance,
        units: l.deducted ? l.confirmedUnits : 0,
      };
      const legacyTargetCode =
        command.attendance !== undefined && command.attendance !== "正常"
          ? mapLegacyConclusionToOutcomeCode(command.attendance, l)
          : command.attendance === undefined
            ? l.outcome?.code
            : undefined;
      let legacyWaiver:
        | {
            waived: boolean;
            waiverType?: "entitlement" | "leader_override";
            waivedBy?: string;
            waiverSummary: string;
          }
        | undefined;
      if (
        !command.deduct &&
        legacyTargetCode &&
        supportsStudentWaiverCode(legacyTargetCode) &&
        !(
          command.attendance === undefined &&
          l.outcome?.waived &&
          command.waiverMode === undefined &&
          command.waived === undefined
        )
      ) {
        if (command.waiverMode === "none") {
          throw new Error(
            "该课程结果默认扣课，不扣课必须使用新购免扣权益或教务组长特批",
          );
        }
        legacyWaiver = resolveStudentWaiver(l, {
          waived: true,
          waiverMode: command.waiverMode,
        });
      }
      deduct(l, command.deduct, command.units);
      if (
        command.attendance !== undefined &&
        (command.attendance !== l.attendance ||
          (command.attendance === "正常" && Boolean(l.incident)) ||
          (command.attendance === "正常" && l.outcome && l.outcome.code !== "completed"))
      ) {
        l.attendance = command.attendance;
        delete l.teacherAttendance;
        delete l.studentAttendance;
        if (
          l.incident &&
          (command.attendance === "正常" ||
            /缺席|迟到|早退/.test(l.incident.reason))
        ) {
          delete l.incident;
        }
        if (command.attendance === "正常") {
          delete l.classInTeacherExceptionMinutes;
          delete l.classInTeacherLateMinutes;
          delete l.classInTeacherEarlyMinutes;
          l.attendanceFinal = { 老师: true, 学员: true };
          l.teacherAttendance = ["正常"];
          l.studentAttendance = ["正常"];
          const prevCompId = l.outcome?.compensatedCreditId;
          const prevCompUnits = l.outcome?.compensatedUnits;
          l.outcome = {
            code: "completed",
            source: "manual",
            ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
            ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
            note: command.reason,
            updatedAt: recordedAt,
            updatedBy: command.operator || "教务",
          };
          syncTeacherAbsenceCompensation(l, false);
        } else {
          const mapped = mapLegacyConclusionToOutcomeCode(command.attendance, l);
          if (mapped) {
            const prevCompId = l.outcome?.compensatedCreditId;
            const prevCompUnits = l.outcome?.compensatedUnits;
            l.outcome = {
              code: mapped,
              source: "manual",
              ...(legacyWaiver?.waived ? { waived: true } : {}),
              ...(legacyWaiver?.waiverType
                ? { waiverType: legacyWaiver.waiverType }
                : {}),
              ...(legacyWaiver?.waived && legacyWaiver.waivedBy
                ? { waivedBy: legacyWaiver.waivedBy }
                : {}),
              ...(prevCompId ? { compensatedCreditId: prevCompId } : {}),
              ...(prevCompUnits ? { compensatedUnits: prevCompUnits } : {}),
              note: command.reason,
              updatedAt: recordedAt,
              updatedBy: command.operator || "教务",
            };
            syncTeacherAbsenceCompensation(l, mapped === "in_teacher_absent");
          }
        }
      } else if (legacyWaiver?.waived && l.outcome) {
        l.outcome = {
          ...l.outcome,
          waived: true,
          ...(legacyWaiver.waiverType
            ? { waiverType: legacyWaiver.waiverType }
            : {}),
          ...(legacyWaiver.waivedBy ? { waivedBy: legacyWaiver.waivedBy } : {}),
          updatedAt: recordedAt,
          updatedBy: command.operator || "教务",
        };
      }
      if (command.result !== undefined) l.status = command.result;
      const changes = [
        previous.status !== l.status
          ? `课程结果 ${previous.status} → ${l.status}`
          : "",
        previous.attendance !== l.attendance
          ? `出勤 ${previous.attendance} → ${l.attendance}`
          : "",
        previous.units !== (l.deducted ? l.confirmedUnits : 0)
          ? `扣课 ${previous.units ?? "未记录"} → ${l.deducted ? l.confirmedUnits : 0} 课时`
          : "",
      ].filter(Boolean);
      l.note = `更正：${command.reason}${changes.length ? `；${changes.join("；")}` : ""}`;
      event("更正结果", l.note, l.studentId, l.teacherId, {
        relatedType: "lesson",
        relatedId: l.id,
      });
      message = "已更正上课结果和课时流水";
      break;
    }
    case "lesson.link": {
      const l = lesson(command.id);
      student(command.studentId);
      l.studentId = command.studentId;
      l.attendance = "正常";
      event(
        "关联账号",
        "已关联学员，可继续确认这节课",
        l.studentId,
        l.teacherId,
      );
      message = "账号已关联";
      break;
    }
    case "lesson.retry": {
      const l = lesson(command.id);
      delete l.classInCreateFailed;
      l.sync = "已同步";
      l.syncState = "completed";
      l.syncReason = "";
      l.syncRetryable = false;
      event("更新课程", "课程已更新到 ClassIn", l.studentId, l.teacherId);
      message = "课程已更新";
      break;
    }
    case "feedback.create": {
      const input = command.feedback;
      const learner = student(input.studentId);
      const tutor = teacher(input.teacherId);
      const entrySource = command.entrySource ?? "cs";
      const autoArchived = Boolean(command.autoArchived);
      const createdAt = command.createdAt || recordedAt;
      const fields = details(
        "categories" in input
          ? input
          : {
              studentId: input.studentId,
              teacherId: input.teacherId,
              lessonId: input.lessonId,
              date: DEMO_TODAY,
              owner: learner.owner,
              source: learner.project,
              teacherName: tutor.name,
              so: tutor.so,
              stage: "",
              grade: "",
              categories: input.category ? [input.category] : [],
              rating: input.rating,
              content: input.content,
              screenshots: [],
            },
      );
      const repeat =
        !autoArchived &&
        fields.rating === "差评" &&
        data.feedback.some(
          (record) =>
            record.studentId === fields.studentId &&
            record.teacherId === fields.teacherId &&
            record.rating === "差评" &&
            record.date >= addDays(fields.date, -7) &&
            record.date <= fields.date,
        );
      const record = feedbackSchema.parse({
        ...fields,
        id: `FB-${id()}`,
        category: fields.categories[0] || "",
        status: autoArchived
          ? "已完成"
          : fields.rating === "好评"
            ? "等待判定"
            : "待处理",
        processNote: "",
        verdict: "",
        measures: [],
        repeat,
        entrySource,
        ...(autoArchived ? { autoArchived: true } : {}),
        ...(command.classInScore !== undefined
          ? { classInScore: command.classInScore }
          : {}),
        ...(command.classInComment !== undefined
          ? { classInComment: command.classInComment }
          : {}),
        createdAt,
      });
      followUp(
        record,
        "反馈资料",
        autoArchived ? "ClassIn 课后评价自动归档" : "登记反馈",
      );
      data.feedback.unshift(record);
      event("登记反馈", record.content, record.studentId, record.teacherId, {
        relatedType: "feedback",
        relatedId: record.id,
      });
      if (!autoArchived && record.status !== "已完成")
        addTask({
          studentId: learner.id,
          title: record.rating === "好评" ? "审核学员好评" : "跟进学生反馈",
          owner: fields.owner,
          note: record.content,
          sourceType: "feedback",
          sourceId: record.id,
          lessonIds: record.lessonId ? [record.lessonId] : [],
        });
      message = autoArchived ? "ClassIn 评价已自动归档" : "反馈已登记";
      break;
    }
    case "feedback.edit": {
      const record = feedback(command.id);
      const wasAutoArchived = Boolean(record.autoArchived);
      const fields = details(command.feedback);
      const labels: Record<keyof FeedbackDetailsInput, string> = {
        studentId: "学员",
        teacherId: "老师",
        lessonId: "关联课程",
        date: "反馈日期",
        owner: "教务",
        source: "项目／渠道",
        teacherName: "老师名字",
        so: "SO",
        stage: "反馈阶段",
        grade: "反馈等级",
        categories: "问题分类",
        rating: "评价分类",
        content: "学员反馈（原话）",
        screenshots: "截图",
      };
      const fieldsToCompare = [
        "studentId",
        "teacherId",
        "lessonId",
        "date",
        "owner",
        "source",
        "teacherName",
        "so",
        "stage",
        "grade",
        "categories",
        "rating",
        "content",
        "screenshots",
      ] satisfies (keyof FeedbackDetailsInput)[];
      const changes = fieldsToCompare
        .filter(
          (field) =>
            JSON.stringify(record[field]) !== JSON.stringify(fields[field]),
        )
        .map((field) => labels[field]);
      Object.assign(record, fields, { category: fields.categories[0] || "" });
      if (wasAutoArchived) {
        record.autoArchived = false;
        if (
          fields.rating === "差评" &&
          record.status === "已完成" &&
          !record.completedBy
        ) {
          record.status = "待处理";
          if (!record.customerProgress) record.customerProgress = "未处理";
        }
      }
      record.repeat =
        fields.rating === "差评" &&
        data.feedback.some(
          (other) =>
            other.id !== record.id &&
            other.studentId === fields.studentId &&
            other.teacherId === fields.teacherId &&
            other.rating === "差评" &&
            other.date >= addDays(fields.date, -7) &&
            other.date <= fields.date,
        );
      if (changes.length)
        followUp(record, "反馈资料", `更新：${changes.join("、")}`);
      message = "反馈资料已保存";
      break;
    }
    case "feedback.customer": {
      const record = feedback(command.id);
      const progresses = [
        "",
        "未处理",
        "处理中",
        "已处理",
        "待TM判定",
        "待回访",
        "已完成",
      ];
      if (!progresses.includes(command.progress))
        throw new Error("请选择有效的客服处理进度");
      const changes = [
        {
          field: "处理进度",
          before: record.customerProgress,
          after: command.progress,
        },
        {
          field: "处理结果",
          before: record.customerResult,
          after: command.result,
        },
        { field: "客服备注", before: record.processNote, after: command.note },
      ].filter((change) => change.before !== change.after);
      if (!changes.length) {
        message = "内容没有变化";
        break;
      }
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      if (record.autoArchived) record.autoArchived = false;
      record.customerProgress = command.progress;
      record.customerResult = command.result;
      record.processNote = command.note;
      record.status =
        command.progress === ""
          ? record.status
          : command.progress === "已完成"
            ? "已完成"
            : command.progress === "待TM判定"
              ? "等待判定"
              : ["处理中", "已处理", "待回访"].includes(command.progress)
                ? "处理中"
                : "待处理";
      if (command.progress === "已完成") {
        record.completedAt = recordedAt;
        record.completedBy = command.operator || actorAccount?.name || "教务";
        record.completedByAccountId = command.operatorAccountId;
        record.completedByRoleId = actorAccount?.roleId;
        for (const t of data.tasks) {
          if (
            t.sourceType === "feedback" &&
            t.sourceId === record.id &&
            t.status !== "已完成"
          ) {
            t.status = "已完成";
            t.completedAt = recordedAt;
            t.completedBy = record.completedBy;
            t.result = command.note || "已确认结单";
          }
        }
      } else if (command.progress !== "") {
        delete record.completedAt;
        delete record.completedBy;
        delete record.completedByAccountId;
        delete record.completedByRoleId;
      }
      followUp(
        record,
        "客服处理",
        changes
          .map(
            (change) =>
              `${change.field}：${change.before || "未填写"} → ${change.after || "未填写"}`,
          )
          .join("\n"),
        changes,
      );
      message = "客服处理信息已保存";
      break;
    }
    case "feedback.tm": {
      const record = feedback(command.id);
      if (command.result === "处理成功" && !command.date)
        throw new Error("判定处理成功时请填写 TM 处理日期");
      if (
        command.date &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(command.date) ||
          !Number.isFinite(
            new Date(`${command.date}T12:00:00+08:00`).getTime(),
          ) ||
          new Date(`${command.date}T12:00:00+08:00`)
            .toISOString()
            .slice(0, 10) !== command.date)
      )
        throw new Error("TM处理日期无效");
      const changes = [
        {
          field: "客服&TM判定结果",
          before: record.jointVerdict,
          after: command.jointVerdict,
        },
        { field: "TM判定", before: record.tmResult, after: command.result },
        { field: "TM处理日期", before: record.tmDate, after: command.date },
        { field: "TM跟进", before: record.tmNote, after: command.note },
      ].filter((change) => change.before !== change.after);
      if (!changes.length) {
        message = "内容没有变化";
        break;
      }
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      if (record.autoArchived) record.autoArchived = false;
      record.jointVerdict = command.jointVerdict;
      if (record.tmResult !== command.result) record.tmPayRuleVersion = command.result === "处理成功" ? (data.payRuleChanges?.length ?? 0) : undefined;
      record.tmResult = command.result;
      record.tmDate = command.date;
      record.tmNote = command.note;
      const terminalTmResults = ["处理成功", "处理失败", "无需处理", "判定无效"];
      if (terminalTmResults.includes(command.result)) {
        if (record.rating === "好评") {
          record.status = "已完成";
          if (record.customerProgress === "待TM判定") {
            record.customerProgress = "已完成";
          }
          record.completedAt ||= recordedAt;
          record.completedBy ||= command.operator || actorAccount?.name || "教务";
          record.completedByAccountId ||= command.operatorAccountId;
          record.completedByRoleId ||= actorAccount?.roleId;
          for (const t of data.tasks) {
            if (t.sourceType === "feedback" && t.sourceId === record.id && t.status !== "已完成") {
              t.status = "已完成";
              t.completedAt = recordedAt;
              t.completedBy = command.operator || actorAccount?.name || "教务";
              t.result = `TM 审核：${command.result}`;
            }
          }
        } else if (record.status === "等待判定") {
          record.status = "处理中";
        }
      }
      followUp(
        record,
        "TM跟进",
        changes
          .map(
            (change) =>
              `${change.field}：${change.before || "未填写"} → ${change.after || "未填写"}`,
          )
          .join("\n"),
        changes,
      );
      message = "TM判定与跟进已保存";
      break;
    }
    case "feedback.offset": {
      const record = feedback(command.id);
      if (record.rating !== "差评") throw new Error("仅差评反馈支持登记抵消");
      if (!command.note.trim()) throw new Error("请填写抵消说明");
      if (
        command.referenceId &&
        !data.feedback.some(
          (item) =>
            item.id === command.referenceId &&
            item.rating === "好评" &&
            item.tmResult === "处理成功",
        )
      ) {
        throw new Error("请选择已通过 TM 审核的学员好评");
      }
      record.offsets ??= [];
      record.offsets.push({
        id: id(),
        date: DEMO_TODAY,
        method: command.method,
        ...(command.referenceId ? { referenceId: command.referenceId } : {}),
        note: command.note.trim(),
        operator: command.operator || "教务",
        at: recordedAt,
      });
      followUp(record, "TM跟进", `登记差评抵消：${command.method}（${command.note.trim()}）`);
      message = "差评抵消记录已登记";
      break;
    }
    case "feedback.followUp": {
      const record = feedback(command.id);
      if (!command.content.trim()) throw new Error("请填写跟进内容");
      followUp(record, command.section, command.content.trim());
      message = "跟进记录已添加";
      break;
    }
    case "feedback.measures": {
      const record = feedback(command.id);
      addMeasures(record, command);
      message = "处理措施已添加";
      break;
    }
    case "feedback.process": {
      const f = required(
        data.feedback.find((f) => f.id === command.id),
        "找不到这条反馈",
      );
      if (!command.note.trim()) throw new Error("请填写处理说明");
      if (f.status === "已完成") throw new Error("这条反馈已完成");
      f.processNote = command.note;
      f.status = command.complete ? "已完成" : "等待判定";
      event("处理反馈", command.note, f.studentId, f.teacherId);
      if (command.complete && f.teacherId) {
        pushTeacherMessage(
          f.teacherId,
          "feedback",
          "教学反馈已处理",
          `${f.date} 教学反馈已完结：${command.note}`,
          "/me/feedback",
          `feedback-done:${f.id}`,
          {
            titleEn: "Feedback Completed",
            bodyEn: `Feedback from ${f.date} has been closed: ${command.note.trim()}`,
          },
        );
      }
      message = command.complete ? "反馈已完成" : "已提交责任判定";
      break;
    }
    case "feedback.verdict": {
      const f = required(
        data.feedback.find((f) => f.id === command.id),
        "找不到这条反馈",
      );
      if (!command.note.trim()) throw new Error("请填写跟进说明");
      if (f.status === "已完成") throw new Error("这条反馈已完成判定");
      if (command.amount < 0) throw new Error("扣款金额不能为负数");
      f.verdict = command.verdict;
      f.measures = command.measures;
      f.status = "已完成";
      for (const measure of command.measures) {
        if (
          measure === "扣款" &&
          !command.separateDeduction &&
          data.actions.some(
            (a) =>
              a.teacherId === f.teacherId &&
              a.date === f.date &&
              a.type === "扣款" &&
              a.status !== "已作废",
          )
        )
          continue;
        data.actions.unshift({
          id: id(),
          teacherId: f.teacherId,
          feedbackId: f.id,
          date: f.date,
          type: measure,
          amount: measure === "扣款" ? command.amount : 0,
          reason: command.note,
          status: command.deductionConfirmed ? "已确认" : "待确认",
        });
      }
      event(
        "责任判定",
        `${command.verdict}，${command.note}`,
        f.studentId,
        f.teacherId,
      );
      if (f.teacherId) {
        const verdictEn = translateFeedbackVerdictToEn(command.verdict);
        pushTeacherMessage(
          f.teacherId,
          "feedback",
          "教学反馈判定通知",
          `${f.date} · ${command.verdict}（${command.note}）`,
          "/me/feedback",
          `feedback-done:${f.id}`,
          {
            titleEn: "Feedback Verdict",
            bodyEn: `${f.date} · Verdict: ${verdictEn}${command.note.trim() ? ` (${command.note.trim()})` : ""}`,
          },
        );
      }
      message = "责任判定已完成，处理措施已记录";
      break;
    }
    case "action.confirm": {
      const a = required(
        data.actions.find((a) => a.id === command.id),
        "找不到这条措施",
      );
      a.status = command.approve ? "已确认" : "已作废";
      message = command.approve ? "扣款已确认，已计入当月薪资" : "扣款已作废";
      event("确认处理措施", message, "", a.teacherId);
      break;
    }
    case "teacher.save": {
      if (!command.teacher.name.trim()) throw new Error("请填写老师姓名");
      const parsedTeacher = teacherSchema.safeParse(command.teacher);
      if (!parsedTeacher.success)
        throw new Error("请检查老师资料与可用时间，时间需填写到分钟");
      parsedTeacher.data.availability.sort(
        (a, b) =>
          ((a.day + 6) % 7) - ((b.day + 6) % 7) ||
          a.start.localeCompare(b.start),
      );
      const scheduleError = availabilityError(parsedTeacher.data);
      if (scheduleError) throw new Error(scheduleError);
      const found = data.teachers.find((t) => t.id === command.teacher.id);
      const nextTeam = parsedTeacher.data.team?.trim() || undefined;
      if (nextTeam && (!found || found.team !== nextTeam)) {
        if (!data.catalog.some(c => c.type === "队伍" && c.name === nextTeam && c.enabled))
          throw new Error("请选择基础资料中启用的队伍");
      }
      parsedTeacher.data.team = nextTeam;
      delete parsedTeacher.data.group;
      if (found?.classInUid && parsedTeacher.data.classInUid !== undefined && found.classInUid !== parsedTeacher.data.classInUid) throw new Error("老师 ClassIn 账号不能直接改绑，请先核实已有课程与班级");
      for (const tag of parsedTeacher.data.tags) {
        if (found?.tags.includes(tag)) continue;
        if (!data.catalog.some(c=>c.type === "老师标签" && c.id === tag && c.enabled)) throw new Error("请选择标签库中启用的老师标签");
      }
      if (parsedTeacher.data.materialIds?.some(id => !found?.materialIds?.includes(id) && !data.catalog.some(c => c.id === id && c.type === "教材" && c.enabled))) throw new Error("请选择教材目录中启用的教材");
      parsedTeacher.data.tags = [...new Set(parsedTeacher.data.tags)];
      const beforeSchedule = found
        ? JSON.stringify([
            found.availability,
            found.availabilityFrom,
            found.availabilitySource,
            found.pendingSchedule,
          ])
        : "";

      delete parsedTeacher.data.payRateHistory;
      delete parsedTeacher.data.officeRateHistory;
      delete parsedTeacher.data.payModeHistory;
      delete parsedTeacher.data.payrollEndDate;
      delete parsedTeacher.data.offboarding;
      delete parsedTeacher.data.pendingSchedule;
      parsedTeacher.data.status = found ? found.status : "在职";
      if (found) {
        const currentDay = new Date(Date.parse(recordedAt) + 8 * 3600000).toISOString().slice(0, 10);
        const referenceToday = currentDay < DEMO_TODAY ? currentDay : DEMO_TODAY;
        if (found.payMode && parsedTeacher.data.payMode && found.payMode !== parsedTeacher.data.payMode) {
          const history = (found.payModeHistory ??= []);
          if (history.at(-1)?.until !== currentDay) history.push({ until: currentDay, mode: found.payMode });
        }
        changeTeacherRate(found, parsedTeacher.data.rate, recordedAt);
        parsedTeacher.data.payRateHistory = found.payRateHistory;
        if (
          found.so !== parsedTeacher.data.so &&
          found.officeRate === undefined &&
          data.officePayRates?.[found.so] !== undefined
        ) {
          found.officeRate = data.officePayRates[found.so];
          const inherited = data.officeRateHistory?.[found.so]?.map((entry) => ({ ...entry }));
          if (inherited?.length) found.officeRateHistory = inherited;
        }
        if (parsedTeacher.data.officeRate !== undefined) {
          changeTeacherOfficeRate(data, found, parsedTeacher.data.officeRate, recordedAt);
        }
        parsedTeacher.data.officeRate = found.officeRate;
        parsedTeacher.data.officeRateHistory = found.officeRateHistory;
        parsedTeacher.data.payScheduleHistory = found.payScheduleHistory;
        parsedTeacher.data.pendingSchedule = found.pendingSchedule;
        if (command.clearPendingSchedule) {
          delete parsedTeacher.data.pendingSchedule;
          parsedTeacher.data.availability = found.availability;
          parsedTeacher.data.availabilityFrom = found.availabilityFrom;
        } else {
          const scheduleChanged =
            JSON.stringify(found.availability) !== JSON.stringify(parsedTeacher.data.availability) ||
            found.availabilityFrom !== parsedTeacher.data.availabilityFrom;
          const explicitDate =
            command.scheduleEffectiveDate ??
            (parsedTeacher.data.availabilityFrom !== found.availabilityFrom
              ? parsedTeacher.data.availabilityFrom
              : undefined);
          const effective = explicitDate || DEMO_TODAY;
          if (command.scheduleEffectiveDate && !isScheduleDate(command.scheduleEffectiveDate)) {
            throw new Error("请选择有效的课表生效日期");
          }
          if (explicitDate && (scheduleChanged || command.scheduleEffectiveDate)) {
            const effectivePeriod =
              effective.slice(0, 7) + (Number(effective.slice(8, 10)) <= 15 ? "-1" : "-2");
            const locked = data.halfMonthPayroll?.some(
              (item) =>
                item.teacherId === found.id &&
                item.period === effectivePeriod &&
                item.status !== "待确认",
            );
            if (locked) {
              throw new Error("生效日期所在半月工资单已确认或已发放，请选择未关账日期");
            }
          }
          if (command.scheduleEffectiveDate && command.scheduleEffectiveDate > referenceToday) {
            parsedTeacher.data.pendingSchedule = {
              effectiveDate: command.scheduleEffectiveDate,
              slots: parsedTeacher.data.availability,
            };
            parsedTeacher.data.availability = found.availability;
            parsedTeacher.data.availabilityFrom = found.availabilityFrom;
          } else {
            const previous = found.availabilityFrom || found.startDate || "";
            if (
              effective > previous &&
              scheduleChanged
            ) {
              parsedTeacher.data.payScheduleHistory = [
                ...(found.payScheduleHistory ?? []),
                { from: previous, until: effective, slots: found.availability },
              ];
              parsedTeacher.data.availabilityFrom = effective;
            }
            if (
              parsedTeacher.data.pendingSchedule &&
              parsedTeacher.data.pendingSchedule.effectiveDate <= effective
            ) {
              delete parsedTeacher.data.pendingSchedule;
            }
          }
        }
        const pendingCheckSchedule = JSON.stringify([
          parsedTeacher.data.availability,
          parsedTeacher.data.availabilityFrom,
          parsedTeacher.data.availabilitySource,
          parsedTeacher.data.pendingSchedule,
        ]);
        if (beforeSchedule && beforeSchedule !== pendingCheckSchedule) {
          const availabilityConflicts = findTeacherAvailabilityChangeConflicts(
            data.lessons,
            found,
            parsedTeacher.data,
            referenceToday,
          );
          if (availabilityConflicts.length > 0) {
            const preview = availabilityConflicts
              .slice(0, 3)
              .map((l) => `${l.date} ${l.time}`)
              .join("、");
            throw new Error(
              command.clearPendingSchedule
                ? `有 ${availabilityConflicts.length} 节未开始课程依赖待生效课表（如 ${preview}），请先联系教务取消课程后再撤销`
                : `新可用时间与 ${availabilityConflicts.length} 节未开始课程冲突（如 ${preview}），请先联系教务取消课程后重新排课，或延后课表生效日期后再保存`,
            );
          }
        }
      }
      const beforeCurrentAvailability = found
        ? JSON.stringify([found.availability, found.availabilitySource])
        : "";
      parsedTeacher.data.teacherNumber = found?.teacherNumber || newTeacherNumber(data.teachers);
      if (found) {
        const previousName = found.name;
        Object.assign(found, parsedTeacher.data);
        if (previousName !== parsedTeacher.data.name) {
          const linkedAccount = data.accounts.find(
            (account) => account.teacherId === parsedTeacher.data.id,
          );
          if (linkedAccount) linkedAccount.name = parsedTeacher.data.name;
        }
      } else data.teachers.push(parsedTeacher.data);
      const afterSchedule = JSON.stringify([
        parsedTeacher.data.availability,
        parsedTeacher.data.availabilityFrom,
        parsedTeacher.data.availabilitySource,
        parsedTeacher.data.pendingSchedule,
      ]);
      if (beforeSchedule && beforeSchedule !== afterSchedule) {
        for (const l of data.lessons.filter(
          (l) =>
            l.teacherId === command.teacher.id &&
            l.date >= DEMO_TODAY &&
            l.status === "未开始" &&
            l.conflict,
        )) {
          if (
            isAvailable(
              data,
              l.teacherId,
              l.date,
              l.time,
              l.duration,
              l.studentId,
              l.id,
              false,
              true,
            ).length === 0
          ) {
            l.conflict = false;
          }
        }
        const afterCurrentAvailability = JSON.stringify([
          parsedTeacher.data.availability,
          parsedTeacher.data.availabilitySource,
        ]);
        const currentAvailabilityChanged =
          !found ||
          beforeCurrentAvailability !== afterCurrentAvailability ||
          Boolean(command.clearPendingSchedule);
        const pendingEffectiveDate =
          parsedTeacher.data.pendingSchedule?.effectiveDate &&
          parsedTeacher.data.pendingSchedule.effectiveDate > DEMO_TODAY
            ? parsedTeacher.data.pendingSchedule.effectiveDate
            : undefined;
        let nextLocks = data.teacherSlotLocks ?? [];
        const prunedSlotsMap = new Map<string, { date: string; time: string }>();
        let pruneEffectiveDate = DEMO_TODAY;
        if (currentAvailabilityChanged) {
          const immediatePruned = pruneSlotLocksAfterAvailabilityChange(
            nextLocks,
            parsedTeacher.data,
            DEMO_TODAY,
          );
          nextLocks = immediatePruned.locks;
          for (const slot of immediatePruned.prunedSlots) {
            prunedSlotsMap.set(`${slot.date}|${slot.time}`, slot);
          }
        }
        if (pendingEffectiveDate) {
          const pendingPruned = pruneSlotLocksAfterAvailabilityChange(
            nextLocks,
            parsedTeacher.data,
            pendingEffectiveDate,
          );
          nextLocks = pendingPruned.locks;
          if (prunedSlotsMap.size === 0 && pendingPruned.prunedSlots.length > 0) {
            pruneEffectiveDate = pendingEffectiveDate;
          }
          for (const slot of pendingPruned.prunedSlots) {
            prunedSlotsMap.set(`${slot.date}|${slot.time}`, slot);
          }
        }
        const allPrunedSlots = [...prunedSlotsMap.values()];
        if (allPrunedSlots.length > 0) {
          data.teacherSlotLocks = nextLocks;
          data.teacherSlotLockLogs = [
            {
              id: id(),
              teacherId: parsedTeacher.data.id,
              action: "availability_cleanup",
              applyFollowing: true,
              slots: allPrunedSlots,
              note: `老师可上课时间自 ${pruneEffectiveDate} 起调整，自动清理落出开放范围的锁课记录`,
              operator: command.operator || "管理员",
              operatorAccountId: command.operatorAccountId,
              at: recordedAt,
            },
            ...(data.teacherSlotLockLogs ?? []),
          ];
        }
      }
      event("修改老师", "更新老师资料与可上课时间", "", command.teacher.id);
      break;
    }
    case "leave.request":
    case "teacher.leave": {
      const isTeacherRequest = command.type === "leave.request";
      const info = isTeacherRequest ? command.leave : command;
      const t = teacher(info.teacherId);
      if (t.status === "已离职") {
        throw new Error("已离职老师不可申请或登记请假");
      }
      const mode = info.mode ?? "time_range";
      const reasonText = info.reason.trim();
      if (!reasonText) throw new Error("请填写请假或取消原因");

      const sameLessonSelection = (a?: string[], b?: string[]) => {
        const sa = [...new Set(a ?? [])].sort();
        const sb = [...new Set(b ?? [])].sort();
        return sa.length === sb.length && sa.every((v, idx) => v === sb[idx]);
      };

      let start = "";
      let end = "";
      let selectedLessonIds: string[] | undefined;
      let impacted: Lesson[] = [];

      if (mode === "lessons") {
        const uniqueIds = [...new Set((info.lessonIds ?? []).filter(Boolean))];
        if (!uniqueIds.length) {
          throw new Error("请至少选择一节需要取消的课程");
        }
        const selected = uniqueIds.map((lid) => lesson(lid));
        for (const item of selected) {
          if (item.teacherId !== t.id) {
            throw new Error("只能选择该老师名下的课程");
          }
          if (item.status !== "未开始") {
            throw new Error("仅可选择尚未开始的课程");
          }
        }
        const window = deriveLeaveWindowFromLessons(selected);
        start = window.start;
        end = window.end;
        selectedLessonIds = uniqueIds;
        impacted = selected;
      } else {
        start = info.start?.trim() || "";
        end = info.end?.trim() || "";
        const toBoundIso = (value: string, endOfDay = false) => {
          const trimmed = value.trim().replace(" ", "T");
          if (trimmed.length === 10) {
            return `${trimmed}T${endOfDay ? "23:59:59" : "00:00:00"}+08:00`;
          }
          if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
            return `${trimmed}+08:00`;
          }
          return `${trimmed.slice(0, 16)}:00+08:00`;
        };
        const startMs = start
          ? Date.parse(toBoundIso(start, false))
          : Number.NaN;
        const endMs = end
          ? Date.parse(toBoundIso(end, true))
          : Number.NaN;
        if (!start || !end || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
          throw new Error("请检查请假起止时间和原因");
        }
        impacted = data.lessons.filter(
          (l) =>
            l.teacherId === t.id &&
            l.status === "未开始" &&
            overlapsLeave(l.date, l.time, l.duration, start, end),
        );
      }

      const targetStatus = isTeacherRequest ? "待审批" : "已登记";
      if (
        data.leaves.some(
          (l) =>
            l.teacherId === t.id &&
            l.status === targetStatus &&
            (l.mode ?? "time_range") === mode &&
            (mode === "lessons"
              ? sameLessonSelection(l.lessonIds, selectedLessonIds)
              : l.start === start && l.end === end),
        )
      ) {
        message = isTeacherRequest ? "已有相同的待审批申请" : "请假已登记";
        break;
      }

      const leaveId = id();
      const leaveRecord: DemoState["leaves"][number] = {
        id: leaveId,
        teacherId: t.id,
        mode,
        start,
        end,
        ...(selectedLessonIds ? { lessonIds: selectedLessonIds } : {}),
        affectedLessonIds: impacted.map((l) => l.id),
        reason: reasonText,
        status: targetStatus,
        source: isTeacherRequest ? "teacher" : "tm",
        submittedAt: recordedAt,
        submittedBy: command.operator || (isTeacherRequest ? t.name : "TM"),
        submittedByAccountId: command.operatorAccountId,
        ...(!isTeacherRequest && command.waiveCancelPenalty
          ? { waiveCancelPenalty: true }
          : {}),
      };
      data.leaves.push(leaveRecord);

      if (isTeacherRequest) {
        event(
          mode === "lessons" ? "老师取消课申请" : "老师请假申请",
          mode === "lessons"
            ? `申请取消 ${impacted.length} 节课程（${reasonText}）`
            : `${start} 至 ${end}，涉及 ${impacted.length} 节已排课（${reasonText}）`,
          "",
          t.id,
        );
        message =
          mode === "lessons"
            ? "取消课申请已提交，等待 TM 审批"
            : "请假申请已提交，等待 TM 审批";
      } else {
        impacted.forEach((l) => {
          l.leaveFlag = true;
        });
        teacherTasks(
          t,
          impacted,
          mode === "lessons"
            ? "申请取消课程，需要通知学员"
            : "请假，需要核对课程",
          `leave:${leaveId}`,
        );
        event(
          mode === "lessons" ? "登记老师取消课" : "老师请假",
          mode === "lessons"
            ? `登记取消 ${impacted.length} 节课程（${reasonText}）`
            : `${start} 至 ${end}，涉及 ${impacted.length} 节已排课`,
          "",
          t.id,
        );
        const leaveReasonEn = translateSystemReasonToEn(reasonText);
        pushTeacherMessage(
          t.id,
          "academic",
          mode === "lessons" ? "取消课记录已更新" : "请假记录已更新",
          mode === "lessons"
            ? `已登记取消 ${impacted.length} 节课程（${reasonText}）`
            : `${start} 至 ${end} 请假已登记（${reasonText}）`,
          "/me/attendance?tab=leave",
          undefined,
          {
            titleEn:
              mode === "lessons"
                ? "Lesson Cancellation Recorded"
                : "Leave Recorded",
            bodyEn:
              mode === "lessons"
                ? `${impacted.length} ${impacted.length === 1 ? "lesson" : "lessons"} marked for cancellation${leaveReasonEn ? ` (${leaveReasonEn})` : ""}.`
                : `Leave recorded from ${start} to ${end}${leaveReasonEn ? ` (${leaveReasonEn})` : ""}.`,
          },
        );
        message = `请假已登记，${impacted.length} 节课由教务跟进`;
      }
      break;
    }
    case "teacher.offboard": {
      const t = teacher(command.teacherId);
      if (t.status === "已离职") { message = "该老师已办理离职"; break; }
      if (t.status === "待离职" || t.offboarding) {
        throw new Error("该老师已在离职流程中，请直接修改离职生效时间或撤销申请");
      }
      const effectiveDate = businessDate(
        command.effectiveDate ?? command.payrollEndDate ?? DEMO_TODAY,
      );
      if (effectiveDate < DEMO_TODAY) {
        throw new Error("离职生效时间只能选择今天或之后的日期");
      }
      const reasonText = command.reason.trim();
      if (!reasonText) throw new Error("请填写离职原因");
      const nowMs = schedulingNow();
      const impact = teacherOffboardImpactDetails(data, t.id, nowMs);
      const studentNotices = impact.noticeStudents.map((s) => ({
        studentId: s.id,
        studentName: s.name,
        owner: s.owner?.trim() || "待分配",
        ownerAccountId: s.ownerAccountId,
        initialUnstartedLessons: impact.lessons.filter(
          (l) => l.studentId === s.id,
        ).length,
        notified: false,
      }));
      t.payrollEndDate = effectiveDate;
      t.offboarding = {
        status: studentNotices.length ? "pending_notice" : "scheduled",
        effectiveDate,
        reason: reasonText,
        requestedAt: recordedAt,
        requestedBy: command.operator || "TM",
        requestedByAccountId: command.operatorAccountId,
        studentNotices,
      };
      const ctx = {
        nowMs,
        today: DEMO_TODAY,
        recordedAt,
        operator: command.operator || "TM",
        getProgress: getStudentScheduleProgress,
      };
      if (studentNotices.length > 0) {
        t.status = "待离职";
        for (const notice of studentNotices) {
          const targetLessons = impact.lessons.filter(
            (l) => l.studentId === notice.studentId,
          );
          addTask({
            studentId: notice.studentId,
            title: `老师 ${t.name} 发起离职（生效时间 ${effectiveDate}），请通知学员`,
            owner: notice.owner,
            ownerAccountId: notice.ownerAccountId,
            teacherId: t.id,
            sourceType: "teacher",
            sourceId: `offboard-notice:${t.id}`,
            lessonIds: targetLessons.map((l) => l.id),
            note: `学员 ${notice.studentName} 在该老师名下有 ${targetLessons.length} 节未结束课程，离职生效时间 ${effectiveDate}，请通知学员后在老师学员列表勾选「老师离职通知」。`,
          });
        }
        const offboardReasonEn = translateSystemReasonToEn(reasonText);
        pushOffboardTeacherMessage(data, {
          teacherId: t.id,
          title: "离职申请已提交",
          titleEn: "Offboarding Requested",
          body: `您的离职申请已提交，离职生效及薪资结算截止时间为 ${effectiveDate}（含当天）。原因：${reasonText}。当前等待教务通知相关学员（共 ${studentNotices.length} 位），全部通知完成后离职申请生效。`,
          bodyEn: `Your offboarding request has been submitted. Effective & payroll cutoff date: ${effectiveDate} (inclusive).${offboardReasonEn ? ` Reason: ${offboardReasonEn}.` : ""} Pending ops notification to ${studentNotices.length} ${studentNotices.length === 1 ? "student" : "students"} before taking effect.`,
          recordedAt,
          operator: command.operator || "TM",
          relatedId: `offboard-request:${t.id}:${recordedAt}`,
        });
        event(
          "老师离职申请",
          `${reasonText}，离职生效及薪资结算时间 ${effectiveDate}（含当天），待教务通知 ${studentNotices.length} 位学员`,
          "",
          t.id,
        );
        message = `已发起离职申请，已通知教务跟进 ${studentNotices.length} 位学员，老师已停止排课。`;
        break;
      }
      const offboardNoLessonReasonEn = translateSystemReasonToEn(reasonText);
      pushOffboardTeacherMessage(data, {
        teacherId: t.id,
        title: "离职申请已提交",
        titleEn: "Offboarding Requested",
        body: `您的离职申请已提交，离职生效及薪资结算截止时间为 ${effectiveDate}（含当天）。原因：${reasonText}。名下暂无未结束已排课程。`,
        bodyEn: `Your offboarding request has been submitted. Effective & payroll cutoff date: ${effectiveDate} (inclusive).${offboardNoLessonReasonEn ? ` Reason: ${offboardNoLessonReasonEn}.` : ""} No upcoming scheduled lessons are affected.`,
        recordedAt,
        operator: command.operator || "TM",
        relatedId: `offboard-request:${t.id}:${recordedAt}`,
      });
      const outcome = confirmTeacherOffboard(data, t, ctx);
      if (outcome.stage === "completed") {
        const disabledAccount = data.accounts.some(
          (account) => account.teacherId === t.id && !account.enabled,
        );
        message = impact.boundOnlyStudents.length
          ? `已办理离职，相关教学安排已解除${disabledAccount ? "，老师端登录账号已同步停用" : ""}。`
          : disabledAccount
            ? "已办理离职，老师端登录账号已同步停用。"
            : "已办理离职。";
      } else {
        message = `已发起离职申请（无需通知学员），将于 ${effectiveDate} 结束后正式离职，老师已停止排课。`;
      }
      break;
    }
    case "teacher.offboard.notifyStudent": {
      const t = teacher(command.teacherId);
      if (t.status !== "待离职" || !t.offboarding) {
        throw new Error("该老师当前不在待离职流程中");
      }
      if (t.offboarding.status !== "pending_notice") {
        throw new Error("离职前置通知已全部完成，不可变更勾选状态");
      }
      const entry = t.offboarding.studentNotices.find(
        (n) => n.studentId === command.studentId,
      );
      if (!entry) {
        throw new Error("该学员不在本次老师离职通知清单中");
      }
      entry.notified = command.notified;
      if (command.notified) {
        entry.notifiedAt = recordedAt;
        entry.notifiedBy = command.operator || "教务";
        entry.notifiedByAccountId = command.operatorAccountId;
      } else {
        delete entry.notifiedAt;
        delete entry.notifiedBy;
        delete entry.notifiedByAccountId;
      }
      const noticeTask = data.tasks.find(
        (task) =>
          task.studentId === command.studentId &&
          task.sourceType === "teacher" &&
          task.sourceId === `offboard-notice:${t.id}`,
      );
      if (noticeTask) {
        if (command.notified) {
          const actorAccount = command.operatorAccountId
            ? data.accounts.find((a) => a.id === command.operatorAccountId)
            : undefined;
          noticeTask.status = "已完成";
          noticeTask.result = "已通知学员老师离职";
          noticeTask.completedAt = recordedAt;
          noticeTask.completedBy = command.operator || "教务";
          noticeTask.completedByAccountId = command.operatorAccountId;
          noticeTask.completedByRoleId = actorAccount?.roleId;
        } else {
          noticeTask.status = "待处理";
          noticeTask.result = "";
          noticeTask.completedAt = "";
          noticeTask.completedBy = undefined;
          noticeTask.completedByAccountId = undefined;
          noticeTask.completedByRoleId = undefined;
        }
      }
      event(
        "老师离职通知",
        `${command.notified ? "已通知" : "取消通知"}学员 ${entry.studentName}（老师离职生效时间 ${t.offboarding.effectiveDate}）`,
        command.studentId,
        t.id,
      );
      if (t.offboarding.studentNotices.every((n) => n.notified)) {
        const outcome = confirmTeacherOffboard(data, t, {
          nowMs: schedulingNow(),
          today: DEMO_TODAY,
          recordedAt,
          operator: command.operator || "教务",
          getProgress: getStudentScheduleProgress,
        });
        message =
          outcome.stage === "completed"
            ? "已完成全部学员离职通知，老师已正式离职并停用账号。"
            : `已完成全部学员离职通知，离职申请已生效，将于 ${t.offboarding.effectiveDate} 结束后正式离职。`;
      } else {
        const done = t.offboarding.studentNotices.filter((n) => n.notified).length;
        const total = t.offboarding.studentNotices.length;
        message = command.notified
          ? `已确认通知学员 ${entry.studentName}（离职通知进度 ${done}/${total}）`
          : `已取消学员 ${entry.studentName} 的离职通知勾选`;
      }
      break;
    }
    case "teacher.offboard.update": {
      const t = teacher(command.teacherId);
      if (
        t.status !== "待离职" ||
        !t.offboarding ||
        t.offboarding.status === "completed"
      ) {
        throw new Error("仅待离职状态的申请支持修改离职生效时间");
      }
      const effectiveDate = businessDate(command.effectiveDate);
      if (effectiveDate < DEMO_TODAY) {
        throw new Error("离职生效时间只能选择今天或之后的日期");
      }
      const periodOf = (date: string) =>
        date.slice(0, 7) + (Number(date.slice(8, 10)) <= 15 ? "-1" : "-2");
      const lockedPeriods = new Set(
        (data.halfMonthPayroll ?? [])
          .filter((item) => item.teacherId === t.id && item.status !== "待确认")
          .map((item) => item.period),
      );
      const oldEffectiveDate = t.offboarding.effectiveDate;
      if (
        effectiveDate !== oldEffectiveDate &&
        (lockedPeriods.has(periodOf(effectiveDate)) ||
          lockedPeriods.has(periodOf(oldEffectiveDate)))
      ) {
        throw new Error("原定或目标离职生效时间所在半月工资单已确认或已发放，无法修改");
      }
      const nextReason = command.reason?.trim() || t.offboarding.reason;
      if (effectiveDate < oldEffectiveDate) {
        t.offboarding.previousEffectiveDate =
          t.offboarding.previousEffectiveDate &&
          t.offboarding.previousEffectiveDate > oldEffectiveDate
            ? t.offboarding.previousEffectiveDate
            : oldEffectiveDate;
        t.offboarding.effectiveDateMovedEarlierAt = recordedAt;
      }
      t.offboarding.effectiveDate = effectiveDate;
      t.offboarding.reason = nextReason;
      t.payrollEndDate = effectiveDate;
      for (const task of data.tasks) {
        if (
          task.sourceType === "teacher" &&
          task.sourceId === `offboard-notice:${t.id}`
        ) {
          task.title = `老师 ${t.name} 发起离职（生效时间 ${effectiveDate}），请通知学员`;
          const notice = t.offboarding.studentNotices.find(
            (n) => n.studentId === task.studentId,
          );
          if (notice) {
            task.note = `学员 ${notice.studentName} 在该老师名下有 ${notice.initialUnstartedLessons} 节未结束课程，离职生效时间 ${effectiveDate}，请通知学员后在老师学员列表勾选「老师离职通知」。`;
          }
        }
      }
      const nextReasonEn = translateSystemReasonToEn(nextReason);
      pushOffboardTeacherMessage(data, {
        teacherId: t.id,
        title: "离职生效时间已变更",
        titleEn: "Offboarding Date Updated",
        body: `您的离职生效及薪资结算截止时间已由 ${oldEffectiveDate} 调整为 ${effectiveDate}（含当天）。原因：${nextReason}。`,
        bodyEn: `Your offboarding & payroll cutoff date has been updated from ${oldEffectiveDate} to ${effectiveDate} (inclusive).${nextReasonEn ? ` Reason: ${nextReasonEn}.` : ""}`,
        recordedAt,
        operator: command.operator || "TM",
        relatedId: `offboard-updated:${t.id}:${recordedAt}`,
      });
      event(
        "修改老师离职时间",
        `离职生效时间由 ${oldEffectiveDate} 调整为 ${effectiveDate}（含当天）`,
        "",
        t.id,
      );
      if (t.offboarding.status === "scheduled") {
        const ctx = {
          nowMs: schedulingNow(),
          today: DEMO_TODAY,
          recordedAt,
          operator: command.operator || "TM",
          getProgress: getStudentScheduleProgress,
        };
        cancelTeacherLessonsAfterEffectiveDate(data, t, effectiveDate, ctx);
        const hasLessonOnOrBefore = data.lessons.some(
          (l) =>
            l.teacherId === t.id &&
            l.date <= effectiveDate &&
            isUnstartedBooking(l, ctx.nowMs),
        );
        if (
          DEMO_TODAY > effectiveDate ||
          (DEMO_TODAY === effectiveDate && !hasLessonOnOrBefore)
        ) {
          finalizeTeacherOffboard(data, t, ctx);
          message = `离职生效时间已调整为 ${effectiveDate}，已满足条件并正式离职。`;
          break;
        }
      }
      message = `离职生效及薪资结算时间已更新为 ${effectiveDate}`;
      break;
    }
    case "teacher.offboard.cancel": {
      const t = teacher(command.teacherId);
      if (
        t.status !== "待离职" ||
        !t.offboarding ||
        t.offboarding.status === "completed"
      ) {
        throw new Error("仅待离职状态的申请支持撤销");
      }
      const periodOf = (date: string) =>
        date.slice(0, 7) + (Number(date.slice(8, 10)) <= 15 ? "-1" : "-2");
      const locked = (data.halfMonthPayroll ?? []).some(
        (item) =>
          item.teacherId === t.id &&
          item.period === periodOf(t.offboarding!.effectiveDate) &&
          item.status !== "待确认",
      );
      if (locked && t.payMode === "OP") {
        throw new Error("当前离职生效时间所在半月工资单已确认或已发放，无法撤销离职申请");
      }
      const prev = t.offboarding;
      t.status = "在职";
      delete t.offboarding;
      delete t.payrollEndDate;
      for (const task of data.tasks) {
        if (
          task.sourceType === "teacher" &&
          task.sourceId === `offboard-notice:${t.id}` &&
          task.status === "待处理"
        ) {
          task.status = "已完成";
          task.result = "TM 已撤销老师离职申请";
          task.completedAt = recordedAt;
          task.completedBy = command.operator || "TM";
        }
      }
      const cancelOffboardNoteEn = translateSystemReasonToEn(
        command.reason?.trim() ?? "",
      );
      pushOffboardTeacherMessage(data, {
        teacherId: t.id,
        title: "离职申请已撤销",
        titleEn: "Offboarding Cancelled",
        body: `TM 已撤销您原定于 ${prev.effectiveDate} 生效的离职申请，您已恢复正常在职与排课资格。${command.reason?.trim() ? `说明：${command.reason.trim()}` : ""}`,
        bodyEn: `TM has cancelled your offboarding request scheduled for ${prev.effectiveDate}. Your active status and scheduling eligibility have been restored.${cancelOffboardNoteEn ? ` Note: ${cancelOffboardNoteEn}` : ""}`,
        recordedAt,
        operator: command.operator || "TM",
        relatedId: `offboard-cancelled:${t.id}:${recordedAt}`,
      });
      event(
        "撤销老师离职",
        `已撤销原定 ${prev.effectiveDate} 生效的离职申请${command.reason?.trim() ? `（${command.reason.trim()}）` : ""}`,
        "",
        t.id,
      );
      message = "已撤销离职申请，老师已恢复在职及可排课状态";
      break;
    }
    case "teacher.account.create": {
      const t = teacher(command.teacherId);
      if (t.status === "已离职") {
        throw new Error("老师已离职，无法开通老师端登录账号");
      }
      if (data.accounts.some((account) => account.teacherId === t.id)) {
        throw new Error("该老师已开通老师端登录账号，登录账号开通后不可修改");
      }
      const parsedLogin = teacherLoginSchema.safeParse(command.login);
      if (!parsedLogin.success) {
        throw new Error(parsedLogin.error.issues[0]?.message || "登录账号格式无效");
      }
      const login = parsedLogin.data;
      if (
        data.accounts.some(
          (account) => account.phone.trim().toLowerCase() === login.toLowerCase(),
        )
      ) {
        throw new Error("该登录账号已被其他账号使用，请更换");
      }
      if (!data.roles.some((role) => role.id === "teacher")) {
        data.roles.push(teacherRole());
      }
      data.accounts.push({
        id: id(),
        name: t.name,
        phone: login,
        roleId: "teacher",
        teacherId: t.id,
        scope: "本人",
        enabled: true,
      });
      event("老师账号", `开通老师端登录账号（${login}）`, "", t.id);
      message = "老师端登录账号已开通";
      break;
    }
    case "teacher.account.status": {
      const t = teacher(command.teacherId);
      const account = data.accounts.find((item) => item.teacherId === t.id);
      if (!account) {
        throw new Error("该老师尚未开通老师端登录账号");
      }
      if (command.enabled && t.status === "已离职") {
        throw new Error("老师已离职，无法重新启用老师端登录账号");
      }
      if (account.enabled === command.enabled) {
        message = command.enabled
          ? "老师端登录账号已处于启用状态"
          : "老师端登录账号已处于停用状态";
        break;
      }
      account.enabled = command.enabled;
      event(
        "老师账号",
        `${command.enabled ? "启用" : "停用"}老师端登录账号（${account.phone}）`,
        "",
        t.id,
      );
      message = command.enabled
        ? "老师端登录账号已重新启用"
        : "老师端登录账号已停用，当前登录态已失效";
      break;
    }
    case "halfPay.rules":
    case "halfPay.officeRate":
    case "halfPay.teacherRate":
    case "halfPay.adjust":
    case "halfPay.review":
    case "halfPay.serious":
    case "halfPay.status":
      applyHalfMonthCommand(data, command, recordedAt);
      break;
    case "role.save": {
      if (command.role.id === "admin")
        throw new Error("超级管理员角色不能修改");
      if (command.role.id === "teacher")
        throw new Error("老师系统角色不能修改");
      if (!command.role.name.trim()) throw new Error("请填写角色名称");
      const r = data.roles.find((r) => r.id === command.role.id);
      if (r) Object.assign(r, command.role);
      else data.roles.push(command.role);
      event("修改权限", `更新角色 ${command.role.name}`);
      break;
    }
    case "role.delete": {
      if (isSystemRole(command.id)) throw new Error("系统角色不能删除");
      if (data.accounts.some((a) => a.roleId === command.id))
        throw new Error("这个角色仍有账号使用，不能删除");
      data.roles = data.roles.filter((r) => r.id !== command.id);
      message = "角色已删除";
      break;
    }
    case "account.save": {
      const a = data.accounts.find((a) => a.id === command.account.id);
      if (
        isTeacherAccount(command.account) ||
        (a && isTeacherAccount(a))
      ) {
        throw new Error("老师端登录账号请在老师详情页管理");
      }
      const targetRole = data.roles.find(
        (role) => role.id === command.account.roleId,
      );
      if (command.account.roleId === "tm") {
        delete command.account.team;
        delete command.account.group;
        delete command.account.channels;
        delete command.account.so;
        command.account.scope = "全部";
      } else if (isChannelScope(command.account, targetRole)) {
        delete command.account.team;
        delete command.account.group;
        delete command.account.so;
        command.account.scope = "本渠道";
        const normalizedChannels = [
          ...new Set(
            (command.account.channels ?? [])
              .map((item) => item.trim())
              .filter(Boolean),
          ),
        ];
        if (!normalizedChannels.length)
          throw new Error("请至少选择一个所属渠道");
        for (const ch of normalizedChannels) {
          const valid = data.catalog.some(
            (c) =>
              c.type === "渠道" &&
              c.name === ch &&
              (c.enabled || a?.channels?.includes(ch)),
          );
          if (!valid) throw new Error("请选择基础资料中启用的所属渠道");
        }
        command.account.channels = normalizedChannels;
      } else if (isSoaScope(command.account, targetRole)) {
        delete command.account.team;
        delete command.account.group;
        delete command.account.channels;
        command.account.scope = "本SO";
        const normalizedSo = (command.account.so ?? "").trim();
        if (!normalizedSo) throw new Error("请选择所属 SO");
        const validSo = data.catalog.some(
          (c) =>
            c.type === "SO" &&
            c.name === normalizedSo &&
            (c.enabled || a?.so === normalizedSo),
        );
        if (!validSo) throw new Error("请选择基础资料中启用的所属 SO");
        command.account.so = normalizedSo;
      } else {
        delete command.account.channels;
        delete command.account.so;
        if (command.account.roleId === "admin" ? command.account.scope !== "全部" : !["全部", "本队", "本组"].includes(command.account.scope)) throw new Error("数据范围只能选择全部、本队或本组，管理员使用全部");
        if (!!command.account.team !== !!command.account.group?.trim()) throw new Error("队伍与队内组别需一起填写");
        if (["本队", "本组"].includes(command.account.scope) && !command.account.team) throw new Error("请先分配队伍与组别");
        if (command.account.team && (!a || a.team !== command.account.team || a.group !== command.account.group)) {
          const team = data.catalog.find(c => c.type === "队伍" && c.name === command.account.team && c.enabled);
          if (!team || !data.catalog.some(c => c.type === "组别" && c.parentId === team.id && c.name === command.account.group && c.enabled))
            throw new Error("请选择基础资料中启用的队伍与组别");
        }
      }

      if (
        command.account.id === "u1" &&
        (!command.account.enabled || command.account.roleId !== "admin")
      )
        throw new Error("不能停用最后一个超级管理员");
      if (a && !command.account.enabled) {
        const owned = data.students.filter((s) => s.ownerAccountId === a.id);
        const feedback = data.feedback.filter(
          (f) => f.owner === a.name && f.status !== "已完成",
        );
        if ((owned.length || feedback.length) && !command.handoverTo)
          throw new Error("请先选择接手人，转交负责的学员和反馈");
        const successor = data.accounts.find(account => account.id === command.handoverTo && account.enabled && account.id !== a.id && isOpsRole(account.roleId));
        if ((owned.length || feedback.length) && !successor) throw new Error("请选择启用的接手教务账号");
        if (successor) {
          owned.forEach(s => { s.owner = successor.name; s.ownerAccountId = successor.id; });
          feedback.forEach(f => { f.owner = successor.name; });
        }
      }
      if (a && a.classInUid && command.account.classInUid !== a.classInUid) throw new Error("已关联的团队 ClassIn UID 不能直接更换，请先核实班级成员");
      for (const learner of data.students.filter(s => s.ownerAccountId === command.account.id)) learner.owner = command.account.name;
      if (a && command.account.avatar === undefined && a.avatar) {
        command.account.avatar = a.avatar;
      }
      if (a) Object.assign(a, command.account);
      else data.accounts.push(command.account);
      event("管理账号", `更新账号 ${command.account.name}`);
      break;
    }
    case "feedback-category.delete": {
      const error = feedbackCategoryDeletionError(data, command.id);
      if (error) throw new Error(error);
      const entry = data.catalog.find((item) => item.id === command.id);
      data.catalog = data.catalog.filter((item) => item.id !== command.id);
      event("删除反馈分类", `删除分类：${entry?.name}`);
      message = "分类已删除";
      break;
    }
    case "catalog.save": {
      if (!command.entry.name.trim()) throw new Error("请填写名称");
      if (
        !command.entry.enabled &&
        command.entry.type === "SO" &&
        data.teachers.some(
          (t) => t.so === command.entry.name && t.status !== "已离职",
        )
      )
        throw new Error("仍有在职老师使用这个 SO，不能停用");
      const incoming = {...command.entry};
      const previous = data.catalog.find(item => item.id === incoming.id);
      if (previous && incoming.type !== previous.type) throw new Error("已创建的资料不能更换类型");
      if (incoming.type === "老师标签") {
        incoming.name = incoming.name.trim();
        if (data.catalog.some(c=>c.type === "老师标签" && c.id !== incoming.id && c.name === incoming.name)) throw new Error("已有同名老师标签");
      }
      if (incoming.type === "队伍" || incoming.type === "组别") {
        incoming.name = incoming.name.trim();
        const team = data.catalog.find(c => c.type === "队伍" && c.id === incoming.parentId);
        if (incoming.type === "组别" && (!team || (incoming.enabled && !team.enabled))) throw new Error("请选择启用的所属队伍");
        if (data.catalog.some(c => c.id !== incoming.id && c.type === incoming.type && c.parentId === incoming.parentId && c.name === incoming.name)) throw new Error("该归属下已有同名记录");
        if (previous && incoming.parentId !== previous.parentId) throw new Error("组别不能更换所属队伍");
        if (previous && incoming.name !== previous.name) {
          for (const account of data.accounts) {
            if (incoming.type === "队伍" && account.team === previous.name) account.team = incoming.name;
            if (incoming.type === "组别" && account.team === team?.name && account.group === previous.name) account.group = incoming.name;
          }
          for (const tutor of data.teachers) {
            if (incoming.type === "队伍" && tutor.team === previous.name) tutor.team = incoming.name;
          }
        }
      }
      if (incoming.type === "项目") {
        incoming.historicalChannelIds = [...new Set([...(previous?.historicalChannelIds || []), ...(previous?.channelIds || [])])];
        if (incoming.channelIds === undefined) {
          incoming.channelIds = previous?.channelIds ?? [];
        }
        delete incoming.parentId;
        delete incoming.scopeChannelId;
        if (incoming.unitPrice !== undefined && (!Number.isFinite(incoming.unitPrice) || incoming.unitPrice < 0))
          throw new Error("请填写有效的结算单价");
        for (const channelId of incoming.channelIds || []) {
          if (!data.catalog.some(c => c.id === channelId && c.type === "渠道" && (c.enabled || previous?.channelIds?.includes(channelId))))
            throw new Error("合作渠道不存在");
        }
        if (incoming.enabled && (!Number.isInteger(incoming.monthlyLessons) || (incoming.monthlyLessons ?? 0) <= 0))
          throw new Error("请填写正整数月应上课数");
        if (previous && previous.name !== incoming.name)
          for (const student of data.students)
            if (student.project === previous.name) student.project = incoming.name;
      }
      if (previous && incoming.type === "渠道" && incoming.name !== previous.name) {
        for (const student of data.students)
          if (student.channel === previous.name) student.channel = incoming.name;
        for (const acc of data.accounts) {
          if (acc.channels?.includes(previous.name)) {
            acc.channels = acc.channels.map((c) =>
              c === previous.name ? incoming.name : c,
            );
          }
        }
      }
      if (previous && incoming.type === "SO" && incoming.name !== previous.name) {
        for (const acc of data.accounts) {
          if (acc.so === previous.name) acc.so = incoming.name;
        }
      }
      if (incoming.type === "项目" && incoming.monthlyLessons && incoming.monthlyLessons !== previous?.monthlyLessons) {
        incoming.targetHistory = [...(previous?.targetHistory || []),
          { at: recordedAt, lessons: incoming.monthlyLessons, operator: command.operator || "教务" }];
      }
      if (incoming.type === "项目" || incoming.type === "渠道") {
        if (data.catalog.some(item => item.id !== incoming.id && item.type === incoming.type && item.name.trim() === incoming.name.trim()))
          throw new Error(incoming.type === "渠道" ? "已有同名渠道" : "已有同名项目");
      }
      if (incoming.type === "渠道" && command.projectIds) {
        for (const id of command.projectIds) {
          const project = data.catalog.find(p => p.id === id && p.type === "项目");
          if (!project || (!project.enabled && !project.channelIds?.includes(incoming.id)))
            throw new Error("请选择启用的合作项目");
        }
        for (const project of data.catalog.filter(p => p.type === "项目")) {
          const linked = project.channelIds?.includes(incoming.id) || false;
          const selected = command.projectIds.includes(project.id);
          if (linked === selected) continue;
          project.historicalChannelIds = [...new Set([...(project.historicalChannelIds || []), ...(project.channelIds || [])])];
          project.channelIds = selected
            ? [...(project.channelIds || []), incoming.id]
            : (project.channelIds || []).filter(id => id !== incoming.id);
          delete project.parentId;
          delete project.scopeChannelId;
        }
      }
      if (command.entry.type === "反馈分类") {
        data.catalog = saveFeedbackCategory(data.catalog, command.entry);
      } else {
        const entry = data.catalog.find((e) => e.id === command.entry.id);
        if (entry) Object.assign(entry, incoming);
        else data.catalog.push(incoming);
      }
      event("基础资料", `更新${command.entry.type}：${command.entry.name}`);
      break;
    }
    case "rules.save": {
      if (command.rules.lowBalance < 0) throw new Error("请填写有效阈值");
      data.rules = command.rules;
      event("业务规则", "更新业务规则与提醒阈值");
      break;
    }
    case "report.correct": {
      const report = required(
        data.reports.find((item) => item.id === command.id),
        "找不到这条课后记录",
      );
      if (!command.reason.trim()) throw new Error("请填写更正原因");
      if (!command.material.trim() || !command.to.trim())
        throw new Error("请填写教材和结束页码或章节");
      const before = `${formatMaterialProgress(report.material, report.from)} → ${formatStudentProgress(report.to)}`;
      report.material = command.material.trim();
      report.from = command.from.trim();
      report.to = command.to.trim();
      report.recordedAt = recordedAt;
      const latest = data.reports
        .filter((item) => item.studentId === report.studentId)
        .sort((a, b) => {
          const al = lesson(a.lessonId),
            bl = lesson(b.lessonId);
          return (bl.date + bl.time).localeCompare(al.date + al.time);
        })[0];
      if (latest) {
        student(report.studentId).material = latest.material;
        student(report.studentId).unit = latest.to;
      }
      event(
        "更正教材进度",
        `${before} 更正为 ${formatMaterialProgress(report.material, report.from)} → ${formatStudentProgress(report.to)}；${command.reason.trim()}`,
        report.studentId,
        report.teacherId,
        { relatedType: "lesson", relatedId: report.lessonId },
      );
      break;
    }
    case "report.save": {
      const l = lesson(command.report.lessonId);
      if (!canSubmitLessonReport(l))
        throw new Error(
          "仅能为已结束且待确认、已完成或缺席的课程提交进度，未来或未开始课程不能提前结课",
        );
      if (!canEditReportInPayPeriod(data, l))
        throw new Error("该半月薪资已确认，无法继续补交或修改课后记录");
      if (command.report.teacherId !== l.teacherId)
        throw new Error("只能为自己的课程结课");
      if (command.report.studentId !== l.studentId)
        throw new Error("教学进度与课程学生不一致");
      const periodRules = rulesForPeriod(data, lessonPayPeriod(l.date));
      const needPhoto = requiresPostClassPhoto(l, periodRules.studentCancelMinutes);
      if (needPhoto && !command.report.screenshot)
        throw new Error("请上传本节课教材进度截图（图片）");
      if (
        command.report.screenshot &&
        !/^data:image\/(png|jpeg|webp);base64,/.test(command.report.screenshot) &&
        !/^\/api\/files\/[0-9a-f-]{36}$/.test(command.report.screenshot) &&
        !/^\/textbooks\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp)$/.test(
          command.report.screenshot,
        )
      )
        throw new Error("截图格式无效");
      if (!command.report.material.trim() || (!command.report.to.trim() && !command.report.screenshot))
        throw new Error("请填写教材并上传进度图片或填写结束页码");
      const r = data.reports.find((r) => r.lessonId === l.id);
      if (r) {
        const originalRecordedAt = r.recordedAt || recordedAt;
        Object.assign(r, command.report, {
          recordedAt: originalRecordedAt,
          updatedAt: recordedAt,
        });
      } else {
        data.reports.push({
          ...command.report,
          id: id(),
          recordedAt,
          updatedAt: recordedAt,
        });
      }
      const latest = data.reports
        .filter((item) => item.studentId === l.studentId)
        .sort((a, b) => {
          const aLesson = lesson(a.lessonId),
            bLesson = lesson(b.lessonId);
          return (bLesson.date + bLesson.time).localeCompare(
            aLesson.date + aLesson.time,
          );
        })[0];
      if (latest) {
        if (latest.to.trim()) student(l.studentId).unit = latest.to;
        if (latest.material.trim()) student(l.studentId).material = latest.material;
      }
      event(
        "课后记录",
        `${formatMaterialProgress(command.report.material, command.report.to || "已传教材进度图")}`,
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
      message = "Lesson closed";
      break;
    }
    case "leave.review": {
      const leave = required(
        data.leaves.find((l) => l.id === command.id),
        "找不到这条申请",
      );
      if (leave.status !== "待审批") throw new Error("该请假记录无需审批");
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      const t = teacher(leave.teacherId);
      const isLessonsMode = (leave.mode ?? "time_range") === "lessons";
      const reviewNote = command.note?.trim() || "";
      leave.status = command.approve ? "已通过" : "已驳回";
      leave.reviewedAt = recordedAt;
      leave.reviewedBy = command.operator || "TM";
      leave.reviewedByAccountId = command.operatorAccountId;
      leave.reviewedByRoleId = actorAccount?.roleId;
      if (reviewNote) leave.reviewNote = reviewNote;

      const formatLeaveClock = (value: string) =>
        value.includes("T") ? value.replace("T", " ").slice(0, 16) : value;
      const startClock = formatLeaveClock(leave.start);
      const endClock = formatLeaveClock(leave.end);
      if (command.approve) {
        if (command.waiveCancelPenalty) {
          leave.waiveCancelPenalty = true;
        }
        const impacted = data.lessons.filter(
          (item) =>
            item.teacherId === t.id &&
            item.status === "未开始" &&
            leaveAffectsLesson(leave, item),
        );
        leave.affectedLessonIds = impacted.map((item) => item.id);
        impacted.forEach((item) => {
          item.leaveFlag = true;
        });
        teacherTasks(
          t,
          impacted,
          isLessonsMode
            ? "申请取消课程，需要通知学员"
            : "请假，需要核对课程",
          `leave:${leave.id}`,
        );
        event(
          isLessonsMode ? "审批通过老师取消课" : "审批通过老师请假",
          isLessonsMode
            ? `通过取消 ${impacted.length} 节课程申请，涉及 ${new Set(impacted.map((i) => i.studentId)).size} 位学员`
            : `${startClock} 至 ${endClock} 请假通过，涉及 ${impacted.length} 节已排课`,
          "",
          t.id,
        );
      } else {
        event(
          isLessonsMode ? "驳回老师取消课" : "驳回老师请假",
          `${startClock} 至 ${endClock}${reviewNote ? `：${reviewNote}` : ""}`,
          "",
          t.id,
        );
      }
      const reviewNoteEn = translateSystemReasonToEn(reviewNote);
      pushTeacherMessage(
        leave.teacherId,
        "academic",
        command.approve
          ? isLessonsMode
            ? "取消课审批通过"
            : "请假审批通过"
          : isLessonsMode
            ? "取消课审批未通过"
            : "请假审批未通过",
        `${startClock} 至 ${endClock} 的${isLessonsMode ? "取消课" : "请假"}申请已${command.approve ? "通过" : "驳回"}${reviewNote ? `（${reviewNote}）` : ""}`,
        "/me/attendance?tab=leave",
        undefined,
        {
          titleEn: command.approve
            ? isLessonsMode
              ? "Cancellation Approved"
              : "Leave Approved"
            : isLessonsMode
              ? "Cancellation Rejected"
              : "Leave Rejected",
          bodyEn: `Your ${isLessonsMode ? "cancellation" : "leave"} request (${startClock} to ${endClock}) was ${command.approve ? "approved" : "rejected"}${reviewNoteEn ? ` (${reviewNoteEn})` : ""}.`,
        },
      );
      message = command.approve ? "申请已审批通过" : "申请已驳回";
      break;
    }
    case "leave.withdraw": {
      const leave = required(
        data.leaves.find((l) => l.id === command.id),
        "找不到这条申请",
      );
      if (leave.status !== "待审批") {
        throw new Error("仅待审批的申请可撤回");
      }
      leave.status = "已撤回";
      leave.withdrawnAt = recordedAt;
      const formatWithdrawClock = (value: string) =>
        value.includes("T") ? value.replace("T", " ").slice(0, 16) : value;
      event(
        "撤回请假申请",
        `${formatWithdrawClock(leave.start)} 至 ${formatWithdrawClock(leave.end)}（${leave.reason}）`,
        "",
        leave.teacherId,
      );
      message = "申请已撤回";
      break;
    }
    case "leave.cancel": {
      const leave = required(
        data.leaves.find((l) => l.id === command.id),
        "找不到这条请假记录",
      );
      const reasonText = command.reason.trim();
      if (!reasonText) throw new Error("请填写取消请假原因");
      const check = validateLeaveCancelAt(
        leave,
        command.cancelAt,
        operationsNow(),
      );
      if (!check.ok) {
        throw new Error(check.error);
      }

      const t = teacher(leave.teacherId);
      const isLessonsMode = (leave.mode ?? "time_range") === "lessons";
      const prevStart = leave.start;
      const prevEnd = leave.end;
      const prevLessonIds = [...(leave.lessonIds ?? [])];
      const prevAffectedLessonIds = [...(leave.affectedLessonIds ?? [])];

      let finalKind: "full" | "partial" = check.kind;
      let keptLessonIds = prevLessonIds;
      if (isLessonsMode) {
        const nextKept: string[] = [];
        const released: string[] = [];
        for (const lid of prevLessonIds) {
          const item = data.lessons.find((l) => l.id === lid);
          const itemStartMs = item
            ? Date.parse(`${item.date}T${item.time}:00+08:00`)
            : Number.NaN;
          if (Number.isFinite(itemStartMs) && itemStartMs >= check.cancelMs) {
            released.push(lid);
          } else {
            nextKept.push(lid);
          }
        }
        if (!released.length) {
          throw new Error("所选取消时间之后没有可取消的请假课节");
        }
        keptLessonIds = nextKept;
        finalKind = keptLessonIds.length === 0 ? "full" : "partial";
      }

      const coveredPeriods = halfMonthPeriodsForLeaveCancellation(
        leave,
        data.lessons,
        check.normalizedCancelAt,
        finalKind,
      );
      const lockedPayroll = (data.halfMonthPayroll ?? []).some(
        (item) =>
          item.teacherId === t.id &&
          coveredPeriods.includes(item.period) &&
          item.status !== "待确认",
      );
      if (lockedPayroll) {
        throw new Error("取消时段所在的半月工资单已确认或已发放，无法取消请假");
      }

      const actorName = command.operator || "TM";
      (leave.cancelHistory ??= []).push({
        cancelAt: check.normalizedCancelAt,
        previousEnd: prevEnd,
        mode: finalKind,
        reason: reasonText,
        at: recordedAt,
        by: actorName,
        ...(command.operatorAccountId
          ? { byAccountId: command.operatorAccountId }
          : {}),
      });
      leave.cancelledAt = recordedAt;
      leave.cancelledBy = actorName;
      leave.cancelledByAccountId = command.operatorAccountId;
      leave.cancelEffectiveFrom = check.normalizedCancelAt;
      leave.cancelReason = reasonText;

      if (finalKind === "full") {
        leave.status = "已取消";
      } else {
        leave.originalEnd ??= prevEnd;
        if (isLessonsMode) {
          leave.lessonIds = keptLessonIds;
          leave.affectedLessonIds = keptLessonIds;
          const keptLessons = keptLessonIds
            .map((lid) => data.lessons.find((l) => l.id === lid))
            .filter((item): item is Lesson => Boolean(item));
          leave.end = keptLessons.length
            ? deriveLeaveWindowFromLessons(keptLessons).end
            : check.normalizedCancelAt;
        } else {
          leave.end = check.normalizedCancelAt;
          leave.affectedLessonIds = prevAffectedLessonIds.filter((lid) => {
            const item = data.lessons.find((l) => l.id === lid);
            return item ? leaveAffectsLesson(leave, item) : false;
          });
        }
      }

      // Clear leaveFlag only for unstarted lessons no longer covered by any effective leave.
      const candidateLessonIds = new Set<string>([
        ...prevAffectedLessonIds,
        ...prevLessonIds,
        ...data.lessons
          .filter((l) => l.teacherId === t.id && l.status === "未开始" && l.leaveFlag)
          .map((l) => l.id),
      ]);
      for (const lid of candidateLessonIds) {
        const item = data.lessons.find((l) => l.id === lid);
        if (!item || item.teacherId !== t.id || item.status !== "未开始" || !item.leaveFlag) {
          continue;
        }
        if (!findMatchingEffectiveLeaveForLesson(data.leaves, item)) {
          item.leaveFlag = false;
        }
      }

      // Silently auto-complete obsolete CS tasks fully inside the cancelled segment.
      for (const task of data.tasks) {
        if (
          task.sourceType !== "teacher" ||
          task.sourceId !== `leave:${leave.id}` ||
          task.status !== "待处理"
        ) {
          continue;
        }
        const taskLessonIds = task.lessonIds ?? [];
        if (!taskLessonIds.length) {
          if (finalKind === "full") {
            task.status = "已完成";
            task.result = "后台已取消老师请假，无需按请假处理";
            task.completedAt = recordedAt;
            task.completedBy = actorName;
            task.completedByAccountId = command.operatorAccountId;
          }
          continue;
        }
        const remainingIds = taskLessonIds.filter((lid) => {
          const item = data.lessons.find((l) => l.id === lid);
          return (
            Boolean(item) &&
            item!.status === "未开始" &&
            isEffectiveLeave(leave) &&
            leaveAffectsLesson(leave, item!)
          );
        });
        if (remainingIds.length === 0) {
          task.status = "已完成";
          task.result = "后台已取消老师请假，无需按请假处理";
          task.completedAt = recordedAt;
          task.completedBy = actorName;
          task.completedByAccountId = command.operatorAccountId;
        } else if (remainingIds.length < taskLessonIds.length) {
          task.lessonIds = remainingIds;
        }
      }

      const formatCancelClock = (value: string) =>
        value.includes("T") ? value.replace("T", " ").slice(0, 16) : value;
      const prevStartLabel = formatCancelClock(prevStart);
      const prevEndLabel = formatCancelClock(prevEnd);
      const cancelAtLabel = formatCancelClock(check.normalizedCancelAt);

      const leaveCancelReasonEn = translateSystemReasonToEn(reasonText);
      pushTeacherMessage(
        t.id,
        "academic",
        finalKind === "full" ? "请假已取消" : "请假已提前结束",
        finalKind === "full"
          ? `原定 ${prevStartLabel} 至 ${prevEndLabel} 的${isLessonsMode ? "取消课" : "请假"}已取消（${reasonText}），对应时段已恢复排课。`
          : `原定 ${prevStartLabel} 至 ${prevEndLabel} 的${isLessonsMode ? "取消课" : "请假"}已从 ${cancelAtLabel} 起取消（${reasonText}），后续时段已恢复排课。`,
        "/me/attendance?tab=leave",
        undefined,
        {
          titleEn: finalKind === "full" ? "Leave Cancelled" : "Leave Shortened",
          bodyEn:
            finalKind === "full"
              ? `Your ${isLessonsMode ? "cancellation" : "leave"} (${prevStartLabel} to ${prevEndLabel}) was cancelled${leaveCancelReasonEn ? ` (${leaveCancelReasonEn})` : ""}. Affected time slots are open for scheduling again.`
              : `Your ${isLessonsMode ? "cancellation" : "leave"} (${prevStartLabel} to ${prevEndLabel}) was ended early from ${cancelAtLabel}${leaveCancelReasonEn ? ` (${leaveCancelReasonEn})` : ""}. Remaining time slots are open for scheduling again.`,
        },
      );

      event(
        "取消老师请假",
        finalKind === "full"
          ? `取消 ${prevStartLabel} 至 ${prevEndLabel} ${isLessonsMode ? "取消课" : "请假"}（${reasonText}）`
          : `自 ${cancelAtLabel} 起取消请假（原至 ${prevEndLabel}，${reasonText}）`,
        "",
        t.id,
      );

      message =
        finalKind === "full"
          ? "请假已取消，对应时段已解锁排课"
          : `已从 ${cancelAtLabel} 起取消请假，后续时段已解锁排课`;
      break;
    }
    case "language.set":
      data.language = command.language;
      break;
    case "checkin.submit": {
      const t = teacher(command.teacherId);
      const nowMs = operationsNow();
      const targetDate = command.date ?? beijingDateString(nowMs);
      const status = checkInWindowStatus(data, t.id, nowMs, targetDate);
      if (status.phase === "no_lesson") {
        throw new Error("今日暂无有效排课，无需上班打卡");
      }
      if (status.phase === "not_open") {
        throw new Error("尚未到达首节课前 60 分钟，暂未开放上班打卡");
      }
      if (status.phase === "missed") {
        throw new Error("首节课已结束，本次上班打卡窗口已关闭");
      }
      if (status.phase === "checked_in") {
        message = "今日已完成上班打卡";
        break;
      }
      const firstLesson = status.firstLesson!;
      const firstLessonEnd =
        status.firstLessonEnd ?? formatEndClock(firstLesson.time, firstLesson.duration);
      const nextStatus = status.phase === "overdue_open" ? "late" : "on_time";
      const existingIndex = data.teacherCheckIns.findIndex(
        (item) => item.teacherId === t.id && item.date === targetDate,
      );
      if (existingIndex >= 0) {
        const existing = data.teacherCheckIns[existingIndex];
        data.teacherCheckIns[existingIndex] = {
          ...existing,
          firstLessonId: firstLesson.id,
          firstLessonStart: firstLesson.time,
          firstLessonEnd,
          status: nextStatus,
          checkedInAt: recordedAt,
          resolvedAt: recordedAt,
        };
      } else {
        data.teacherCheckIns.push({
          id: `chk:${t.id}:${targetDate}`,
          teacherId: t.id,
          date: targetDate,
          firstLessonId: firstLesson.id,
          firstLessonStart: firstLesson.time,
          firstLessonEnd,
          status: nextStatus,
          checkedInAt: recordedAt,
          alertRecipientIds: resolveCheckInRecipients(data, t.id, firstLesson),
          ...(nextStatus === "late" ? { resolvedAt: recordedAt } : {}),
        });
      }
      event(
        "上班打卡",
        `${t.name} ${targetDate} 首课 ${firstLesson.time} ${nextStatus === "late" ? "超时补打" : "准时打卡"}`,
        "",
        t.id,
      );
      message = nextStatus === "late" ? "Completed late clock-in" : "Clocked in on time";
      break;
    }
    case "announcement.save": {
      const payload = command.announcement;
      if (!payload.title.trim()) throw new Error("请填写公告标题");
      const nextId = payload.id || id();
      const idx = data.announcements.findIndex((item) => item.id === nextId);
      const item = {
        ...payload,
        id: nextId,
        title: payload.title.trim(),
        body: payload.body.trim(),
        publishedAt: payload.publishedAt || recordedAt,
      };
      if (idx >= 0) data.announcements[idx] = item;
      else data.announcements.unshift(item);
      event("系统公告", `${idx >= 0 ? "更新" : "发布"}公告：${item.title}`);
      message = idx >= 0 ? "公告已更新" : "公告已发布";
      break;
    }
    case "announcement.delete": {
      const beforeLen = data.announcements.length;
      const removed = data.announcements.find((item) => item.id === command.id);
      data.announcements = data.announcements.filter((item) => item.id !== command.id);
      if (data.announcements.length === beforeLen) throw new Error("找不到这条公告");
      event("系统公告", `删除公告：${removed?.title || command.id}`);
      message = "公告已删除";
      break;
    }
    case "teacherMessage.send": {
      if (!command.title.trim()) throw new Error("请填写消息标题");
      const targets = [...new Set(command.teacherIds)];
      for (const tid of targets) {
        teacher(tid);
        pushTeacherMessage(
          tid,
          command.category,
          command.title.trim(),
          command.body.trim(),
          command.targetPath?.trim() || undefined,
        );
      }
      event("发送老师消息", `向 ${targets.length} 位老师发送：${command.title.trim()}`);
      message = `已向 ${targets.length} 位老师发送通知`;
      break;
    }
    case "teacherMessage.read": {
      const msg = required(
        data.teacherMessages.find((item) => item.id === command.id),
        "找不到这条消息",
      );
      if (!msg.readAt) msg.readAt = recordedAt;
      message = "已标记已读";
      break;
    }
    case "teacherMessage.readAll": {
      teacher(command.teacherId);
      for (const msg of data.teacherMessages) {
        if (msg.teacherId === command.teacherId && !msg.readAt) {
          msg.readAt = recordedAt;
        }
      }
      message = "已全部标为已读";
      break;
    }
    case "trainingCourse.save": {
      const payload = command.course;
      if (!payload.title.trim()) throw new Error("请填写课程标题");
      if (
        !Number.isInteger(payload.passScore) ||
        payload.passScore < 0 ||
        payload.passScore > 100
      ) {
        throw new Error("及格分数需在 0–100 之间");
      }
      const nextId = payload.id || id();
      const idx = data.trainingCourses.findIndex((item) => item.id === nextId);
      const existing = idx >= 0 ? data.trainingCourses[idx] : undefined;
      const existingMaterialIds = new Set(existing?.materials.map((m) => m.id) ?? []);
      for (const mat of payload.materials) {
        if (!existingMaterialIds.has(mat.id) && mat.kind !== "pdf" && mat.kind !== "video") {
          throw new Error("培训资料仅支持 PDF 文档或视频");
        }
      }
      const normalizedQuestions = payload.questions.map((q, qIdx) => {
        const prompt = q.prompt.trim();
        if (!prompt) {
          throw new Error(`第 ${qIdx + 1} 题缺少题干`);
        }
        const options = q.options.map((opt) => opt.trim());
        if (options.length < 2 || options.some((opt) => !opt)) {
          throw new Error(`第 ${qIdx + 1} 题至少需要 2 个非空选项`);
        }
        const answerIndices = [...new Set(q.answerIndices)]
          .filter((n) => n >= 0 && n < options.length)
          .sort((a, b) => a - b);
        if (answerIndices.length === 0) {
          throw new Error(`第 ${qIdx + 1} 题请至少设置 1 个正确答案`);
        }
        if (!q.multi && answerIndices.length !== 1) {
          throw new Error(`第 ${qIdx + 1} 题为单选题，只能设置 1 个正确答案`);
        }
        return {
          ...q,
          prompt,
          options,
          answerIndices,
        };
      });
      const item: TrainingCourse = {
        ...payload,
        id: nextId,
        title: payload.title.trim(),
        summary: payload.summary.trim(),
        questions: normalizedQuestions,
        updatedAt: recordedAt,
      };
      if (idx >= 0) data.trainingCourses[idx] = item;
      else data.trainingCourses.unshift(item);
      event("Training Kit", `${idx >= 0 ? "更新" : "新增"}培训课程：${item.title}`);
      message = idx >= 0 ? "培训课程已更新" : "培训课程已保存";
      break;
    }
    case "training.attempt.submit": {
      const t = teacher(command.teacherId);
      const course = required(
        data.trainingCourses.find((item) => item.id === command.courseId && item.active),
        "找不到该培训课程",
      );
      if (!course.questions.length) {
        throw new Error("该课程尚未配置测验题目");
      }
      let correct = 0;
      for (const q of course.questions) {
        const expected = [...new Set(q.answerIndices)].sort((a, b) => a - b);
        const picked = [...new Set(command.answers[q.id] ?? [])].sort((a, b) => a - b);
        if (
          expected.length === picked.length &&
          expected.every((value, index) => value === picked[index])
        ) {
          correct += 1;
        }
      }
      const score = Math.round((correct / course.questions.length) * 100);
      const passed = score >= course.passScore;
      const attempt: TrainingAttempt = {
        id: id(),
        courseId: course.id,
        teacherId: t.id,
        answers: command.answers,
        score,
        passed,
        submittedAt: recordedAt,
      };
      data.trainingAttempts.unshift(attempt);

      // Recalculate required training completion & best/average quizScore for this teacher
      const requiredCourses = data.trainingCourses.filter(
        (item) => item.active && item.required,
      );
      if (requiredCourses.length) {
        t.trained = requiredCourses.every((req) =>
          data.trainingAttempts.some(
            (att) => att.teacherId === t.id && att.courseId === req.id && att.passed,
          ),
        );
      } else {
        t.trained = t.trained || passed;
      }
      const activeCourseIds = new Set(
        data.trainingCourses.filter((c) => c.active).map((c) => c.id),
      );
      const bestScores = [...activeCourseIds]
        .map((cid) => {
          const attemptsForCourse = data.trainingAttempts.filter(
            (att) => att.teacherId === t.id && att.courseId === cid,
          );
          return attemptsForCourse.length
            ? Math.max(...attemptsForCourse.map((att) => att.score))
            : null;
        })
        .filter((s): s is number => s !== null);
      if (bestScores.length) {
        t.quizScore = Math.round(
          bestScores.reduce((sum, s) => sum + s, 0) / bestScores.length,
        );
      }

      event(
        "完成培训测验",
        `${t.name} 完成《${course.title}》测验，得分 ${score} 分（${passed ? "通过" : "未通过"}）`,
        "",
        t.id,
      );
      message = passed
        ? `Quiz passed (${score})`
        : `Quiz submitted (${score})`;
      break;
    }
    case "studentFeedback.save": {
      const s = student(command.feedback.studentId);
      const t = teacher(command.feedback.teacherId);
      const period = command.feedback.period;
      if (!/^\d{4}-(0[1-9]|1[0-2])-[12]$/.test(period)) {
        throw new Error("无效的半月反馈周期");
      }
      if (isFutureFeedbackPeriod(period, DEMO_TODAY)) {
        const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
        throw new Error(
          `不可提交未来周期的学员反馈（当前最晚可提交周期：${formatCutoffOption(currentPeriod, "zh")}）`,
        );
      }
      const trimmedContent = command.feedback.content.trim();
      const wordCount = countFeedbackWords(trimmedContent);
      if (wordCount < STUDENT_FEEDBACK_MIN_WORDS) {
        throw new Error(
          `学员反馈内容不少于 ${STUDENT_FEEDBACK_MIN_WORDS} 个英文词（当前 ${wordCount} 词）`,
        );
      }
      data.studentFeedbacks = data.studentFeedbacks ?? [];
      const cutoffLabel = formatCutoffOption(period, "en");
      const existing = data.studentFeedbacks.find(
        (item) =>
          item.teacherId === t.id &&
          item.studentId === s.id &&
          item.period === period,
      );
      if (existing) {
        throw new Error("本期学员反馈已提交，不可重复提交或修改");
      }
      const record: StudentFeedback = {
        id: id(),
        studentId: s.id,
        teacherId: t.id,
        tutorName: t.name,
        office: t.so,
        period,
        cutoffLabel,
        content: trimmedContent,
        wordCount,
        submittedAt: recordedAt,
        updatedAt: recordedAt,
      };
      data.studentFeedbacks.unshift(record);
      event(
        "提交学员学习反馈",
        `${t.name} 提交 ${s.name} ${cutoffLabel} 学习情况反馈（${wordCount} 词）`,
        s.id,
        t.id,
        { relatedType: "student", relatedId: s.id },
      );
      message = "Student feedback submitted";
      break;
    }
    case "account.avatar.update": {
      const avatar = accountAvatarSchema.parse(command.avatar);
      const target = data.accounts.find(
        (item) => item.id === command.operatorAccountId,
      );
      if (!target) throw new Error("找不到当前账号");
      if (isTeacherAccount(target))
        throw new Error("老师端账号请在老师资料中修改头像");
      target.avatar = avatar;
      message = "头像已更新";
      break;
    }
    case "notification.ack": {
      const ackAccountId =
        command.operatorAccountId ||
        data.accounts.find((a) => a.roleId === "admin" && a.enabled)?.id ||
        "u1";
      const ackName =
        command.operator ||
        data.accounts.find((a) => a.id === ackAccountId)?.name ||
        "管理员";
      data.notificationAcks ??= {};
      const existing = data.notificationAcks[command.id] ?? [];
      if (existing.length === 0) {
        data.notificationAcks[command.id] = [
          { accountId: ackAccountId, name: ackName, at: recordedAt },
        ];
        message = "已确认知晓";
      } else {
        message =
          existing[0].accountId === ackAccountId
            ? "已确认知晓"
            : `${existing[0].name} 已确认知晓`;
      }
      break;
    }
    case "notification.ackAll": {
      const ackAccountId =
        command.operatorAccountId ||
        data.accounts.find((a) => a.roleId === "admin" && a.enabled)?.id ||
        "u1";
      const ackName =
        command.operator ||
        data.accounts.find((a) => a.id === ackAccountId)?.name ||
        "管理员";
      data.notificationAcks ??= {};
      for (const notifId of command.ids) {
        const existing = data.notificationAcks[notifId] ?? [];
        if (existing.length === 0) {
          data.notificationAcks[notifId] = [
            { accountId: ackAccountId, name: ackName, at: recordedAt },
          ];
        }
      }
      message = "已全部标为已知晓";
      break;
    }
    case "checkin.resolve": {
      const record = required(
        (data.teacherCheckIns ?? []).find((item) => item.id === command.id),
        "找不到这条打卡提醒",
      );
      if (record.status !== "missed" || record.resolvedAt) {
        throw new Error("这条未打卡提醒已经处理");
      }
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      record.resolvedAt = recordedAt;
      record.resolvedBy = command.operator || "教务";
      record.resolvedByAccountId = command.operatorAccountId;
      record.resolvedByRoleId = actorAccount?.roleId;
      record.resolutionNote = command.note?.trim() || "已核实跟进";
      event(
        "处理未打卡提醒",
        `${teacher(record.teacherId).name} · ${record.date} 首课 ${record.firstLessonStart}：${record.resolutionNote}`,
        "",
        record.teacherId,
      );
      message = "已标记未打卡提醒为已处理";
      break;
    }
    case "lesson.attendanceFollowUp.resolve": {
      const l = lesson(command.lessonId);
      if (!l.attendanceMessages?.[command.person]) {
        throw new Error("这节课没有对应的未到堂提醒");
      }
      if (l.attendanceHandled?.[command.person]) {
        throw new Error("这条未到堂提醒已经处理");
      }
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      l.attendanceHandled ??= {};
      l.attendanceHandled[command.person] = {
        at: recordedAt,
        by: command.operator || "教务",
        byAccountId: command.operatorAccountId,
        byRoleId: actorAccount?.roleId,
        note: command.note?.trim() || "已核实跟进",
      };
      event(
        "处理考勤提醒",
        `${l.date} ${l.time} ${command.person}未到堂提醒：${l.attendanceHandled[command.person]!.note}`,
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
      message = "已标记考勤提醒为已处理";
      break;
    }
    case "lesson.networkAlert.resolve": {
      const l = lesson(command.lessonId);
      if (!l.networkAlertAt) {
        throw new Error("这节课没有课中网络异常提醒");
      }
      if (l.networkHandled) {
        throw new Error("这条课中网络异常提醒已经处理");
      }
      const actorAccount = command.operatorAccountId
        ? data.accounts.find((a) => a.id === command.operatorAccountId)
        : undefined;
      l.networkHandled = {
        at: recordedAt,
        by: command.operator || "教务",
        byAccountId: command.operatorAccountId,
        byRoleId: actorAccount?.roleId,
        note: command.note?.trim() || "已核实跟进",
      };
      event(
        "处理网络异常提醒",
        `${l.date} ${l.time} 课中网络异常：${l.networkHandled.note}`,
        l.studentId,
        l.teacherId,
        { relatedType: "lesson", relatedId: l.id },
      );
      message = "已标记课中网络异常提醒为已处理";
      break;
    }
    default: {
      const exhaustive: never = command;
      throw new Error(`Unsupported command ${exhaustive}`);
    }
  }
  data.catalog = trackFeedbackCategoryUsage(data);
  if (data.teachers.some((t) => !t.teacherNumber)) {
    data.teachers = data.teachers.map((t) => (t.teacherNumber ? t : { ...t }));
    initializeTeacherNumbers(data);
  }
  refreshPackageBalances(data, true);
  data.revision++;
  if (["student.create", "student.profile", "student.details.update", "student.edit", "student.import"].includes(command.type)) {
    for (const next of data.students) {
      const before = current.students.find(s => s.id === next.id);
      if (next.owner !== before?.owner && next.ownerAccountId === before?.ownerAccountId) delete next.ownerAccountId;
      if (next.ownerAccountId) {
        const owner = data.accounts.find(a => a.id === next.ownerAccountId);
        if (!owner || (!owner.enabled && before?.ownerAccountId !== owner.id) || !isOpsRole(owner.roleId)) throw new Error("请选择启用的负责教务账号");
        next.owner = owner.name;
      }
      if (command.type !== "student.import" && next.teacherId && next.teacherId !== before?.teacherId) {
        const assignedTeacher = data.teachers.find((t) => t.id === next.teacherId);
        if (assignedTeacher) {
          const teamIssue = teacherTeamMatchIssue(data, next, assignedTeacher);
          if (teamIssue) throw new Error(teamIssue);
        }
      }
      if (before && before.channel === next.channel && before.project === next.project) continue;
      if (!next.channel && !next.project) continue;
      const channel = data.catalog.find(c => c.type === "渠道" && c.name === next.channel && c.enabled);
      if (!channel || (next.project && !data.catalog.some(p => p.type === "项目" && p.enabled && p.name === next.project && p.channelIds?.includes(channel.id))))
        throw new Error("请选择启用且存在合作关系的渠道与项目");
    }
  }
  migrateStudentOwners(data);
  refreshOffboardRebooking(data);
  const nowMs = operationsNow();
  if (command.type === "report.save") {
    const settled = autoSettleLessons(data, nowMs);
    return {
      data: syncRenewalPool(settled, {
        nowMs,
        todayOverride: DEMO_TODAY,
        triggerSource: "lesson_deduct",
      }),
      message,
    };
  }
  let nextState = data;
  if (
    [
      "lesson.cancel",
      "lesson.cancelBatch",
      "lesson.verifyCancel",
      "lesson.attendance",
      "lesson.incident",
      "lesson.resolve",
      "lesson.correct",
      "student.lifecycle",
    ].includes(command.type)
  ) {
    nextState = syncStudentRiskTasks(nextState, nowMs, DEMO_TODAY);
  }
  if ((command.type === "credit.add" || command.type === "order.buy") && command.kind === "续费") {
    nextState = syncRenewalPool(nextState, {
      nowMs,
      todayOverride: DEMO_TODAY,
      triggerSource: "lesson_deduct",
      renewalCredit: nextState.credits[0],
    });
  } else if (
    [
      "credit.add",
      "credit.deduct",
      "order.buy",
      "order.join",
      "lesson.attendance",
      "lesson.resolve",
      "lesson.correct",
      "lesson.cancel",
      "lesson.cancelBatch",
      "lesson.verifyCancel",
      "student.create",
      "student.import",
      "student.lifecycle",
      "student.edit",
      "student.details.update",
      "student.profile",
      "student.bindClassIn",
      "account.save",
      "rules.save",
    ].includes(command.type)
  ) {
    const triggerSource =
      command.type === "credit.deduct"
        ? "credit_deduct"
        : command.type === "student.import"
          ? "import"
          : command.type === "student.create"
            ? "create"
            : command.type === "student.lifecycle"
              ? "resume"
              : command.type === "rules.save"
                ? "rules_change"
                : "lesson_deduct";
    const triggerLessonId =
      command.type === "lesson.resolve" || command.type === "lesson.cancelBatch"
        ? command.ids[0]
        : command.type.startsWith("lesson.") && "id" in command
          ? command.id
          : undefined;
    nextState = syncRenewalPool(nextState, {
      nowMs,
      todayOverride: DEMO_TODAY,
      triggerSource,
      triggerLessonId,
    });
  }
  return { data: nextState, message };
}
