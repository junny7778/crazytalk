import { database, lockBusiness, readState, readStateReadOnly, runBusinessTransaction, writeState } from "./store";
import type { DemoState } from "../../../packages/shared/src/model";
import { configureBusinessClock } from "../../../packages/shared/src/model";
import { transition } from "../../../packages/shared/src/domain";
import { autoSettleLessons } from "../../../packages/shared/src/autoLessonSettlement";
import { scanMissingCheckInAlerts } from "../../../packages/shared/src/checkIn";
import { hasPostClassPhoto, requiresPostClassPhoto } from "../../../packages/shared/src/lessonAttendance";
import { rulesForPeriod } from "../../../packages/shared/src/halfMonthPayroll";
import { endTime } from "../../../packages/shared/src/seed";
import { processDueTeacherOffboardings } from "../../../packages/shared/src/teacherOffboard";
import { syncStudentRiskTasks } from "../../../packages/shared/src/studentRisk";
import { syncRenewalPool } from "../../../packages/shared/src/renewals";
import { getStudentScheduleProgress } from "../../../packages/shared/src/scheduling";
import { queueClassInChanges } from "./integrations/outbox";

export const IN_CLASS_NO_SHOW_DELAY_MS = 60_000;

export interface InClassMapping {
  lessonId: string;
  classId: string | null;
  teacherUid: string | null;
  studentUid: string | null;
}

export function findInClassAlertCandidateIds(
  state: DemoState,
  now: number,
): string[] {
  const ids: string[] = [];
  for (const lesson of state.lessons) {
    if (
      lesson.status === "已取消" ||
      lesson.status === "已完成" ||
      lesson.status === "缺席" ||
      lesson.sync !== "已同步" ||
      lesson.attendance === "账号待关联" ||
      lesson.classInAttendanceReceived
    ) {
      continue;
    }
    const start = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
    const end = start + lesson.duration * 60_000;
    if (
      !Number.isFinite(start) ||
      now < start + IN_CLASS_NO_SHOW_DELAY_MS ||
      now >= end
    ) {
      continue;
    }
    const missingTeacher =
      !lesson.teacherIn && !lesson.attendanceMessages?.老师;
    const missingStudent =
      !lesson.studentIn && !lesson.attendanceMessages?.学员;
    if (missingTeacher || missingStudent) {
      ids.push(lesson.id);
    }
  }
  return ids;
}

export function computeSettlementTransition(
  before: DemoState,
  now: number,
  mappingsByLessonId?: Map<string, InClassMapping>,
): DemoState {
  let updated = before;
  for (const lesson of before.lessons) {
    if (
      lesson.status === "已取消" ||
      lesson.status === "已完成" ||
      lesson.status === "缺席" ||
      lesson.attendance === "账号待关联"
    ) {
      continue;
    }
    const start = Date.parse(lesson.date + "T" + lesson.time + ":00+08:00");
    const end = start + lesson.duration * 60_000;
    if (
      !Number.isFinite(start) ||
      now < start + IN_CLASS_NO_SHOW_DELAY_MS ||
      now >= end
    ) {
      continue;
    }

    const mapping = mappingsByLessonId?.get(lesson.id);
    const syncedWithClassIn =
      lesson.sync === "已同步" &&
      !lesson.classInAttendanceReceived &&
      Boolean(mapping?.classId);

    for (const person of ["学员", "老师"] as const) {
      if (lesson.attendanceMessages?.[person] || lesson.attendanceFinal?.[person]) {
        continue;
      }
      const enteredAt = person === "老师" ? lesson.teacherIn : lesson.studentIn;
      if (enteredAt) continue;

      const tags =
        person === "老师" ? lesson.teacherAttendance : lesson.studentAttendance;
      const explicitAbsent =
        lesson.attendance !== "无数据" &&
        (tags ? tags.includes("缺席") : lesson.attendance === person + "缺席");
      const mappedUid =
        person === "老师" ? mapping?.teacherUid : mapping?.studentUid;
      const realTimeNoShow = syncedWithClassIn && Boolean(mappedUid);

      if (!explicitAbsent && !realTimeNoShow) continue;

      updated = transition(updated, {
        type: "lesson.attendance",
        id: lesson.id,
        person,
        result: "未到堂",
        at: new Date(now).toISOString(),
        operator: "系统考勤",
      }).data;
    }
  }
  let after = scanMissingCheckInAlerts(
    processDueTeacherOffboardings(
      autoSettleLessons(updated, now),
      now,
      getStudentScheduleProgress,
    ),
    now,
  );
  const cancelMinutes = rulesForPeriod(after).studentCancelMinutes;
  for (const lesson of after.lessons) {
    if (!requiresPostClassPhoto(lesson, cancelMinutes)) continue;
    if (hasPostClassPhoto(after.reports, lesson.id)) continue;
    const endMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) + lesson.duration * 60_000;
    if (now < endMs + 2 * 60 * 60_000) continue;
    const relatedId = `missing-photo:${lesson.id}`;
    if (after.teacherMessages?.some((m) => m.relatedId === relatedId)) continue;
    const studentName = after.students.find((s) => s.id === lesson.studentId)?.name || "";
    const clockRange = `${lesson.time}-${endTime(lesson.time, lesson.duration)}`;
    after = {
      ...after,
      teacherMessages: [
        {
          id: `msg:${relatedId}`,
          teacherId: lesson.teacherId,
          category: "academic",
          topic: "attendance",
          title: "课后传图提醒",
          titleEn: "Post-Class Photo Reminder",
          body: `${lesson.date} ${clockRange} ${studentName} 尚未上传教材进度图片，请尽快补传。`,
          bodyEn: `Textbook progress photo is still missing for ${studentName ? `${studentName}'s lesson` : "the lesson"} on ${lesson.date} ${clockRange}. Please upload it as soon as possible.`,
          createdAt: new Date(now).toISOString(),
          targetPath: `/lessons/${lesson.id}/close`,
          relatedId,
          createdBy: "系统提醒",
        },
        ...(after.teacherMessages ?? []),
      ],
    };
  }
  return syncRenewalPool(syncStudentRiskTasks(after, now), {
    nowMs: now,
    triggerSource: "lesson_deduct",
  });
}

async function loadInClassMappings(
  client: Pick<typeof database, "classInLesson">,
  lessonIds: string[],
): Promise<Map<string, InClassMapping> | undefined> {
  if (!lessonIds.length) return undefined;
  const rows = await client.classInLesson.findMany({
    where: { lessonId: { in: lessonIds } },
    select: {
      lessonId: true,
      classId: true,
      teacherUid: true,
      studentUid: true,
    },
  });
  return new Map(rows.map((row) => [row.lessonId, row]));
}

export async function settleCompletedLessons() {
  const preNow = Date.now();
  configureBusinessClock(preNow);
  const preview = await readStateReadOnly();
  const previewMappings = await loadInClassMappings(
    database,
    findInClassAlertCandidateIds(preview, preNow),
  );
  if (computeSettlementTransition(preview, preNow, previewMappings) === preview) {
    return;
  }

  return runBusinessTransaction(
    async (tx) => {
      await lockBusiness(tx);
      configureBusinessClock();
      const before = await readState(tx);
      const now = Date.now();
      const txMappings = await loadInClassMappings(
        tx,
        findInClassAlertCandidateIds(before, now),
      );
      const after = computeSettlementTransition(before, now, txMappings);
      if (after === before) return;
      const offboardedNow = after.teachers.filter((afterTeacher) => {
        const beforeTeacher = before.teachers.find(
          (item) => item.id === afterTeacher.id,
        );
        return (
          beforeTeacher?.status !== "已离职" && afterTeacher.status === "已离职"
        );
      });
      if (offboardedNow.length) {
        await queueClassInChanges(tx, before, after);
        for (const teacher of offboardedNow) {
          const dbTeacherAccount = await tx.account.findFirst({
            where: { teacherId: teacher.id },
          });
          if (dbTeacherAccount) {
            await tx.account.update({
              where: { id: dbTeacherAccount.id },
              data: { enabled: false },
            });
            await tx.session.deleteMany({
              where: { accountId: dbTeacherAccount.id },
            });
          }
        }
      }
      await writeState(tx, after, before);
    },
    { timeout: 30000 },
  );
}
