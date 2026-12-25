import { afterEach, describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import {
  isAwaitingAttendanceReceipt,
  isTeacherAbsent,
  isTeacherStudentAbsent,
  lessonAttendanceBlocker,
  pendingConfirmationReasons,
} from "./lessonAttendance";
import { resolveLessonOutcome } from "./lessonOutcome";
import {
  checkInWindowStatus,
  findFirstActiveLesson,
  scanMissingCheckInAlerts,
} from "./checkIn";
import { canChangeStudentLesson, transition } from "./domain";
import {
  configureBusinessClock,
  isClassInCreateFailed,
  isClassInStartTimePastError,
  resetBusinessClock,
  type Lesson,
} from "./model";

function makeLesson(overrides: Partial<Lesson>): Lesson {
  const base = createSeed().lessons[0]!;
  return {
    ...base,
    status: "已完成",
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    ...overrides,
  };
}

describe("lessonAttendance: isTeacherAbsent 与 isTeacherStudentAbsent 对称判定", () => {
  it("ClassIn 终审/核实老师缺席（status=已完成, attendance=老师缺席）准确识别为老师缺席且非学员缺席", () => {
    const lesson = makeLesson({
      id: "l93-like",
      status: "已完成",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      studentAttendance: ["正常"],
      deducted: false,
      teacherIn: "",
      teacherOut: "",
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("待确认老师缺席（status=待确认, attendance=老师缺席）同样识别为老师缺席", () => {
    const lesson = makeLesson({
      status: "待确认",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("双方缺席（teacherAttendance 与 studentAttendance 均含缺席）优先认定为老师缺席", () => {
    const lesson = makeLesson({
      status: "已完成",
      attendance: "老师缺席",
      teacherAttendance: ["缺席"],
      studentAttendance: ["缺席"],
    });
    expect(isTeacherAbsent(lesson)).toBe(true);
    expect(isTeacherStudentAbsent(lesson)).toBe(false);
  });

  it("学员缺席（含已完成和历史 status=缺席）不会误判为老师缺席", () => {
    const completedStudentAbsent = makeLesson({
      status: "已完成",
      attendance: "学员缺席",
      teacherAttendance: ["正常"],
      studentAttendance: ["缺席"],
    });
    const legacyStudentAbsent = makeLesson({
      status: "缺席",
      attendance: "学员缺席",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    expect(isTeacherAbsent(completedStudentAbsent)).toBe(false);
    expect(isTeacherStudentAbsent(completedStudentAbsent)).toBe(true);
    expect(isTeacherAbsent(legacyStudentAbsent)).toBe(false);
    expect(isTeacherStudentAbsent(legacyStudentAbsent)).toBe(true);
  });

  it("兼容历史 status=缺席 且标记老师缺席的旧记录（同时不会把裸 status=缺席 误判为老师缺席）", () => {
    const legacyTeacherAbsent = makeLesson({
      status: "缺席",
      attendance: "老师缺席",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    const legacyStudentAbsentDefault = makeLesson({
      status: "缺席",
      attendance: "正常",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    });
    expect(isTeacherAbsent(legacyTeacherAbsent)).toBe(true);
    expect(isTeacherStudentAbsent(legacyTeacherAbsent)).toBe(false);
    expect(isTeacherAbsent(legacyStudentAbsentDefault)).toBe(false);
    expect(isTeacherStudentAbsent(legacyStudentAbsentDefault)).toBe(true);
  });

  it("已取消和未开始课程不判定为老师缺席", () => {
    expect(
      isTeacherAbsent(
        makeLesson({
          status: "已取消",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
        }),
      ),
    ).toBe(false);
    expect(
      isTeacherAbsent(
        makeLesson({
          status: "未开始",
          attendance: "老师缺席",
          teacherAttendance: ["缺席"],
        }),
      ),
    ).toBe(false);
  });
});

describe("ClassIn 建课失败（未建课堂）状态判定、打卡过滤与取消清理", () => {
  afterEach(() => {
    resetBusinessClock();
  });

  it("准确识别 ClassIn 建课失败课节，不误伤正常课、待核实课、编辑失败课和已取消课", () => {
    const failedNew = makeLesson({
      status: "未开始",
      sync: "未同步",
      syncState: "failed",
      classInCreateFailed: true,
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherIn: "",
      studentIn: "",
    });
    const failedLegacy = makeLesson({
      status: "未开始",
      sync: "未同步",
      syncState: "failed",
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherIn: "",
      studentIn: "",
    });
    const uncertainLesson = makeLesson({
      status: "未开始",
      sync: "未同步",
      syncState: "uncertain",
      teacherIn: "",
      studentIn: "",
    });
    const editFailedLesson = makeLesson({
      status: "未开始",
      sync: "未同步",
      syncState: "failed",
      classInPreviousSlot: {
        date: "2026-12-25",
        time: "10:00",
        duration: 25,
        teacherId: "t1",
      },
      teacherIn: "",
      studentIn: "",
    });
    const cancelledFailed = makeLesson({
      status: "已取消",
      sync: "未同步",
      syncState: "failed",
      classInCreateFailed: true,
      teacherIn: "",
      studentIn: "",
    });

    expect(isClassInStartTimePastError(failedNew.syncReason)).toBe(true);
    expect(isClassInStartTimePastError("ClassIn v2 code 767: 机构余额不足")).toBe(false);
    expect(isClassInCreateFailed(failedNew)).toBe(true);
    expect(isClassInCreateFailed(failedLegacy)).toBe(true);
    expect(isClassInCreateFailed(uncertainLesson)).toBe(false);
    expect(isClassInCreateFailed(editFailedLesson)).toBe(false);
    expect(isClassInCreateFailed(cancelledFailed)).toBe(false);
  });

  it("过点的建课失败课节展示「未建课堂」及明确原因，不再误导为「等待回传」", () => {
    const now = Date.parse("2026-12-25T14:20:00+08:00");
    const failed120 = makeLesson({
      date: "2026-12-25",
      time: "10:30",
      duration: 25,
      status: "未开始",
      attendance: "正常",
      sync: "未同步",
      syncState: "failed",
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherAttendance: undefined,
      studentAttendance: undefined,
      teacherIn: "",
      teacherOut: "",
      studentIn: "",
      studentOut: "",
    });

    const outcome = resolveLessonOutcome(failed120, now);
    expect(outcome.primary).toBe("待确认");
    expect(outcome.subLabel).toBe("未建课堂");

    const blocker = lessonAttendanceBlocker(failed120, now);
    expect(blocker).toMatchObject({
      category: "待核",
      title: "ClassIn 建课失败",
      dataStatus: "未建课堂",
    });
    expect(blocker?.detail).toContain("开课时间已过");
    expect(blocker?.detail).not.toContain("等待回传");

    const pendingCopy = { ...failed120, status: "待确认" as const };
    expect(isAwaitingAttendanceReceipt(pendingCopy)).toBe(false);
    expect(resolveLessonOutcome(pendingCopy, now).subLabel).toBe("未建课堂");
    expect(pendingConfirmationReasons(pendingCopy)[0]).toContain("开课时间已过");
  });

  it("建课失败的课节不计入当日首节课，不会误判老师未上班打卡或发出打卡告警", () => {
    const state = createSeed();
    const teacher = state.teachers[0]!;
    const student = state.students[0]!;
    const base = state.lessons[0]!;
    const date = "2026-12-25";

    state.teacherCheckIns = [];
    state.teacherMessages = [];
    state.lessons = [
      {
        ...base,
        id: "failed-1030",
        teacherId: teacher.id,
        studentId: student.id,
        date,
        time: "10:30",
        duration: 25,
        status: "未开始",
        sync: "未同步",
        syncState: "failed",
        syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
        classInAttendanceReceived: false,
        teacherIn: "",
        studentIn: "",
      },
      {
        ...base,
        id: "real-1500",
        teacherId: teacher.id,
        studentId: student.id,
        date,
        time: "15:00",
        duration: 25,
        status: "未开始",
        sync: "已同步",
        syncState: "completed",
        syncReason: "",
      },
    ];

    const t1214 = Date.parse(`${date}T12:14:30+08:00`);
    expect(findFirstActiveLesson(state.lessons, teacher.id, date)?.id).toBe("real-1500");
    expect(checkInWindowStatus(state, teacher.id, t1214, date)).toMatchObject({
      phase: "not_open",
      firstLesson: expect.objectContaining({ id: "real-1500" }),
    });

    const scanned = scanMissingCheckInAlerts(state, t1214);
    expect(scanned.teacherCheckIns).toHaveLength(0);
    expect(scanned.teacherMessages).toHaveLength(0);
  });

  it("建课失败课节即使过了 20 分钟锁窗/已过开课时间仍可由平台清理取消（不扣课时、不耗豁免），普通课仍受锁窗拦截", () => {
    const state = createSeed();
    const teacher = state.teachers[0]!;
    const student = state.students[0]!;
    student.status = "在读";
    const base = state.lessons[0]!;
    const date = "2026-12-25";
    const nowMs = Date.parse(`${date}T14:20:00+08:00`);
    configureBusinessClock(nowMs);

    const failedLesson: Lesson = {
      ...base,
      id: "failed-cleanup-1030",
      teacherId: teacher.id,
      studentId: student.id,
      date,
      time: "10:30",
      duration: 25,
      status: "未开始",
      deducted: false,
      plannedUnits: 1,
      sync: "未同步",
      syncState: "failed",
      syncReason: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      classInAttendanceReceived: false,
      teacherIn: "",
      studentIn: "",
    };
    const normalLockedLesson: Lesson = {
      ...base,
      id: "normal-locked-1030",
      teacherId: teacher.id,
      studentId: student.id,
      date,
      time: "10:30",
      duration: 25,
      status: "未开始",
      deducted: false,
      plannedUnits: 1,
      sync: "已同步",
      syncState: "completed",
      syncReason: "",
    };
    state.lessons = [failedLesson, normalLockedLesson];

    expect(canChangeStudentLesson(student, failedLesson, nowMs)).toBe(true);
    expect(canChangeStudentLesson(student, normalLockedLesson, nowMs)).toBe(false);

    // 普通已过锁窗课依然禁止取消
    expect(() =>
      transition(state, {
        type: "lesson.cancel",
        id: normalLockedLesson.id,
        responsibility: "平台",
        kind: "同步失败清理",
        reason: "尝试取消普通过期课",
      }),
    ).toThrow(/ClassIn|20 分钟/);

    // 建课失败课节可正常清理取消，不扣课时，归类为 pre_student_cancel_gt_3h（无违约金/无爽约补贴）
    const res = transition(state, {
      type: "lesson.cancel",
      id: failedLesson.id,
      responsibility: "平台",
      kind: "同步失败清理",
      reason: "ClassIn 建课失败，取消并清理无效课节",
    });
    const cancelled = res.data.lessons.find((l) => l.id === failedLesson.id)!;
    expect(cancelled.status).toBe("已取消");
    expect(cancelled.deducted).toBe(false);
    expect(cancelled.outcome?.code).toBe("pre_student_cancel_gt_3h");
    expect(cancelled.cancellation?.waived).toBe(false);
    expect(res.message).toContain("不扣课时");
  });

  it("lesson.retry 恢复建课失败课节时清除 classInCreateFailed 与失败同步状态", () => {
    const state = createSeed();
    const base = state.lessons[0]!;
    state.lessons = [
      {
        ...base,
        id: "retry-create-failed",
        status: "未开始",
        sync: "未同步",
        syncState: "failed",
        syncRetryable: true,
        syncReason: "ClassIn HTTP 502",
        classInCreateFailed: true,
        classInAttendanceReceived: false,
        teacherIn: "",
        studentIn: "",
      },
    ];
    expect(isClassInCreateFailed(state.lessons[0]!)).toBe(true);

    const retried = transition(state, {
      type: "lesson.retry",
      id: "retry-create-failed",
    }).data.lessons[0]!;
    expect(retried.classInCreateFailed).toBeUndefined();
    expect(retried.sync).toBe("已同步");
    expect(retried.syncState).toBe("completed");
    expect(retried.syncRetryable).toBe(false);
    expect(isClassInCreateFailed(retried)).toBe(false);
  });
});
