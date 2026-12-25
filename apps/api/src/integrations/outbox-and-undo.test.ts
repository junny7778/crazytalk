import { describe, expect, it, vi } from "vitest";
import { createSeed } from "../../../../packages/shared/src/seed";
import { transition } from "../../../../packages/shared/src/domain";
import { queueClassInChanges } from "./outbox";
import { undoConfirmation } from "../undo";
import type { Transaction } from "../store";

function createMockTx() {
  const jobs: Array<Record<string, unknown>> = [];
  const tx = {
    classInClass: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    classInLesson: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    classInJob: {
      create: vi.fn().mockImplementation(async ({ data }) => {
        jobs.push(data);
        return data;
      }),
    },
  } as unknown as Transaction;
  return { tx, jobs };
}

describe("API outbox 防误删 ClassIn 课节 & undo 自动补偿冲回", () => {
  it("课后更正已结案或已取消课程时，outbox 不会向 ClassIn 队列发送 cancel/update 任务", async () => {
    const before = createSeed();
    const student = before.students[0];
    const teacher = before.teachers[0];
    before.classInAccounts = [
      { id: "ci-s1", phone: student.phone, uid: "100001", studentIds: [student.id] },
    ];
    teacher.classInUid = "200002";
    before.accounts.forEach((a) => {
      if (a.id === student.ownerAccountId || a.name === student.owner) {
        a.classInUid = "300003";
      }
    });
    const lesson = {
      ...before.lessons[0],
      id: "l-outbox-post",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-10-20",
      time: "19:00",
      duration: 25,
      status: "已完成" as const,
      deducted: true,
      confirmedUnits: 1,
      outcome: { code: "completed" as const, source: "manual" as const },
    };
    before.lessons = [lesson];

    // 将历史已完课更正为课前-学员3h前取消（状态变为已取消）
    const afterCancel = transition(before, {
      type: "lesson.correct",
      id: lesson.id,
      outcomeCode: "pre_student_cancel_gt_3h",
      outcomeCategory: "student_leave",
      deduct: false,
      reason: "课后修正为学员3h前取消",
    }).data;

    const { tx, jobs } = createMockTx();
    await queueClassInChanges(tx, before, afterCancel, "op-post-correct");
    expect(jobs).toEqual([]);
  });

  it("撤销老师缺席核实时，undoConfirmation 自动收回已发放的补偿课时并写入撤销补偿流水", () => {
    const before = createSeed();
    const student = before.students[0];
    const teacher = before.teachers[0];
    before.packageBalanceVersion = 2;
    before.orders = [
      {
        id: "ord-undo",
        studentIds: [student.id],
        units: 20,
        balance: 20,
        date: "2026-10-01",
        kind: "新购",
        channel: student.channel,
        project: student.project,
      },
    ];
    student.balance = 20;
    const lesson = {
      ...before.lessons[0],
      id: "l-undo-absent",
      studentId: student.id,
      teacherId: teacher.id,
      orderId: "ord-undo",
      date: "2026-10-20",
      time: "19:00",
      duration: 50,
      plannedUnits: 2,
      status: "待确认" as const,
      deducted: false,
    };
    before.lessons = [lesson];

    const after = transition(before, {
      type: "lesson.resolve",
      ids: [lesson.id],
      outcomeCode: "in_teacher_absent",
      decision: "不扣",
      reason: "老师缺席",
    }).data;

    expect(after.students[0].balance).toBe(22); // +2 自动补偿
    expect(after.lessons[0].outcome?.compensatedUnits).toBe(2);

    const undone = undoConfirmation(
      after,
      {
        before: [lesson],
        after: [after.lessons[0]],
        decision: "不扣",
      },
      "Rita",
    );

    expect(undone.students[0].balance).toBe(20);
    expect(undone.orders![0].balance).toBe(20);
    expect(undone.lessons[0].status).toBe("待确认");
    expect(undone.lessons[0].outcome).toBeUndefined();
    expect(
      undone.credits.some(
        (c) => c.lessonId === lesson.id && c.type === "撤销补偿" && c.units === -2,
      ),
    ).toBe(true);
  });
});
