import { operationsNow } from "./clock";
import {
  isClassInCreateFailed,
  type DemoState,
  type Lesson,
  type TeacherCheckIn,
  type TeacherMessage,
} from "./model";

export type CheckInPhase =
  | "no_lesson"
  | "not_open"
  | "open"
  | "overdue_open"
  | "checked_in"
  | "missed";

export type CheckInWindowStatus = {
  phase: CheckInPhase;
  date: string;
  firstLesson?: Lesson;
  firstLessonEnd?: string;
  record?: TeacherCheckIn;
  openAtMs?: number;
  alertAtMs?: number;
  closeAtMs?: number;
  remainingMinutes?: number;
};

const HOUR_MS = 60 * 60_000;
const HALF_HOUR_MS = 30 * 60_000;

export function beijingDateString(nowMs = operationsNow()): string {
  return new Date(nowMs + 8 * HOUR_MS).toISOString().slice(0, 10);
}

export function lessonStartMs(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`);
}

export function formatEndClock(time: string, duration: number): string {
  const [hour, minute] = time.split(":").map(Number);
  const total = hour * 60 + minute + duration;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function findFirstActiveLesson(
  lessons: Lesson[],
  teacherId: string,
  date: string,
): Lesson | undefined {
  return lessons
    .filter(
      (lesson) =>
        lesson.teacherId === teacherId &&
        lesson.date === date &&
        lesson.status !== "已取消" &&
        !isClassInCreateFailed(lesson),
    )
    .sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id))[0];
}

export function checkInWindowStatus(
  state: DemoState,
  teacherId: string,
  nowMs = operationsNow(),
  targetDate = beijingDateString(nowMs),
): CheckInWindowStatus {
  const records = (state.teacherCheckIns ?? []).filter(
    (item) => item.teacherId === teacherId && item.date === targetDate,
  );
  const completedRecord = records.find(
    (item) => item.status === "on_time" || item.status === "late",
  );
  const firstLesson = findFirstActiveLesson(state.lessons, teacherId, targetDate);

  if (completedRecord) {
    return {
      phase: "checked_in",
      date: targetDate,
      firstLesson:
        firstLesson ??
        state.lessons.find((item) => item.id === completedRecord.firstLessonId),
      firstLessonEnd: firstLesson
        ? formatEndClock(firstLesson.time, firstLesson.duration)
        : completedRecord.firstLessonEnd,
      record: completedRecord,
    };
  }

  const latestRecord = records[records.length - 1];
  if (!firstLesson) {
    return {
      phase: "no_lesson",
      date: targetDate,
      record: latestRecord,
    };
  }

  const startMs = lessonStartMs(firstLesson.date, firstLesson.time);
  const openAtMs = startMs - HOUR_MS;
  const alertAtMs = startMs - HALF_HOUR_MS;
  const closeAtMs = startMs + firstLesson.duration * 60_000;
  const firstLessonEnd = formatEndClock(firstLesson.time, firstLesson.duration);

  if (nowMs < openAtMs) {
    return {
      phase: "not_open",
      date: targetDate,
      firstLesson,
      firstLessonEnd,
      record: latestRecord,
      openAtMs,
      alertAtMs,
      closeAtMs,
      remainingMinutes: Math.max(1, Math.ceil((openAtMs - nowMs) / 60_000)),
    };
  }

  if (nowMs < alertAtMs) {
    return {
      phase: "open",
      date: targetDate,
      firstLesson,
      firstLessonEnd,
      record: latestRecord,
      openAtMs,
      alertAtMs,
      closeAtMs,
      remainingMinutes: Math.max(0, Math.ceil((alertAtMs - nowMs) / 60_000)),
    };
  }

  if (nowMs <= closeAtMs) {
    return {
      phase: "overdue_open",
      date: targetDate,
      firstLesson,
      firstLessonEnd,
      record: latestRecord,
      openAtMs,
      alertAtMs,
      closeAtMs,
      remainingMinutes: Math.max(0, Math.ceil((closeAtMs - nowMs) / 60_000)),
    };
  }

  return {
    phase: "missed",
    date: targetDate,
    firstLesson,
    firstLessonEnd,
    record: latestRecord,
    openAtMs,
    alertAtMs,
    closeAtMs,
  };
}

export function resolveCheckInRecipients(
  state: DemoState,
  teacherId: string,
  firstLesson: Lesson,
): string[] {
  const recipients = new Set<string>();
  const student = state.students.find((item) => item.id === firstLesson.studentId);
  if (student?.ownerAccountId) {
    recipients.add(student.ownerAccountId);
  } else if (student?.owner) {
    const ownerAccount = state.accounts.find(
      (account) => account.enabled && account.name === student.owner,
    );
    if (ownerAccount) recipients.add(ownerAccount.id);
  }

  const teacher = state.teachers.find((item) => item.id === teacherId);
  if (teacher?.tmAccountId) {
    recipients.add(teacher.tmAccountId);
  }
  return [...recipients];
}

export function scanMissingCheckInAlerts(
  input: DemoState,
  nowMs = operationsNow(),
): DemoState {
  const today = beijingDateString(nowMs);
  let checkIns = input.teacherCheckIns ?? [];
  let messages = input.teacherMessages ?? [];
  let changedCheckIns = false;
  let changedMessages = false;
  const ensureCheckInsCopy = () => {
    if (!changedCheckIns) {
      checkIns = checkIns.map((item) => ({
        ...item,
        alertRecipientIds: [...item.alertRecipientIds],
      }));
      changedCheckIns = true;
    }
  };
  const ensureMessagesCopy = () => {
    if (!changedMessages) {
      messages = [...messages];
      changedMessages = true;
    }
  };

  for (const teacher of input.teachers) {
    if (teacher.status === "已离职") continue;
    const status = checkInWindowStatus(input, teacher.id, nowMs, today);
    const existingMissed = checkIns.find(
      (item) =>
        item.teacherId === teacher.id &&
        item.date === today &&
        item.status === "missed",
    );

    if (status.phase === "checked_in") {
      if (existingMissed && !existingMissed.resolvedAt) {
        ensureCheckInsCopy();
        const target = checkIns.find((item) => item.id === existingMissed.id);
        if (target) target.resolvedAt = new Date(nowMs).toISOString();
      }
      continue;
    }

    if (
      status.phase === "no_lesson" ||
      status.phase === "not_open" ||
      status.phase === "open"
    ) {
      if (existingMissed && !existingMissed.resolvedAt) {
        ensureCheckInsCopy();
        const target = checkIns.find((item) => item.id === existingMissed.id);
        if (target) target.resolvedAt = new Date(nowMs).toISOString();
      }
      continue;
    }

    if (
      (status.phase === "overdue_open" || status.phase === "missed") &&
      status.firstLesson
    ) {
      const firstLesson = status.firstLesson;
      const firstLessonEnd =
        status.firstLessonEnd ?? formatEndClock(firstLesson.time, firstLesson.duration);
      const recipientIds = resolveCheckInRecipients(input, teacher.id, firstLesson);

      if (!existingMissed) {
        ensureCheckInsCopy();
        checkIns.push({
          id: `chk:${teacher.id}:${today}`,
          teacherId: teacher.id,
          date: today,
          firstLessonId: firstLesson.id,
          firstLessonStart: firstLesson.time,
          firstLessonEnd,
          status: "missed",
          alertSentAt: new Date(nowMs).toISOString(),
          alertRecipientIds: recipientIds,
        });
      } else if (
        existingMissed.firstLessonId !== firstLesson.id ||
        (existingMissed.resolvedAt && !existingMissed.resolvedBy)
      ) {
        ensureCheckInsCopy();
        const target = checkIns.find((item) => item.id === existingMissed.id);
        if (target) {
          const isNewFirstLesson = target.firstLessonId !== firstLesson.id;
          target.firstLessonId = firstLesson.id;
          target.firstLessonStart = firstLesson.time;
          target.firstLessonEnd = firstLessonEnd;
          target.alertSentAt ??= new Date(nowMs).toISOString();
          target.alertRecipientIds = recipientIds;
          delete target.resolvedAt;
          if (isNewFirstLesson) {
            delete target.resolvedBy;
            delete target.resolvedByAccountId;
            delete target.resolvedByRoleId;
            delete target.resolutionNote;
          }
        }
      }

      const relatedId = `checkin-alert:${teacher.id}:${today}:${firstLesson.id}`;
      const dailyPrefix = `checkin-alert:${teacher.id}:${today}:`;
      const startMs = lessonStartMs(firstLesson.date, firstLesson.time);
      const reminderBody =
        status.phase === "missed"
          ? `今日首节课 ${firstLesson.time}-${firstLessonEnd} 已结束，尚未检测到上班打卡，请联系教务或 TM 说明情况。`
          : nowMs >= startMs
            ? `今日首节课 ${firstLesson.time}-${firstLessonEnd} 已开课，尚未检测到上班打卡，请尽快完成打卡。`
            : `今日首节课 ${firstLesson.time}-${firstLessonEnd} 即将开始，尚未检测到上班打卡，请尽快完成打卡。`;
      const reminderBodyEn =
        status.phase === "missed"
          ? `Today's first lesson (${firstLesson.time}-${firstLessonEnd}) has ended without a clock-in record. Please contact Ops or TM.`
          : nowMs >= startMs
            ? `Today's first lesson (${firstLesson.time}-${firstLessonEnd}) has started without a clock-in record. Please clock in as soon as possible.`
            : `Today's first lesson (${firstLesson.time}-${firstLessonEnd}) is starting soon and no clock-in has been detected. Please clock in as soon as possible.`;
      const existingIdx = messages.findIndex(
        (item) =>
          item.relatedId === relatedId ||
          item.relatedId?.startsWith(dailyPrefix),
      );
      if (existingIdx < 0) {
        ensureMessagesCopy();
        const msg: TeacherMessage = {
          id: `msg:${relatedId}`,
          teacherId: teacher.id,
          category: "system",
          topic: "attendance",
          title: "上班打卡提醒",
          titleEn: "Clock-in Reminder",
          body: reminderBody,
          bodyEn: reminderBodyEn,
          createdAt: new Date(nowMs).toISOString(),
          targetPath: "/",
          relatedId,
          createdBy: "系统提醒",
        };
        messages.unshift(msg);
      } else if (messages[existingIdx]!.relatedId !== relatedId) {
        ensureMessagesCopy();
        const prev = messages[existingIdx]!;
        const { readAt: _ignoredReadAt, ...rest } = prev;
        messages[existingIdx] = {
          ...rest,
          topic: "attendance",
          title: "上班打卡提醒",
          titleEn: "Clock-in Reminder",
          body: reminderBody,
          bodyEn: reminderBodyEn,
          createdAt: new Date(nowMs).toISOString(),
          relatedId,
        };
      }
    }
  }

  if (!changedCheckIns && !changedMessages) return input;
  return {
    ...input,
    teacherCheckIns: checkIns,
    teacherMessages: messages,
  };
}
