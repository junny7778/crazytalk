import { schedulingBookingIssue, teacherSchedulingAccountIssue } from "./schedulingAccounts";
import { materialMatchIssue, studentMaterials } from "./materials";
import { studentOrganization } from "./organization";
import { teacherFit, compareTeacherFit } from "./teacherMatch";
import {
  addDays,
  DEMO_TODAY,
  schedulingNow,
  type DemoState,
  type ScheduleIntent,
} from "./model";
import { isAvailable, minutes } from "./domain";
import { getStateIndexes } from "./stateIndexes";
import { scheduleIntentSchema } from "./model";
import { evaluateBookingTimeRule } from "./bookingRules";
import { evaluateTeacherSlotLock } from "./teacherSlotLocks";

export type FixedPlanSlot = {
  date: string;
  time: string;
  teacherId: string;
  lessonId?: string;
  material?: string;
};
export type FixedPlan = {
  primaryTeacherId: string;
  slots: FixedPlanSlot[];
  requiredCount: number;
  coveredCount: number;
  primaryCount: number;
  teacherCount: number;
  matchedWeeklySlots: number;
  requiredWeeklySlots: number;
  complete: boolean;
  positions: { day: number; time: string }[];
};
const dayOf = (date: string) => new Date(`${date}T12:00:00+08:00`).getUTCDay();
const timeText = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function getFixedSchedulePlans(
  data: DemoState,
  studentId: string,
  intent: ScheduleIntent,
  actorAccountId?: string,
): FixedPlan[] {
  const indexes = getStateIndexes(data);
  const student = indexes.studentsById.get(studentId);
  if (
    !student ||
    !!schedulingBookingIssue(data, studentId) ||
    ["停课", "退费", "结课"].includes(student.status) ||
    intent.mode !== "fixed" ||
    !scheduleIntentSchema.safeParse(intent).success
  )
    return [];
  const materials = studentMaterials(data, student).filter(c => intent.materialIds?.includes(c.id));
  if (!materials.length) return [];
  const studentOrg = studentOrganization(
    data.accounts,
    student.owner,
    student.roster,
    student.ownerAccountId,
  );
  if (studentOrg.team === "待分配") return [];
  const teachers = data.teachers.filter(
    (t) =>
      Boolean(t.team && t.team === studentOrg.team) &&
      !teacherSchedulingAccountIssue(t) &&
      materials.some(c => !materialMatchIssue(data, student, t, c.name)) &&
      !teacherFit(data, student, t).blocked.length &&
      t.status === "在职" && !t.offboarding &&
      (!data.rules.trainingRequired || t.trained),
  );
  const end = addDays(intent.startDate, intent.weeks * 7);
  const studentLessons = indexes.lessonsByStudentId.get(studentId) ?? [];
  const confirmedByDate = new Map<string, number>();
  if (intent.planId) {
    for (const l of studentLessons) {
      if (l.schedulePlanId === intent.planId && l.status !== "已取消")
        confirmedByDate.set(l.date, (confirmedByDate.get(l.date) ?? 0) + 1);
    }
  }
  const booked = studentLessons
    .filter(
      (l) =>
        (intent.unlimited ? !!intent.planId && l.schedulePlanId === intent.planId : !l.scheduleExtra) &&
        l.status !== "已取消" &&
        l.duration === intent.duration,
    )
    .map((l) => intent.unlimited || !l.fixedOrigin ? l : { ...l, ...l.fixedOrigin })
    .filter(
      (l) =>
        l.date >= intent.startDate &&
        l.date < end &&
        (intent.unlimited || intent.windows.some(
          (w) =>
            w.day === dayOf(l.date) &&
            l.time >= w.start &&
            minutes(l.time) + l.duration <= minutes(w.end),
        )),
    );
  const required = new Set((intent.dailyLimit ? [] : booked).map((l) => `${dayOf(l.date)}-${l.time}`));
  if (required.size > intent.frequency) return [];
  const planNowMs = schedulingNow();
  const keys = new Set<string>();
  const candidates: {
    start: number;
    day: number;
    time: string;
    required: boolean;
    series: { date: string; time: string; ids: string[]; lessonId?: string }[];
  }[] = [];
  for (let d = 0; d < 7; d++) {
    const date = addDays(intent.startDate, d);
    const day = dayOf(date);
    for (const w of intent.windows.filter((w) => w.day === day))
      for (
        let m = minutes(w.start);
        m + intent.duration <= minutes(w.end);
        m++
      ) {
        const time = timeText(m),
          key = `${day}-${time}`;
        if (m % 30 !== 0 && !required.has(key)) continue;
        if (keys.has(key)) continue;
        keys.add(key);
        const series = Array.from({ length: intent.weeks }, (_, week) => {
          const occurrence = addDays(date, week * 7);
          const lesson = !intent.dailyLimit && booked.find(
            (l) => l.date === occurrence && l.time === time,
          );
          const dayLessons = indexes.lessonsByDate.get(occurrence) ?? [];
          return {
            date: occurrence,
            time,
            ids: lesson
              ? [lesson.teacherId]
              : occurrence < DEMO_TODAY || (!!intent.dailyLimit && (confirmedByDate.get(occurrence) ?? 0) >= intent.dailyLimit)
                ? []
                : teachers
                    .filter(
                      (t) =>
                        !evaluateBookingTimeRule(data, {
                          teacherId: t.id,
                          date: occurrence,
                          time,
                          nowMs: planNowMs,
                          canOverride: false,
                          lessonsOverride: dayLessons,
                        }).blocked &&
                        !evaluateTeacherSlotLock(data, {
                          teacherId: t.id,
                          date: occurrence,
                          time,
                          duration: intent.duration,
                          actorAccountId,
                        }).blocked &&
                        !isAvailable(
                          data,
                          t.id,
                          occurrence,
                          time,
                          intent.duration,
                          studentId,
                          undefined,
                          false,
                          false,
                          dayLessons,
                        ).length,
                    )
                    .map((t) => t.id),
            ...(lesson ? { lessonId: lesson.id } : {}),
          };
        });
        candidates.push({
          start: d * 1440 + m,
          day,
          time,
          required: required.has(key),
          series,
        });
      }
  }
  const locked = candidates.filter((c) => c.required);
  const free = candidates
    .filter(
      (c) =>
        !c.required &&
        !locked.some((l) => Math.abs(l.start - c.start) < intent.duration),
    )
    .sort((a, b) => a.start - b.start);
  const count = intent.frequency - locked.length;
  const requiredCount = intent.targetLessons ?? intent.frequency * intent.weeks;
  const plans = teachers.map((primary) => {
    // Single-teacher matching: only select weekly positions where the primary teacher can teach.
    const primaryFree = free.filter((c) =>
      c.series.some((s) => !s.lessonId && s.ids.includes(primary.id)),
    );
    const previous = primaryFree.map((c, i) => {
      let lo = 0,
        hi = i;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (primaryFree[mid].start + intent.duration <= c.start) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    });
    const score = (c: (typeof candidates)[number]) =>
      c.series.filter((s) => !s.lessonId && s.ids.includes(primary.id)).length;
    type Choice = { score: number; indices: number[] };
    const zero = (): Choice => ({ score: 0, indices: [] });
    const unreachable = (): Choice => ({ score: Number.NEGATIVE_INFINITY, indices: [] });
    let weekly = Array.from({ length: count + 1 }, (_, k) =>
      k === 0 ? zero() : unreachable(),
    );
    for (let start = 0; start < primaryFree.length;) {
      let end = start + 1;
      while (end < primaryFree.length && primaryFree[end].day === primaryFree[start].day) end++;
      const lockedToday = locked.filter(c => c.day === primaryFree[start].day).length;
      const limit = Math.min(count, Math.max(0, (intent.dailyLimit ?? intent.frequency) - lockedToday));
      const day = Array.from({ length: end - start + 1 }, () =>
        Array.from({ length: limit + 1 }, (_, k) => (k === 0 ? zero() : unreachable())),
      );
      for (let i = start; i < end; i++) {
        const slotScore = score(primaryFree[i]) * (intent.frequency + 1);
        for (let k = 1; k <= limit; k++) {
          const skip = day[i - start][k];
          const base = day[Math.max(0, previous[i] - start)][k - 1];
          const value = base.score + slotScore;
          day[i - start + 1][k] = value > skip.score ? { score: value, indices: [...base.indices, i] } : skip;
        }
      }
      const next = weekly.slice();
      for (let k = 1; k <= count; k++) {
        for (let n = 1; n <= Math.min(k, limit); n++) {
          const today = day[end - start][n];
          const before = weekly[k - n];
          if (!Number.isFinite(before.score) || !Number.isFinite(today.score)) continue;
          const spread = intent.dailyLimit && !lockedToday && today.indices.length ? 1 : 0;
          const value = before.score + today.score + spread;
          if (value > next[k].score) next[k] = { score: value, indices: [...before.indices, ...today.indices] };
        }
      }
      weekly = next;
      start = end;
    }
    const chosen = weekly.reduce((best, cur) => (cur.score > best.score ? cur : best), weekly[0]);
    const positions = [...locked, ...chosen.indices.map(i => primaryFree[i])].sort((a, b) => a.start - b.start);
    const all = Array.from({length: intent.weeks}, (_, week) => {
      const from = addDays(intent.startDate, week * 7);
      const to = addDays(from, 7);
      const already = intent.dailyLimit ? booked.filter(l => l.date >= from && l.date < to).map(l => ({
        date: l.date, time: l.time, ids: [l.teacherId], lessonId: l.id,
      })) : [];
      const used = new Map(confirmedByDate);
      const occurrences = positions.map(p => p.series[week]).filter(s => {
        if (already.some(l => l.date === s.date && l.time === s.time)) return false;
        const count = used.get(s.date) ?? 0;
        if (intent.dailyLimit && count >= intent.dailyLimit) return false;
        used.set(s.date, count + 1);
        return true;
      });
      const quota = Math.min(intent.frequency, requiredCount - week * intent.frequency);
      if (already.length + occurrences.length <= quota) return [...already, ...occurrences];
      const ranked = occurrences.sort(
        (a, b) =>
          Number(!!b.lessonId) - Number(!!a.lessonId) ||
          Number(b.ids.includes(primary.id)) - Number(a.ids.includes(primary.id)),
      );
      return [...already, ...ranked].slice(0, quota);
    }).flat();
    const assignments = all.map((s) => ({
      ...s,
      teacherId: s.lessonId
        ? s.ids[0] || ""
        : s.ids.includes(primary.id)
          ? primary.id
          : "",
    }));
    const slots = assignments
      .map(({ date, time, teacherId, lessonId }) => ({
        date,
        time,
        teacherId,
        material: lessonId
          ? booked.find(l => l.id === lessonId)!.material
          : materials.find(c => primary.materialIds?.includes(c.id))?.name || materials[0].name,
        ...(lessonId ? { lessonId } : {}),
      }))
      .sort(
        (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
      );
    const coveredCount = slots.filter((s) => s.teacherId).length;
    const primaryCount = slots.filter((s) => s.teacherId === primary.id).length;
    const primaryWeeklyKeys = new Set([
      ...positions
        .filter((p) =>
          p.series.some((s) =>
            s.lessonId ? s.ids[0] === primary.id : s.ids.includes(primary.id),
          ),
        )
        .map((p) => `${p.day}-${p.time}`),
      ...(intent.dailyLimit
        ? booked
            .filter((l) => l.teacherId === primary.id)
            .map((l) => `${dayOf(l.date)}-${l.time}`)
        : []),
    ]);
    const matchedWeeklySlots = Math.min(intent.frequency, primaryWeeklyKeys.size);
    return {
      primaryTeacherId: primary.id,
      slots,
      requiredCount,
      coveredCount,
      primaryCount,
      teacherCount: new Set(slots.map((s) => s.teacherId).filter(Boolean)).size,
      matchedWeeklySlots,
      requiredWeeklySlots: intent.frequency,
      complete: coveredCount === requiredCount,
      positions: positions.map(({ day, time }) => ({ day, time })),
    };
  });
  return plans
    .sort(
      (a, b) =>
        Number(b.primaryCount > 0) - Number(a.primaryCount > 0) ||
        Number(b.primaryTeacherId === student.teacherId) -
          Number(a.primaryTeacherId === student.teacherId) ||
        compareTeacherFit(data, student, teachers.find(t => t.id === a.primaryTeacherId)!, teachers.find(t => t.id === b.primaryTeacherId)!) ||
        b.primaryCount - a.primaryCount ||
        b.matchedWeeklySlots - a.matchedWeeklySlots ||
        b.coveredCount - a.coveredCount ||
        a.primaryTeacherId.localeCompare(b.primaryTeacherId),
    );
}
