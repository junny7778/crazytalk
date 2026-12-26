import type { AppliedCommand } from "@prisma/client";
import { z } from "zod";
import {
  assertCommandAccess,
  type BusinessIdentity,
} from "../../../../packages/shared/src/access";
import { parseCommand } from "../../../../packages/shared/src/commandSchema";
import {
  isClassInStartTimePastError,
  type DemoState,
} from "../../../../packages/shared/src/model";
import { writeState, type Transaction } from "../store";

export function operationFailure(type: string, reason: string) {
  const prefix =
    type === "teacher.offboard"
      ? "老师已离职，部分课程尚未取消，请到课程列表查看"
      : type === "teacher.offboard.notifyStudent" ||
          type === "teacher.offboard.update"
        ? "离职申请已生效，部分课程尚未取消，请到课程列表查看"
        : type === "lesson.changeTeacher"
      ? "原老师部分课程尚未取消，暂时无法重新排课"
      : type === "lesson.schedule"
        ? "部分课程未排成，请在课程列表查看"
        : type === "student.bindClassIn"
          ? "账号更换未完成，请查看当前账号与课时"
          : [
                "student.details.update",
                "student.profile",
                "student.edit",
                "account.save",
              ].includes(type)
            ? "负责人已更新，部分 ClassIn 班级交接未完成"
            : type === "lesson.reschedule"
              ? "改期未完成"
              : type === "student.lifecycle"
                ? "服务状态已保存，部分课程尚未取消"
                : "课程同步未完成";
  return (
    prefix +
    "。" +
    (/ClassIn (errno|v2 code|HTTP|v2 HTTP)/.test(reason)
      ? "平台未能完成操作，请联系管理员查看原因。"
      : reason)
  );
}

export function commandOperationResultFromJobs(
  command: AppliedCommand,
  state: DemoState,
  jobs: {
    operation?: string;
    status: string;
    error: string | null;
    lessonId: string | null;
  }[],
) {
  const type = z.object({ type: z.string() }).parse(command.command).type;
  const change = state.students.find(
    (s) => s.classInChange?.operationId === command.id,
  )?.classInChange;
  // Finish all independent batch items before reporting the final result.
  if (jobs.some((j) => ["pending", "processing"].includes(j.status)))
    return { status: "processing", message: "正在处理" };
  const failures = jobs.filter((j) =>
    ["failed", "uncertain", "blocked"].includes(j.status),
  );
  const failed = failures[0];
  if (failed || change?.error) {
    const affected = type === "lesson.schedule"
      ? failures.map(job => state.lessons.find(lesson => lesson.id === job.lessonId))
          .flatMap(lesson => lesson ? [`${lesson.date} ${lesson.time}`] : [])
      : [];
    const nonRetryableTimePast =
      !change?.error &&
      failures.length > 0 &&
      failures.every(
        (j) =>
          (j.operation === "create" ||
            (!j.operation && type === "lesson.schedule")) &&
          isClassInStartTimePastError(j.error),
      );
    return {
      status: "failed",
      message:
        (nonRetryableTimePast
          ? "部分课程开课时间已过（ClassIn 拒绝建课），无法重试同步，请取消该课节后重新排课。"
          : operationFailure(
              type,
              change?.error || failed!.error || "请联系管理员",
            )) + (affected.length ? ` 待核对课次：${affected.join("、")}` : ""),
      retryable:
        !nonRetryableTimePast &&
        !jobs.some((j) => ["uncertain", "blocked"].includes(j.status)),
    };
  }
  if (jobs.some((j) => j.status === "superseded"))
    return {
      status: "failed",
      message: "本次操作已被后续操作替代，请查看当前课程结果。",
      retryable: false,
    };
  if (change) return { status: "processing", message: "正在更换账号" };
  return {
    status: "completed",
    message:
      type === "teacher.offboard" ||
      type === "teacher.offboard.notifyStudent" ||
      type === "teacher.offboard.update"
        ? command.message
        : type === "lesson.changeTeacher"
        ? "原预约已全部取消，可以重新选择老师和时间"
        : type === "student.bindClassIn"
          ? "ClassIn 账号已更新，课时已按规则处理"
          : jobs.length
            ? type === "lesson.schedule"
              ? "排课完成"
              : "操作完成"
            : command.message,
  };
}

export async function commandOperationResult(
  tx: Transaction,
  command: AppliedCommand,
  state: DemoState,
) {
  const jobs = await tx.classInJob.findMany({
    where: { operationId: command.id },
  });
  return commandOperationResultFromJobs(command, state, jobs);
}

export async function resumeCommandOperation(
  tx: Transaction,
  command: AppliedCommand,
  state: DemoState,
  identity: BusinessIdentity,
) {
  const parsed = parseCommand(command.command);
  const result = await commandOperationResult(tx, command, state);
  if (result.status !== "failed") return;
  assertCommandAccess(state, identity, parsed, {
    skipBookingTimeRules: true,
    isSyncRetry: true,
  });
  if (!result.retryable) throw new Error(result.message);
  const unfinished = await tx.classInJob.findMany({
    where: { operationId: command.id, status: "failed" },
  });
  const retryableJobs = unfinished.filter(
    (j) => !(j.operation === "create" && isClassInStartTimePastError(j.error)),
  );
  if (unfinished.length > 0 && retryableJobs.length === 0) {
    throw new Error(
      "该课节开课时间已过（ClassIn 拒绝建课），无法重试同步，请取消该课节后重新排课",
    );
  }
  const unfinishedLessonIds = new Set(
    retryableJobs.map((j) => j.lessonId).filter((id): id is string => !!id),
  );
  const nextState: DemoState = {
    ...state,
    lessons: state.lessons.map((l) => {
      if (!unfinishedLessonIds.has(l.id)) return l;
      const { classInCreateFailed: _ignored, ...rest } = l;
      return {
        ...rest,
        sync: "处理中",
        syncState: "pending",
        syncReason: "正在处理",
        syncRetryable: false,
      };
    }),
    students: state.students.map((s) => {
      if (s.classInChange?.operationId !== command.id) return s;
      const copy = structuredClone(s);
      if (copy.classInChange) delete copy.classInChange.error;
      return copy;
    }),
  };
  if (retryableJobs.length > 0) {
    await tx.classInJob.updateMany({
      where: { id: { in: retryableJobs.map((j) => j.id) } },
      data: { status: "pending", retryAt: null, error: null },
    });
  }
  await writeState(tx, nextState, state);
}
