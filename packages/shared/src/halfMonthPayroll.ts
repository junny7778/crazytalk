import { operationsNow } from "./clock";
import { addDays, schedulingNow, type DemoState, type Feedback, type Lesson, type Teacher } from "./model";
import {
  defaultPayRules,
  type HalfMonthCommand,
  type HalfMonthRecord,
  type PayEntry,
} from "./halfMonthPayrollSchema";
import { halfMonthLastDay, hasFinalPayrollAttendance, lessonAttendanceBlocker, lessonPayPeriod, personAttendance } from "./lessonAttendance";
export { hasFinalPayrollAttendance } from "./lessonAttendance";
import {
  computeLeadMinutes,
  deriveAttendanceOutcomeCode,
  deriveTeacherCancelOutcomeCode,
  isCompletedOutcomeCode,
  isTeacherCancelOutcomeCode,
  resolveLessonOutcome,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import {
  deriveLeaveWindowFromLessons,
  effectiveScheduleOn,
  halfMonthPeriodsInRange,
  isBlockingTimeRangeLeave,
  isEffectiveLeave,
  leaveOverlapsHalfMonthPeriod,
  overlapsLeave,
} from "./availability";
import { scheduleUnits } from "./scheduleCredits";
import { packagePurchases } from "./packagePurchases";

export const roundPay = (amount: number) => Math.round(amount * 100) / 100;
const minute = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const stamp = (lesson: Lesson) =>
  Date.parse(lesson.date + "T" + lesson.time + ":00+08:00");
const completedAt = (lesson: Lesson) => stamp(lesson) + lesson.duration * 60000;
const periodOf = (date: string) =>
  date.slice(0, 7) + (Number(date.slice(8, 10)) <= 15 ? "-1" : "-2");
function lessonAttendanceForPay(
  l: Lesson,
  lateLimit: number,
  earlyLeaveLimit: number,
  now = operationsNow(),
) {
  const resolved = resolveLessonOutcome(l, now);
  let effectiveCode: LessonOutcomeCode | undefined = resolved.code;
  if (!effectiveCode && l.status === "待确认" && hasFinalPayrollAttendance(l)) {
    effectiveCode = deriveAttendanceOutcomeCode(l, lateLimit, earlyLeaveLimit);
  }

  const summary =
    l.classInAttendanceReceived &&
    !l.incident &&
    !l.outcome &&
    l.status !== "已取消";
  const teacher = summary
    ? (l.teacherAttendance ?? ["待核实"])
    : personAttendance(l, "老师");
  const student = summary
    ? (l.studentAttendance ?? ["待核实"])
    : personAttendance(l, "学员");

  const lateFromSec =
    l.classInTeacherLateSeconds !== undefined
      ? l.classInTeacherLateSeconds <= 5
        ? 0
        : Math.ceil(l.classInTeacherLateSeconds / 60)
      : undefined;
  const earlyFromSec =
    l.classInTeacherEarlySeconds !== undefined
      ? l.classInTeacherEarlySeconds <= 5
        ? 0
        : Math.ceil(l.classInTeacherEarlySeconds / 60)
      : undefined;
  const manualOverride = Boolean(l.incident || l.outcome?.source === "manual");
  const lateMin = !manualOverride
    ? (lateFromSec ??
      l.classInTeacherLateMinutes ??
      (teacher.includes("迟到") && !teacher.includes("早退")
        ? l.classInTeacherExceptionMinutes
        : undefined))
    : undefined;
  const earlyMin = !manualOverride
    ? (earlyFromSec ??
      l.classInTeacherEarlyMinutes ??
      (teacher.includes("早退") && !teacher.includes("迟到")
        ? l.classInTeacherExceptionMinutes
        : undefined))
    : undefined;
  const fallbackMin =
    l.outcome?.minutes ??
    l.incident?.minutes ??
    l.classInTeacherExceptionMinutes;

  const studentIsAbsent =
    student.includes("缺席") ||
    l.attendance === "学员缺席" ||
    effectiveCode === "in_student_absent" ||
    effectiveCode === "in_both_absent";

  if (!manualOverride && l.classInAttendanceReceived && l.status !== "已取消") {
    const teacherLateAbsent =
      (l.classInTeacherLateSeconds !== undefined &&
        l.classInTeacherLateSeconds >= lateLimit * 60) ||
      (l.classInTeacherLateSeconds === undefined &&
        (lateMin ?? 0) >= lateLimit);
    const teacherSevereEarly =
      (l.classInTeacherEarlySeconds !== undefined &&
        l.classInTeacherEarlySeconds >= earlyLeaveLimit * 60) ||
      (l.classInTeacherEarlySeconds === undefined &&
        (earlyMin ?? 0) >= earlyLeaveLimit);

    if (teacherLateAbsent) {
      effectiveCode = studentIsAbsent ? "in_both_absent" : "in_teacher_absent";
    } else if (
      effectiveCode !== "in_teacher_absent" &&
      effectiveCode !== "in_both_absent" &&
      effectiveCode !== "in_student_absent"
    ) {
      if (teacherSevereEarly) {
        effectiveCode = "in_teacher_early";
      } else if ((lateMin ?? 0) > 0) {
        // 迟到判定 > 轻微早退：同时迟到与轻微早退时，仅按迟到处理，不管早退
        effectiveCode = "completed_teacher_late";
      } else if ((earlyMin ?? 0) > 0) {
        effectiveCode = "completed_teacher_early";
      } else if (
        effectiveCode === "completed_teacher_late" ||
        effectiveCode === "completed_teacher_early" ||
        effectiveCode === "in_teacher_early"
      ) {
        effectiveCode = "completed";
      }
    }
  } else if (manualOverride) {
    const lateBelowLimitBySeconds =
      l.classInTeacherLateSeconds !== undefined &&
      l.classInTeacherLateSeconds < lateLimit * 60;
    const earlyBelowLimitBySeconds =
      l.classInTeacherEarlySeconds !== undefined &&
      l.classInTeacherEarlySeconds < earlyLeaveLimit * 60;
    if (
      effectiveCode === "completed_teacher_late" &&
      fallbackMin !== undefined &&
      fallbackMin >= lateLimit &&
      !lateBelowLimitBySeconds
    ) {
      effectiveCode = studentIsAbsent ? "in_both_absent" : "in_teacher_absent";
    } else if (
      effectiveCode === "completed_teacher_early" &&
      fallbackMin !== undefined &&
      fallbackMin >= earlyLeaveLimit &&
      !earlyBelowLimitBySeconds
    ) {
      effectiveCode = "in_teacher_early";
    }
  }

  // 迟到 > 早退：按各自有效分钟数单独提取，不再叠加迟到+早退分钟
  const minutes =
    effectiveCode === "completed_teacher_late"
      ? !manualOverride
        ? (lateMin ?? fallbackMin)
        : fallbackMin
      : effectiveCode === "completed_teacher_early" ||
          effectiveCode === "in_teacher_early"
        ? !manualOverride
          ? (earlyMin ?? fallbackMin)
          : fallbackMin
        : undefined;

  const reviewed =
    l.status === "已完成" &&
    (l.outcome !== undefined || l.incident !== undefined);
  const pendingAttendance =
    !effectiveCode ||
    (!reviewed &&
      l.status !== "已取消" &&
      (teacher.includes("待核实") || student.includes("待核实")));

  const bothAbsent = effectiveCode === "in_both_absent";
  const absent = effectiveCode === "in_teacher_absent" || bothAbsent;
  const studentAbsent = effectiveCode === "in_student_absent";
  const teacherLate = effectiveCode === "completed_teacher_late";
  const teacherMildEarly = effectiveCode === "completed_teacher_early";
  const teacherSevereEarly = effectiveCode === "in_teacher_early";
  const completed =
    !pendingAttendance &&
    Boolean(effectiveCode && isCompletedOutcomeCode(effectiveCode));

  return {
    code: effectiveCode,
    teacherLate,
    teacherMildEarly,
    teacherSevereEarly,
    lateMin,
    earlyMin,
    minutes,
    absent,
    bothAbsent,
    studentAbsent,
    pendingAttendance,
    completed,
  };
}

export function payrollReadiness(rows: PayEntry[], period: string, now = operationsNow()) {
  const waiting = rows.filter(row => row.category === "等待").length;
  const review = rows.filter(row => row.category === "待核").length;
  const last = payDates(period).at(-1)!;
  const canConfirm = !waiting && !review && now >= Date.parse(last + "T00:00:00+08:00");
  return { waiting, review, canConfirm };
}

export function changeTeacherRate(teacher: Teacher, rate: number, at: string) {
  if (teacher.rate === rate) return;
  const date = new Date(Date.parse(at) + 8 * 3600000)
    .toISOString()
    .slice(0, 10);
  const history = (teacher.payRateHistory ??= []);
  if (history.at(-1)?.until !== date)
    history.push({ until: date, rate: teacher.rate });
  teacher.rate = rate;
}
export function effectiveTeacherOfficeRate(
  data: Pick<DemoState, "officePayRates">,
  teacher: Pick<Teacher, "so" | "officeRate">,
): number | undefined {
  return teacher.officeRate !== undefined
    ? teacher.officeRate
    : data.officePayRates?.[teacher.so];
}
export function officeRateOn(
  data: Pick<DemoState, "officePayRates" | "officeRateHistory">,
  teacher: Pick<Teacher, "so" | "officeRate" | "officeRateHistory">,
  date: string,
): number | undefined {
  if (teacher.officeRate !== undefined) {
    return (
      teacher.officeRateHistory?.find((entry) => date < entry.until)?.rate ??
      teacher.officeRate
    );
  }
  return (
    data.officeRateHistory?.[teacher.so]?.find((entry) => date < entry.until)
      ?.rate ?? data.officePayRates?.[teacher.so]
  );
}
export function changeTeacherOfficeRate(
  data: Pick<DemoState, "officePayRates" | "officeRateHistory">,
  teacher: Teacher,
  rate: number,
  at: string,
) {
  const previous = effectiveTeacherOfficeRate(data, teacher);
  if (previous === rate) return;
  if (previous !== undefined) {
    const date = new Date(Date.parse(at) + 8 * 3600000)
      .toISOString()
      .slice(0, 10);
    if (!teacher.officeRateHistory && teacher.officeRate === undefined) {
      const inherited =
        data.officeRateHistory?.[teacher.so]
          ?.filter((entry) => entry.until <= date)
          .map((entry) => ({ ...entry })) ?? [];
      if (inherited.length) teacher.officeRateHistory = inherited;
    }
    const history = (teacher.officeRateHistory ??= []);
    if (history.at(-1)?.until !== date)
      history.push({ until: date, rate: previous });
  }
  teacher.officeRate = rate;
}
function rateOn(teacher: Teacher, date: string) {
  return (
    teacher.payRateHistory?.find((entry) => date < entry.until)?.rate ??
    teacher.rate
  );
}

export function payDates(period: string) {
  const month = period.slice(0, 7);
  const second = period.endsWith("-2");
  const first = second ? 16 : 1;
  const last = halfMonthLastDay(month + (second ? "-16" : "-01"));
  return Array.from(
    { length: last - first + 1 },
    (_, index) => month + "-" + String(first + index).padStart(2, "0"),
  );
}

export function rulesForPeriod(data: DemoState, _period?: string) {
  return {
    ...defaultPayRules,
    ...(data.payRuleChanges?.at(-1)?.values ?? {}),
  };
}

export type TeacherLeaveImpactTier = {
  code: "pre_teacher_cancel_24h" | "pre_teacher_cancel_1_5d" | "pre_teacher_leave_gt_5d";
  lessonCount: number;
  units: number;
  unitFine: number;
  fine: number;
};

export type TeacherLeaveImpactEstimate = {
  ready: boolean;
  lessonCount: number;
  totalUnits: number;
  totalFine: number;
  tiers: TeacherLeaveImpactTier[];
  affectedPeriods: string[];
  pabAmountPerPeriod: number;
  totalPabAtRisk: number;
  isOpTeacher: boolean;
  rules: {
    teacherCancel24hFine: number;
    teacherCancel1To5dFine: number;
    attendanceAward: number;
  };
};

function parseLeaveBoundMs(value: string, endOfDay = false): number {
  const trimmed = value.trim().replace(" ", "T");
  if (!trimmed) return Number.NaN;
  if (trimmed.length === 10) {
    return Date.parse(`${trimmed}T${endOfDay ? "23:59:59" : "00:00:00"}+08:00`);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return Date.parse(`${trimmed}+08:00`);
  }
  return Date.parse(`${trimmed.slice(0, 16)}:00+08:00`);
}

export function estimateTeacherLeaveImpact(
  data: Pick<DemoState, "lessons" | "payRuleChanges" | "teacherLeavePenaltyPolicy">,
  teacher: Pick<Teacher, "id" | "payMode" | "payModeHistory"> | undefined,
  params:
    | { mode: "time_range"; start: string; end: string }
    | { mode: "lessons"; lessonIds: string[] },
  now = schedulingNow(),
): TeacherLeaveImpactEstimate {
  const baseRules = data.teacherLeavePenaltyPolicy
    ? { ...defaultPayRules, ...data.teacherLeavePenaltyPolicy }
    : rulesForPeriod(data as DemoState);
  const rules = {
    teacherCancel24hFine: baseRules.teacherCancel24hFine,
    teacherCancel1To5dFine: baseRules.teacherCancel1To5dFine,
    attendanceAward: baseRules.attendanceAward,
  };
  const empty: TeacherLeaveImpactEstimate = {
    ready: false,
    lessonCount: 0,
    totalUnits: 0,
    totalFine: 0,
    tiers: [],
    affectedPeriods: [],
    pabAmountPerPeriod: rules.attendanceAward,
    totalPabAtRisk: 0,
    isOpTeacher: teacher?.payMode === "OP",
    rules,
  };
  if (!teacher) return empty;

  let impacted: Lesson[] = [];
  let affectedPeriods: string[] = [];

  if (params.mode === "lessons") {
    const idSet = new Set(params.lessonIds.filter(Boolean));
    if (!idSet.size) return empty;
    impacted = data.lessons.filter(
      (l) =>
        l.teacherId === teacher.id &&
        l.status === "未开始" &&
        !l.leaveFlag &&
        stamp(l) > now &&
        idSet.has(l.id),
    );
    if (!impacted.length) return empty;
    affectedPeriods = [
      ...new Set(impacted.map((l) => lessonPayPeriod(l.date))),
    ].sort();
  } else {
    const startMs = parseLeaveBoundMs(params.start, false);
    const endMs = parseLeaveBoundMs(params.end, true);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      return empty;
    }
    impacted = data.lessons.filter(
      (l) =>
        l.teacherId === teacher.id &&
        l.status === "未开始" &&
        !l.leaveFlag &&
        stamp(l) > now &&
        overlapsLeave(l.date, l.time, l.duration, params.start, params.end),
    );
    affectedPeriods = halfMonthPeriodsInRange(params.start, params.end);
  }

  const nowIso = new Date(now).toISOString();
  const tierMap: Record<TeacherLeaveImpactTier["code"], TeacherLeaveImpactTier> = {
    pre_teacher_cancel_24h: {
      code: "pre_teacher_cancel_24h",
      lessonCount: 0,
      units: 0,
      unitFine: rules.teacherCancel24hFine,
      fine: 0,
    },
    pre_teacher_cancel_1_5d: {
      code: "pre_teacher_cancel_1_5d",
      lessonCount: 0,
      units: 0,
      unitFine: rules.teacherCancel1To5dFine,
      fine: 0,
    },
    pre_teacher_leave_gt_5d: {
      code: "pre_teacher_leave_gt_5d",
      lessonCount: 0,
      units: 0,
      unitFine: 0,
      fine: 0,
    },
  };

  let totalUnits = 0;
  let totalFine = 0;
  for (const lesson of impacted) {
    const units =
      scheduleUnits(lesson.duration, lesson.plannedUnits ?? lesson.confirmedUnits) ??
      Math.max(1, Math.round(lesson.duration / 25));
    const lead = computeLeadMinutes(lesson, nowIso);
    const code =
      lead !== null
        ? deriveTeacherCancelOutcomeCode(lead)
        : "pre_teacher_cancel_24h";
    const bucket = tierMap[code];
    const fine = roundPay(units * bucket.unitFine);
    bucket.lessonCount += 1;
    bucket.units = roundPay(bucket.units + units);
    bucket.fine = roundPay(bucket.fine + fine);
    totalUnits = roundPay(totalUnits + units);
    totalFine = roundPay(totalFine + fine);
  }

  const tiers = (
    [
      "pre_teacher_cancel_24h",
      "pre_teacher_cancel_1_5d",
      "pre_teacher_leave_gt_5d",
    ] as const
  )
    .map((code) => tierMap[code])
    .filter((tier) => tier.lessonCount > 0);

  const dayMode = (date: string) =>
    teacher.payModeHistory?.find((entry) => date < entry.until)?.mode ??
    teacher.payMode;
  const isOpTeacher =
    teacher.payMode === "OP" ||
    impacted.some((l) => dayMode(l.date) === "OP") ||
    (params.mode === "time_range" &&
      (dayMode(params.start.slice(0, 10)) === "OP" ||
        dayMode(params.end.slice(0, 10)) === "OP"));

  return {
    ready: true,
    lessonCount: impacted.length,
    totalUnits,
    totalFine,
    tiers,
    affectedPeriods,
    pabAmountPerPeriod: rules.attendanceAward,
    totalPabAtRisk: roundPay(affectedPeriods.length * rules.attendanceAward),
    isOpTeacher,
    rules,
  };
}

function rulesAt(data: DemoState, time: number) {
  const changes = data.payRuleChanges ?? [];
  for (let index = changes.length - 1; index >= 0; index--) {
    if (Date.parse(changes[index].at) <= time) {
      return { ...defaultPayRules, ...changes[index].values };
    }
  }
  return defaultPayRules;
}

function eventRules(data: DemoState, version: number | undefined, time: number) {
  if (version === undefined) return rulesAt(data, time);
  return version === 0
    ? defaultPayRules
    : { ...defaultPayRules, ...data.payRuleChanges![version - 1].values };
}

function endOfPayDay(date: string) {
  return Date.parse(date + "T23:59:59.999+08:00");
}

export function rememberLessonPay(data: DemoState, lesson: Lesson, at: string) {
  const teacher = data.teachers.find(t => t.id === lesson.teacherId)!;
  (data.lessonPayBasis ??= {})[lesson.id] ??= {
    at,
    so: teacher.so,
    teacherRate: teacher.rate,
    mode: teacher.payMode,
    officeRate: effectiveTeacherOfficeRate(data, teacher),
    rules: rulesForPeriod(data),
  };
}

export function halfMonthStatement(
  data: DemoState,
  teacher: Teacher,
  period: string,
  now = operationsNow(),
): NonNullable<HalfMonthRecord["snapshot"]> {
  return calculateStatement(data, teacher, period, now, false);
}

function calculateStatement(
  data: DemoState,
  teacher: Teacher,
  period: string,
  now: number,
  lessonsOnly: boolean,
): NonNullable<HalfMonthRecord["snapshot"]> {
  const record = data.halfMonthPayroll?.find(
    (item) => item.teacherId === teacher.id && item.period === period,
  );
  if (record?.snapshot) return record.snapshot;
  const dates = payDates(period);
  const first = dates[0],
    last = dates[dates.length - 1];
  const includes = (date: string) =>
    date.slice(0, 10) >= first && date.slice(0, 10) <= last;
  const rules = rulesForPeriod(data);
  const teacherRate = teacher.rate;
  const officeRate = effectiveTeacherOfficeRate(data, teacher);
  const rows: PayEntry[] = [];
  function add(
    category: PayEntry["category"],
    key: string,
    date: string,
    title: string,
    detail: string,
    source: string,
    teacherAmount = 0,
    officeAmount = 0,
    calculation?: Pick<PayEntry, "quantity" | "quantityUnit" | "teacherUnitPrice" | "officeUnitPrice" | "payRatio">,
  ) {
    const row: PayEntry = {
      category,
      key,
      date,
      title,
      detail,
      source,
      teacher: roundPay(teacherAmount),
      office: roundPay(officeAmount),
      ...calculation,
    };
    rows.push(row);
    return row;
  }
  function pending(
    key: string,
    date: string,
    title: string,
    detail: string,
    source: string,
  ) {
    const decision =
      key.startsWith("lesson-review:") || key.startsWith("complaint-fee:")
        ? undefined
        : record?.decisions?.[key];
    return add(
      decision ? "人工调整" : "待核",
      key,
      date,
      title,
      decision ?? detail,
      source,
    );
  }
  function courseRate(date: string, capturedRate?: number) {
    const rate = capturedRate || (record?.verifiedRates?.[date] ?? capturedRate ?? rateOn(teacher, date));
    const key = "historical-rate:" + date;
    if (rate <= 0 && teacherRate > 0 && !rows.some((row) => row.key === key)) {
      add(
        "待核",
        key,
        date,
        "历史课时单价待核",
        "请核定该日期的老师课时单价",
        teacher.id,
      );
    }
    return rate;
  }
  function base(
    key: string,
    date: string,
    title: string,
    source: string,
    units: number,
    ratio = 1,
    basis?: NonNullable<DemoState["lessonPayBasis"]>[string],
  ) {
    const rate = courseRate(date, basis?.teacherRate);
    const office = basis?.officeRate ?? officeRateOn(data, teacher, date);
    const teacherPrice = rate > 0 ? "₱" + rate : "单价待核";
    const officePrice = office !== undefined ? "₱" + office : "单价待设置";
    const row = add(
      "底薪",
      key,
      date,
      title,
      `${units} 课时 × 老师 ${teacherPrice} / SO ${officePrice} × ${ratio * 100}%`,
      source,
      units * rate * ratio,
      units * (office ?? 0) * ratio,
      { quantity: units, quantityUnit: "课时", teacherUnitPrice: rate > 0 ? rate : undefined, officeUnitPrice: office, payRatio: ratio },
    );
    if (rate <= 0) row.pendingRates = ["teacher"];
    if (office === undefined) (row.pendingRates ??= []).push("office");
  }
  if (!teacher.payMode)
    add(
      "待核",
      "mode",
      first,
      "未设置计薪方式",
      "请在老师中心设置 OP 或 NP",
      teacher.id,
    );
  if (officeRate === undefined)
    add(
      "待核",
      "office",
      first,
      "未设置 SO 单价",
      "请在薪资单价页设置该老师的 SO 单价",
      teacher.id,
    );
  if (teacherRate <= 0)
    add(
      "待核",
      "teacher-rate",
      first,
      "未设置老师单价",
      "请在薪资单价页设置老师课时单价",
      teacher.id,
    );
  const paidSlots = new Map<string, Set<number>>();
  const dayMode = (date: string) => teacher.payModeHistory?.find(entry => date < entry.until)?.mode ?? teacher.payMode;
  const opLeaves = data.leaves.filter(
    (lv) => lv.teacherId === teacher.id && isBlockingTimeRangeLeave(lv),
  );
  if (dates.some(date => dayMode(date) === "OP")) {
    for (const date of dates) {
      if (teacher.payrollEndDate && date > teacher.payrollEndDate) break;
      if (dayMode(date) !== "OP") continue;
      const schedule = effectiveScheduleOn(teacher, date);
      const paidStarts = new Set<number>();
      paidSlots.set(date, paidStarts);
      const activeFrom = schedule.from || teacher.startDate || "";
      if (!schedule.active || (activeFrom && date < activeFrom))
        continue;
      const day = new Date(date + "T00:00:00Z").getUTCDay();
      for (const slot of schedule.slots.filter(
        (item) => item.day === day,
      )) {
        const start = minute(slot.start);
        const end = slot.end === "23:59" ? 24 * 60 : minute(slot.end);
        const units = Math.floor((end - start) / 30);
        let leaveDeductedUnits = 0;
        for (let i = 0; i < units; i++) {
          const blockStart = start + i * 30;
          const blockTime =
            String(Math.floor(blockStart / 60)).padStart(2, "0") +
            ":" +
            String(blockStart % 60).padStart(2, "0");
          if (opLeaves.some((lv) => overlapsLeave(date, blockTime, 30, lv.start, lv.end))) {
            leaveDeductedUnits += 1;
          } else {
            paidStarts.add(blockStart);
          }
        }
        const midnight = Date.parse(date + "T00:00:00+08:00");
        if (units && now < midnight + end * 60000) {
          add("等待", `op-unfinished:${date}:${slot.start}`, date, "固定时段尚未结束",
            "时段结束后可确认工资单", `${slot.start}–${slot.end}`).nextChangeAt = midnight + end * 60000;
        }
        if (units) {
          base(
            `op:${date}:${slot.start}`,
            date,
            "OP 固定时段",
            `${slot.start}–${slot.end}`,
            units,
          );
          if (leaveDeductedUnits > 0) {
            base(
              `reversal:leave:${date}:${slot.start}`,
              date,
              "OP 请假底薪扣减",
              `${slot.start}–${slot.end}`,
              leaveDeductedUnits,
              -1,
            );
          }
        }
      }
    }
    if (
      teacher.status !== "已离职" &&
      !teacher.availability.length &&
      !rows.some((row) => row.category === "底薪")
    )
      add(
        "待核",
        "schedule",
        first,
        "OP 课表未登记",
        "请核对老师中心的每周课表",
        teacher.id,
      );
  }
  const lessons = data.lessons.filter(
    (l) => l.teacherId === teacher.id && includes(l.date),
  );
  let finished = 0;
  const unresolvedAttendance: PayEntry[] = [];
  let possibleUnits = 0;
  let attendanceIssue = data.lessons.some(
    (lesson) =>
      lesson.teacherId === teacher.id &&
      lesson.teacherRescheduleDates?.some(includes),
  );
  for (const l of lessons) {
    const basis = data.lessonPayBasis?.[l.id];
    const rules = {
      ...defaultPayRules,
      ...(basis?.rules ?? rulesAt(data, completedAt(l))),
    };
    const outcome = lessonAttendanceForPay(
      l,
      rules.lateLimit,
      rules.earlyLeaveLimit,
      now,
    );
    const blocker = lessonAttendanceBlocker(l, now, data.reports, rules.studentCancelMinutes ?? 0);
    if (blocker) {
      const row = add(blocker.category, "lesson-review:" + l.id, l.date, blocker.title, blocker.detail, l.id);
      row.lessonId = l.id;
      if (blocker.nextChangeAt !== undefined) row.nextChangeAt = blocker.nextChangeAt;
      unresolvedAttendance.push(row);
      possibleUnits += scheduleUnits(l.duration, l.plannedUnits ?? l.confirmedUnits) ?? Infinity;
      continue;
    }
    const code = outcome.code;
    const cancellation = l.cancellation;
    const cancelAtStr = l.outcome?.cancelledAt ?? cancellation?.at;
    const leadMinutes = cancelAtStr
      ? (stamp(l) - Date.parse(cancelAtStr)) / 60000
      : null;
    const {
      teacherLate,
      teacherMildEarly,
      teacherSevereEarly,
      absent,
      bothAbsent,
      studentAbsent,
      pendingAttendance,
      completed,
    } = outcome;
    const minutes = outcome.minutes;
    const teacherCancel = Boolean(code && isTeacherCancelOutcomeCode(code));
    const material = code === "in_teacher_material";
    const teacherNetwork = code === "in_teacher_network";
    const csStudentNotified = code === "post_error_student_notified";
    const csTeacherNotified = code === "post_error_teacher_notified";

    let agreedUnits = l.plannedUnits ?? l.confirmedUnits;
    if (l.deducted && l.confirmedUnits && l.confirmedUnits !== agreedUnits) {
      const reviewed = l.outcome || l.incident || !l.classInAttendanceReceived || data.events.some(event =>
        event.relatedType === "lesson" && event.relatedId === l.id &&
        (event.type === "更正结果" ||
          (event.type === "确认上课" &&
            event.operator !== "系统自动扣课" &&
            event.operator !== "系统自动判定")));
      if (reviewed) agreedUnits = l.confirmedUnits;
    }
    const units = scheduleUnits(l.duration, agreedUnits);
    if (!units) {
      pending("lesson-units:" + l.id, l.date, "课程计薪课时待核", "请核实该时长对应的课时数，并登记薪资调整", l.id);
      continue;
    }
    const mode = basis?.mode ?? dayMode(l.date);
    let fine = 0;
    let unitFine = 0;
    let fineTitle = "";
    let fineKind: "unit" | "minute" | "" = "";
    if (
      attendanceIssue ||
      teacherLate ||
      teacherMildEarly ||
      teacherSevereEarly ||
      absent ||
      teacherCancel ||
      material ||
      teacherNetwork ||
      csTeacherNotified
    ) {
      attendanceIssue = true;
    }

    const teacherCancelWaived = Boolean(
      l.outcome?.waived ?? cancellation?.waived,
    );

    if (absent) {
      unitFine = rules.teacherAbsentFine;
      fine = units * unitFine;
      fineTitle = bothAbsent ? "老师学员缺席" : "老师缺席";
      fineKind = "unit";
    } else if (teacherNetwork) {
      unitFine = rules.teacherNetworkFine;
      fine = units * unitFine;
      fineTitle = "老师网络设备问题";
      fineKind = "unit";
    } else if (teacherCancel && !teacherCancelWaived) {
      if (l.outcome?.code) {
        if (code === "pre_teacher_cancel_24h") {
          unitFine = rules.teacherCancel24hFine;
          fine = units * unitFine;
          fineTitle = "老师取消24h内";
          fineKind = "unit";
        } else if (code === "pre_teacher_cancel_1_5d") {
          unitFine = rules.teacherCancel1To5dFine;
          fine = units * unitFine;
          fineTitle = "老师取消1-5天";
          fineKind = "unit";
        }
      } else if (leadMinutes !== null && Number.isFinite(leadMinutes)) {
        if (leadMinutes <= 1440) {
          unitFine = rules.teacherCancel24hFine;
          fine = units * unitFine;
          fineTitle = "老师取消24h内";
          fineKind = "unit";
        } else if (leadMinutes <= 7200) {
          unitFine = rules.teacherCancel1To5dFine;
          fine = units * unitFine;
          fineTitle = "老师取消1-5天";
          fineKind = "unit";
        }
      } else {
        pending(
          "cancel:" + l.id,
          l.date,
          "老师取消待核",
          "缺少取消时间",
          l.id,
        );
      }
    } else if (teacherLate) {
      if (minutes === undefined) {
        pending(
          "late:" + l.id,
          l.date,
          "迟到分钟数待核",
          "缺少已核实迟到分钟数",
          l.id,
        );
      } else {
        fine = Math.min(rules.lateCap, minutes * rules.latePerMinute);
        fineTitle = "老师迟到";
        fineKind = "minute";
      }
    } else if (teacherMildEarly) {
      if (minutes === undefined) {
        pending(
          "late:" + l.id,
          l.date,
          "早退分钟数待核",
          "缺少已核实早退分钟数",
          l.id,
        );
      } else {
        const earlyRate = rules.earlyLeavePerMinute ?? rules.latePerMinute;
        fine = Math.min(rules.earlyLeaveCap, minutes * earlyRate);
        fineTitle = "老师早退";
        fineKind = "minute";
      }
    }

    if (fine > 0) {
      const cap =
        fineTitle === "老师早退" ? rules.earlyLeaveCap : rules.lateCap;
      const perMinRate =
        fineTitle === "老师早退"
          ? (rules.earlyLeavePerMinute ?? rules.latePerMinute)
          : rules.latePerMinute;
      const fineDetail =
        fineKind === "minute"
          ? `${minutes} 分钟 × ₱${perMinRate} / 分钟${fine === cap ? `，单节上限 ₱${cap}` : ""}`
          : `${units} 课时 × ₱${unitFine} / 课时`;
      add(
        "扣款",
        "attendance:" + l.id,
        l.date,
        fineTitle,
        fineDetail,
        l.id,
        -fine,
        0,
        fineKind === "unit"
          ? { quantity: units, quantityUnit: "课时", teacherUnitPrice: unitFine, payRatio: 1 }
          : { quantity: minutes, quantityUnit: "分钟", teacherUnitPrice: perMinRate },
      );
    }

    const paidStarts = paidSlots.get(l.date);
    if (
      mode === "OP" &&
      paidStarts &&
      (material ||
        absent ||
        teacherCancel ||
        teacherNetwork ||
        teacherSevereEarly ||
        csTeacherNotified)
    ) {
      const start = minute(l.time);
      const end = start + l.duration;
      const covered = [...paidStarts].filter(
        (slot) => slot < end && slot + 30 > start,
      );
      const coveredMinutes = covered.reduce(
        (sum, slot) => sum + Math.min(slot + 30, end) - Math.max(slot, start),
        0,
      );
      const reversed = Math.min(
        covered.length,
        Math.floor(coveredMinutes / 25),
      );
      for (const slot of covered.slice(0, reversed)) paidStarts.delete(slot);
      if (reversed)
        base("reversal:" + l.id, l.date, "OP 底薪冲减", l.id, reversed, -1);
    }

    if (completed) finished += units;

    if (mode === "NP" && !pendingAttendance) {
      if (completed) {
        base(
          "lesson:" + l.id,
          l.date,
          "NP 正常完课",
          l.id,
          units,
          1,
          basis,
        );
      } else if (studentAbsent || csStudentNotified) {
        const fixedTeacherPay = units * rules.studentAbsentNpPay;
        add(
          "底薪",
          "lesson:" + l.id,
          l.date,
          studentAbsent ? "NP 学员缺席" : "NP 操作失误（学员已通知）",
          `${units} 课时 × 老师 ₱${rules.studentAbsentNpPay} / SO 不计薪`,
          l.id,
          fixedTeacherPay,
          0,
          {
            quantity: units,
            quantityUnit: "课时",
            teacherUnitPrice: rules.studentAbsentNpPay,
            officeUnitPrice: 0,
            payRatio: 1,
          },
        );
      }
    }

    if (
      pendingAttendance &&
      !material &&
      !absent &&
      !teacherSevereEarly &&
      !teacherNetwork &&
      !teacherCancel &&
      !csStudentNotified &&
      !csTeacherNotified
    ) {
      pending(
        "lesson-review:" + l.id,
        l.date,
        "课程结果待核",
        "请在上课记录核定 ClassIn 考勤和课程结果",
        l.id,
      );
    }
  }
  const lessonStatement = {
    rows,
    rules,
    name: teacher.name,
    so: teacher.so,
    mode: teacher.payMode,
    teacherRate,
    officeRate,
  };
  if (lessonsOnly) return lessonStatement;
  const sourcePeriods = new Map<
    string,
    NonNullable<HalfMonthRecord["snapshot"]>
  >([[period, lessonStatement]]);
  const bookedFeedback = new Set(
    data.halfMonthPayroll?.flatMap(
      (item) =>
        item.snapshot?.rows
          .filter((row) => /^(praise|complaint|serious):/.test(row.key))
          .map((row) => row.source) ?? [],
    ),
  );
  const isClassInFiveStarPraise = (f: Feedback) =>
    f.entrySource === "classin" &&
    f.rating === "好评" &&
    (f.classInScore === 5 || (f.classInScore === undefined && f.grade === "五星")) &&
    (!f.tmResult || f.tmResult === "处理成功");
  const feedback = data.feedback
    .filter(
      (f) =>
        f.teacherId === teacher.id &&
        (f.tmResult === "处理成功" || isClassInFiveStarPraise(f)) &&
        !bookedFeedback.has(f.id) &&
        includes(f.tmDate || f.date),
    )
    .sort(
      (a, b) =>
        (a.tmDate || a.date).localeCompare(b.tmDate || b.date) ||
        (a.createdAt || "").localeCompare(b.createdAt || "") ||
        a.id.localeCompare(b.id),
    );
  const praised = new Set<string>();
  for (const f of feedback) {
    const date = (f.tmDate || f.date).slice(0, 10);
    const rules = eventRules(data, f.tmPayRuleVersion, endOfPayDay(date));
    if (f.rating === "好评") {
      if (!praised.has(f.studentId)) {
        const entry = add(
          "奖金",
          "praise:" + f.id,
          date,
          "好评奖",
          f.tmResult === "处理成功"
            ? "本期该学员首条 TM 确认好评"
            : "本期该学员首条 ClassIn 五星好评",
          f.id,
          rules.praise,
          0,
          { quantity: 1, quantityUnit: "次", teacherUnitPrice: rules.praise },
        );
        entry.lessonId = f.lessonId;
        entry.studentId = f.studentId;
      }
      praised.add(f.studentId);
      continue;
    }
    if (f.rating !== "差评") continue;
    if (record?.seriousComplaints?.includes(f.id)) {
      const entry = pending(
        "serious:" + f.id,
        date,
        "严重违规待核",
        "请核定本半月处理金额并登记人工调整",
        f.id,
      );
      entry.lessonId = f.lessonId;
      entry.studentId = f.studentId;
      continue;
    }
    const l = data.lessons.find(
      (item) => item.id === f.lessonId && item.teacherId === teacher.id,
    );
    if (!l) {
      const entry = pending("complaint:" + f.id, date, "差评待核", "未关联涉事课程", f.id);
      entry.studentId = f.studentId;
    }
    else {
      const lessonPeriod = periodOf(l.date);
      let source = sourcePeriods.get(lessonPeriod);
      if (!source) {
        source = calculateStatement(data, teacher, lessonPeriod, now, true);
        sourcePeriods.set(lessonPeriod, source);
      }
      const mode = data.lessonPayBasis?.[l.id]?.mode ?? dayMode(l.date) ?? source.mode;
      const blockers = source.rows.filter(row => {
        if (row.dependsOn || (row.category !== "待核" && row.category !== "等待")) return false;
        if (row.source === l.id || row.key === "historical-rate:" + l.date) return true;
        if (row.key === "teacher-rate") return !(data.lessonPayBasis?.[l.id]?.teacherRate || rateOn(teacher, l.date));
        if (row.key === "mode") return !mode;
        if (mode !== "OP") return false;
        if (row.key === "schedule") return true;
        if (row.date !== l.date || !row.key.startsWith("op-unfinished:")) return false;
        const [from, to] = row.source.split("–");
        return minute(from) < minute(l.time) + l.duration && (to === "23:59" ? 1440 : minute(to)) > minute(l.time);
      });
      if (blockers.length) {
        const row = add("等待", "complaint-fee:" + f.id, date, "等待涉事课程课酬",
          blockers.map(item => item.title).join("、"), l.id);
        row.lessonId = l.id;
        row.dependsOn = blockers.map(item => item.key);
        const times = blockers.flatMap(item => item.nextChangeAt ?? []);
        if (times.length) row.nextChangeAt = Math.min(...times);
        continue;
      }
      const courseRow = source.rows.find((row) => row.key === "lesson:" + l.id);
      let courseFee = courseRow?.teacher ?? 0;
      if (mode === "OP" && !courseRow) {
        const start = minute(l.time);
        const end = start + l.duration;
        let paidFee = 0;
        for (const row of source.rows.filter(
          (row) => row.date === l.date && row.key.startsWith("op:"),
        )) {
          const [from, to] = row.source.split("–");
          const slotStart = minute(from);
          const slotEnd =
            slotStart +
            30 *
              Math.floor(
                ((to === "23:59" ? 1440 : minute(to)) - slotStart) / 30,
              );
          const overlap = Math.max(
            0,
            Math.min(end, slotEnd) - Math.max(start, slotStart),
          );
          const paidUnits = (slotEnd - slotStart) / 30;
          if (paidUnits)
            paidFee += (Math.floor(overlap / 25) * row.teacher) / paidUnits;
        }
        const reversal = source.rows.find(
          (row) => row.key === "reversal:" + l.id,
        );
        courseFee = Math.max(0, roundPay(paidFee) + (reversal?.teacher ?? 0));
      }
      const entry = add(
        "扣款",
        "complaint:" + f.id,
        date,
        "差评扣款",
        `涉事课酬 ₱${courseFee} × ${rules.complaintRatio * 100}%`,
        f.id,
        -courseFee * rules.complaintRatio,
        0,
        { quantity: 1, quantityUnit: "次", teacherUnitPrice: courseFee, payRatio: rules.complaintRatio },
      );
      entry.lessonId = l.id;
      entry.studentId = f.studentId;
    }
  }
  const attendanceRules = rulesAt(data, Math.min(now, endOfPayDay(last)));
  if (
    now >= Date.parse(last + "T00:00:00+08:00") &&
    finished + possibleUnits >= attendanceRules.attendanceUnits &&
    !attendanceIssue &&
    !data.leaves.some(
      (l) =>
        l.teacherId === teacher.id &&
        isEffectiveLeave(l) &&
        leaveOverlapsHalfMonthPeriod(l, first, last, data.lessons),
    ) &&
    !data.feedback.some(
      (f) =>
        f.teacherId === teacher.id &&
        f.rating === "差评" &&
        f.tmResult === "处理成功" &&
        !bookedFeedback.has(f.id) &&
        includes(f.tmDate || f.date),
    )
  ) {
    if (unresolvedAttendance.length) {
      const row = add("等待", "attendance-award", last, "等待全勤奖核算", "等待本期课程的最终考勤", period);
      row.dependsOn = unresolvedAttendance.map(item => item.key);
      row.lessonId = unresolvedAttendance[0].lessonId;
    } else add(
      "奖金",
      "attendance-award",
      last,
      "全勤奖",
      `完课 ${finished} 课时`,
      period,
      attendanceRules.attendanceAward,
      0,
      { quantity: 1, quantityUnit: "次", teacherUnitPrice: attendanceRules.attendanceAward },
    );
  }
  const renewals = new Set<string>();
  const bookedRenewals = new Map<
    string,
    { period: string; teacherId: string; name: string; amount: number }
  >();
  const resolvedTransfers = new Set<string>();
  const frozenPeriods = new Set<string>();
  for (const statement of data.halfMonthPayroll ?? []) {
    if (!statement.snapshot) continue;
    if (statement.teacherId === teacher.id) frozenPeriods.add(statement.period);
    for (const row of statement.snapshot.rows) {
      if (row.category === "奖金" && row.key.startsWith("renewal:")) {
        bookedRenewals.set(row.source, {
          period: statement.period,
          teacherId: statement.teacherId,
          name: statement.snapshot.name,
          amount: row.teacher,
        });
      }
      if (
        statement.teacherId === teacher.id &&
        row.category === "人工调整" &&
        row.key.startsWith("renewal-correction:")
      )
        resolvedTransfers.add(row.source);
    }
  }
  for (const order of packagePurchases(data)) {
    if (order.kind !== "续费" || order.date > last || renewals.has(order.id))
      continue;
    const booked = bookedRenewals.get(order.id);
    if (!includes(order.date)) {
      if (
        !booked ||
        booked.teacherId === teacher.id ||
        resolvedTransfers.has(order.id)
      )
        continue;
      let next = periodOf(order.date);
      while (frozenPeriods.has(next)) {
        const lastDay = payDates(next).at(-1)!;
        next = periodOf(addDays(lastDay, 1));
      }
      if (next !== period) continue;
    }
    renewals.add(order.id);
    const purchase = data.credits.find(
      (entry) => (entry.purchaseId || entry.id) === order.id,
    );
    const purchaseTimeValue = purchase?.occurredAt ?? purchase?.recordedAt;
    const purchaseTime = purchaseTimeValue ? Date.parse(purchaseTimeValue) : NaN;
    const candidates = data.lessons
      .filter(
        (l) =>
          order.studentIds.includes(l.studentId) &&
          (l.date < order.date ||
            (l.date === order.date &&
              (!Number.isFinite(purchaseTime) ||
                completedAt(l) <= purchaseTime))),
      )
      .sort((a, b) => completedAt(b) - completedAt(a));
    const possibleOwners = new Set<string>();
    const unresolved = new Set<string>();
    let nextCandidateChange = Infinity;
    let lastCompleted: Lesson | undefined;
    for (const studentId of order.studentIds) {
      for (const lesson of candidates.filter(
        (l) => l.studentId === studentId,
      )) {
        const candidateRules = {
          ...defaultPayRules,
          ...(data.lessonPayBasis?.[lesson.id]?.rules ??
            rulesAt(data, completedAt(lesson))),
        };
        const result = lessonAttendanceForPay(
          lesson,
          candidateRules.lateLimit,
          candidateRules.earlyLeaveLimit,
          now,
        );
        const blocker = lessonAttendanceBlocker(
          lesson,
          now,
          data.reports,
          candidateRules.studentCancelMinutes ?? 0,
        );
        if (!blocker && result.completed) {
          lastCompleted = lesson;
          possibleOwners.add(lesson.teacherId);
          break;
        }
        if (
          blocker || (lesson.status !== "已取消" && lesson.status !== "缺席" &&
            !result.absent && !result.studentAbsent && result.pendingAttendance)
        ) {
          possibleOwners.add(lesson.teacherId);
          unresolved.add(lesson.id);
          if (blocker?.nextChangeAt !== undefined) nextCandidateChange = Math.min(nextCandidateChange, blocker.nextChangeAt);
        }
      }
    }
    if (!possibleOwners.has(teacher.id)) continue;
    const key = "renewal:" + order.id;
    if (unresolved.size) {
      if (!includes(order.date)) continue;
      const dependency = add(
        "等待",
        "renewal-lesson:" + order.id,
        order.date,
        "等待复购奖归属",
        "等待续费前的课程结果：" + [...unresolved].join("、"),
        order.id,
      );
      dependency.dependsOn = [...unresolved].map(id => "lesson-review:" + id);
      dependency.lessonId = [...unresolved][0];
      if (Number.isFinite(nextCandidateChange)) dependency.nextChangeAt = nextCandidateChange;
      continue;
    }
    if (booked) {
      if (booked.teacherId !== teacher.id && !resolvedTransfers.has(order.id)) {
        pending(
          "renewal-correction:" + order.id,
          includes(order.date) ? order.date : first,
          "复购奖归属更正待核",
          `订单原奖在 ${booked.period} 的 ${booked.name} 工资单计入 ₱${booked.amount}；核定归属为 ${periodOf(order.date)} 的 ${teacher.name}。请按订单号登记原奖冲减、正确老师补发及处理说明。`,
          order.id,
        );
      }
      continue;
    }
    if (
      order.studentIds.length > 1 ||
      (!Number.isFinite(purchaseTime) &&
        candidates.some((l) => l.date === order.date))
    ) {
      pending(
        key,
        order.date,
        "复购奖待核",
        order.studentIds.length > 1
          ? "多人续费需确认奖金归属"
          : "缺少同日续费时间",
        order.id,
      );
    } else if (lastCompleted) {
      const award = eventRules(data, purchase?.renewalPayRuleVersion, Number.isFinite(purchaseTime) ? purchaseTime : endOfPayDay(order.date)).renewal;
      add(
        "奖金",
        key,
        order.date,
        "复购奖",
        "复购前最后一节完课 " + lastCompleted.id,
        order.id,
        award,
        0,
        { quantity: 1, quantityUnit: "次", teacherUnitPrice: award },
      ).lessonId = lastCompleted.id;
    }
  }
  for (const action of data.actions.filter(
    (a) =>
      a.teacherId === teacher.id &&
      includes(a.date) &&
      a.type === "扣款" &&
      a.status !== "已作废",
  )) {
    const feedback = data.feedback.find(f => f.id === action.feedbackId);
    if (feedback?.rating === "差评" && feedback.tmResult === "处理成功") continue;
    if (action.status === "待确认")
      pending(
        "action:" + action.id,
        action.date,
        "原扣款待核",
        action.reason,
        action.id,
      ).lessonId = feedback?.lessonId;
    else
      add(
        "扣款",
        "action:" + action.id,
        action.date,
        "已确认扣款",
        action.reason,
        action.id,
        -action.amount,
      ).lessonId = feedback?.lessonId;
  }
  for (const item of record?.adjustments ?? [])
    add(
      "人工调整",
      item.key,
      item.at,
      "人工" + (item.amount > 0 ? "加款" : "扣款"),
      item.note + " · " + item.operator,
      item.key,
      item.side === "teacher" ? item.amount : 0,
      item.side === "office" ? item.amount : 0,
    );
  return {
    rows,
    rules,
    name: teacher.name,
    so: teacher.so,
    mode: teacher.payMode,
    teacherRate,
    officeRate,
  };
}

export function applyHalfMonthCommand(
  data: DemoState,
  command: HalfMonthCommand & { operator?: string },
  recordedAt: string,
) {
  if (command.type === "halfPay.rules") {
    const current = rulesForPeriod(data);
    const values = { ...current, ...command.values };
    if (Object.entries(values).some(([key, value]) => current[key as keyof typeof current] !== value)) {
      (data.payRuleChanges ??= []).push({ at: recordedAt, values });
    }
    return;
  }
  if (command.type === "halfPay.officeRate") {
    if (
      !data.teachers.some((t) => t.so === command.so) &&
      !data.catalog.some((c) => c.type === "SO" && c.enabled && c.name === command.so)
    )
      throw new Error("找不到该 SO");
    if (!Number.isFinite(command.rate) || command.rate < 0)
      throw new Error("SO 单价不能小于零");
    const previous = data.officePayRates?.[command.so];
    if (previous === command.rate) return;
    if (previous !== undefined) {
      const date = new Date(Date.parse(recordedAt) + 8 * 3600000).toISOString().slice(0, 10);
      const history = ((data.officeRateHistory ??= {})[command.so] ??= []);
      if (history.at(-1)?.until !== date) history.push({ until: date, rate: previous });
    }
    data.officePayRates = {
      ...data.officePayRates,
      [command.so]: command.rate,
    };
    return;
  }
  const teacher = data.teachers.find((t) => t.id === command.teacherId);
  if (!teacher) throw new Error("找不到该老师");
  if (command.type === "halfPay.teacherRate") {
    if (command.rate === undefined && command.officeRate === undefined)
      throw new Error("请至少填写一项课时单价");
    if (command.rate !== undefined) {
      if (!Number.isFinite(command.rate) || command.rate <= 0)
        throw new Error("老师单价必须大于零");
      changeTeacherRate(teacher, command.rate, recordedAt);
    }
    if (command.officeRate !== undefined) {
      if (!Number.isFinite(command.officeRate) || command.officeRate < 0)
        throw new Error("SO 单价不能小于零");
      changeTeacherOfficeRate(data, teacher, command.officeRate, recordedAt);
    }
    return;
  }
  const records = (data.halfMonthPayroll ??= []);
  let record = records.find(
    (item) => item.teacherId === teacher.id && item.period === command.period,
  );
  if (!record) {
    record = {
      teacherId: teacher.id,
      period: command.period,
      status: "待确认",
      adjustments: [],
    };
    records.push(record);
  }
  if (command.type === "halfPay.status" && command.status === "已发放") {
    if (record.status !== "已确认") throw new Error("请先确认薪资");
    record.status = "已发放";
    return;
  }
  if (record.status !== "待确认") throw new Error("本期工资单已经确认");
  if (command.type === "halfPay.serious") {
    const day = data.feedback.find(
      (item) =>
        item.id === command.feedbackId &&
        item.teacherId === teacher.id &&
        item.rating === "差评" &&
        item.tmResult === "处理成功",
    );
    if (
      !day ||
      !payDates(command.period).includes((day.tmDate || day.date).slice(0, 10))
    )
      throw new Error("请选择本期已核实的差评");
    if (!record.seriousComplaints?.includes(day.id))
      (record.seriousComplaints ??= []).push(day.id);
    return;
  }
  if (command.type === "halfPay.adjust") {
    if (
      !Number.isFinite(command.amount) ||
      !command.amount ||
      !command.note.trim()
    )
      throw new Error("请填写有效金额和调整原因");
    record.adjustments.push({
      key: `adjustment:${record.adjustments.length + 1}`,
      side: command.side,
      amount: command.amount,
      note: command.note,
      at: recordedAt,
      operator: command.operator || "教务",
    });
    return;
  }
  const statement = halfMonthStatement(
    data,
    teacher,
    command.period,
    Date.parse(recordedAt),
  );
  if (command.type === "halfPay.review") {
    if (
      !statement.rows.some(
        (row) => row.key === command.key && row.category === "待核",
      ) ||
      command.key.startsWith("op-unfinished:") ||
      command.key.startsWith("renewal-lesson:") ||
      command.key.startsWith("lesson-review:") ||
      command.key.startsWith("complaint-fee:") ||
      ["mode", "office", "teacher-rate", "schedule"].includes(
        command.key,
      )
    )
      throw new Error("请通过对应业务入口核定该项");
    if (command.key.startsWith("historical-rate:")) {
      if (!command.historicalRate) throw new Error("请核定当日课时单价");
      (record.verifiedRates ??= {})[
        command.key.slice("historical-rate:".length)
      ] = command.historicalRate;
    }
    if (command.key.startsWith("network-pay:")) {
      if (!command.networkPay) throw new Error("请填写老师和 SO 的核定课酬");
      (record.networkPay ??= {})[command.key] = command.networkPay;
    }
    (record.decisions ??= {})[command.key] =
      command.note + " · " + (command.operator || "教务") + " · " + recordedAt;
    return;
  }
  const ready = payrollReadiness(statement.rows, command.period, Date.parse(recordedAt));
  if (ready.review) throw new Error("请先处理所有待核项目");
  if (ready.waiting) throw new Error("请等待课程、固定时段或关联项目完成");
  if (!ready.canConfirm) throw new Error("结算周期最后一天起才能确认");
  record.snapshot = statement;
  record.status = "已确认";
}
