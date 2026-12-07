import type { Teacher } from "./model";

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
  const normalize = (value: string, endOfDay = false) =>
    value.length === 10
      ? `${value}T${endOfDay ? "23:59" : "00:00"}`
      : value.replace(" ", "T").slice(0, 16);
  const a = new Date(`${date}T${time}:00+08:00`).getTime();
  const b = a + duration * 60000;
  const from = new Date(normalize(start) + ":00+08:00").getTime();
  const to = new Date(normalize(end, true) + ":00+08:00").getTime();
  return a < to && from < b;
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
