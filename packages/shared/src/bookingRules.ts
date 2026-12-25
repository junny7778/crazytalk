import { findFirstActiveLesson } from "./checkIn";
import {
  addDays,
  isClassInCreateFailed,
  schedulingNow,
  type DemoState,
  type Lesson,
} from "./model";

export const BOOKING_MIN_LEAD_MINUTES = 2;
export const BOOKING_MIN_LEAD_MS = BOOKING_MIN_LEAD_MINUTES * 60_000;
export const BOOKING_CUTOFF_MINUTES = 30;
export const BOOKING_CUTOFF_MS = BOOKING_CUTOFF_MINUTES * 60_000;
export const BOOKING_NEAR_TERM_MINUTES = 120;
export const BOOKING_NEAR_TERM_MS = BOOKING_NEAR_TERM_MINUTES * 60_000;
export const BOOKING_PRE_FIRST_CUTOFF_HOUR = 18;
export const BOOKING_OVERRIDE_PERMISSION = "schedule.override_booking_rules";

export function bookingSlotStartMs(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`);
}

export function bookingPreFirstLessonCutoffMs(date: string): number {
  const prevDay = addDays(date, -1);
  return Date.parse(
    `${prevDay}T${String(BOOKING_PRE_FIRST_CUTOFF_HOUR).padStart(2, "0")}:00:00+08:00`,
  );
}

export function canAccountOverrideBookingRules(
  state: Pick<DemoState, "accounts" | "roles">,
  accountId?: string,
): boolean {
  if (!accountId) return false;
  const account = state.accounts.find(
    (item) => item.id === accountId && item.enabled,
  );
  if (!account) return false;
  if (account.roleId === "admin") return true;
  return Boolean(
    state.roles
      .find((role) => role.id === account.roleId)
      ?.permissions.includes(BOOKING_OVERRIDE_PERMISSION),
  );
}

export function resolveTeacherTmName(
  state: Pick<DemoState, "teachers" | "accounts">,
  teacherId: string,
): string {
  const teacher = state.teachers.find((item) => item.id === teacherId);
  if (!teacher?.tmAccountId) return "未分配 TM";
  const tmAccount = state.accounts.find(
    (item) => item.id === teacher.tmAccountId,
  );
  return tmAccount?.name || "未分配 TM";
}

export function formatBookingLeadTime(leadMinutes: number): string {
  const totalMinutes = Math.max(1, Math.ceil(leadMinutes));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`;
  }
  return `${totalMinutes} 分钟`;
}

export type BookingTimeRuleEvaluation = {
  /** Absolute block (already started, in the past, or within ClassIn min lead cutoff <= 2 min) — blocked even for admins. */
  pastBlocked: boolean;
  /** Rule 1: 0 < leadMs <= 30 min */
  within30m: boolean;
  /** Rule 2: 30 min < leadMs <= 120 min */
  nearTerm: boolean;
  /** Rule 3a: nowMs >= (date - 1d) 18:00 AND slot time < teacher's first active lesson on date */
  preFirstLesson: boolean;
  /** Rule 3b: nowMs >= (date - 1d) 18:00 AND teacher has no active lessons on date (full day blocked) */
  noLessonAfterCutoff: boolean;
  /** Blocked for the current actor (pastBlocked, or (within30m || preFirstLesson || noLessonAfterCutoff) && !canOverride) */
  blocked: boolean;
  /** Restricted rule(s) hit, but current actor has override permission */
  requiresOverride: boolean;
  /** Rule 2 near-term reminder confirmation required */
  requiresNearTermAck: boolean;
  /** Milliseconds until lesson start */
  leadMs: number;
  /** Minutes until lesson start */
  leadMinutes: number;
  /** Teacher's first active lesson time on date when Rule 3 applies */
  firstLessonTime?: string;
  /** Primary blocking reason (empty when not blocked) */
  blockReason: string;
  /** All triggered rule descriptions */
  reasons: string[];
};

export function evaluateBookingTimeRule(
  data: Pick<DemoState, "lessons" | "teacherFirstLessonTimes">,
  params: {
    teacherId?: string;
    date: string;
    time: string;
    nowMs?: number;
    canOverride?: boolean;
    lessonsOverride?: Lesson[];
    firstLessonTimeOverride?: string | null;
  },
): BookingTimeRuleEvaluation {
  const nowMs = params.nowMs ?? schedulingNow();
  const canOverride = Boolean(params.canOverride);
  const startMs = bookingSlotStartMs(params.date, params.time);

  if (!Number.isFinite(startMs)) {
    return {
      pastBlocked: false,
      within30m: false,
      nearTerm: false,
      preFirstLesson: false,
      noLessonAfterCutoff: false,
      blocked: false,
      requiresOverride: false,
      requiresNearTermAck: false,
      leadMs: Number.NaN,
      leadMinutes: Number.NaN,
      blockReason: "",
      reasons: [],
    };
  }

  const leadMs = startMs - nowMs;
  const leadMinutes = leadMs / 60_000;
  const pastBlocked = leadMs <= BOOKING_MIN_LEAD_MS;

  if (pastBlocked) {
    const blockReason =
      leadMs <= 0
        ? "已到或已过上课时间，不可约课"
        : `距开课不足 ${BOOKING_MIN_LEAD_MINUTES} 分钟，ClassIn 无法建课，不可约课`;
    return {
      pastBlocked: true,
      within30m: false,
      nearTerm: false,
      preFirstLesson: false,
      noLessonAfterCutoff: false,
      blocked: true,
      requiresOverride: false,
      requiresNearTermAck: false,
      leadMs,
      leadMinutes,
      blockReason,
      reasons: [blockReason],
    };
  }

  const within30m = leadMs <= BOOKING_CUTOFF_MS;
  const nearTerm = leadMs > BOOKING_CUTOFF_MS && leadMs <= BOOKING_NEAR_TERM_MS;

  let preFirstLesson = false;
  let noLessonAfterCutoff = false;
  let firstLessonTime: string | undefined;
  if (params.teacherId) {
    const cutoffMs = bookingPreFirstLessonCutoffMs(params.date);
    if (Number.isFinite(cutoffMs) && nowMs >= cutoffMs) {
      let resolvedFirstTime: string | undefined;
      if (params.firstLessonTimeOverride !== undefined) {
        resolvedFirstTime = params.firstLessonTimeOverride ?? undefined;
      } else {
        const fromLessons = findFirstActiveLesson(
          params.lessonsOverride ?? data.lessons,
          params.teacherId,
          params.date,
        )?.time;
        const fromScopedSummary =
          data.teacherFirstLessonTimes?.[`${params.teacherId}|${params.date}`];
        if (fromLessons && fromScopedSummary) {
          resolvedFirstTime =
            fromLessons < fromScopedSummary ? fromLessons : fromScopedSummary;
        } else {
          resolvedFirstTime = fromLessons || fromScopedSummary;
        }
      }
      if (!resolvedFirstTime) {
        noLessonAfterCutoff = true;
      } else if (params.time < resolvedFirstTime) {
        preFirstLesson = true;
        firstLessonTime = resolvedFirstTime;
      }
    }
  }

  const restrictedReasons: string[] = [];
  if (within30m) {
    restrictedReasons.push(
      canOverride
        ? `课前 ${BOOKING_CUTOFF_MINUTES} 分钟内（需管理员特批）`
        : `课前 ${BOOKING_CUTOFF_MINUTES} 分钟内禁止约课（仅管理员可操作）`,
    );
  }
  if (preFirstLesson && firstLessonTime) {
    restrictedReasons.push(
      canOverride
        ? `前一日 18:00 后约当日首节课（${firstLessonTime}）前空时段（需管理员特批）`
        : `前一日 18:00 后禁止约该老师当日首节课（${firstLessonTime}）前的空时段（仅管理员可操作）`,
    );
  }
  if (noLessonAfterCutoff) {
    restrictedReasons.push(
      canOverride
        ? "前一日 18:00 后约当日无已约课老师的课程（需管理员特批）"
        : "前一日 18:00 后，当日无已约课的老师全天禁止约课（仅管理员可操作）",
    );
  }

  const hasRestricted = within30m || preFirstLesson || noLessonAfterCutoff;
  const blocked = hasRestricted && !canOverride;
  const requiresOverride = hasRestricted && canOverride;
  const requiresNearTermAck = nearTerm;
  const blockReason = blocked ? restrictedReasons[0] ?? "" : "";

  const reasons = [...restrictedReasons];
  if (nearTerm) {
    reasons.push(
      `距开课约 ${formatBookingLeadTime(leadMinutes)}（2 小时内），请务必通知 TM 和老师确认后再约课`,
    );
  }

  return {
    pastBlocked: false,
    within30m,
    nearTerm,
    preFirstLesson,
    noLessonAfterCutoff,
    blocked,
    requiresOverride,
    requiresNearTermAck,
    leadMs,
    leadMinutes,
    firstLessonTime,
    blockReason,
    reasons,
  };
}

export type BookingRuleSlotInput = {
  teacherId: string;
  date: string;
  time: string;
};

export type BookingRuleSlotResult = BookingRuleSlotInput & {
  evaluation: BookingTimeRuleEvaluation;
};

export type BookingBatchRuleSummary = {
  items: BookingRuleSlotResult[];
  blockedItems: BookingRuleSlotResult[];
  overrideItems: BookingRuleSlotResult[];
  nearTermItems: BookingRuleSlotResult[];
  requiresConfirmation: boolean;
  requiresOverride: boolean;
  requiresNearTermAck: boolean;
};

export function buildFirstActiveLessonTimeMap(
  lessons: Lesson[],
  extraFirstLessonTimes?: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  if (extraFirstLessonTimes) {
    for (const [key, time] of Object.entries(extraFirstLessonTimes)) {
      if (time) map.set(key, time);
    }
  }
  for (const lesson of lessons) {
    if (lesson.status === "已取消" || isClassInCreateFailed(lesson)) continue;
    const key = `${lesson.teacherId}|${lesson.date}`;
    const existing = map.get(key);
    if (!existing || lesson.time < existing) {
      map.set(key, lesson.time);
    }
  }
  return map;
}

export function evaluateBookingTimeRulesForSlots(
  data: Pick<DemoState, "lessons" | "teacherFirstLessonTimes">,
  slots: BookingRuleSlotInput[],
  options?: {
    nowMs?: number;
    canOverride?: boolean;
    lessonsOverride?: Lesson[];
  },
): BookingBatchRuleSummary {
  const nowMs = options?.nowMs ?? schedulingNow();
  const canOverride = Boolean(options?.canOverride);
  const firstTimeMap = buildFirstActiveLessonTimeMap(
    options?.lessonsOverride ?? data.lessons,
    data.teacherFirstLessonTimes,
  );

  const items: BookingRuleSlotResult[] = slots.map((slot) => {
    const firstTime = firstTimeMap.get(`${slot.teacherId}|${slot.date}`) ?? null;
    const evaluation = evaluateBookingTimeRule(data, {
      teacherId: slot.teacherId,
      date: slot.date,
      time: slot.time,
      nowMs,
      canOverride,
      firstLessonTimeOverride: firstTime,
    });
    return { ...slot, evaluation };
  });

  const blockedItems = items.filter((item) => item.evaluation.blocked);
  const overrideItems = items.filter((item) => item.evaluation.requiresOverride);
  const nearTermItems = items.filter(
    (item) => item.evaluation.requiresNearTermAck && !item.evaluation.blocked,
  );

  return {
    items,
    blockedItems,
    overrideItems,
    nearTermItems,
    requiresConfirmation: overrideItems.length > 0 || nearTermItems.length > 0,
    requiresOverride: overrideItems.length > 0,
    requiresNearTermAck: nearTermItems.length > 0,
  };
}
