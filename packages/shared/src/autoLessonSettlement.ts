import type { DemoState, Lesson, Report } from "./model";
import {
  attendanceLabels,
  hasFinalPayrollAttendance,
  hasPostClassPhoto,
  requiresPostClassPhoto,
} from "./lessonAttendance";
import {
  LESSON_OUTCOME_META,
  deriveAttendanceOutcomeCode,
  isCompletedOutcomeCode,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import { transition } from "./domain";

function settlementUnits(lesson: Lesson) {
  return (
    lesson.confirmedUnits ??
    (lesson.classInAttendanceReceived ? lesson.plannedUnits : undefined)
  );
}

type AutoSettleOutcome = {
  code: LessonOutcomeCode;
  decision: "扣课" | "不扣";
  minutes?: number;
};

function autoSettleOutcome(lesson: Lesson): AutoSettleOutcome | null {
  const attendance = attendanceLabels(lesson);
  if (
    lesson.attendance === "正常" &&
    (!lesson.requiresScreenshot || lesson.classInAttendanceReceived === true) &&
    attendance.length === 1 &&
    attendance[0] === "正常"
  ) {
    return { code: "completed", decision: "扣课" };
  }
  if (!hasFinalPayrollAttendance(lesson)) return null;
  const code = deriveAttendanceOutcomeCode(lesson);
  if (isCompletedOutcomeCode(code)) {
    if (code === "completed_teacher_late") {
      const minutes =
        lesson.classInTeacherLateSeconds !== undefined
          ? Math.ceil(lesson.classInTeacherLateSeconds / 60)
          : (lesson.classInTeacherLateMinutes ?? lesson.classInTeacherExceptionMinutes);
      return { code, decision: "扣课", minutes };
    }
    if (code === "completed_teacher_early") {
      const minutes =
        lesson.classInTeacherEarlySeconds !== undefined
          ? Math.ceil(lesson.classInTeacherEarlySeconds / 60)
          : (lesson.classInTeacherEarlyMinutes ?? lesson.classInTeacherExceptionMinutes);
      return { code, decision: "扣课", minutes };
    }
    return { code, decision: "扣课" };
  }
  if (code === "in_teacher_early") {
    const minutes =
      lesson.classInTeacherEarlySeconds !== undefined
        ? Math.ceil(lesson.classInTeacherEarlySeconds / 60)
        : (lesson.classInTeacherEarlyMinutes ?? lesson.classInTeacherExceptionMinutes);
    if (minutes === undefined || minutes < 5) return null;
    return { code, decision: "不扣", minutes };
  }
  if (code === "in_student_absent" || code === "in_both_absent") {
    return { code, decision: "扣课" };
  }
  if (code === "in_teacher_absent") {
    return { code, decision: "不扣" };
  }
  return null;
}

export function canAutoSettleLesson(
  lesson: Lesson,
  now: number,
  reports?: Report[],
): boolean {
  const end =
    Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) +
    lesson.duration * 60_000;
  const photoReady =
    !requiresPostClassPhoto(lesson) || hasPostClassPhoto(reports, lesson.id);
  const autoOutcome = autoSettleOutcome(lesson);
  if (!autoOutcome) return false;
  const studentAbsenceExpected =
    autoOutcome.code === "in_student_absent" ||
    autoOutcome.code === "in_both_absent";
  const teacherAbsenceExpected =
    autoOutcome.code === "in_teacher_absent" ||
    autoOutcome.code === "in_both_absent";
  return (
    lesson.status === "待确认" &&
    !lesson.classInAttendanceIssue &&
    lesson.attendance !== "无数据" &&
    lesson.attendance !== "账号待关联" &&
    photoReady &&
    !lesson.autoSettlementPaused &&
    (studentAbsenceExpected || !(lesson.attendanceMessages?.学员 && !lesson.studentIn)) &&
    (teacherAbsenceExpected || !(lesson.attendanceMessages?.老师 && !lesson.teacherIn)) &&
    !lesson.deducted &&
    end <= now &&
    (autoOutcome.decision === "不扣" || (settlementUnits(lesson) ?? 0) > 0)
  );
}

export function autoSettleLessons(
  input: DemoState,
  now = Date.now(),
): DemoState {
  const balances = new Map(input.orders?.map((order) => [order.id, order.balance]));
  const individualBalances = new Map(input.students.map((s) => [s.id, s.balance]));
  const batches: {
    decision: "扣课" | "不扣";
    units?: number;
    outcomeCode: LessonOutcomeCode;
    minutes?: number;
    ids: string[];
  }[] = [];

  for (const lesson of input.lessons) {
    if (!canAutoSettleLesson(lesson, now, input.reports)) continue;
    const autoOutcome = autoSettleOutcome(lesson);
    if (!autoOutcome) continue;
    let units: number | undefined;
    if (autoOutcome.decision === "扣课") {
      const memberOrders =
        input.orders?.filter((order) => order.studentIds.includes(lesson.studentId)) ?? [];
      const order = lesson.orderId
        ? input.orders?.find((item) => item.id === lesson.orderId)
        : memberOrders.length === 1
          ? memberOrders[0]
          : undefined;
      units = settlementUnits(lesson)!;
      if (order) {
        const available = balances.get(order.id) ?? 0;
        if (available < units) continue;
        balances.set(order.id, available - units);
      } else {
        const available = individualBalances.get(lesson.studentId) ?? 0;
        if (lesson.orderId || memberOrders.length || available < units) continue;
        individualBalances.set(lesson.studentId, available - units);
      }
    }
    const batch = batches.at(-1);
    if (
      batch &&
      batch.decision === autoOutcome.decision &&
      batch.units === units &&
      batch.outcomeCode === autoOutcome.code &&
      batch.minutes === autoOutcome.minutes
    ) {
      batch.ids.push(lesson.id);
    } else {
      batches.push({
        decision: autoOutcome.decision,
        units,
        outcomeCode: autoOutcome.code,
        minutes: autoOutcome.minutes,
        ids: [lesson.id],
      });
    }
  }

  let state = input;
  for (const { decision, units, outcomeCode, minutes, ids } of batches) {
    const label = LESSON_OUTCOME_META[outcomeCode].uiLabel;
    state = transition(state, {
      type: "lesson.resolve",
      ids,
      ...(decision === "扣课" ? { units } : {}),
      decision,
      outcomeCode,
      ...(minutes !== undefined ? { minutes } : {}),
      reason:
        outcomeCode === "completed"
          ? "课程已结束且双方考勤正常，按预设课时自动扣课"
          : decision === "不扣"
            ? `课程已结束且收到 ClassIn 最终考勤，按「${label}」自动判定（不扣课）`
            : `课程已结束且收到 ClassIn 最终考勤，按「${label}」自动完结扣课`,
      operator: decision === "不扣" ? "系统自动判定" : "系统自动扣课",
    }).data;
  }
  return state;
}
