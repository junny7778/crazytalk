import { operationsNow } from "../../../../packages/shared/src/clock";
import { refreshOffboardRebooking } from "../../../../packages/shared/src/teacherOffboard";
import { refreshRefundSync } from "./refund-sync";
import { DemoState, type Lesson } from "../../../../packages/shared/src/model";
import { Transaction } from "../store";
import { bookingIdentities } from "./classes";

export async function queueClassInChanges(
  tx: Transaction,
  before: DemoState,
  after: DemoState,
  operationId?: string,
) {
  if (before.students !== after.students) {
    const beforeStudentsById = new Map(before.students.map((s) => [s.id, s]));
    for (const student of after.students) {
      const old = beforeStudentsById.get(student.id);
      if (!old || old.ownerAccountId === student.ownerAccountId) continue;
      const groups = await tx.classInClass.findMany({
        where: { studentId: student.id },
      });
      const studentLessonIds = after.lessons
        .filter((l) => l.studentId === student.id)
        .map((l) => l.id);
      const mappings = studentLessonIds.length
        ? await tx.classInLesson.findMany({
            where: {
              lessonId: { in: studentLessonIds },
              courseId: { not: null },
            },
          })
        : [];
      const courseIds = new Set(
        [...groups.map((g) => g.courseId), ...mappings.map((m) => m.courseId)].filter(
          (v): v is string => !!v,
        ),
      );
      if (
        courseIds.size &&
        !after.accounts.some(
          (a) => a.id === student.ownerAccountId && a.enabled && a.classInUid,
        )
      ) {
        throw new Error("接手教务须先关联 ClassIn 账号，再交接已有班级");
      }
      for (const courseId of courseIds) {
        await tx.classInJob.create({
          data: {
            operationId,
            operation: "course.owner",
            classLocalId: groups.find((g) => g.courseId === courseId)?.id,
            payload: {
              courseId,
              studentId: student.id,
              ownerAccountId: student.ownerAccountId || "",
            },
          },
        });
      }
    }
  }

  const accountsChanged =
    before.classInAccounts !== after.classInAccounts ||
    before.teachers !== after.teachers;

  if (before.lessons !== after.lessons || accountsChanged) {
    const beforeLessonsById = new Map(before.lessons.map((l) => [l.id, l]));
    const beforeTeacherUid = new Map(
      before.teachers.map((t) => [t.id, t.classInUid]),
    );
    const afterTeacherUid = new Map(
      after.teachers.map((t) => [t.id, t.classInUid]),
    );
    const beforeStudentUid = new Map<string, string>();
    for (const acc of before.classInAccounts ?? []) {
      for (const sid of acc.studentIds) beforeStudentUid.set(sid, acc.uid);
    }
    const afterStudentUid = new Map<string, string>();
    for (const acc of after.classInAccounts ?? []) {
      for (const sid of acc.studentIds) afterStudentUid.set(sid, acc.uid);
    }

    const scheduleChanged = (a: Lesson, b: Lesson) =>
      a.studentId !== b.studentId ||
      a.teacherId !== b.teacherId ||
      a.date !== b.date ||
      a.time !== b.time ||
      a.duration !== b.duration ||
      (a.status === "已取消") !== (b.status === "已取消");

    for (let idx = 0; idx < after.lessons.length; idx++) {
      let lesson = after.lessons[idx];
      const previous = beforeLessonsById.get(lesson.id);
      const accountChanged =
        accountsChanged &&
        lesson.status === "未开始" &&
        (beforeStudentUid.get(lesson.studentId) !==
          afterStudentUid.get(lesson.studentId) ||
          beforeTeacherUid.get(lesson.teacherId) !==
            afterTeacherUid.get(lesson.teacherId));

      if (previous && previous === lesson && !accountChanged) continue;
      if (previous && !scheduleChanged(previous, lesson) && !accountChanged) continue;

      const sameSlot =
        previous &&
        previous.studentId === lesson.studentId &&
        previous.teacherId === lesson.teacherId &&
        previous.date === lesson.date &&
        previous.time === lesson.time &&
        previous.duration === lesson.duration;
      const endedBeforeNow =
        Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) +
          lesson.duration * 60_000 <=
        operationsNow();
      const postClassOutcomeFlip =
        Boolean(previous && sameSlot) &&
        (previous!.status !== "未开始" ||
          lesson.status === "已完成" ||
          lesson.status === "缺席" ||
          lesson.status === "待确认" ||
          (lesson.status === "已取消" && endedBeforeNow));
      if (postClassOutcomeFlip && !accountChanged) continue;

      const operation =
        lesson.status === "已取消" ? "cancel" : previous ? "update" : "create";
      if (operation === "create") {
        const { student, teacher } = bookingIdentities(after, lesson);
        const existing = await tx.classInClass.findUnique({
          where: {
            studentId_teacherId: { studentId: student.id, teacherId: teacher.id },
          },
        });
        if (
          !existing &&
          [...`${student.chineseName} ${student.id} - ${teacher.name} 学习群`].length >
            90
        ) {
          throw new Error("班级名称超过 ClassIn 的 90 字限制，请缩短学员或老师名称");
        }
      }
      if (
        previous &&
        (previous.teacherId !== lesson.teacherId ||
          previous.studentId !== lesson.studentId) &&
        (await tx.classInLesson.findFirst({
          where: { lessonId: lesson.id, courseId: { not: null } },
        }))
      ) {
        throw new Error(
          "已关联 ClassIn 的课程不能直接换师或换学员，请取消后重新排课",
        );
      }
      // Copy-on-write if lesson was still a shared reference from before
      if (previous === lesson) {
        lesson = structuredClone(lesson);
        if (after.lessons === before.lessons) {
          after.lessons = [...after.lessons];
        }
        after.lessons[idx] = lesson;
      }
      if (operation === "update" && previous && !lesson.classInPreviousSlot) {
        const { date, time, duration, teacherId } = previous;
        lesson.classInPreviousSlot = { date, time, duration, teacherId };
      }
      await tx.classInJob.updateMany({
        where: {
          lessonId: lesson.id,
          status: { in: ["pending", "failed", "blocked"] },
        },
        data: { status: "superseded" },
      });
      const refund =
        operation === "cancel" &&
        before.students.find((item) => item.id === lesson.studentId)?.status !==
          "退费" &&
        after.students.find((item) => item.id === lesson.studentId)?.status ===
          "退费"
          ? after.events.find(
              (item) =>
                item.studentId === lesson.studentId && item.type === "退费",
            )
          : undefined;
      await tx.classInJob.create({
        data: {
          operationId,
          lessonId: lesson.id,
          operation,
          payload: refund ? { ...lesson, serviceStopEventId: refund.id } : lesson,
        },
      });
      if (operation === "create") {
        delete lesson.classInCreateFailed;
      }
      lesson.sync = "处理中";
      lesson.syncReason = "等待 ClassIn 同步";
      lesson.syncState = "pending";
      lesson.syncRetryable = false;
    }
  }

  if (after.tasks.some((t) => t.rebooking)) {
    after.tasks = after.tasks.map((t) => (t.rebooking ? structuredClone(t) : t));
    refreshOffboardRebooking(after);
  }
  await refreshRefundSync(tx, after);
}
