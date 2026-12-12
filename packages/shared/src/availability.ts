import type { Leave, Lesson, Teacher } from "./model";

const dayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const minuteOf = (time: string) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};
// Weekly grid stores row 48 (24:00) as "23:59"; treat end-of-day as 1440 minutes.
const endMinuteOf = (time: string) => (time === "23:59" ? 24 * 60 : minuteOf(time));
export function isScheduleDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const timestamp = Date.parse(`${date}T12:00:00+08:00`);
  return (
    Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === date
  );
}

export function effectiveScheduleOn(
  teacher: Teacher,
  date: string,
): { slots: Teacher["availability"]; from: string; active: boolean } {
  const history = teacher.payScheduleHistory?.find(
    (item) => (!item.from || date >= item.from) && date < item.until,
  );
  if (history) {
    return { slots: history.slots, from: history.from, active: true };
  }
  if (teacher.pendingSchedule && date >= teacher.pendingSchedule.effectiveDate) {
    return {
      slots: teacher.pendingSchedule.slots,
      from: teacher.pendingSchedule.effectiveDate,
      active: true,
    };
  }
  return {
    slots: teacher.availability,
    from: teacher.availabilityFrom || teacher.startDate || "",
    active: !(teacher.availabilityFrom && date < teacher.availabilityFrom),
  };
}

export function overlapsLeave(
  date: string,
  time: string,
  duration: number,
  start: string,
  end: string,
): boolean {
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
  const a = new Date(`${date}T${time}:00+08:00`).getTime();
  const b = a + duration * 60000;
  const from = Date.parse(toBoundIso(start, false));
  const to = Date.parse(toBoundIso(end, true));
  return Number.isFinite(from) && Number.isFinite(to) && a < to && from < b;
}

export function isEffectiveLeave(leave: Pick<Leave, "status">): boolean {
  return leave.status === "已登记" || leave.status === "已通过";
}

export function isBlockingTimeRangeLeave(
  leave: Pick<Leave, "status" | "mode">,
): boolean {
  return isEffectiveLeave(leave) && (leave.mode ?? "time_range") === "time_range";
}

export function leaveAffectsLesson(
  leave: Pick<Leave, "teacherId" | "mode" | "start" | "end" | "lessonIds">,
  lesson: Pick<Lesson, "id" | "teacherId" | "date" | "time" | "duration">,
): boolean {
  if (leave.teacherId !== lesson.teacherId) return false;
  if ((leave.mode ?? "time_range") === "lessons") {
    return Boolean(leave.lessonIds?.includes(lesson.id));
  }
  return overlapsLeave(
    lesson.date,
    lesson.time,
    lesson.duration,
    leave.start,
    leave.end,
  );
}

export function findMatchingEffectiveLeaveForLesson(
  leaves: Leave[],
  lesson: Pick<Lesson, "id" | "teacherId" | "date" | "time" | "duration">,
): Leave | undefined {
  const matches = leaves.filter(
    (lv) => isEffectiveLeave(lv) && leaveAffectsLesson(lv, lesson),
  );
  if (matches.length <= 1) return matches[0];
  return matches
    .slice()
    .sort((a, b) =>
      (a.submittedAt || "9999").localeCompare(b.submittedAt || "9999"),
    )[0];
}

export function deriveLeaveWindowFromLessons(
  lessons: Pick<Lesson, "date" | "time" | "duration">[],
): { start: string; end: string } {
  if (!lessons.length) return { start: "", end: "" };
  let minStartMs = Number.POSITIVE_INFINITY;
  let maxEndMs = Number.NEGATIVE_INFINITY;
  for (const lesson of lessons) {
    const startMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
    const endMs = startMs + lesson.duration * 60_000;
    if (Number.isFinite(startMs) && startMs < minStartMs) minStartMs = startMs;
    if (Number.isFinite(endMs) && endMs > maxEndMs) maxEndMs = endMs;
  }
  if (!Number.isFinite(minStartMs) || !Number.isFinite(maxEndMs)) {
    return { start: "", end: "" };
  }
  const toBeijingMinute = (ms: number) =>
    new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16);
  return {
    start: toBeijingMinute(minStartMs),
    end: toBeijingMinute(maxEndMs),
  };
}

export function isRegularTime(
  teacher: Teacher,
  date: string,
  time: string,
  duration: number,
): boolean {
  if (!isScheduleDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return false;
  const effective = effectiveScheduleOn(teacher, date);
  if (!effective.active) return false;
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  const start = minuteOf(time);
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const slots = effective.slots
    .filter((slot) => slot.day === day)
    .sort((a, b) => a.start.localeCompare(b.start));
  let covered = start;
  for (const slot of slots) {
    if (minuteOf(slot.start) > covered) break;
    if (minuteOf(slot.end) > covered) covered = minuteOf(slot.end);
    if (covered >= start + duration) return true;
  }
  return false;
}

export function availableMinutesOnDate(
  teacher: Teacher,
  date: string,
  afterMinute = 0,
): number {
  if (!isScheduleDate(date)) return 0;
  const effective = effectiveScheduleOn(teacher, date);
  if (!effective.active) return 0;
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  return effective.slots
    .filter((slot) => slot.day === day)
    .reduce(
      (total, slot) =>
        total +
        Math.max(
          0,
          endMinuteOf(slot.end) - Math.max(minuteOf(slot.start), afterMinute),
        ),
      0,
    );
}

/**
 * Count full 30-minute schedulable slots for a teacher on a given date after merging contiguous ranges.
 */
export function availableSlotsOnDate(
  teacher: Teacher,
  date: string,
  afterMinute = 0,
): number {
  if (!isScheduleDate(date)) return 0;
  const effective = effectiveScheduleOn(teacher, date);
  if (!effective.active) return 0;
  const day = new Date(`${date}T12:00:00+08:00`).getUTCDay();
  const intervals = effective.slots
    .filter((slot) => slot.day === day)
    .map(
      (slot): [number, number] => [
        Math.max(minuteOf(slot.start), afterMinute),
        endMinuteOf(slot.end),
      ],
    )
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [start, end] of intervals) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged.reduce(
    (slots, [start, end]) => slots + Math.floor((end - start) / 30),
    0,
  );
}

export function availabilitySummary(teacher: Teacher): string {
  if (!teacher.availability.length) return "可用时间待完善";
  const groups = new Map<string, string[]>();
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const ranges = teacher.availability
      .filter((slot) => slot.day === day)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((slot) => `${slot.start}–${slot.end}`)
      .join("、");
    if (!ranges) continue;
    groups.set(ranges, [...(groups.get(ranges) ?? []), dayNames[day]]);
  }
  return [...groups]
    .map(([ranges, days]) => `${days.join("、")} ${ranges}`)
    .join("；");
}

export function availabilityError(teacher: Teacher): string {
  if (teacher.availabilityFrom && !isScheduleDate(teacher.availabilityFrom))
    return "请选择有效的生效日期";
  const checkSlots = (slots: Teacher["availability"]) => {
    for (const slot of slots) {
      if (slot.start >= slot.end)
        return `${dayNames[slot.day]}的结束时间需要晚于开始时间`;
      if (
        slots.some(
          (other) =>
            other !== slot &&
            other.day === slot.day &&
            slot.start < other.end &&
            other.start < slot.end,
        )
      )
        return `${dayNames[slot.day]}的可用时间有重叠，请调整后保存`;
    }
    return "";
  };
  const currentError = checkSlots(teacher.availability);
  if (currentError) return currentError;
  if (teacher.pendingSchedule) {
    if (!isScheduleDate(teacher.pendingSchedule.effectiveDate))
      return "请选择有效的待生效日期";
    return checkSlots(teacher.pendingSchedule.slots);
  }
  return "";
}

export function findTeacherAvailabilityChangeConflicts(
  lessons: Lesson[],
  currentTeacher: Teacher,
  nextTeacher: Teacher,
  referenceToday: string,
): Lesson[] {
  return lessons
    .filter(
      (lesson) =>
        lesson.teacherId === currentTeacher.id &&
        lesson.date >= referenceToday &&
        lesson.status === "未开始" &&
        isRegularTime(currentTeacher, lesson.date, lesson.time, lesson.duration) &&
        !isRegularTime(nextTeacher, lesson.date, lesson.time, lesson.duration),
    )
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export function suggestConflictFreeEffectiveDate(
  lessons: Lesson[],
  currentTeacher: Teacher,
  candidateSlots: Teacher["availability"],
  conflicts: Lesson[],
  referenceToday: string,
): string | null {
  if (!conflicts.length) return null;
  const lastConflictDate = conflicts[conflicts.length - 1]?.date || "";
  if (!isScheduleDate(lastConflictDate)) return null;
  const nextDayMs = Date.parse(`${lastConflictDate}T12:00:00Z`) + 86_400_000;
  if (!Number.isFinite(nextDayMs)) return null;
  const suggestedDate = new Date(nextDayMs).toISOString().slice(0, 10);
  if (!isScheduleDate(suggestedDate) || suggestedDate <= referenceToday) {
    return null;
  }
  const simulated: Teacher = {
    ...currentTeacher,
    pendingSchedule: { effectiveDate: suggestedDate, slots: candidateSlots },
  };
  const remaining = findTeacherAvailabilityChangeConflicts(
    lessons,
    currentTeacher,
    simulated,
    referenceToday,
  );
  return remaining.length === 0 ? suggestedDate : null;
}
