import { isAvailable, minutes } from "./domain";
import { addDays, DEMO_TODAY, type DemoState } from "./model";
import { getScheduleCredits } from "./scheduleCredits";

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

const dayOf = (date: string) => new Date(`${date}T12:00:00+08:00`).getUTCDay();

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
  },
): TeacherFixedExpansionResult {
  const {
    teacherId,
    studentId,
    baseSlots,
    duration,
    unitsPerLesson,
    maxWeeks = 104,
    maxEmptyWeeks = 12,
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

  const tracksByKey = new Map<
    string,
    { seedDate: string; time: string; weekOffset: number; nextDate: string }
  >();
  for (const slot of normalized) {
    const key = `${dayOf(slot.date)}-${slot.time}`;
    if (!tracksByKey.has(key)) {
      tracksByKey.set(key, {
        seedDate: slot.date,
        time: slot.time,
        weekOffset: 0,
        nextDate: slot.date,
      });
    }
  }
  const tracks = [...tracksByKey.values()];

  const relevantLessons = data.lessons.filter(
    (l) =>
      l.teacherId === teacherId ||
      l.studentId === studentId ||
      l.classInPreviousSlot?.teacherId === teacherId,
  );

  const slots: TeacherFixedBaseSlot[] = [];
  const skipped: TeacherFixedSkippedSlot[] = [];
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
        reasons: ["与本次已排时段重叠"],
      });
      consecutiveSkipped += 1;
      continue;
    }

    const reasons = isAvailable(
      data,
      teacherId,
      candidateDate,
      candidateTime,
      duration,
      studentId,
      undefined,
      false,
      true,
      relevantLessons,
    );
    if (reasons.length === 0) {
      slots.push({ date: candidateDate, time: candidateTime });
      consecutiveSkipped = 0;
    } else {
      skipped.push({ date: candidateDate, time: candidateTime, reasons });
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
