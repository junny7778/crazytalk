import { afterEach, describe, expect, it } from "vitest";
import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { createSeed } from "./seed";
import {
  canChangeStudentLesson,
  CLASSIN_CHANGE_LOCK_MINUTES,
  isLessonInClassInChangeLockWindow,
  transition,
} from "./domain";
import {
  addDays,
  configureBusinessClock,
  DEMO_TODAY,
  resetBusinessClock,
  type Lesson,
} from "./model";

function buildFixture() {
  resetBusinessClock();
  const state = createSeed();
  bindSchedulingStaff(state);
  const student = state.students.find(
    (s) => !["停课", "结课", "退费"].includes(s.status),
  )!;
  const teacher = state.teachers.find((t) => t.status === "在职" && !t.offboarding)!;
  teacher.needConfirm = false;
  state.classInAccounts = [
    ...(state.classInAccounts ?? []),
    { id: "verified-lock-test", phone: "", uid: "991001", studentIds: [student.id] },
  ];
  const lessonDate = addDays(DEMO_TODAY, 3);
  const nextDate = addDays(DEMO_TODAY, 4);
  const dayA = new Date(`${lessonDate}T12:00:00+08:00`).getUTCDay();
  const dayB = new Date(`${nextDate}T12:00:00+08:00`).getUTCDay();
  teacher.availability = [
    { day: dayA, start: "08:00", end: "22:00" },
    { day: dayB, start: "08:00", end: "22:00" },
  ];
  teacher.availabilityFrom = "";

  const baseLesson = state.lessons[0];
  const lesson: Lesson = {
    ...baseLesson,
    id: "lock-test-lesson",
    studentId: student.id,
    teacherId: teacher.id,
    date: lessonDate,
    time: "19:00",
    duration: 25,
    status: "未开始",
    kind: "固定课" as const,
    deducted: false,
    confirmedUnits: undefined,
    teacherIn: "",
    studentIn: "",
    teacherOut: "",
    studentOut: "",
  };
  state.lessons = [lesson];
  return { state, student, teacher, lesson, lessonDate, nextDate };
}

afterEach(() => {
  resetBusinessClock();
});

describe("ClassIn 20 分钟课前锁窗（取消 / 调课 / 异常登记 / 手动补课时）", () => {
  it("距开课 21 分钟允许取消与调课", () => {
    const { state, student, teacher, lesson, lessonDate, nextDate } = buildFixture();
    const startMs = Date.parse(`${lessonDate}T19:00:00+08:00`);
    configureBusinessClock(startMs - (CLASSIN_CHANGE_LOCK_MINUTES + 1) * 60_000);

    expect(isLessonInClassInChangeLockWindow(lesson)).toBe(false);
    expect(canChangeStudentLesson(student, lesson)).toBe(true);

    const moved = transition(state, {
      type: "lesson.reschedule",
      id: lesson.id,
      date: nextDate,
      time: "19:30",
      teacherId: teacher.id,
      reason: "提前 21 分钟调课",
    }).data;
    expect(moved.lessons[0]).toMatchObject({ date: nextDate, time: "19:30" });

    const cancelled = transition(state, {
      type: "lesson.cancel",
      id: lesson.id,
      responsibility: "学员",
      kind: "学员请假",
      reason: "提前 21 分钟请假",
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    expect(cancelled.lessons[0].status).toBe("已取消");
  });

  it.each([
    { label: "正好距开课 20 分钟", offsetMinutes: -20 },
    { label: "距开课 10 分钟", offsetMinutes: -10 },
    { label: "课中已开课 5 分钟", offsetMinutes: 5 },
    { label: "已下课 10 分钟", offsetMinutes: 35 },
  ])("$label 时拦截手动取消与调课（含回填历史 cancelledAt 也不绕过）", ({ offsetMinutes }) => {
    const { state, student, teacher, lesson, lessonDate, nextDate } = buildFixture();
    const startMs = Date.parse(`${lessonDate}T19:00:00+08:00`);
    configureBusinessClock(startMs + offsetMinutes * 60_000);

    expect(isLessonInClassInChangeLockWindow(lesson)).toBe(true);
    expect(canChangeStudentLesson(student, lesson)).toBe(false);

    expect(() =>
      transition(state, {
        type: "lesson.cancel",
        id: lesson.id,
        responsibility: "学员",
        kind: "学员请假",
        cancelledAt: `${lessonDate}T15:00:00+08:00`,
        reason: "尝试课前20分钟内取消",
        operator: "Rita",
        operatorAccountId: "u2",
      }),
    ).toThrow(/距离开课不足 20 分钟（或已开课），ClassIn 已锁定课节无法取消/);

    expect(() =>
      transition(state, {
        type: "lesson.reschedule",
        id: lesson.id,
        date: nextDate,
        time: "20:00",
        teacherId: teacher.id,
        reason: "尝试课前20分钟内调课",
        operator: "Rita",
        operatorAccountId: "u2",
      }),
    ).toThrow(/距离开课不足 20 分钟（或已开课），ClassIn 已锁定课节无法调课/);
  });

  it("禁止调课到距离当前不足 20 分钟或已过去的目标时段", () => {
    const { state, teacher, lesson, lessonDate } = buildFixture();
    const slotMs = Date.parse(`${lessonDate}T16:00:00+08:00`);
    configureBusinessClock(slotMs - 15 * 60_000);

    expect(() =>
      transition(state, {
        type: "lesson.reschedule",
        id: lesson.id,
        date: lessonDate,
        time: "16:00",
        teacherId: teacher.id,
        reason: "尝试改到15分钟后的时段",
      }),
    ).toThrow(/新上课时间距离当前不足 20 分钟/);
  });

  it("待确认或已完成课程禁止手动取消，提示改用异常登记或更正结果", () => {
    const { state, lesson, lessonDate } = buildFixture();
    const startMs = Date.parse(`${lessonDate}T19:00:00+08:00`);
    configureBusinessClock(startMs - 120 * 60_000);
    lesson.status = "待确认";

    expect(() =>
      transition(state, {
        type: "lesson.cancel",
        id: lesson.id,
        responsibility: "平台",
        reason: "误操作取消",
        operator: "Rita",
        operatorAccountId: "u2",
      }),
    ).toThrow(/只能取消尚未开始的课程/);
  });

  it("仅无操作账号的系统级 ClassIn 外部同步取消豁免 20 分钟锁窗与状态限制", () => {
    const { state, lesson, lessonDate } = buildFixture();
    const startMs = Date.parse(`${lessonDate}T19:00:00+08:00`);
    configureBusinessClock(startMs + 5 * 60_000);

    // 系统入站回调（无 operatorAccountId）在课中也可同步外部取消
    const synced = transition(state, {
      type: "lesson.cancel",
      id: lesson.id,
      reason: "ClassIn 外部取消，扣课责任待核实",
      responsibility: "平台",
      operator: "ClassIn 同步",
    }).data;
    expect(synced.lessons[0].status).toBe("已取消");

    // 对「待确认」课节的系统入站外部取消也放行
    const statePending = buildFixture().state;
    configureBusinessClock(startMs + 5 * 60_000);
    statePending.lessons[0].status = "待确认";
    const syncedPending = transition(statePending, {
      type: "lesson.cancel",
      id: statePending.lessons[0].id,
      reason: "ClassIn 外部取消，扣课责任待核实",
      responsibility: "平台",
      operator: "ClassIn 同步",
    }).data;
    expect(syncedPending.lessons[0].status).toBe("已取消");

    // 若携带 operatorAccountId，即使伪装 operator 名称仍受 20 分钟锁窗限制
    expect(() =>
      transition(state, {
        type: "lesson.cancel",
        id: lesson.id,
        reason: "人工尝试绕过",
        responsibility: "平台",
        operator: "ClassIn 同步",
        operatorAccountId: "u2",
      }),
    ).toThrow(/ClassIn 已锁定课节无法取消/);
  });

  it("方案 A 闭环：课中/20分钟内不可取消，但可使用异常登记与手动补课时", () => {
    const { state, student, lesson, lessonDate } = buildFixture();
    const startMs = Date.parse(`${lessonDate}T19:00:00+08:00`);
    configureBusinessClock(startMs + 5 * 60_000);
    const balanceBefore = student.balance;

    // 1. 登记老师缺席异常（不扣学员课时，且自动补偿等量 1 课时）
    const afterIncident = transition(state, {
      type: "lesson.incident",
      id: lesson.id,
      reason: "老师缺席",
      note: "开课 5 分钟老师未进入教室",
      deduct: false,
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    expect(afterIncident.lessons[0]).toMatchObject({
      status: "已完成",
      deducted: false,
      attendance: "老师缺席",
      outcome: expect.objectContaining({
        code: "in_teacher_absent",
        compensatedUnits: 1,
      }),
    });
    expect(afterIncident.students.find((s) => s.id === student.id)?.balance).toBe(
      balanceBefore + 1,
    );

    // 2. 若教务需要额外手动补偿课时，credit.add 补偿照常可用
    const afterCompensate = transition(afterIncident, {
      type: "credit.add",
      studentId: student.id,
      kind: "补偿",
      units: 1,
      note: "额外人工补偿 1 课时",
      operator: "Rita",
      operatorAccountId: "u2",
    }).data;
    expect(afterCompensate.students.find((s) => s.id === student.id)?.balance).toBe(
      balanceBefore + 2,
    );
  });
});
