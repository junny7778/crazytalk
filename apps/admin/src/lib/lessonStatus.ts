import {
  resolveLessonOutcome,
  type Lesson,
  type LessonPrimaryStatus,
  type ServiceTask,
} from "@crazytalk/shared";
import { isOverdueLesson } from "./lessonOrder";

export function lessonRecordStatus(lesson: Lesson, now: number) {
  return isOverdueLesson(lesson, now) ? "待确认" : lesson.status;
}

/** Resolve full 2-level status (primary + secondary + UI display label + badge tone). */
export function lessonOutcomeView(
  lesson: Lesson,
  now: number,
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
) {
  return resolveLessonOutcome(lesson, now, tasks);
}

/** Normalize legacy status filter params (e.g., 未开始/已结束/已完成/已取消) to the 2-level primary status. */
export function normalizePrimaryStatusFilter(
  raw: string,
): LessonPrimaryStatus | "" {
  const value = raw.trim();
  if (!value) return "";
  switch (value) {
    case "待上课":
    case "未开始":
      return "待上课";
    case "待确认":
      return "待确认";
    case "完课":
    case "已完成":
    case "已结束":
    case "已完课":
      return "完课";
    case "课前取消":
    case "已取消":
      return "课前取消";
    case "课中异常":
    case "缺席":
      return "课中异常";
    case "课后异常":
      return "课后异常";
    default:
      return "";
  }
}

// Persisted legacy values remain readable; maps legacy raw status strings to display labels.
export function lessonStatusLabel(status: string): string {
  if (status === "未开始") return "待上课";
  if (status === "已完成") return "已完课";
  if (status === "缺席") return "课中异常";
  return status;
}
