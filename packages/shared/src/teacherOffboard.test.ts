import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition, isAvailable } from "./domain";
import {
  teacherOffboardImpact,
  teacherOffboardImpactDetails,
  teacherOffboardPreview,
  processDueTeacherOffboardings,
  refreshOffboardRebooking,
} from "./teacherOffboard";
import { getStudentSummary } from "./studentSummary";
import { DEMO_TODAY, stateSchema } from "./model";
import { schedulingAccountIssue } from "./packageBalances";
import { halfMonthStatement } from "./halfMonthPayroll";
import { getScheduleCredits } from "./scheduleCredits";
import { getFixedSchedulePlans } from "./fixedPlans";
import { assertCommandAccess, scopeState } from "./access";
import { getStudentScheduleProgress } from "./scheduling";

function fixture() {
  const data = bindSchedulingStaff(createSeed());
  data.students = data.students.slice(0, 3);
  data.tasks = [];
  data.leaves = [];
  for (const s of data.students) {
    s.teacherId = "t1";
    s.teacherName = "Carol";
    s.status = "在读";
    s.scheduleIntent = null;
  }
  data.classInAccounts = data.students.map((s, index) => ({
    id: `a${index}`,
    uid: `${index + 101}`,
    phone: "",
    studentIds: [s.id],
  }));
  const [a, b] = data.students;
  const sample = data.lessons[0];
  data.lessons = [
    {
      ...sample,
      id: "a1",
      studentId: a.id,
      teacherId: "t1",
      date: "2099-01-02",
      time: "19:00",
      duration: 25,
      status: "未开始",
      deducted: false,
    },
    {
      ...sample,
      id: "a2",
      studentId: a.id,
      teacherId: "t1",
      date: "2099-01-03",
      time: "19:00",
      duration: 25,
      status: "未开始",
      deducted: false,
    },
    {
      ...sample,
      id: "b-other",
      studentId: b.id,
      teacherId: "t2",
      date: "2099-01-04",
      time: "19:00",
      duration: 25,
      status: "未开始",
      deducted: false,
    },
    {
      ...sample,
      id: "history",
      studentId: a.id,
      teacherId: "t1",
      date: "2026-01-01",
      status: "已完成",
    },
  ];
  data.slotLocks = ["t1", "t2"].map((teacherId) => ({
    studentId: b.id,
    teacherId,
    date: "2099-01-05",
    time: "19:00",
    duration: 25,
    operator: "教务",
    expiresAt: "2099-01-06",
  }));
  return data;
}

const completeOffboard = (
  data: ReturnType<typeof fixture>,
  effectiveDate?: string,
) => {
  let next = transition(data, {
    type: "teacher.offboard",
    teacherId: "t1",
    reason: "个人原因",
    effectiveDate,
  }).data;
  const notices =
    next.teachers.find((t) => t.id === "t1")?.offboarding?.studentNotices ?? [];
  for (const notice of notices) {
    next = transition(next, {
      type: "teacher.offboard.notifyStudent",
      teacherId: "t1",
      studentId: notice.studentId,
      notified: true,
    }).data;
  }
  return next;
};

it("两阶段离职：仅未结束课程学员需勾选通知，全部通知后离职生效并支持幂等重提", () => {
  const before = fixture();
  expect(teacherOffboardImpact(before, "t1").students).toHaveLength(3);
  expect(teacherOffboardImpact(before, "t1").lessons).toHaveLength(2);
  expect(teacherOffboardImpactDetails(before, "t1").noticeStudents.map((s) => s.id)).toEqual([
    before.students[0].id,
  ]);

  const requested = transition(before, {
    type: "teacher.offboard",
    teacherId: "t1",
    reason: "个人原因",
  }).data;
  const tRequested = requested.teachers.find((t) => t.id === "t1")!;
  expect(tRequested.status).toBe("待离职");
  expect(tRequested.payrollEndDate).toBe(DEMO_TODAY);
  expect(tRequested.offboarding).toMatchObject({
    status: "pending_notice",
    effectiveDate: DEMO_TODAY,
    reason: "个人原因",
  });
  expect(tRequested.offboarding?.studentNotices).toHaveLength(1);
  expect(tRequested.offboarding?.studentNotices[0]).toMatchObject({
    studentId: before.students[0].id,
    initialUnstartedLessons: 2,
    notified: false,
  });
  // Before notice completed, lessons are NOT yet cancelled and students stay bound
  expect(requested.lessons.slice(0, 2).map((l) => l.status)).toEqual(["未开始", "未开始"]);
  expect(requested.students.map((s) => s.teacherId)).toEqual(["t1", "t1", "t1"]);
  // Teacher receives offboarding request message in messages inbox
  expect(
    requested.teacherMessages.some(
      (m) => m.teacherId === "t1" && m.relatedId?.startsWith("offboard-request:"),
    ),
  ).toBe(true);
  // Ops receives offboard-notice task with effectiveDate
  const noticeTask = requested.tasks.find(
    (task) => task.sourceId === "offboard-notice:t1",
  );
  expect(noticeTask).toBeTruthy();
  expect(noticeTask?.title).toContain(DEMO_TODAY);

  // Check off the student notice -> effectiveDate === DEMO_TODAY and remaining lessons are > DEMO_TODAY,
  // wait: remaining lessons in fixture are on 2099-01-02/03 (> effectiveDate), so they get cancelled and teacher completes offboarding immediately!
  const after = transition(requested, {
    type: "teacher.offboard.notifyStudent",
    teacherId: "t1",
    studentId: before.students[0].id,
    notified: true,
  }).data;
  expect(after.teachers.find((t) => t.id === "t1")?.status).toBe("已离职");
  expect(after.students.map((s) => s.teacherId)).toEqual(["", "", ""]);
  expect(after.students.map((s) => s.status)).toEqual(["待排课", "在读", "待排课"]);
  expect(after.lessons.slice(0, 2).map((l) => l.status)).toEqual(["已取消", "已取消"]);
  expect(after.lessons.slice(2)).toEqual(before.lessons.slice(2));
  expect(after.slotLocks).toEqual([before.slotLocks![1]]);
  expect(after.tasks.filter((t) => t.sourceId === "offboard:t1")).toHaveLength(3);
  expect(after.tasks.find((t) => t.sourceId === "offboard-notice:t1")?.status).toBe("已完成");
  expect(getStudentSummary(after, after.students[1].id).teacher.id).toBe("t2");
  expect(getStudentSummary(after, after.students[0].id).scheduleText).toBe("");
  expect(after.students.map((s) => s.balance)).toEqual(before.students.map((s) => s.balance));
  expect(stateSchema.parse(after).tasks).toEqual(after.tasks);

  // Idempotent repeat submit on already offboarded teacher
  expect(
    transition(after, { type: "teacher.offboard", teacherId: "t1", reason: "重复" }).data,
  ).toMatchObject({
    tasks: after.tasks,
    students: after.students,
    lessons: after.lessons,
  });
});

it.each(["停课", "结课", "退费"] as const)(
  "%s学员清理关系但不自动恢复学习",
  (status) => {
    const data = fixture();
    data.students.forEach((s) => (s.status = status));
    const after = completeOffboard(data);
    expect(
      after.students.every((s) => s.status === status && !s.teacherId),
    ).toBe(true);
    expect(after.tasks.filter((t) => t.sourceId === "offboard:t1")).toHaveLength(0);
    expect(after.lessons[0].status).toBe("已取消");
  },
);

it("无学员无课程时统计为空；绑定未预约无需勾选通知", () => {
  const data = fixture();
  data.lessons = [];
  data.slotLocks = [];
  expect(teacherOffboardImpact(data, "t1").students).toHaveLength(3);
  expect(teacherOffboardPreview(data, "t1")).toMatchObject({
    unstartedLessonCount: 0,
    noticeStudentCount: 0,
    boundOnlyStudentCount: 3,
  });
  data.students.forEach((s) => (s.teacherId = ""));
  expect(teacherOffboardImpact(data, "t1")).toEqual({
    students: [],
    lessons: [],
  });
});

it("取消失败仍保留占位及预约额度，取消确认后才允许重新预约", () => {
  const data = completeOffboard(fixture());
  data.lessons[0].syncState = "failed";
  const s = data.students[0];
  expect(schedulingAccountIssue(data, s.id)).toContain("取消尚未确认");
  expect(
    isAvailable(
      data,
      "t2",
      "2099-01-02",
      "19:00",
      25,
      s.id,
      undefined,
      true,
      true,
    ),
  ).toContain("学员这个时间已经有课");
  const pending = getScheduleCredits(data, s.id, 0, 1).available;
  data.lessons[0].syncState = "completed";
  expect(schedulingAccountIssue(data, s.id)).toBe("");
  expect(getScheduleCredits(data, s.id, 0, 1).available).toBeGreaterThan(
    pending,
  );
});

it("补排两节不会只约一节就结束，需全部同步成功才完成待办", () => {
  let data = completeOffboard(fixture());
  const s = data.students[0];
  const teacher = data.teachers.find((t) => t.id === "t2")!;
  teacher.team = "B队";
  teacher.status = "在职";
  teacher.trained = true;
  teacher.availabilityFrom = "";
  const schedule = (date: string) => {
    data = transition(data, {
      type: "lesson.schedule",
      studentId: s.id,
      teacherId: "t2",
      scheduleRevision: 1,
      slots: [{ date, time: "20:00" }],
      duration: 25,
      kind: "临时课",
      schedulingMode: "flex",
      material: s.material,
      confirmedTeacher: true,
    }).data;
  };
  schedule("2099-01-10");
  expect(data.tasks.find((t) => t.sourceId === "offboard:t1" && t.studentId === s.id)?.status).toBe("待处理");
  schedule("2099-01-11");
  const replacement = data.lessons.at(-1)!;
  replacement.syncState = "failed";
  refreshOffboardRebooking(data);
  expect(data.tasks.find((t) => t.sourceId === "offboard:t1" && t.studentId === s.id)?.status).toBe("待处理");
  replacement.syncState = "completed";
  refreshOffboardRebooking(data);
  expect(data.tasks.find((t) => t.sourceId === "offboard:t1" && t.studentId === s.id)?.status).toBe("已完成");
  expect(data.students[0].status).toBe("在读");
  expect(getStudentSummary(data, s.id).teacher.id).toBe("t2");
});

describe("选项 A：按日生效、立即停排、OP 底薪截止、撤销改期与权限矩阵", () => {
  it("一旦发起离职（待离职），无论离职生效时间如何立即禁止参与任何排课", () => {
    const data = fixture();
    const s = data.students[2];
    s.status = "待排课";
    s.scheduleIntent = {
      mode: "fixed",
      startDate: "2026-11-02",
      weeks: 2,
      duration: 25,
      frequency: 1,
      windows: [{ day: 1, start: "19:00", end: "20:00" }],
      materialIds: data.teachers[0].materialIds,
    };
    const requested = transition(data, {
      type: "teacher.offboard",
      teacherId: "t1",
      effectiveDate: "2026-11-20",
      reason: "未来离职",
    }).data;
    expect(requested.teachers.find((t) => t.id === "t1")?.status).toBe("待离职");
    // Direct scheduling blocked even before 2026-11-20
    expect(
      isAvailable(requested, "t1", "2026-11-02", "19:00", 25, s.id, undefined, true, true).join(" "),
    ).toContain("已发起离职");
    // Fixed plan recommendation excludes t1 immediately
    const recs = getFixedSchedulePlans(requested, s.id, s.scheduleIntent);
    expect(recs.some((r) => r.primaryTeacherId === "t1")).toBe(false);
  });

  it("选择未来生效日：通知完仅取消生效日后的课程，保留生效日及之前课程并照常计薪，到期后自动正式离职并停用账号", () => {
    let data = fixture();
    const teacher = data.teachers.find((t) => t.id === "t1")!;
    Object.assign(teacher, {
      payMode: "OP",
      rate: 180,
      availabilityFrom: "2026-11-01",
      availability: [{ day: 1, start: "19:00", end: "19:30" }],
    });
    data.officePayRates = { [teacher.so]: 60 };
    data = transition(data, {
      type: "teacher.account.create",
      teacherId: "t1",
      login: "carol.scheduled",
    }).data;

    // Add a lesson on 2026-11-10 (<= effectiveDate 2026-11-16) and keep 2099-01-02 (> effectiveDate)
    const [a, b] = data.students;
    b.teacherId = "t2"; // make b a multi-teacher student with an unstarted lesson under t1
    data.lessons.push({
      ...data.lessons[0],
      id: "before-cutoff",
      studentId: b.id,
      teacherId: "t1",
      date: "2026-11-10",
      time: "19:00",
      duration: 25,
      status: "未开始",
      deducted: false,
    });

    expect(() =>
      transition(data, {
        type: "teacher.offboard",
        teacherId: "t1",
        effectiveDate: "2025-01-01",
        reason: "无效日期",
      }),
    ).toThrow(/今天/);

    // Step 1: TM submits offboard for 2026-11-16 -> pending_notice for both a and b (multi-teacher student included)
    let state = transition(data, {
      type: "teacher.offboard",
      teacherId: "t1",
      effectiveDate: "2026-11-16",
      reason: "个人规划",
    }).data;
    const tPending = state.teachers.find((t) => t.id === "t1")!;
    expect(tPending.status).toBe("待离职");
    expect(tPending.offboarding?.status).toBe("pending_notice");
    expect(tPending.offboarding?.studentNotices.map((n) => n.studentId).sort()).toEqual(
      [a.id, b.id].sort(),
    );

    // Step 2: Ops notifies both students -> transitions to scheduled (NOT yet 已离职)
    state = transition(state, {
      type: "teacher.offboard.notifyStudent",
      teacherId: "t1",
      studentId: a.id,
      notified: true,
    }).data;
    expect(state.teachers.find((t) => t.id === "t1")?.offboarding?.status).toBe("pending_notice");
    state = transition(state, {
      type: "teacher.offboard.notifyStudent",
      teacherId: "t1",
      studentId: b.id,
      notified: true,
    }).data;

    const tScheduled = state.teachers.find((t) => t.id === "t1")!;
    expect(tScheduled.status).toBe("待离职");
    expect(tScheduled.offboarding?.status).toBe("scheduled");
    expect(tScheduled.payrollEndDate).toBe("2026-11-16");
    // Lessons > 2026-11-16 cancelled; lesson on 2026-11-10 kept
    expect(state.lessons.find((l) => l.id === "a1")?.status).toBe("已取消");
    expect(state.lessons.find((l) => l.id === "before-cutoff")?.status).toBe("未开始");
    // Account stays enabled while scheduled
    expect(state.accounts.find((acc) => acc.teacherId === "t1")?.enabled).toBe(true);
    // Teacher received scheduled message
    expect(
      state.teacherMessages.some(
        (m) => m.teacherId === "t1" && m.relatedId?.startsWith("offboard-scheduled:"),
      ),
    ).toBe(true);
    // OP fixed pay counts up to 2026-11-16 inclusive
    const base = (period: string) =>
      halfMonthStatement(state, tScheduled, period)
        .rows.filter((r) => r.category === "底薪")
        .map((r) => [r.date, r.teacher, r.office]);
    expect(base("2026-11-1")).toEqual([["2026-11-02", 180, 60], ["2026-11-09", 180, 60]]);
    expect(base("2026-11-2")).toEqual([["2026-11-16", 180, 60]]);

    // On 2026-11-16 23:00 (still <= effectiveDate), processDueTeacherOffboardings does NOT finalize yet
    const onCutoff = processDueTeacherOffboardings(
      state,
      Date.parse("2026-11-16T23:00:00+08:00"),
      getStudentScheduleProgress,
    );
    expect(onCutoff).toBe(state);

    // On 2026-11-17 00:05 (> effectiveDate), processDueTeacherOffboardings finalizes automatically
    const completed = processDueTeacherOffboardings(
      state,
      Date.parse("2026-11-17T00:05:00+08:00"),
      getStudentScheduleProgress,
    );
    const tDone = completed.teachers.find((t) => t.id === "t1")!;
    expect(tDone.status).toBe("已离职");
    expect(tDone.offboarding?.status).toBe("completed");
    expect(completed.accounts.find((acc) => acc.teacherId === "t1")?.enabled).toBe(false);
    expect(completed.students.find((s) => s.id === a.id)?.teacherId).toBe("");
    expect(
      completed.teacherMessages.some(
        (m) => m.teacherId === "t1" && m.relatedId?.startsWith("offboard-completed:"),
      ),
    ).toBe(true);
    // Student a already had an offboard:t1 rebooking task from scheduled stage; verify not duplicated
    expect(
      completed.tasks.filter((t) => t.sourceId === "offboard:t1" && t.studentId === a.id),
    ).toHaveLength(1);
  });

  it("正式生效前支持 TM 修改生效时间（提前补取消课/锁账拦截）与撤销离职申请", () => {
    let data = fixture();
    // Lesson on 2026-11-18
    data.lessons.push({
      ...data.lessons[0],
      id: "mid-lesson",
      studentId: data.students[0].id,
      teacherId: "t1",
      date: "2026-11-18",
      time: "19:00",
      duration: 25,
      status: "未开始",
      deducted: false,
    });
    // Initiate with effectiveDate 2026-11-25 and notify
    let state = completeOffboard(data, "2026-11-25");
    expect(state.teachers.find((t) => t.id === "t1")?.offboarding?.status).toBe("scheduled");
    expect(state.lessons.find((l) => l.id === "mid-lesson")?.status).toBe("未开始");

    // Advance effectiveDate to 2026-11-15 -> cancels 2026-11-18 lesson
    state = transition(state, {
      type: "teacher.offboard.update",
      teacherId: "t1",
      effectiveDate: "2026-11-15",
      reason: "提前离职",
    }).data;
    expect(state.teachers.find((t) => t.id === "t1")?.payrollEndDate).toBe("2026-11-15");
    expect(state.lessons.find((l) => l.id === "mid-lesson")?.status).toBe("已取消");
    expect(
      state.teacherMessages.some(
        (m) => m.teacherId === "t1" && m.relatedId?.startsWith("offboard-updated:"),
      ),
    ).toBe(true);

    // Locked payroll period blocks updating date
    state.halfMonthPayroll = [
      {
        id: "hm1",
        teacherId: "t1",
        period: "2026-11-1",
        status: "已确认",
        adjustments: [],
      } as NonNullable<typeof state.halfMonthPayroll>[number],
    ];
    expect(() =>
      transition(state, {
        type: "teacher.offboard.update",
        teacherId: "t1",
        effectiveDate: "2026-11-20",
      }),
    ).toThrow(/工资单已确认/);
    state.halfMonthPayroll = [];

    // Cancel offboarding restores 在职 and allows scheduling again
    const cancelled = transition(state, {
      type: "teacher.offboard.cancel",
      teacherId: "t1",
      reason: "老师挽留成功",
    }).data;
    const tRestored = cancelled.teachers.find((t) => t.id === "t1")!;
    expect(tRestored.status).toBe("在职");
    expect(tRestored.offboarding).toBeUndefined();
    expect(tRestored.payrollEndDate).toBeUndefined();
    expect(
      cancelled.teacherMessages.some(
        (m) => m.teacherId === "t1" && m.relatedId?.startsWith("offboard-cancelled:"),
      ),
    ).toBe(true);
    expect(
      isAvailable(cancelled, "t1", "2026-11-20", "19:00", 25, data.students[0].id, undefined, true, true),
    ).toEqual([]);
  });

  it("权限与跨组脱敏：TM 不可代勾，同队 CS 可看离职老师且跨组保留准确总进度，外队不可见", () => {
    const data = createSeed();
    const tTarget = data.teachers.find((t) => t.team === "A队")!;
    const tm = data.accounts.find((a) => a.roleId === "tm" && a.enabled)!;
    tTarget.tmAccountId = tm.id;
    const opsA = { ...data.accounts.find((a) => a.id === "u2")!, scope: "本组" }; // Rita A队 二组
    const opsB = data.accounts.find((a) => a.id === "u3")!; // Roma B队 一组
    const admin = data.accounts.find((a) => a.roleId === "admin" && a.enabled)!;
    const idxA = data.accounts.findIndex((a) => a.id === "u2");
    data.accounts[idxA] = opsA;

    // Add a second ops in A队 二组 to verify owner-only restriction vs ops_lead
    const peerOpsA = {
      ...opsA,
      id: "u-peer-a",
      name: "PeerOps",
      phone: "13800009999",
    };
    const leadA = {
      ...opsA,
      id: "u-lead-a",
      name: "LeadOpsA",
      roleId: "ops_lead",
      phone: "13800008888",
    };
    data.accounts.push(peerOpsA, leadA);

    const sA = data.students[0];
    sA.owner = opsA.name;
    sA.ownerAccountId = opsA.id;
    const sB = data.students[1];
    sB.owner = opsB.name;
    sB.ownerAccountId = opsB.id;

    const sample = data.lessons[0];
    data.lessons = [
      { ...sample, id: "la", studentId: sA.id, teacherId: tTarget.id, date: "2099-01-02", time: "19:00", status: "未开始" },
      { ...sample, id: "lb", studentId: sB.id, teacherId: tTarget.id, date: "2099-01-03", time: "19:00", status: "未开始" },
    ];

    const state = transition(data, {
      type: "teacher.offboard",
      teacherId: tTarget.id,
      effectiveDate: "2026-11-20",
      reason: "跨组权限验证",
    }).data;

    const notifyCmdA = {
      type: "teacher.offboard.notifyStudent" as const,
      teacherId: tTarget.id,
      studentId: sA.id,
      notified: true,
    };

    // TM blocked
    expect(() =>
      assertCommandAccess(state, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, notifyCmdA),
    ).toThrow(/负责教务/);
    // Peer ops in same group allowed to help handle offboard notice
    expect(() =>
      assertCommandAccess(state, { accountId: peerOpsA.id, roleId: peerOpsA.roleId, name: peerOpsA.name }, notifyCmdA),
    ).not.toThrow();
    // Other group ops allowed to help handle offboard notice (delegated standby)
    expect(() =>
      assertCommandAccess(state, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, notifyCmdA),
    ).not.toThrow();
    // Owner ops allowed
    expect(() =>
      assertCommandAccess(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, notifyCmdA),
    ).not.toThrow();
    // Same group ops_lead allowed
    expect(() =>
      assertCommandAccess(state, { accountId: leadA.id, roleId: leadA.roleId, name: leadA.name }, notifyCmdA),
    ).not.toThrow();
    // Admin allowed
    expect(() =>
      assertCommandAccess(state, { accountId: admin.id, roleId: admin.roleId, name: admin.name }, notifyCmdA),
    ).not.toThrow();

    // Cross-group masking in scopeState preserves total progress while masking studentName for same-team CS
    const scopedOpsA = scopeState(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name });
    const scopedTarget = scopedOpsA.teachers.find((t) => t.id === tTarget.id)!;
    expect(scopedTarget.offboarding?.totalNoticeCount).toBe(2);
    expect(scopedTarget.offboarding?.notifiedNoticeCount).toBe(0);
    expect(scopedTarget.offboarding?.studentNotices.find((n) => n.studentId === sB.id)?.studentName).toBe(
      "其他组学员",
    );
    expect(scopedTarget.offboarding?.studentNotices.find((n) => n.studentId === sA.id)?.studentName).toBe(
      sA.name,
    );

    // Other-team CS does not see A队 teacher
    const scopedOpsB = scopeState(state, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name });
    expect(scopedOpsB.teachers.some((t) => t.id === tTarget.id)).toBe(false);
  });
});
