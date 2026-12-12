import { describe, expect, it } from "vitest";
import { transition } from "./domain";
import { adminCancellationAbsenceTag } from "./lessonAttendance";
import { DEMO_TODAY, addDays, type Lesson } from "./model";
import { createSeed } from "./seed";
import {
  getStudentRiskSummary,
  isStudentAbsenceForRisk,
  isStudentCancelForRisk,
  syncStudentRiskTasks,
} from "./studentRisk";

function makeLesson(base: Lesson, patch: Partial<Lesson>): Lesson {
  return {
    ...base,
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    cancellation: undefined,
    incident: undefined,
    attendanceHandled: undefined,
    attendanceMessages: undefined,
    absenceNotifications: undefined,
    networkAlertAt: undefined,
    networkAlertSides: undefined,
    networkHandled: undefined,
    deducted: false,
    ...patch,
  };
}

describe("studentRisk 近 14 天预警计算与待办同步", () => {
  it("严格按 14 天滚动窗口（含当天起向前 13 天）统计，并区分取消与缺席", () => {
    const state = createSeed();
    const student = state.students.find((s) => s.status === "在读")!;
    const base = state.lessons.find((l) => l.studentId === student.id) ?? state.lessons[0]!;
    state.lessons = [
      // 15 天前（windowStart 之前 1 天），不计入
      makeLesson(base, {
        id: "r-out-cancel",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -14),
        time: "18:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -14)}T09:00:00+08:00`,
          waived: false,
        },
      }),
      // 正好第 14 天边界（addDays(DEMO_TODAY, -13)），计入
      makeLesson(base, {
        id: "r-in-1",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -13),
        time: "18:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -13)}T09:00:00+08:00`,
          waived: false,
        },
      }),
      // 3 次取消未达标（> 3 才标黄）
      makeLesson(base, {
        id: "r-in-2",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -10),
        time: "18:00",
        status: "已取消",
        cancellation: {
          kind: "学员取消",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -10)}T09:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "r-in-3",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -5),
        time: "18:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -5)}T09:00:00+08:00`,
          waived: false,
        },
      }),
    ];

    const summary3 = getStudentRiskSummary(state, student.id, DEMO_TODAY);
    expect(summary3.windowStart).toBe(addDays(DEMO_TODAY, -13));
    expect(summary3.windowEnd).toBe(DEMO_TODAY);
    expect(summary3.cancelCount).toBe(3);
    expect(summary3.frequentCancel).toBe(false);

    // 批量取消未来课（操作时间 cancellation.at 在今天），立即计入 14 天窗口并触发 > 3 黄标
    state.lessons.push(
      makeLesson(base, {
        id: "r-in-4-future-cancelled-today",
        studentId: student.id,
        date: addDays(DEMO_TODAY, 6),
        time: "19:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${DEMO_TODAY}T11:00:00+08:00`,
          waived: false,
        },
      }),
    );

    const summary4 = getStudentRiskSummary(state, student.id, DEMO_TODAY);
    expect(summary4.cancelCount).toBe(4);
    expect(summary4.frequentCancel).toBe(true);
    expect(summary4.cancelLessonIds).toContain("r-in-4-future-cancelled-today");
  });

  it("取消频次仅统计学员原因请假/取消，排除老师、平台、教材、网络与调课类型", () => {
    const state = createSeed();
    const student = state.students.find((s) => s.status === "在读")!;
    const base = state.lessons[0]!;
    state.lessons = [
      makeLesson(base, {
        id: "ex-teacher",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -2),
        status: "已取消",
        cancellation: {
          kind: "老师请假",
          responsibility: "老师",
          at: `${addDays(DEMO_TODAY, -3)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-offboard",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -2),
        status: "已取消",
        cancellation: {
          kind: "老师离职",
          responsibility: "老师",
          at: `${addDays(DEMO_TODAY, -3)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-platform",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -2),
        status: "已取消",
        cancellation: {
          kind: "平台运营原因",
          responsibility: "平台",
          at: `${addDays(DEMO_TODAY, -3)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-network",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "网络故障",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-material",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "教材问题",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-reschedule",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "换时间",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-change-teacher",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "换老师",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-pause",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "停课",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
      makeLesson(base, {
        id: "ex-refund",
        studentId: student.id,
        date: addDays(DEMO_TODAY, -1),
        status: "已取消",
        cancellation: {
          kind: "退费",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -2)}T10:00:00+08:00`,
          waived: false,
        },
      }),
    ];

    for (const lesson of state.lessons) {
      expect(isStudentCancelForRisk(lesson)).toBe(false);
    }
    const risk = getStudentRiskSummary(state, student.id, DEMO_TODAY);
    expect(risk.cancelCount).toBe(0);
    expect(risk.absenceCount).toBe(0);
    expect(risk.frequentCancel).toBe(false);
    expect(risk.frequentAbsence).toBe(false);
  });

  it("缺席高危忽略迟到早退与老师缺席；课前 3h 内未豁免取消仅计入缺席不重复计入取消，已豁免则计入取消", () => {
    const state = createSeed();
    const student = state.students.find((s) => s.status === "在读")!;
    const base = state.lessons[0]!;

    const lateLesson = makeLesson(base, {
      id: "l-late",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -6),
      time: "18:00",
      status: "已完成",
      attendance: "学员迟到",
      studentAttendance: ["迟到"],
    });
    const earlyLeaveLesson = makeLesson(base, {
      id: "l-early",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -5),
      time: "18:00",
      status: "已完成",
      attendance: "学员早退",
      studentAttendance: ["早退"],
    });
    const teacherAbsentLesson = makeLesson(base, {
      id: "l-teacher-absent",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -4),
      time: "18:00",
      status: "缺席",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      studentAttendance: ["缺席"],
    });
    const realAbsent1 = makeLesson(base, {
      id: "l-absent-1",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -3),
      time: "18:00",
      status: "缺席",
      attendance: "学员缺席",
      studentAttendance: ["缺席"],
    });
    const realAbsent2 = makeLesson(base, {
      id: "l-absent-2",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -2),
      time: "18:00",
      status: "待确认",
      attendance: "学员缺席",
      studentAttendance: ["缺席"],
    });
    // 课前 2 小时取消（未豁免）：必须计入缺席，绝不重复计入取消
    const shortNoticeUnwaived = makeLesson(base, {
      id: "l-3h-unwaived",
      studentId: student.id,
      date: addDays(DEMO_TODAY, -1),
      time: "18:00",
      status: "已取消",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: `${addDays(DEMO_TODAY, -1)}T16:00:00+08:00`,
        waived: false,
      },
    });
    // 课前 2 小时取消（已豁免）：不计入缺席，计入取消
    const shortNoticeWaived = makeLesson(base, {
      id: "l-3h-waived",
      studentId: student.id,
      date: DEMO_TODAY,
      time: "18:00",
      status: "已取消",
      cancellation: {
        kind: "学员请假",
        responsibility: "学员",
        at: `${DEMO_TODAY}T16:00:00+08:00`,
        waived: true,
      },
    });

    expect(adminCancellationAbsenceTag(shortNoticeUnwaived)).toBe("学员缺席");
    expect(isStudentAbsenceForRisk(shortNoticeUnwaived)).toBe(true);
    expect(isStudentCancelForRisk(shortNoticeUnwaived)).toBe(false);

    expect(adminCancellationAbsenceTag(shortNoticeWaived)).toBe("已豁免");
    expect(isStudentAbsenceForRisk(shortNoticeWaived)).toBe(false);
    expect(isStudentCancelForRisk(shortNoticeWaived)).toBe(true);

    expect(isStudentAbsenceForRisk(lateLesson)).toBe(false);
    expect(isStudentAbsenceForRisk(earlyLeaveLesson)).toBe(false);
    expect(isStudentAbsenceForRisk(teacherAbsentLesson)).toBe(false);

    // 先不放 l-3h-unwaived，仅 2 次缺席（<= 2 不标红）
    state.lessons = [lateLesson, earlyLeaveLesson, teacherAbsentLesson, realAbsent1, realAbsent2, shortNoticeWaived];
    const risk2 = getStudentRiskSummary(state, student.id, DEMO_TODAY);
    expect(risk2.absenceCount).toBe(2);
    expect(risk2.frequentAbsence).toBe(false);
    expect(risk2.cancelCount).toBe(1);

    // 加入课前 3h 内未豁免取消 -> 第 3 次缺席触发高危红标，cancelCount 仍为 1
    state.lessons.push(shortNoticeUnwaived);
    const risk3 = getStudentRiskSummary(state, student.id, DEMO_TODAY);
    expect(risk3.absenceCount).toBe(3);
    expect(risk3.frequentAbsence).toBe(true);
    expect(risk3.cancelCount).toBe(1);
    expect(risk3.absenceLessonIds).toEqual(["l-absent-1", "l-absent-2", "l-3h-unwaived"]);
  });

  it("待办与红黄标生命周期：不可变/引用一致、完成后保留红黄标、波次去重、回落及停课自动收口", () => {
    const baseState = createSeed();
    const opsA = baseState.accounts.find((a) => a.id === "u2")!;
    const student = baseState.students.find((s) => s.ownerAccountId === opsA.id && s.status === "在读")!;
    const sample = baseState.lessons[0]!;

    baseState.tasks = [];
    baseState.lessons = [1, 2, 3, 4].map((n) =>
      makeLesson(sample, {
        id: `c-${n}`,
        studentId: student.id,
        date: addDays(DEMO_TODAY, -n),
        time: "18:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -n - 1)}T10:00:00+08:00`,
          waived: false,
        },
      }),
    );

    const nowMs = Date.parse(`${DEMO_TODAY}T12:00:00+08:00`);
    const snapshotBefore = structuredClone(baseState);

    // 1. 首次触发生成待处理预警待办，且不修改入参对象
    const afterFirst = syncStudentRiskTasks(baseState, nowMs, DEMO_TODAY);
    expect(baseState).toEqual(snapshotBefore);
    expect(afterFirst.tasks).toHaveLength(1);
    const firstTask = afterFirst.tasks[0]!;
    expect(firstTask.sourceType).toBe("risk");
    expect(firstTask.sourceId).toContain(`student-risk:cancel:${student.id}:`);
    expect(firstTask.status).toBe("待处理");
    expect(firstTask.lessonIds).toEqual(["c-4", "c-3", "c-2", "c-1"]);

    // 2. 无变化时严格返回原引用（保证 settlement 等模块无写盘早退）
    const unchanged = syncStudentRiskTasks(afterFirst, nowMs + 60_000, DEMO_TODAY);
    expect(unchanged).toBe(afterFirst);

    // 3. 待处理期间再新增 1 次取消 -> 原地更新同一条待办计数与 lessonIds
    const withFifthCancel = structuredClone(afterFirst);
    withFifthCancel.lessons.push(
      makeLesson(sample, {
        id: "c-5",
        studentId: student.id,
        date: DEMO_TODAY,
        time: "19:00",
        status: "已取消",
        cancellation: {
          kind: "学员取消",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -1)}T09:00:00+08:00`,
          waived: false,
        },
      }),
    );
    const updatedPending = syncStudentRiskTasks(withFifthCancel, nowMs + 120_000, DEMO_TODAY);
    expect(updatedPending.tasks).toHaveLength(1);
    expect(updatedPending.tasks[0]!.id).toBe(firstTask.id);
    expect(updatedPending.tasks[0]!.note).toContain("5 次");
    expect(updatedPending.tasks[0]!.lessonIds).toContain("c-5");

    // 4. 教务完成待办后：14 天滑窗内仍超标，黄标继续保留且不会立即重建重复待办
    const afterComplete = transition(updatedPending, {
      type: "task.complete",
      id: firstTask.id,
      result: "已电话家长沟通出勤计划",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    expect(getStudentRiskSummary(afterComplete, student.id, DEMO_TODAY).frequentCancel).toBe(true);
    const resyncedAfterDone = syncStudentRiskTasks(afterComplete, nowMs + 180_000, DEMO_TODAY);
    expect(resyncedAfterDone).toBe(afterComplete);
    expect(resyncedAfterDone.tasks.filter((t) => t.status === "待处理")).toHaveLength(0);

    // 5. 后续再次出现新取消（仍在 14 天内且超出阈值） -> 生成新一轮待处理跟进任务
    const withSixthCancel = structuredClone(resyncedAfterDone);
    withSixthCancel.lessons.push(
      makeLesson(sample, {
        id: "c-6",
        studentId: student.id,
        date: DEMO_TODAY,
        time: "20:00",
        status: "已取消",
        cancellation: {
          kind: "学员请假",
          responsibility: "学员",
          at: `${addDays(DEMO_TODAY, -1)}T10:00:00+08:00`,
          waived: false,
        },
      }),
    );
    const nextWave = syncStudentRiskTasks(withSixthCancel, nowMs + 240_000, DEMO_TODAY);
    const pendingWaves = nextWave.tasks.filter((t) => t.status === "待处理");
    expect(pendingWaves).toHaveLength(1);
    expect(pendingWaves[0]!.id).not.toBe(firstTask.id);

    // 6. 滑窗推进到旧取消退出 14 天窗口后（剩余 <= 3 次），待办自动收口、黄标自动消退
    const laterDate = addDays(DEMO_TODAY, 14);
    expect(getStudentRiskSummary(nextWave, student.id, laterDate).frequentCancel).toBe(false);
    const autoClosed = syncStudentRiskTasks(
      nextWave,
      Date.parse(`${laterDate}T12:00:00+08:00`),
      laterDate,
    );
    expect(autoClosed.tasks.filter((t) => t.status === "待处理")).toHaveLength(0);
    const closedWave = autoClosed.tasks.find((t) => t.id === pendingWaves[0]!.id)!;
    expect(closedWave.status).toBe("已完成");
    expect(closedWave.completedBy).toBe("系统");

    // 7. 若有未关闭的预警待办且学员变为停课/结课/退费，同步后自动收口且不再显示风险标
    const reopened = structuredClone(nextWave);
    reopened.students = reopened.students.map((s) =>
      s.id === student.id ? { ...s, status: "停课" } : s,
    );
    expect(getStudentRiskSummary(reopened, student.id, DEMO_TODAY).frequentCancel).toBe(false);
    const stoppedClosed = syncStudentRiskTasks(reopened, nowMs + 300_000, DEMO_TODAY);
    expect(stoppedClosed.tasks.filter((t) => t.status === "待处理")).toHaveLength(0);
  });
});
