import { lockBusiness, readState, readStateReadOnly, runBusinessTransaction, writeState } from "./store";
import type { DemoState } from "../../../packages/shared/src/model";
import { configureBusinessClock } from "../../../packages/shared/src/model";
import { transition } from "../../../packages/shared/src/domain";
import { autoSettleLessons } from "../../../packages/shared/src/autoLessonSettlement";
import { scanMissingCheckInAlerts } from "../../../packages/shared/src/checkIn";
import { hasPostClassPhoto, requiresPostClassPhoto } from "../../../packages/shared/src/lessonAttendance";
import { rulesForPeriod } from "../../../packages/shared/src/halfMonthPayroll";
import { endTime } from "../../../packages/shared/src/seed";
import { processDueTeacherOffboardings } from "../../../packages/shared/src/teacherOffboard";
import { getStudentScheduleProgress } from "../../../packages/shared/src/scheduling";
import { queueClassInChanges } from "./integrations/outbox";

function computeSettlementTransition(before: DemoState, now: number): DemoState {
  let updated = before;
  for (const lesson of before.lessons) {
    if (
      lesson.status === "已取消" ||
      lesson.attendance === "账号待关联" ||
      lesson.attendance === "无数据"
    )
      continue;
    for (const person of ["学员", "老师"] as const) {
      const tags =
        person === "老师"
          ? lesson.teacherAttendance
          : lesson.studentAttendance;
      const absent = tags
        ? tags.includes("缺席")
        : lesson.attendance === person + "缺席";
      if (!absent) continue;
      const start = Date.parse(
        lesson.date + "T" + lesson.time + ":00+08:00",
      );
      if (
        now < start ||
        now >= start + lesson.duration * 60000 ||
        lesson.attendanceMessages?.[person] ||
        lesson.status === "已完成" ||
        lesson.status === "缺席"
      )
        continue;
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
    after = {
      ...after,
      teacherMessages: [
        {
          id: `msg:${relatedId}`,
          teacherId: lesson.teacherId,
          category: "academic",
          title: "课后传图提醒 / Post-Class Photo Reminder",
          body: `${lesson.date} ${lesson.time}-${endTime(lesson.time, lesson.duration)} ${studentName} 尚未上传教材进度图片，请尽快补传。`,
          createdAt: new Date(now).toISOString(),
          targetPath: `/lessons/${lesson.id}/close`,
          relatedId,
          createdBy: "系统提醒",
        },
        ...(after.teacherMessages ?? []),
      ],
    };
  }
  return after;
}

export async function settleCompletedLessons() {
  const preNow = Date.now();
  configureBusinessClock(preNow);
  const preview = await readStateReadOnly();
  if (computeSettlementTransition(preview, preNow) === preview) {
    return;
  }

  return runBusinessTransaction(
    async (tx) => {
      await lockBusiness(tx);
      configureBusinessClock();
      const before = await readState(tx);
      const now = Date.now();
      const after = computeSettlementTransition(before, now);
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
