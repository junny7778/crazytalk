import { z } from "zod";
import { operationsNow, type Lesson } from "@crazytalk/shared";
const draftSchema = z.object({
  material: z.string().default(""),
  unit: z.string(),
  page: z.string(),
  rating: z.number(),
  comment: z.string(),
  level: z.string(),
});
export const readString = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};
export const writeString = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Browsing without storage still allows the current session. */
  }
};
export function readDraft(id: string) {
  try {
    const raw = localStorage.getItem(`ct-teacher-draft-${id}`);
    return raw ? draftSchema.safeParse(JSON.parse(raw)).data : undefined;
  } catch {
    return undefined;
  }
}
export function currency(amount: number) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

export type LessonTimePhase = "not_started" | "in_progress" | "ended";

export function lessonTimePhase(
  lesson: Pick<Lesson, "date" | "time" | "duration">,
  nowMs = operationsNow(),
): LessonTimePhase {
  const startMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
  const endMs = startMs + lesson.duration * 60_000;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return "not_started";
  }
  if (nowMs < startMs) return "not_started";
  if (nowMs < endMs) return "in_progress";
  return "ended";
}

export function unstartedLessonStatusMeta(
  lesson: Pick<Lesson, "date" | "time" | "duration">,
  nowMs = operationsNow(),
): { key: "upcoming" | "inProgressBadge" | "lessonEndedBadge"; cls: string } {
  const phase = lessonTimePhase(lesson, nowMs);
  if (phase === "in_progress") return { key: "inProgressBadge", cls: "warn" };
  if (phase === "ended") return { key: "lessonEndedBadge", cls: "" };
  return { key: "upcoming", cls: "info" };
}

const FEEDBACK_RATING_EN: Record<string, string> = {
  好评: "Positive",
  中评: "Neutral",
  差评: "Negative",
};

const FEEDBACK_VERDICT_EN: Record<string, string> = {
  老师有责: "Teacher responsible",
  老师无责: "No teacher fault",
  双方有责: "Shared responsibility",
  核实确认: "Verified",
  无需处理: "No action needed",
  待核实: "Pending review",
};

const FEEDBACK_MEASURE_EN: Record<string, string> = {
  提醒: "Reminder",
  培训: "Training",
  警告信: "Warning letter",
  最后警告: "Final warning",
  鼓励: "Encouragement",
  表扬: "Recognition",
  扣款: "Deduction",
};

export function localizeFeedbackRating(
  rating: string,
  language: "zh" | "en",
): string {
  if (language === "zh") return rating;
  return FEEDBACK_RATING_EN[rating] ?? rating;
}

export function localizeFeedbackVerdict(
  verdict: string | undefined,
  language: "zh" | "en",
): string {
  if (!verdict) return "";
  if (language === "zh") return verdict;
  return FEEDBACK_VERDICT_EN[verdict] ?? verdict;
}

export function localizeFeedbackMeasures(
  measures: string[] | undefined,
  language: "zh" | "en",
): string {
  if (!measures?.length) return "";
  if (language === "zh") return measures.join("、");
  return measures.map((item) => FEEDBACK_MEASURE_EN[item] ?? item).join(", ");
}

export function formatCountUnit(
  count: number,
  language: "zh" | "en",
  zhUnit: string,
  enSingular: string,
  enPlural: string,
  formattedCount?: string,
): string {
  const display = formattedCount ?? String(count);
  if (language === "zh") return `${display}${zhUnit}`;
  return `${display} ${count === 1 ? enSingular : enPlural}`;
}
