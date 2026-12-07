import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { checkInWindowStatus } from "./checkIn";
import { migratePackageBalances } from "./packageBalances";
import { operationsNow } from "./clock";
import { DEMO_TODAY, type Command, type DemoState } from "./model";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

describe("domain transition immutability", () => {
  it("never mutates frozen input DemoState across core business commands", () => {
    let state = createSeed();
    // Run one-time migration so we test both packageBalanceVersion=undefined (first command below) and packageBalanceVersion=2
    const unmigratedFrozen: DemoState = deepFreeze(structuredClone(state));
    const unmigratedSnap = JSON.stringify(unmigratedFrozen);
    const firstStudent = state.students[0]!;
    const firstTeacher = state.teachers.find((t) => t.status === "在职") ?? state.teachers[0]!;
    const firstLesson = state.lessons.find((l) => l.status !== "已取消") ?? state.lessons[0]!;
    const firstOrder = state.orders?.[0];
    const firstFeedback = state.feedback[0];
    const firstReport = state.reports[0];

    const unmigratedFirst = transition(unmigratedFrozen, {
      type: "credit.add",
      studentId: firstStudent.id,
      kind: "赠送",
      units: 2,
      note: "赠送课时",
      orderId: firstOrder?.id,
      operator: "教务",
    });
    expect(JSON.stringify(unmigratedFrozen)).toBe(unmigratedSnap);
    state = unmigratedFirst.data;
    migratePackageBalances(state);

    const noticeLesson = state.lessons.find((l) => l.absenceNotice);
    const checkinTeacher = state.teachers.find((t) => {
      const phase = checkInWindowStatus(state, t.id, operationsNow(), DEMO_TODAY).phase;
      return phase === "open" || phase === "overdue_open";
    });

    const commands: Command[] = [
      {
        type: "service.add",
        studentId: firstStudent.id,
        content: "跟进学习进度",
        operator: "教务",
      },
      {
        type: "task.add",
        studentId: firstStudent.id,
        title: "回访家长",
        owner: "教务",
        dueDate: "2026-04-20",
        note: "核对近期课程",
        operator: "教务",
      },
      {
        type: "student.edit",
        id: firstStudent.id,
        patch: {
          goal: "提升口语",
        },
        operator: "教务",
      },
      {
        type: "credit.add",
        studentId: firstStudent.id,
        kind: "赠送",
        units: 2,
        note: "赠送课时",
        orderId: state.orders?.find((o) => o.studentIds.includes(firstStudent.id))?.id,
        operator: "教务",
      },
      {
        type: "order.buy",
        id: "order-test-buy-1",
        studentId: firstStudent.id,
        studentIds: [firstStudent.id],
        kind: "续费",
        units: 10,
        date: DEMO_TODAY,
        amount: 3000,
        note: "续费订单",
        operator: "教务",
      },
      {
        type: "lesson.attendance",
        id: firstLesson.id,
        person: "老师",
        result: "到堂",
        at: "2026-04-13T10:00:00.000Z",
        operator: "教务",
      },
      ...(noticeLesson
        ? [
            {
              type: "lesson.notice" as const,
              id: noticeLesson.id,
              sent: true,
              error: "",
              operator: "教务",
            },
          ]
        : []),
      {
        type: "feedback.create",
        feedback: {
          studentId: firstStudent.id,
          teacherId: firstTeacher.id,
          lessonId: firstLesson.id,
          rating: "好评",
          category: "",
          content: "讲解清晰",
        },
        operator: "教务",
      },
      {
        type: "report.save",
        report: {
          lessonId: firstLesson.id,
          studentId: firstLesson.studentId,
          teacherId: firstLesson.teacherId,
          date: firstLesson.date,
          material: firstLesson.material || "日常口语",
          from: "Unit 1",
          to: "Unit 2",
          rating: 5,
          comment: "本节重点复习日常表达",
          suggestedLevel: "L2",
        },
        operator: "老师",
      },
      {
        type: "teacher.save",
        teacher: {
          ...firstTeacher,
        },
        operator: "TM",
      },
      ...(checkinTeacher
        ? [
            {
              type: "checkin.submit" as const,
              teacherId: checkinTeacher.id,
              date: DEMO_TODAY,
              operator: "老师",
            },
          ]
        : []),
      {
        type: "teacherMessage.send",
        teacherIds: [firstTeacher.id],
        category: "academic",
        title: "排课通知",
        body: "请查看明日课表",
        operator: "教务",
      },
      {
        type: "announcement.save",
        announcement: {
          title: "教务通知",
          body: "周末排课规则更新",
          pinned: false,
          active: true,
          createdBy: "管理员",
        },
        operator: "管理员",
      },
    ];

    if (firstFeedback) {
      commands.push({
        type: "feedback.customer",
        id: firstFeedback.id,
        progress: "处理中",
        result: "已安抚",
        note: "已联系家长安抚",
        operator: "教务",
      });
    }
    if (firstReport) {
      commands.push({
        type: "report.correct",
        id: firstReport.id,
        material: firstReport.material,
        from: firstReport.from,
        to: "Unit 3",
        reason: "补充教材进度",
        operator: "教务",
      });
    }

    for (const command of commands) {
      const snapshotBefore = JSON.stringify(state);
      const frozen: DemoState = deepFreeze(structuredClone(state));
      const result = transition(frozen, command);
      expect(JSON.stringify(frozen)).toBe(snapshotBefore);
      expect(result.data).not.toBe(frozen);
      state = result.data;
    }

    const firstTask = state.tasks[0];
    if (firstTask) {
      const frozen = deepFreeze(structuredClone(state));
      const snap = JSON.stringify(frozen);
      const res = transition(frozen, {
        type: "task.complete",
        id: firstTask.id,
        result: "已完成回访",
        operator: "教务",
      });
      expect(JSON.stringify(frozen)).toBe(snap);
      state = res.data;
    }

    const unstartedLesson = state.lessons.find((l) => l.status === "未开始");
    if (unstartedLesson) {
      const frozen = deepFreeze(structuredClone(state));
      const snap = JSON.stringify(frozen);
      const res = transition(frozen, {
        type: "lesson.cancel",
        id: unstartedLesson.id,
        reason: "学员请假调课",
        responsibility: "学员",
        operator: "教务",
      });
      expect(JSON.stringify(frozen)).toBe(snap);
    }
  });
});
