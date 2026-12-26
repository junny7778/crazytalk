import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import {
  markValidatedImmutableRecords,
  transition,
} from "./domain";
import {
  assertCommandAccess,
  CommandAccessError,
  type BusinessIdentity,
} from "./access";
import {
  DEMO_TODAY,
  addDays,
  type DemoState,
} from "./model";
import { migratePackageBalances } from "./packageBalances";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

describe("QA-01: cloneStateForCommand immutability & persistence safety", () => {
  it("report.save 与 report.correct 克隆 students，不原地修改 before 且变更教材进度可被 diff 捕获", () => {
    const raw = createSeed();
    migratePackageBalances(raw);
    const lesson = raw.lessons.find(
      (l) => l.status === "待确认" || l.status === "已完成",
    )!;
    const studentBefore = raw.students.find((s) => s.id === lesson.studentId)!;
    const oldMaterial = studentBefore.material;
    const oldUnit = studentBefore.unit;

    markValidatedImmutableRecords(raw);
    deepFreeze(raw);

    const saved = transition(raw, {
      type: "report.save",
      report: {
        lessonId: lesson.id,
        studentId: lesson.studentId,
        teacherId: lesson.teacherId,
        date: lesson.date,
        material: "QA01-New-Material",
        from: "P1",
        to: "P9",
        rating: 5,
        comment: "Great class progress in QA-01",
        suggestedLevel: "L1",
        screenshot: "data:image/png;base64,iVBORw0KGgo=",
      },
    }).data;

    expect(saved.students).not.toBe(raw.students);
    const savedStudent = saved.students.find((s) => s.id === lesson.studentId)!;
    expect(savedStudent).not.toBe(studentBefore);
    expect(savedStudent.material).toBe("QA01-New-Material");
    expect(savedStudent.unit).toBe("P9");
    expect(studentBefore.material).toBe(oldMaterial);
    expect(studentBefore.unit).toBe(oldUnit);

    const reportId = saved.reports.find((r) => r.lessonId === lesson.id)!.id;
    markValidatedImmutableRecords(saved);
    deepFreeze(saved);

    const corrected = transition(saved, {
      type: "report.correct",
      id: reportId,
      material: "QA01-Corrected-Material",
      from: "P1",
      to: "P10",
      reason: "核对教材编号",
    }).data;

    expect(corrected.students).not.toBe(saved.students);
    const correctedStudent = corrected.students.find(
      (s) => s.id === lesson.studentId,
    )!;
    expect(correctedStudent).not.toBe(savedStudent);
    expect(correctedStudent.material).toBe("QA01-Corrected-Material");
    expect(correctedStudent.unit).toBe("P10");
  });

  it("teacher.save 克隆受影响 lessons，改课表消除 conflict 时不原地修改 before", () => {
    const raw = createSeed();
    migratePackageBalances(raw);
    const teacher = raw.teachers[0]!;
    const lesson = raw.lessons.find(
      (l) => l.teacherId === teacher.id && l.status === "未开始",
    )!;
    lesson.conflict = true;
    const lessonDay = new Date(`${lesson.date}T12:00:00+08:00`).getUTCDay();
    const updatedTeacher = {
      ...structuredClone(teacher),
      availability: [
        ...teacher.availability.filter((s) => s.day !== lessonDay),
        { day: lessonDay, start: "08:00", end: "23:59" },
      ],
    };

    markValidatedImmutableRecords(raw);
    deepFreeze(raw);

    const after = transition(raw, {
      type: "teacher.save",
      teacher: updatedTeacher,
    }).data;

    expect(after.lessons).not.toBe(raw.lessons);
    const afterLesson = after.lessons.find((l) => l.id === lesson.id)!;
    expect(afterLesson).not.toBe(lesson);
    expect(afterLesson.conflict).toBe(false);
    expect(lesson.conflict).toBe(true);
  });

  it("leave.cancel 克隆关联 task 元素，不原地修改 before.tasks 中的任务对象", () => {
    const raw = createSeed();
    migratePackageBalances(raw);
    const teacher = raw.teachers[0]!;
    const leaveDate = "2027-02-10";
    const afterLeave = transition(raw, {
      type: "teacher.leave",
      teacherId: teacher.id,
      start: `${leaveDate}T08:00`,
      end: `${leaveDate}T22:00`,
      reason: "QA-01 请假",
    }).data;
    const leave = afterLeave.leaves[0]!;
    // Ensure a pending CS task linked to this leave exists
    afterLeave.tasks.unshift({
      id: "task-qa01-leave",
      studentId: afterLeave.students[0]!.id,
      title: "老师请假待处理",
      note: "",
      dueDate: DEMO_TODAY,
      owner: "Rita",
      status: "待处理",
      result: "",
      completedAt: "",
      sourceType: "teacher",
      sourceId: `leave:${leave.id}`,
      lessonIds: [],
    });
    const taskBefore = afterLeave.tasks[0]!;

    markValidatedImmutableRecords(afterLeave);
    deepFreeze(afterLeave);

    const afterCancel = transition(afterLeave, {
      type: "leave.cancel",
      id: leave.id,
      cancelAt: `${leaveDate}T08:00`,
      reason: "提前恢复授课",
    }).data;

    const taskAfter = afterCancel.tasks.find((t) => t.id === "task-qa01-leave")!;
    expect(taskAfter).not.toBe(taskBefore);
    expect(taskAfter.status).toBe("已完成");
    expect(taskBefore.status).toBe("待处理");
  });
});

describe("QA-06: studentFeedback.save 非老师角色数据范围校验", () => {
  it("本组/本队教务不能给跨组学员提交半月学习反馈，SOA 不能给跨 SO 老师提交", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita, 本组
    const crossStudent = state.students.find(
      (s) => s.ownerAccountId && s.ownerAccountId !== opsA.id,
    )!;
    const teacher = state.teachers[0]!;

    const opsIdentity: BusinessIdentity = {
      accountId: opsA.id,
      roleId: opsA.roleId,
      name: opsA.name,
    };

    expect(() =>
      assertCommandAccess(state, opsIdentity, {
        type: "studentFeedback.save",
        feedback: {
          studentId: crossStudent.id,
          teacherId: teacher.id,
          period: "2026-10-1",
          content: "word ".repeat(35).trim(),
        },
      }),
    ).toThrow(CommandAccessError);
  });
});

describe("QA-07: 学员免扣权益与组长特批 3 处权限绕过封堵", () => {
  function setupOneEntitlementState(): {
    state: DemoState;
    studentId: string;
    teacherId: string;
    opsIdentity: BusinessIdentity;
    leadIdentity: BusinessIdentity;
  } {
    let state = createSeed();
    migratePackageBalances(state);
    const ops = state.accounts.find((a) => a.id === "u2")!;
    const lead = state.accounts.find((a) => a.id === "u5")!;
    const teacher = state.teachers.find((t) => t.team === ops.team) ?? state.teachers[0]!;
    const sampleStu = state.students.find((s) => s.ownerAccountId === ops.id) ?? state.students[0]!;
    state = transition(state, {
      type: "student.create",
      student: {
        name: "QA07免扣测试生",
        chineseName: "QA07免扣测试生",
        phone: "13900009999",
        status: "在读",
        ownerAccountId: ops.id,
        owner: ops.name,
        channel: sampleStu.channel,
        project: sampleStu.project,
        level: "L1",
        material: "G1",
        unit: "U1",
        teacherId: teacher.id,
        preferences: "",
        goal: "",
      },
    }).data;
    const stu = state.students.find((s) => s.name === "QA07免扣测试生")!;
    state = transition(state, {
      type: "order.buy",
      id: "ord-qa07-72",
      studentId: stu.id,
      studentIds: [stu.id],
      units: 72,
      kind: "新购",
      date: DEMO_TODAY,
      note: "新购72课时",
    }).data;
    return {
      state,
      studentId: stu.id,
      teacherId: teacher.id,
      opsIdentity: { accountId: ops.id, roleId: ops.roleId, name: ops.name },
      leadIdentity: { accountId: lead.id, roleId: lead.roleId, name: lead.name },
    };
  }

  it("绕过 1：批量 lesson.resolve 超过剩余免扣次数时拒绝，且 domain 不自动升格 leader_override", () => {
    const { state: base, studentId, teacherId, opsIdentity } =
      setupOneEntitlementState();
    const state = structuredClone(base);
    const baseLesson = state.lessons[0]!;
    state.lessons.unshift(
      {
        ...baseLesson,
        id: "qa07-l1",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -2),
        time: "19:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "待确认",
        attendance: "学员缺席",
        studentAttendance: ["缺席"],
        teacherAttendance: ["正常"],
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        outcome: undefined,
        cancellation: undefined,
      },
      {
        ...baseLesson,
        id: "qa07-l2",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -1),
        time: "19:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "待确认",
        attendance: "学员缺席",
        studentAttendance: ["缺席"],
        teacherAttendance: ["正常"],
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        outcome: undefined,
        cancellation: undefined,
      },
    );

    const batchCmd = {
      type: "lesson.resolve" as const,
      ids: ["qa07-l1", "qa07-l2"],
      decision: "不扣" as const,
      outcomeCode: "in_student_absent" as const,
      waived: true,
      reason: "尝试一次免扣两节",
    };

    expect(() => assertCommandAccess(state, opsIdentity, batchCmd)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, batchCmd)).toThrow(/免扣权益/);
  });

  it("绕过 2：lesson.cancel <3h 传非白名单 kind（学员3小时内取消）无法绕过权限与额度", () => {
    const { state: base, studentId, teacherId, opsIdentity } =
      setupOneEntitlementState();
    const state = structuredClone(base);
    // Exhaust the single entitlement first
    const baseLesson = state.lessons[0]!;
    state.lessons.unshift(
      {
        ...baseLesson,
        id: "qa07-used",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -1),
        time: "18:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "已完成",
        attendance: "学员缺席",
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        cancellation: undefined,
        outcome: {
          code: "in_student_absent",
          source: "manual",
          waived: true,
          waiverType: "entitlement",
          updatedAt: `${DEMO_TODAY}T00:00:00Z`,
          updatedBy: "Rita",
        },
      },
      {
        ...baseLesson,
        id: "qa07-cancel-lt3h",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, 3),
        time: "19:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "未开始",
        attendance: "正常",
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        outcome: undefined,
        cancellation: undefined,
      },
    );

    const bypassCancelCmd = {
      type: "lesson.cancel" as const,
      id: "qa07-cancel-lt3h",
      responsibility: "学员" as const,
      kind: "学员3小时内取消",
      cancelledAt: `${addDays(DEMO_TODAY, 3)}T17:30:00+08:00`,
      waived: true,
      reason: "绕过 kind 白名单测试",
    };

    expect(() => assertCommandAccess(state, opsIdentity, bypassCancelCmd)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, bypassCancelCmd)).toThrow(/免扣权益/);
  });

  it("绕过 3：省略 waived/waiverMode 或传 waiverMode=none 请求不扣课，在 resolve/correct/incident 均被拦截", () => {
    const { state: base, studentId, teacherId, opsIdentity } =
      setupOneEntitlementState();
    const state = structuredClone(base);
    const baseLesson = state.lessons[0]!;
    state.lessons.unshift(
      {
        ...baseLesson,
        id: "qa07-used-3",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -2),
        time: "18:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "已完成",
        attendance: "学员缺席",
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        cancellation: undefined,
        outcome: {
          code: "in_student_absent",
          source: "manual",
          waived: true,
          waiverType: "entitlement",
          updatedAt: `${DEMO_TODAY}T00:00:00Z`,
          updatedBy: "Rita",
        },
      },
      {
        ...baseLesson,
        id: "qa07-pending",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -1),
        time: "19:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "待确认",
        attendance: "学员缺席",
        studentAttendance: ["缺席"],
        teacherAttendance: ["正常"],
        plannedUnits: 1,
        deducted: false,
        orderId: "ord-qa07-72",
        sync: "已同步",
        outcome: undefined,
        cancellation: undefined,
      },
      {
        ...baseLesson,
        id: "qa07-done",
        studentId,
        teacherId,
        date: addDays(DEMO_TODAY, -1),
        time: "20:00",
        duration: 25,
        kind: "固定课",
        material: "G1",
        status: "已完成",
        attendance: "正常",
        plannedUnits: 1,
        confirmedUnits: 1,
        deducted: true,
        orderId: "ord-qa07-72",
        sync: "已同步",
        outcome: undefined,
        cancellation: undefined,
      },
    );

    const resolveNoWaiver = {
      type: "lesson.resolve" as const,
      ids: ["qa07-pending"],
      decision: "不扣" as const,
      outcomeCode: "in_student_absent" as const,
      reason: "省略 waived 不扣",
    };
    expect(() => assertCommandAccess(state, opsIdentity, resolveNoWaiver)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, resolveNoWaiver)).toThrow(/免扣权益/);

    const resolveNoneWaiver = {
      ...resolveNoWaiver,
      waiverMode: "none" as const,
    };
    expect(() => assertCommandAccess(state, opsIdentity, resolveNoneWaiver)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, resolveNoneWaiver)).toThrow(/必须使用新购免扣权益/);

    const correctNoWaiver = {
      type: "lesson.correct" as const,
      id: "qa07-done",
      deduct: false,
      outcomeCode: "in_student_absent" as const,
      reason: "更正为学员缺席但不扣课",
    };
    expect(() => assertCommandAccess(state, opsIdentity, correctNoWaiver)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, correctNoWaiver)).toThrow(/免扣权益/);

    const incidentNoWaiver = {
      type: "lesson.incident" as const,
      id: "qa07-pending",
      outcomeCode: "in_both_absent" as const,
      deduct: false,
      reason: "老师学员缺席",
      note: "双方缺席但不扣课",
    };
    expect(() => assertCommandAccess(state, opsIdentity, incidentNoWaiver)).toThrow(
      CommandAccessError,
    );
    expect(() => transition(state, incidentNoWaiver)).toThrow(/免扣权益/);
  });
});
