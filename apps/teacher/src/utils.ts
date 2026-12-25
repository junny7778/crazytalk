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
