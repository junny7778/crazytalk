import {
  operationsNow,
  resolveLessonOutcome,
  type Lesson,
  type LessonPrimaryStatus,
  type ServiceTask,
} from "@crazytalk/shared";

const LEGACY_STATUS_LABELS: Record<Lesson["status"], string> = {
  未开始: "待上课",
  待确认: "待确认",
  已完成: "已完课",
  缺席: "课中异常",
  已取消: "课前取消",
};

export function calendarLessonStatus(
  input: Lesson | Lesson["status"],
  now = operationsNow(),
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
) {
  if (typeof input === "string") {
    return LEGACY_STATUS_LABELS[input] ?? input;
  }
  return resolveLessonOutcome(input, now, tasks).uiLabel;
}

export function calendarLessonPrimary(
  lesson: Lesson,
  now = operationsNow(),
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
): LessonPrimaryStatus {
  return resolveLessonOutcome(lesson, now, tasks).primary;
}

export function CalendarStatusLegend({
  lessons,
  availability = false,
  tasks,
}: {
  lessons: Lesson[];
  availability?: boolean;
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[];
}) {
  const now = operationsNow();
  const primaries = [
    ...new Set(lessons.map((lesson) => calendarLessonPrimary(lesson, now, tasks))),
  ];
  return (
    <div className="calendar-status-legend" aria-label="课程状态图例">
      {availability && (
        <>
          <span data-availability="available">可排课</span>
          <span data-availability="unavailable">不可安排</span>
        </>
      )}
      {primaries.map((primary) => (
        <span key={primary} data-status={primary}>
          {primary}
        </span>
      ))}
      {availability && <small>空档按每节 25 分钟展示，实际排课按所选时长校验。</small>}
    </div>
  );
}
