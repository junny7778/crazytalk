import { isAvailable, minutes } from "./domain";
import { addDays, DEMO_TODAY, schedulingNow, type DemoState } from "./model";
import { getScheduleCredits } from "./scheduleCredits";
import {
  buildFirstActiveLessonTimeMap,
  evaluateBookingTimeRule,
} from "./bookingRules";
import { evaluateTeacherSlotLock } from "./teacherSlotLocks";

export type TeacherFixedBaseSlot = { date: string; time: string };
export type TeacherFixedSkippedSlot = {
  date: string;
  time: string;
  reasons: string[];
};
export type TeacherFixedExpansionResult = {
  slots: TeacherFixedBaseSlot[];
  skipped: TeacherFixedSkippedSlot[];
  targetLessons: number;
  affordableLessons: number;
  remainingUnitsAfter: number;
  unfilledLessons: number;
  hitScanLimit: boolean;
};

export type StudentCustomFixedBaseSlot = {
  date: string;
  time: string;
  teacherId: string;
  material: string;
};
export type StudentCustomFixedSkippedSlot = {
  date: string;
  time: string;
  teacherId: string;
  reasons: string[];
};
export type StudentCustomFixedExpansionResult = {
  slots: StudentCustomFixedBaseSlot[];
  skipped: StudentCustomFixedSkippedSlot[];
  targetLessons: number;
  affordableLessons: number;
  remainingUnitsAfter: number;
  unfilledLessons: number;
  hitScanLimit: boolean;
};

const dayOf = (date: string) => new Date(`${date}T12:00:00+08:00`).getUTCDay();

export function expandStudentCustomFixedRemainingSlots(
  data: DemoState,
  params: {
    studentId: string;
    baseSlots: StudentCustomFixedBaseSlot[];
    duration: number;
    unitsPerLesson: number;
    maxWeeks?: number;
    maxEmptyWeeks?: number;
    nowMs?: number;
    canOverrideBaseSlots?: boolean;
    actorAccountId?: string;
  },
): StudentCustomFixedExpansionResult {
  const {
    studentId,
    baseSlots,
    duration,
    unitsPerLesson,
    maxWeeks = 104,
    maxEmptyWeeks = 12,
    nowMs = schedulingNow(),
    canOverrideBaseSlots = false,
    actorAccountId,
  } = params;

  const credits = getScheduleCredits(data, studentId, 0, unitsPerLesson);
  const affordableLessons = credits.error ? 0 : credits.affordableLessons;

  if (!baseSlots.length || credits.error || affordableLessons <= 0) {
    return {
      slots: [],
      skipped: [],
      targetLessons: 0,
      affordableLessons,
      remainingUnitsAfter: credits.available,
      unfilledLessons: Math.max(0, affordableLessons),
      hitScanLimit: false,
    };
  }

  const normalized = [...baseSlots]
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
    .filter(
      (slot, index, list) =>
        index === 0 ||
        slot.date !== list[index - 1].date ||
        slot.time !== list[index - 1].time,
    );

  const explicitBaseByDateTime = new Map<string, StudentCustomFixedBaseSlot>();
  const tracksByKey = new Map<
    string,
    {
      seedDate: string;
      time: string;
      teacherId: string;
      material: string;
      weekOffset: number;
      nextDate: string;
    }
  >();
  for (const slot of normalized) {
    explicitBaseByDateTime.set(`${slot.date}/${slot.time}`, slot);
    const key = `${dayOf(slot.date)}-${slot.time}`;
    if (!tracksByKey.has(key)) {
      tracksByKey.set(key, {
        seedDate: slot.date,
        time: slot.time,
        teacherId: slot.teacherId,
        material: slot.material,
        weekOffset: 0,
        nextDate: slot.date,
      });
    }
  }
  const tracks = [...tracksByKey.values()];
  const teacherIds = new Set(normalized.map((slot) => slot.teacherId));

  const relevantLessons = data.lessons.filter(
    (l) =>
      teacherIds.has(l.teacherId) ||
      l.studentId === studentId ||
      (l.classInPreviousSlot?.teacherId
        ? teacherIds.has(l.classInPreviousSlot.teacherId)
        : false),
  );
  const firstActiveLessonTimeMap = buildFirstActiveLessonTimeMap(
    relevantLessons,
    data.teacherFirstLessonTimes,
  );

  const slots: StudentCustomFixedBaseSlot[] = [];
  const skipped: StudentCustomFixedSkippedSlot[] = [];
  let consecutiveSkipped = 0;
  let hitScanLimit = false;
  const maxConsecutiveSkipped = Math.max(1, tracks.length * maxEmptyWeeks);

  while (slots.length < affordableLessons) {
    let nextTrack = tracks[0];
    for (let i = 1; i < tracks.length; i++) {
      const candidate = tracks[i];
      if (
        candidate.nextDate < nextTrack.nextDate ||
        (candidate.nextDate === nextTrack.nextDate &&
          candidate.time < nextTrack.time)
      ) {
        nextTrack = candidate;
      }
    }

    if (
      nextTrack.weekOffset >= maxWeeks ||
      consecutiveSkipped >= maxConsecutiveSkipped
    ) {
      hitScanLimit = true;
      break;
    }

    const candidateDate = nextTrack.nextDate;
    const candidateTime = nextTrack.time;
    const explicit = explicitBaseByDateTime.get(`${candidateDate}/${candidateTime}`);
    const candidateTeacherId = explicit ? explicit.teacherId : nextTrack.teacherId;
    const candidateMaterial = explicit ? explicit.material : nextTrack.material;
    nextTrack.weekOffset += 1;
    nextTrack.nextDate = addDays(nextTrack.seedDate, nextTrack.weekOffset * 7);

    if (candidateDate < DEMO_TODAY) continue;

    const overlapsAccepted = slots.some(
      (s) =>
        s.date === candidateDate &&
        minutes(candidateTime) < minutes(s.time) + duration &&
        minutes(s.time) < minutes(candidateTime) + duration,
    );
    if (overlapsAccepted) {
      skipped.push({
        date: candidateDate,
        time: candidateTime,
        teacherId: candidateTeacherId,
        reasons: ["与本次已排时段重叠"],
      });
      consecutiveSkipped += 1;
      continue;
    }

    const ruleEval = evaluateBookingTimeRule(data, {
      teacherId: candidateTeacherId,
      date: candidateDate,
      time: candidateTime,
      nowMs,
      canOverride: Boolean(explicit && canOverrideBaseSlots),
      firstLessonTimeOverride:
        firstActiveLessonTimeMap.get(`${candidateTeacherId}|${candidateDate}`) ??
        null,
    });
    const slotLockEval = evaluateTeacherSlotLock(data, {
      teacherId: candidateTeacherId,
      date: candidateDate,
      time: candidateTime,
      duration,
      actorAccountId,
    });
    const reasons = [
      ...(ruleEval.blocked ? [ruleEval.blockReason] : []),
      ...(slotLockEval.blocked ? [slotLockEval.blockReason] : []),
      ...isAvailable(
        data,
        candidateTeacherId,
        candidateDate,
        candidateTime,
        duration,
        studentId,
        undefined,
        false,
        true,
        relevantLessons,
      ),
    ];
    if (reasons.length === 0) {
      slots.push({
        date: candidateDate,
        time: candidateTime,
        teacherId: candidateTeacherId,
        material: candidateMaterial,
      });
      consecutiveSkipped = 0;
    } else {
      skipped.push({
        date: candidateDate,
        time: candidateTime,
        teacherId: candidateTeacherId,
        reasons,
      });
      consecutiveSkipped += 1;
    }
  }

  const remainingUnitsAfter = Math.max(
    0,
    Number((credits.available - slots.length * unitsPerLesson).toFixed(8)),
  );
  const unfilledLessons = Math.max(0, affordableLessons - slots.length);

  return {
    slots,
    skipped,
    targetLessons: affordableLessons,
    affordableLessons,
    remainingUnitsAfter,
    unfilledLessons,
    hitScanLimit,
  };
}

export function expandTeacherFixedRemainingSlots(
  data: DemoState,
  params: {
    teacherId: string;
    studentId: string;
    baseSlots: TeacherFixedBaseSlot[];
    duration: number;
    unitsPerLesson: number;
    maxWeeks?: number;
    maxEmptyWeeks?: number;
    nowMs?: number;
    canOverrideBaseSlots?: boolean;
    actorAccountId?: string;
  },
): TeacherFixedExpansionResult {
  const { teacherId, baseSlots, ...rest } = params;
  const expanded = expandStudentCustomFixedRemainingSlots(data, {
    ...rest,
    baseSlots: baseSlots.map((slot) => ({
      ...slot,
      teacherId,
      material: "",
    })),
  });
  return {
    ...expanded,
    slots: expanded.slots.map(({ date, time }) => ({ date, time })),
    skipped: expanded.skipped.map(({ date, time, reasons }) => ({
      date,
      time,
      reasons,
    })),
  };
}
