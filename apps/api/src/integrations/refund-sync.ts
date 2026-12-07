import { isDeepStrictEqual } from "node:util";
import type { DemoState } from "../../../../packages/shared/src/model";
import type { Transaction } from "../store";

export async function refreshRefundSync(tx: Transaction, state: DemoState) {
  const candidates: {
    student: DemoState["students"][number];
    event: DemoState["events"][number];
    step: DemoState["students"][number]["serviceStopResults"][number];
    lessonIds: string[];
  }[] = [];

  for (const student of state.students) {
    if (student.status !== "退费") continue;
    const step = student.serviceStopResults.find((item) => item.step === "未来课程");
    if (!step || step.status === "已完成") continue;
    const event = state.events.find(
      (item) =>
        item.studentId === student.id &&
        item.type === "退费" &&
        item.serviceStopResults,
    );
    if (!event) continue;
    candidates.push({ student, event, step, lessonIds: [] });
  }

  if (!candidates.length) return;

  const candidateByStudentId = new Map(
    candidates.map((c) => [c.student.id, c]),
  );
  const allLessonIds: string[] = [];
  for (const l of state.lessons) {
    const entry = candidateByStudentId.get(l.studentId);
    if (entry) {
      entry.lessonIds.push(l.id);
      allLessonIds.push(l.id);
    }
  }

  const jobs = allLessonIds.length
    ? await tx.classInJob.findMany({
        where: {
          operation: "cancel",
          lessonId: { in: allLessonIds },
          status: { not: "superseded" },
        },
      })
    : [];

  const jobsByLessonId = new Map<string, (typeof jobs)[number][]>();
  for (const job of jobs) {
    if (!job.lessonId) continue;
    let list = jobsByLessonId.get(job.lessonId);
    if (!list) {
      list = [];
      jobsByLessonId.set(job.lessonId, list);
    }
    list.push(job);
  }

  for (const { student, event, step, lessonIds } of candidates) {
    const relevantJobs = lessonIds.flatMap((id) =>
      (jobsByLessonId.get(id) ?? []).filter((job) => {
        const payload = job.payload as Record<string, unknown> | null;
        return (
          payload?.serviceStopEventId === event.id ||
          ["pending", "processing", "failed", "uncertain", "blocked"].includes(
            job.status,
          )
        );
      }),
    );
    const failed = relevantJobs.some((job) =>
      ["failed", "uncertain", "blocked"].includes(job.status),
    );
    const pending = relevantJobs.some((job) =>
      ["pending", "processing"].includes(job.status),
    );
    const nextStatus = (
      failed ? "待处理" : pending ? "待同步" : "已完成"
    ) as typeof step.status;
    const nextDetail = failed
      ? "部分未来课程取消未完成，请核对同步异常。"
      : pending
        ? "本地课程已取消，等待 ClassIn 确认。"
        : relevantJobs.length
          ? "本次未来课程均已在 ClassIn 取消。"
          : "本次没有需要取消的未来课程。";
    const nextResults = student.serviceStopResults.map((item) =>
      item.step === "未来课程"
        ? { ...item, status: nextStatus, detail: nextDetail }
        : item,
    );
    if (step.status !== nextStatus || step.detail !== nextDetail) {
      const clonedStudent = { ...student, serviceStopResults: nextResults };
      state.students = state.students.map((s) =>
        s.id === student.id ? clonedStudent : s,
      );
    }
    if (!isDeepStrictEqual(event.serviceStopResults, nextResults)) {
      const clonedEvent = {
        ...event,
        serviceStopResults: structuredClone(nextResults),
      };
      state.events = state.events.map((e) =>
        e.id === event.id ? clonedEvent : e,
      );
    }
  }
}
