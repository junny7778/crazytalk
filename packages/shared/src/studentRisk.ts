import { isDemoClockEnabled, operationsNow } from "./clock";
import { adminCancellationAbsenceTag, personAttendance } from "./lessonAttendance";
import { addDays, DEMO_TODAY, type DemoState, type Lesson, type ServiceTask } from "./model";
import { getStateIndexes, type StateIndexes } from "./stateIndexes";

export const STUDENT_RISK_WINDOW_DAYS = 14;
export const STUDENT_FREQUENT_CANCEL_THRESHOLD = 3;
export const STUDENT_FREQUENT_ABSENCE_THRESHOLD = 2;

export type StudentRiskMetric = "cancel" | "absence";

export type StudentRiskSummary = {
  studentId: string;
  windowStart: string;
  windowEnd: string;
  cancelCount: number;
  absenceCount: number;
  frequentCancel: boolean;
  frequentAbsence: boolean;
  cancelLessonIds: string[];
  absenceLessonIds: string[];
};

const INACTIVE_STUDENT_STATUSES = new Set(["停课", "结课", "退费"]);
const EXCLUDED_CANCEL_KINDS = new Set([
  "换老师",
  "换时间",
  "停课",
  "退费",
  "老师离职",
]);

function beijingDateFromIso(value?: string): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Counts confirmed student absences and unwaived `< 3h` student cancellations.
 * Lateness (`迟到`) and early leave (`早退`) are explicitly excluded.
 */
export function isStudentAbsenceForRisk(lesson: Lesson): boolean {
  if (lesson.status === "已取消") {
    return adminCancellationAbsenceTag(lesson) === "学员缺席";
  }
  if (lesson.status === "未开始") {
    return false;
  }
  const teacherAbsent =
    lesson.attendance === "老师缺席" ||
    personAttendance(lesson, "老师").includes("缺席");
  if (teacherAbsent) {
    return false;
  }
  return (
    lesson.attendance === "学员缺席" ||
    personAttendance(lesson, "学员").includes("缺席")
  );
}

/**
 * Counts student-caused cancellations excluding `< 3h` unwaived cancellations
 * (which are counted solely under absence, never double-counted here) and
 * excluding teacher/platform/schedule-change cancellations.
 */
export function isStudentCancelForRisk(lesson: Lesson): boolean {
  if (lesson.status !== "已取消") return false;
  if (adminCancellationAbsenceTag(lesson) === "学员缺席") return false;
  if (lesson.cancellation) {
    const { kind, responsibility } = lesson.cancellation;
    if (responsibility !== "学员") return false;
    if (/教材|网络/.test(kind)) return false;
    if (EXCLUDED_CANCEL_KINDS.has(kind)) return false;
    return true;
  }
  return lesson.note.startsWith("学员原因：");
}

function effectiveCancelWindowDate(lesson: Lesson, today: string): string {
  const cancelDate = beijingDateFromIso(lesson.cancellation?.at);
  return cancelDate && cancelDate <= today ? cancelDate : lesson.date;
}

function effectiveAbsenceWindowDate(lesson: Lesson, today: string): string {
  if (lesson.status === "已取消" && lesson.date > today) {
    const cancelDate = beijingDateFromIso(lesson.cancellation?.at);
    if (cancelDate && cancelDate <= today) return cancelDate;
  }
  return lesson.date;
}

function sortLessonsChronologically(lessons: Lesson[]): Lesson[] {
  return [...lessons].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.time.localeCompare(b.time) ||
      a.id.localeCompare(b.id),
  );
}

export function getStudentRiskSummary(
  state: DemoState,
  studentId: string,
  today = DEMO_TODAY,
  indexes: StateIndexes = getStateIndexes(state),
): StudentRiskSummary {
  const windowEnd = today;
  const windowStart = addDays(windowEnd, -(STUDENT_RISK_WINDOW_DAYS - 1));
  const student = indexes.studentsById.get(studentId);
  if (!student || INACTIVE_STUDENT_STATUSES.has(student.status)) {
    return {
      studentId,
      windowStart,
      windowEnd,
      cancelCount: 0,
      absenceCount: 0,
      frequentCancel: false,
      frequentAbsence: false,
      cancelLessonIds: [],
      absenceLessonIds: [],
    };
  }

  const lessons = indexes.lessonsByStudentId.get(studentId) ?? [];
  const cancelLessons: Lesson[] = [];
  const absenceLessons: Lesson[] = [];

  for (const lesson of lessons) {
    if (isStudentAbsenceForRisk(lesson)) {
      const date = effectiveAbsenceWindowDate(lesson, windowEnd);
      if (date >= windowStart && date <= windowEnd) {
        absenceLessons.push(lesson);
      }
      continue;
    }
    if (isStudentCancelForRisk(lesson)) {
      const date = effectiveCancelWindowDate(lesson, windowEnd);
      if (date >= windowStart && date <= windowEnd) {
        cancelLessons.push(lesson);
      }
    }
  }

  const cancelLessonIds = sortLessonsChronologically(cancelLessons).map((l) => l.id);
  const absenceLessonIds = sortLessonsChronologically(absenceLessons).map((l) => l.id);

  return {
    studentId,
    windowStart,
    windowEnd,
    cancelCount: cancelLessonIds.length,
    absenceCount: absenceLessonIds.length,
    frequentCancel: cancelLessonIds.length > STUDENT_FREQUENT_CANCEL_THRESHOLD,
    frequentAbsence: absenceLessonIds.length > STUDENT_FREQUENT_ABSENCE_THRESHOLD,
    cancelLessonIds,
    absenceLessonIds,
  };
}

function arraysEqual(a: string[] | undefined, b: string[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function buildRiskTaskText(
  studentName: string,
  metric: StudentRiskMetric,
  count: number,
): { title: string; note: string } {
  if (metric === "cancel") {
    return {
      title: `学员请假频繁预警：${studentName}`,
      note: `近 14 天学员原因取消 ${count} 次，请及时回访跟进。`,
    };
  }
  return {
    title: `学员缺席频繁高危：${studentName}`,
    note: `近 14 天学员缺席 ${count} 次，请及时回访跟进。`,
  };
}

export function syncStudentRiskTasks(
  input: DemoState,
  nowMs = operationsNow(),
  todayOverride?: string,
): DemoState {
  const today =
    todayOverride ??
    (isDemoClockEnabled()
      ? DEMO_TODAY
      : new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10));
  const indexes = getStateIndexes(input);
  const recordedAt = new Date(nowMs).toISOString();

  let tasks = input.tasks ?? [];
  let changed = false;
  const ensureTasksCopy = () => {
    if (!changed) {
      tasks = tasks.map((item) => ({
        ...item,
        ...(item.lessonIds ? { lessonIds: [...item.lessonIds] } : {}),
      }));
      changed = true;
    }
  };

  for (const student of input.students) {
    const risk = getStudentRiskSummary(input, student.id, today, indexes);

    const specs: Array<{
      metric: StudentRiskMetric;
      active: boolean;
      lessonIds: string[];
      count: number;
    }> = [
      {
        metric: "cancel",
        active: risk.frequentCancel,
        lessonIds: risk.cancelLessonIds,
        count: risk.cancelCount,
      },
      {
        metric: "absence",
        active: risk.frequentAbsence,
        lessonIds: risk.absenceLessonIds,
        count: risk.absenceCount,
      },
    ];

    for (const spec of specs) {
      const prefix = `student-risk:${spec.metric}:${student.id}`;
      const pendingIndex = tasks.findIndex(
        (task) =>
          task.sourceType === "risk" &&
          task.studentId === student.id &&
          task.sourceId?.startsWith(prefix) &&
          task.status === "待处理",
      );

      if (!spec.active) {
        if (pendingIndex >= 0) {
          ensureTasksCopy();
          const pendingTask = tasks[pendingIndex]!;
          pendingTask.status = "已完成";
          pendingTask.completedAt = recordedAt;
          pendingTask.completedBy = "系统";
          pendingTask.result = "近 14 天记录已回落至阈值内，自动收口";
        }
        continue;
      }

      const text = buildRiskTaskText(student.name, spec.metric, spec.count);

      if (pendingIndex >= 0) {
        const pendingTask = tasks[pendingIndex]!;
        if (
          !arraysEqual(pendingTask.lessonIds, spec.lessonIds) ||
          pendingTask.note !== text.note ||
          pendingTask.title !== text.title
        ) {
          ensureTasksCopy();
          const copied = tasks[pendingIndex]!;
          copied.lessonIds = [...spec.lessonIds];
          copied.title = text.title;
          copied.note = text.note;
        }
        continue;
      }

      const latestDone = tasks
        .filter(
          (task) =>
            task.sourceType === "risk" &&
            task.studentId === student.id &&
            task.sourceId?.startsWith(prefix) &&
            task.status === "已完成",
        )
        .sort((a, b) =>
          (b.completedAt || b.createdAt || "").localeCompare(
            a.completedAt || a.createdAt || "",
          ),
        )[0];

      if (latestDone) {
        const doneSet = new Set(latestDone.lessonIds ?? []);
        const hasNewTriggerLesson = spec.lessonIds.some((id) => !doneSet.has(id));
        if (!hasNewTriggerLesson) {
          continue;
        }
      }

      ensureTasksCopy();
      const latestLessonId = spec.lessonIds[spec.lessonIds.length - 1] ?? today;
      let sourceId = `${prefix}:${latestLessonId}`;
      if (
        tasks.some(
          (task) => task.sourceType === "risk" && task.sourceId === sourceId,
        )
      ) {
        const doneSet = new Set(latestDone?.lessonIds ?? []);
        const firstNewId = spec.lessonIds.find((id) => !doneSet.has(id));
        sourceId = `${prefix}:${firstNewId ?? nowMs}`;
      }

      const newTask: ServiceTask = {
        id: crypto.randomUUID(),
        studentId: student.id,
        title: text.title,
        owner: student.owner?.trim() || "待分配",
        ownerAccountId: student.ownerAccountId,
        dueDate: "",
        note: text.note,
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: recordedAt,
        createdBy: "系统预警",
        sourceType: "risk",
        sourceId,
        lessonIds: [...spec.lessonIds],
      };
      tasks.unshift(newTask);
    }
  }

  if (!changed) return input;
  return {
    ...input,
    tasks,
  };
}
