import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { addDays, DEMO_TODAY } from "./model";
import {
  expandStudentCustomFixedRemainingSlots,
  expandTeacherFixedRemainingSlots,
} from "./teacherFixedExpansion";

describe("按老师排课 - 按剩余课时约完展开算法", () => {
  it("多时段按实际时间先后交替展开，精确约完可用课时", () => {
    const state = createSeed();
    state.lessons = [];
    state.leaves = [];
    const teacher = state.teachers[0];
    teacher.status = "在职";
    teacher.availabilityFrom = "";
    teacher.availability = [
      { day: 6, start: "14:00", end: "16:00" },
      { day: 0, start: "14:00", end: "16:00" },
    ];
    const student = state.students[0];
    student.balance = 5;
    state.orders = [];

    const sat = addDays(DEMO_TODAY, (6 - new Date(`${DEMO_TODAY}T12:00:00+08:00`).getUTCDay() + 7) % 7);
    const sun = addDays(sat, 1);

    const res = expandTeacherFixedRemainingSlots(state, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: [
        { date: sat, time: "14:30" },
        { date: sun, time: "14:30" },
      ],
      duration: 25,
      unitsPerLesson: 1,
      nowMs: Date.parse(`${addDays(DEMO_TODAY, -1)}T12:00:00+08:00`),
    });

    expect(res.affordableLessons).toBe(5);
    expect(res.slots).toEqual([
      { date: sat, time: "14:30" },
      { date: sun, time: "14:30" },
      { date: addDays(sat, 7), time: "14:30" },
      { date: addDays(sun, 7), time: "14:30" },
      { date: addDays(sat, 14), time: "14:30" },
    ]);
    expect(res.skipped).toEqual([]);
    expect(res.remainingUnitsAfter).toBe(0);
    expect(res.unfilledLessons).toBe(0);
  });

  it("50分钟每节扣2课时，余额有零头时保留余数且不超约", () => {
    const state = createSeed();
    state.lessons = [];
    state.leaves = [];
    const teacher = state.teachers[0];
    const student = state.students[0];
    student.balance = 5;
    state.orders = [];

    const res = expandTeacherFixedRemainingSlots(state, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: [{ date: addDays(DEMO_TODAY, 1), time: "19:00" }],
      duration: 50,
      unitsPerLesson: 2,
    });

    expect(res.affordableLessons).toBe(2);
    expect(res.slots).toHaveLength(2);
    expect(res.remainingUnitsAfter).toBe(1);
    expect(res.unfilledLessons).toBe(0);
  });

  it("自动扣除已排未扣课占用与共享课包余额后计算可约节数", () => {
    const state = createSeed();
    state.leaves = [];
    const teacher = state.teachers[0];
    const otherTeacher = state.teachers[1];
    const student = state.students[0];
    const peer = state.students[1];
    state.orders = [
      {
        id: "shared-ord-1",
        balance: 6,
        units: 6,
        studentIds: [student.id, peer.id],
        date: DEMO_TODAY,
        kind: "购课",
        channel: student.channel,
        project: student.project,
      },
    ];
    state.lessons = [
      {
        id: "reserved-peer",
        studentId: peer.id,
        orderId: "shared-ord-1",
        teacherId: otherTeacher.id,
        date: addDays(DEMO_TODAY, 1),
        time: "10:00",
        duration: 25,
        plannedUnits: 1,
        kind: "固定课",
        status: "未开始",
        attendance: "正常",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Wonders G1",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
    ];

    const res = expandTeacherFixedRemainingSlots(state, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: [{ date: addDays(DEMO_TODAY, 2), time: "18:00" }],
      duration: 50,
      unitsPerLesson: 2,
    });

    // 共享余额 6 - 1 占用 = 5 可用；50 分钟每节 2 课时 -> 最多约 2 节
    expect(res.affordableLessons).toBe(2);
    expect(res.slots).toHaveLength(2);
    expect(res.remainingUnitsAfter).toBe(1);
  });

  it("遇老师已有课、老师请假、学员已有课冲突时自动跳过并向后续周顺延补齐", () => {
    const state = createSeed();
    state.orders = [];
    const teacher = state.teachers[0];
    const otherTeacher = state.teachers[1];
    const student = state.students[0];
    const otherStudent = state.students[2];
    student.balance = 4; // 含 w4 已占 1 课时，实际可用 3 课时

    const w1 = addDays(DEMO_TODAY, 1);
    const w2 = addDays(w1, 7);
    const w3 = addDays(w1, 14);
    const w4 = addDays(w1, 21);
    const w5 = addDays(w1, 28);
    const w6 = addDays(w1, 35);

    state.lessons = [
      {
        id: "teacher-busy-w2",
        studentId: otherStudent.id,
        teacherId: teacher.id,
        date: w2,
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        kind: "临时课",
        status: "未开始",
        attendance: "正常",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Wonders G1",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
      {
        id: "student-busy-w4",
        studentId: student.id,
        teacherId: otherTeacher.id,
        date: w4,
        time: "18:00",
        duration: 25,
        plannedUnits: 1,
        kind: "临时课",
        status: "未开始",
        attendance: "正常",
        deducted: false,
        sync: "已同步",
        syncReason: "",
        material: "Wonders G1",
        note: "",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        leaveFlag: false,
        conflict: false,
      },
    ];
    state.leaves = [
      {
        id: "leave-w3",
        teacherId: teacher.id,
        start: `${w3}T17:00`,
        end: `${w3}T20:00`,
        reason: "事假",
        status: "已登记",
      },
    ];

    const res = expandTeacherFixedRemainingSlots(state, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: [{ date: w1, time: "18:00" }],
      duration: 25,
      unitsPerLesson: 1,
    });

    expect(res.slots).toEqual([
      { date: w1, time: "18:00" },
      { date: w5, time: "18:00" },
      { date: w6, time: "18:00" },
    ]);
    expect(res.skipped).toEqual([
      { date: w2, time: "18:00", reasons: ["老师这个时间已经有课"] },
      { date: w3, time: "18:00", reasons: ["老师这段时间请假"] },
      { date: w4, time: "18:00", reasons: ["学员这个时间已经有课"] },
    ]);
    expect(res.unfilledLessons).toBe(0);
  });

  it("连续不可排达到扫描上限时安全退出并报告未排满节数", () => {
    const state = createSeed();
    state.orders = [];
    state.lessons = [];
    const teacher = state.teachers[0];
    const student = state.students[0];
    student.balance = 5;

    const w1 = addDays(DEMO_TODAY, 1);
    state.leaves = [
      {
        id: "long-leave",
        teacherId: teacher.id,
        start: addDays(w1, 7),
        end: addDays(w1, 365),
        reason: "长假",
        status: "已登记",
      },
    ];

    const res = expandTeacherFixedRemainingSlots(state, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: [{ date: w1, time: "18:00" }],
      duration: 25,
      unitsPerLesson: 1,
      maxEmptyWeeks: 4,
    });

    expect(res.slots).toEqual([{ date: w1, time: "18:00" }]);
    expect(res.hitScanLimit).toBe(true);
    expect(res.skipped).toHaveLength(4);
    expect(res.unfilledLessons).toBe(4);
  });
});

describe("按学员排课 - 自定义固定课按剩余课时约完展开算法", () => {
  it("支持多老师分轨按时间先后交替展开，各自校验冲突并记录对应老师", () => {
    const state = createSeed();
    state.orders = [];
    state.lessons = [];
    state.leaves = [];
    const teacherA = state.teachers[0];
    const teacherB = state.teachers[1];
    teacherA.status = "在职";
    teacherA.availabilityFrom = "";
    teacherA.availability = [{ day: 1, start: "18:00", end: "20:00" }];
    teacherB.status = "在职";
    teacherB.availabilityFrom = "";
    teacherB.availability = [{ day: 3, start: "18:00", end: "20:00" }];
    const student = state.students[0];
    student.balance = 5;

    const mon = addDays(
      DEMO_TODAY,
      (1 - new Date(`${DEMO_TODAY}T12:00:00+08:00`).getUTCDay() + 7) % 7,
    );
    const wed = addDays(mon, 2);
    const monW2 = addDays(mon, 7);
    const wedW2 = addDays(wed, 7);
    const monW3 = addDays(mon, 14);
    const wedW3 = addDays(wed, 14);

    // 老师 A 第 2 周周一请假；老师 B 正常
    state.leaves.push({
      id: "leave-a-w2",
      teacherId: teacherA.id,
      start: `${monW2}T17:00`,
      end: `${monW2}T20:00`,
      reason: "请假",
      status: "已登记",
    });

    const res = expandStudentCustomFixedRemainingSlots(state, {
      studentId: student.id,
      baseSlots: [
        { date: mon, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
        { date: wed, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
      ],
      duration: 25,
      unitsPerLesson: 1,
    });

    expect(res.affordableLessons).toBe(5);
    expect(res.slots).toEqual([
      { date: mon, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
      { date: wed, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
      { date: wedW2, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
      { date: monW3, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
      { date: wedW3, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
    ]);
    expect(res.skipped).toEqual([
      {
        date: monW2,
        time: "18:00",
        teacherId: teacherA.id,
        reasons: ["老师这段时间请假"],
      },
    ]);
    expect(res.unfilledLessons).toBe(0);
    expect(res.remainingUnitsAfter).toBe(0);
  });

  it("兼容已重复排好的多周基准，且保留显式指定的单周代课老师", () => {
    const state = createSeed();
    state.orders = [];
    state.lessons = [];
    state.leaves = [];
    const teacherA = state.teachers[0];
    const teacherB = state.teachers[1];
    teacherA.status = "在职";
    teacherA.availabilityFrom = "";
    teacherA.availability = [{ day: 1, start: "18:00", end: "20:00" }];
    teacherB.status = "在职";
    teacherB.availabilityFrom = "";
    teacherB.availability = [{ day: 1, start: "18:00", end: "20:00" }];
    const student = state.students[0];
    student.balance = 4;

    const mon = addDays(
      DEMO_TODAY,
      (1 - new Date(`${DEMO_TODAY}T12:00:00+08:00`).getUTCDay() + 7) % 7,
    );
    const monW2 = addDays(mon, 7);
    const monW3 = addDays(mon, 14);
    const monW4 = addDays(mon, 21);

    // 老师 A 第 2 周请假，用户在第 2 周手动选了老师 B 代课
    state.leaves.push({
      id: "leave-a-w2-sub",
      teacherId: teacherA.id,
      start: `${monW2}T17:00`,
      end: `${monW2}T20:00`,
      reason: "请假",
      status: "已登记",
    });

    const res = expandStudentCustomFixedRemainingSlots(state, {
      studentId: student.id,
      baseSlots: [
        { date: mon, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
        { date: monW2, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
      ],
      duration: 25,
      unitsPerLesson: 1,
    });

    expect(res.slots).toEqual([
      { date: mon, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
      { date: monW2, time: "18:00", teacherId: teacherB.id, material: "Power Up 1" },
      { date: monW3, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
      { date: monW4, time: "18:00", teacherId: teacherA.id, material: "Power Up 1" },
    ]);
    expect(res.skipped).toEqual([]);
  });
});
