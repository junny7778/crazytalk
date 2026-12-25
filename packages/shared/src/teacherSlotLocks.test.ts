import { afterEach, describe, expect, it } from "vitest";
import {
  assertCommandAccess,
  CommandAccessError,
  scopeState,
  type BusinessIdentity,
} from "./access";
import { transition } from "./domain";
import { getFixedSchedulePlans } from "./fixedPlans";
import { halfMonthStatement } from "./halfMonthPayroll";
import {
  configureBusinessClock,
  permissionGroups,
  permissionLabels,
  resetBusinessClock,
  staffRoles,
  superAdminRole,
  type DemoState,
} from "./model";
import { getTeacherScheduleMatch } from "./scheduling";
import { createSeed } from "./seed";
import { applyStateDelta } from "./stateDelta";
import {
  expandStudentCustomFixedRemainingSlots,
  expandTeacherFixedRemainingSlots,
} from "./teacherFixedExpansion";
import {
  applyLockSlots,
  applyUnlockAssignSlots,
  applyReleaseSlots,
  evaluateTeacherSlotLock,
  nextActiveSlotLockOccurrence,
  resolveTeacherSlotLock,
  summarizeTeacherSlotLocks,
  TEACHER_SLOT_LOCK_PERMISSION,
} from "./teacherSlotLocks";

function makeSlotLockTestState() {
  const state = createSeed();
  state.lessons = [];
  state.leaves = [];
  state.slotLocks = [];
  state.teacherSlotLocks = [];
  state.teacherSlotLockLogs = [];

  const material = state.catalog.find((c) => c.type === "教材" && c.enabled)!;
  const adminAcc = state.accounts.find((a) => a.roleId === "admin" && a.enabled)!;
  adminAcc.classInUid = "910001";

  const csWang = state.accounts.find((a) => a.roleId === "ops" && a.enabled)!;
  csWang.name = "CS小王";
  csWang.team = "A队";
  csWang.group = "一组";
  csWang.scope = "本队";
  csWang.classInUid = "910002";

  const csLi = {
    id: "acc-cs-li",
    name: "CS小李",
    phone: "13900001112",
    roleId: "ops",
    team: "A队",
    group: "一组",
    scope: "本队",
    enabled: true,
    classInUid: "910003",
  };
  const csOtherTeam = {
    id: "acc-cs-other-team",
    name: "CS异队",
    phone: "13900001113",
    roleId: "ops",
    team: "B队",
    group: "二组",
    scope: "本队",
    enabled: true,
    classInUid: "910004",
  };
  const opsLeadAcc = {
    id: "acc-ops-lead",
    name: "CS组长",
    phone: "13900001114",
    roleId: "ops_lead",
    team: "A队",
    group: "一组",
    scope: "本队",
    enabled: true,
    classInUid: "910005",
  };
  const teacherAcc = {
    id: "acc-teacher-1",
    name: state.teachers[0]!.name,
    phone: "teacher_lock_test",
    roleId: "teacher",
    teacherId: state.teachers[0]!.id,
    scope: "本人",
    enabled: true,
  };
  state.accounts.push(csLi, csOtherTeam, opsLeadAcc, teacherAcc);

  const tmAcc = state.accounts.find((a) => a.roleId === "tm" && a.enabled)!;

  const teacherA = state.teachers[0]!;
  teacherA.status = "在职";
  teacherA.trained = true;
  teacherA.offboarding = undefined;
  teacherA.team = "A队";
  teacherA.tmAccountId = tmAcc.id;
  teacherA.classInUid = "810001";
  teacherA.materialIds = [material.id];
  teacherA.payMode = "OP";
  teacherA.rate = 120;
  teacherA.officeRate = 180;
  teacherA.startDate = "2026-12-01";
  teacherA.availabilityFrom = "";
  teacherA.pendingSchedule = undefined;
  teacherA.payScheduleHistory = [];
  teacherA.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    start: "18:00",
    end: "21:00",
  }));

  const student = state.students[0]!;
  student.status = "在读";
  student.owner = csWang.name;
  student.ownerAccountId = csWang.id;
  student.material = material.name;
  student.materialIds = [material.id];
  student.balance = 30;
  state.orders = [
    {
      id: "ord-slot-lock-1",
      studentIds: [student.id],
      units: 30,
      balance: 30,
      date: "2026-12-01",
      kind: "新购",
      channel: student.channel,
      project: student.project,
    },
  ];
  state.classInAccounts = [
    {
      id: "ci-slot-lock-1",
      phone: "13800002222",
      uid: "710001",
      studentIds: [student.id],
    },
  ];

  const makeIdentity = (acc: {
    id: string;
    roleId: string;
    name: string;
    teacherId?: string;
  }): BusinessIdentity => ({
    accountId: acc.id,
    roleId: acc.roleId,
    name: acc.name,
    ...(acc.teacherId ? { teacherId: acc.teacherId } : {}),
  });

  return {
    state,
    teacher: teacherA,
    student,
    material,
    adminAcc,
    csWang,
    csLi,
    csOtherTeam,
    opsLeadAcc,
    tmAcc,
    teacherAcc,
    adminId: makeIdentity(adminAcc),
    csWangId: makeIdentity(csWang),
    csLiId: makeIdentity(csLi),
    opsLeadId: makeIdentity(opsLeadAcc),
    tmId: makeIdentity(tmAcc),
    teacherIdentity: makeIdentity(teacherAcc),
  };
}

function runAs(
  state: DemoState,
  identity: BusinessIdentity,
  command: Parameters<typeof transition>[1],
) {
  assertCommandAccess(state, identity, command);
  const res = transition(state, {
    ...command,
    operator: identity.name,
    operatorAccountId: identity.accountId,
  });
  return { state: res.data, message: res.message };
}

afterEach(() => {
  resetBusinessClock();
});

describe("Teacher slot lock permission model", () => {
  it("registers schedule.slot_lock_manage and grants it only to super admin by default", () => {
    const scheduleGroup = permissionGroups.find((g) => g.name === "排班管理");
    expect(scheduleGroup?.keys).toContain(TEACHER_SLOT_LOCK_PERMISSION);
    expect(permissionLabels[TEACHER_SLOT_LOCK_PERMISSION]).toBe("锁课与解锁管理");

    expect(superAdminRole().permissions).toContain(TEACHER_SLOT_LOCK_PERMISSION);
    for (const role of staffRoles()) {
      expect(role.permissions).not.toContain(TEACHER_SLOT_LOCK_PERMISSION);
    }
  });

  it("blocks normal CS, CS lead, and TM from locking or unlocking slots (403)", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();
    const lockCmd = {
      type: "teacherSlotLock.lock" as const,
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
    };

    for (const id of [ctx.csWangId, ctx.opsLeadId, ctx.tmId, ctx.teacherIdentity]) {
      expect(() => assertCommandAccess(ctx.state, id, lockCmd)).toThrowError(
        CommandAccessError,
      );
    }

    // Granting permission to ops_lead enables operations within their team scope
    const leadRole = ctx.state.roles.find((r) => r.id === "ops_lead")!;
    leadRole.permissions.push(TEACHER_SLOT_LOCK_PERMISSION);
    const res = runAs(ctx.state, ctx.opsLeadId, lockCmd);
    expect(res.state.teacherSlotLocks.length).toBe(1);
  });
});

describe("Single slot lock & applyFollowing series lock / unlock workflow", () => {
  it("locks a single lesson slot without affecting next week, and rejects booking by CS AND admin until unlocked/assigned", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    // 1. Admin locks single slot 2026-12-29 19:00 (applyFollowing = false)
    const locked = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: false,
      note: "A类优质师资预留",
    });

    expect(
      resolveTeacherSlotLock(
        locked.state.teacherSlotLocks,
        ctx.teacher.id,
        "2026-12-29",
        "19:00",
      ).status,
    ).toBe("locked");
    expect(
      resolveTeacherSlotLock(
        locked.state.teacherSlotLocks,
        ctx.teacher.id,
        "2027-01-05",
        "19:00",
      ).status,
    ).toBe("open");

    const scheduleLocked = {
      type: "lesson.schedule" as const,
      studentId: ctx.student.id,
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      duration: 25,
      kind: "固定课" as const,
      material: ctx.material.name,
    };

    // Normal CS blocked (403)
    expect(() =>
      assertCommandAccess(locked.state, ctx.csWangId, scheduleLocked),
    ).toThrowError(CommandAccessError);
    // CS lead blocked (403)
    expect(() =>
      assertCommandAccess(locked.state, ctx.opsLeadId, scheduleLocked),
    ).toThrowError(CommandAccessError);
    // Admin ALSO blocked until unlocked & assigned to self (Rule #3!)
    expect(() =>
      assertCommandAccess(locked.state, ctx.adminId, scheduleLocked),
    ).toThrowError(CommandAccessError);

    // Next week 2027-01-05 19:00 is still open for CS小王
    const nextWeekBooked = runAs(locked.state, ctx.csWangId, {
      ...scheduleLocked,
      slots: [{ date: "2027-01-05", time: "19:00" }],
    });
    expect(nextWeekBooked.state.lessons).toHaveLength(1);
    expect(nextWeekBooked.state.lessons[0]!.slotLockMeta).toBeUndefined();

    // Already-booked slot cannot be locked directly!
    expect(() =>
      runAs(nextWeekBooked.state, ctx.adminId, {
        type: "teacherSlotLock.lock",
        teacherId: ctx.teacher.id,
        slots: [{ date: "2027-01-05", time: "19:00" }],
        applyFollowing: false,
      }),
    ).toThrow(/已有排课，不可锁课/);

    // Locking an unbooked earlier date with applyFollowing automatically skips future already-booked date (2027-01-05)
    const lockWithSkip = runAs(nextWeekBooked.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
    });
    expect(lockWithSkip.message).toContain("已自动跳过 1 节已排课程");
    expect(
      resolveTeacherSlotLock(
        lockWithSkip.state.teacherSlotLocks,
        ctx.teacher.id,
        "2027-01-05",
        "19:00",
      ).status,
    ).toBe("open");
    expect(
      resolveTeacherSlotLock(
        lockWithSkip.state.teacherSlotLocks,
        ctx.teacher.id,
        "2027-01-12",
        "19:00",
      ).status,
    ).toBe("locked");
  });

  it("supports applyFollowing lock, single unlock to CS, strict person-only booking, admin self-assign, and slotLockMeta ledger", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    // Lock 2026-12-29 19:00 + following Tuesdays -> stored as 1 compact series record
    const s1 = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
      note: "周二黄金档保护",
    }).state;
    expect(s1.teacherSlotLocks).toHaveLength(1);
    expect(s1.teacherSlotLocks[0]!.kind).toBe("series");
    // Even 60 weeks later is locked!
    expect(
      resolveTeacherSlotLock(
        s1.teacherSlotLocks,
        ctx.teacher.id,
        "2028-02-22",
        "19:00",
      ).status,
    ).toBe("locked");

    // Single unlock ONLY 2027-01-05 19:00 and assign to CS小王
    const s2 = runAs(s1, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-05", time: "19:00" }],
      applyFollowing: false,
      assignedToAccountId: ctx.csWang.id,
      note: "承接高敏学员换老师",
    }).state;

    expect(
      resolveTeacherSlotLock(s2.teacherSlotLocks, ctx.teacher.id, "2026-12-29", "19:00").status,
    ).toBe("locked");
    const jan5 = resolveTeacherSlotLock(
      s2.teacherSlotLocks,
      ctx.teacher.id,
      "2027-01-05",
      "19:00",
    );
    expect(jan5.status).toBe("assigned");
    if (jan5.status === "assigned") {
      expect(jan5.assignedToAccountId).toBe(ctx.csWang.id);
    }
    expect(
      resolveTeacherSlotLock(s2.teacherSlotLocks, ctx.teacher.id, "2027-01-12", "19:00").status,
    ).toBe("locked");

    const bookJan5 = {
      type: "lesson.schedule" as const,
      studentId: ctx.student.id,
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-05", time: "19:00" }],
      duration: 25,
      kind: "临时课" as const,
      material: ctx.material.name,
    };

    // Other CS, CS lead, and even Admin cannot book CS小王's assigned slot (Rule #4!)
    expect(() => assertCommandAccess(s2, ctx.csLiId, bookJan5)).toThrowError(
      CommandAccessError,
    );
    expect(() => assertCommandAccess(s2, ctx.opsLeadId, bookJan5)).toThrowError(
      CommandAccessError,
    );
    expect(() => assertCommandAccess(s2, ctx.adminId, bookJan5)).toThrowError(
      CommandAccessError,
    );
    // Temporary 30m slot.lock also blocks non-assignee
    expect(() =>
      assertCommandAccess(s2, ctx.csLiId, {
        type: "slot.lock",
        studentId: ctx.student.id,
        slots: [{ teacherId: ctx.teacher.id, date: "2027-01-05", time: "19:00" }],
        duration: 25,
        expiresAt: "2026-12-25T12:00:00.000Z",
      }),
    ).toThrowError(CommandAccessError);

    // CS小王 books successfully and lesson records slotLockMeta
    const s3 = runAs(s2, ctx.csWangId, bookJan5).state;
    expect(s3.lessons).toHaveLength(1);
    expect(s3.lessons[0]!.slotLockMeta?.assignedToAccountId).toBe(ctx.csWang.id);
    expect(s3.lessons[0]!.slotLockMeta?.assignNote).toBe("承接高敏学员换老师");

    // If student cancels that lesson, the slot does NOT leak to public pool!
    const s4 = runAs(s3, ctx.csWangId, {
      type: "lesson.cancel",
      id: s3.lessons[0]!.id,
      reason: "学员临时有事",
      responsibility: "学员",
    }).state;
    expect(s4.lessons[0]!.status).toBe("已取消");
    expect(() => assertCommandAccess(s4, ctx.csLiId, bookJan5)).toThrowError(
      CommandAccessError,
    );
    // CS小王 can rebook it
    const s5 = runAs(s4, ctx.csWangId, bookJan5).state;
    expect(s5.lessons.filter((l) => l.status !== "已取消")).toHaveLength(1);

    // Admin unlocks 2026-12-29 19:00 and assigns to SELF -> then admin can book!
    const s6 = runAs(s5, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: false,
      assignedToAccountId: ctx.adminAcc.id,
      note: "管理员亲自安排VIP试听",
    }).state;
    const s7 = runAs(s6, ctx.adminId, {
      ...bookJan5,
      slots: [{ date: "2026-12-29", time: "19:00" }],
    }).state;
    const adminBooked = s7.lessons.find((l) => l.date === "2026-12-29")!;
    expect(adminBooked.slotLockMeta?.assignedToAccountId).toBe(ctx.adminAcc.id);
  });

  it("handles unlock with applyFollowing safely: splits locked series, preserves other CS assignments, and never locks previously open slots", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    // Case A: Series locked from 12-29, 01-19 single assigned to CS小李, then unlock 01-05 + following to CS小王
    let s = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
    }).state;
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-19", time: "19:00" }],
      applyFollowing: false,
      assignedToAccountId: ctx.csLi.id,
    }).state;
    const res = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-05", time: "19:00" }],
      applyFollowing: true,
      assignedToAccountId: ctx.csWang.id,
    });
    s = res.state;
    expect(res.message).toContain("已跳过 1 处已分配给其他人员");

    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2026-12-29", "19:00").status).toBe("locked");
    const r0105 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-05", "19:00");
    const r0112 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-12", "19:00");
    const r0119 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-19", "19:00");
    const r0126 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-26", "19:00");
    expect(r0105.status === "assigned" && r0105.assignedToAccountId).toBe(ctx.csWang.id);
    expect(r0112.status === "assigned" && r0112.assignedToAccountId).toBe(ctx.csWang.id);
    // 01-19 stayed with CS小李!
    expect(r0119.status === "assigned" && r0119.assignedToAccountId).toBe(ctx.csLi.id);
    expect(r0126.status === "assigned" && r0126.assignedToAccountId).toBe(ctx.csWang.id);

    // Case B: Two single locks on 12-30 & 01-06 (01-13 is open), unlock 12-30 + following -> does NOT restrict 01-13
    let sb = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [
        { date: "2026-12-30", time: "20:00" },
        { date: "2027-01-06", time: "20:00" },
      ],
      applyFollowing: false,
    }).state;
    sb = runAs(sb, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-30", time: "20:00" }],
      applyFollowing: true,
      assignedToAccountId: ctx.csWang.id,
    }).state;
    expect(resolveTeacherSlotLock(sb.teacherSlotLocks, ctx.teacher.id, "2026-12-30", "20:00").status).toBe("assigned");
    expect(resolveTeacherSlotLock(sb.teacherSlotLocks, ctx.teacher.id, "2027-01-06", "20:00").status).toBe("assigned");
    expect(resolveTeacherSlotLock(sb.teacherSlotLocks, ctx.teacher.id, "2027-01-13", "20:00").status).toBe("open");
  });

  it("supports reassign, relock, and release (single & following), and blocks cross-team CS assignment", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    let s = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
    }).state;

    // Cross-team CS rejected
    expect(() =>
      runAs(s, ctx.adminId, {
        type: "teacherSlotLock.unlockAssign",
        teacherId: ctx.teacher.id,
        slots: [{ date: "2026-12-29", time: "19:00" }],
        assignedToAccountId: ctx.csOtherTeam.id,
      }),
    ).toThrow(/所属队伍/);

    // Unlock + following to CS小王
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
      assignedToAccountId: ctx.csWang.id,
    }).state;

    // Reassign 2027-01-05 + following to CS小李
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-05", time: "19:00" }],
      applyFollowing: true,
      mode: "reassign",
      assignedToAccountId: ctx.csLi.id,
      note: "换小李跟进",
    }).state;
    const dec29 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2026-12-29", "19:00");
    const jan05 = resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-05", "19:00");
    expect(dec29.status === "assigned" && dec29.assignedToAccountId).toBe(ctx.csWang.id);
    expect(jan05.status === "assigned" && jan05.assignedToAccountId).toBe(ctx.csLi.id);

    // Relock 2027-01-12 + following (only takes back CS小李's slots from 01-12 onward)
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.relock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-12", time: "19:00" }],
      applyFollowing: true,
    }).state;
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-05", "19:00").status).toBe("assigned");
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-12", "19:00").status).toBe("locked");
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-19", "19:00").status).toBe("locked");

    // Release ONLY 2027-01-19 (single override) -> 01-19 open, 01-12 & 01-26 still locked
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.release",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-19", time: "19:00" }],
      applyFollowing: false,
    }).state;
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-12", "19:00").status).toBe("locked");
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-19", "19:00").status).toBe("open");
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-26", "19:00").status).toBe("locked");

    // Release 2027-01-12 + following -> all >= 01-12 become open
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.release",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-12", time: "19:00" }],
      applyFollowing: true,
    }).state;
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-12", "19:00").status).toBe("open");
    expect(resolveTeacherSlotLock(s.teacherSlotLocks, ctx.teacher.id, "2027-01-26", "19:00").status).toBe("open");
  });

  it("enforces multi-block checks for 50-minute lessons spanning two 30-minute slots", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    // Lock only 19:30 (19:00 remains open)
    const s1 = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:30" }],
    }).state;

    // 25-min at 19:00 is allowed
    expect(
      evaluateTeacherSlotLock(s1, {
        teacherId: ctx.teacher.id,
        date: "2026-12-29",
        time: "19:00",
        duration: 25,
        actorAccountId: ctx.csWang.id,
      }).blocked,
    ).toBe(false);

    // 50-min at 19:00 covers 19:00 + 19:30 -> blocked!
    const eval50 = evaluateTeacherSlotLock(s1, {
      teacherId: ctx.teacher.id,
      date: "2026-12-29",
      time: "19:00",
      duration: 50,
      actorAccountId: ctx.csWang.id,
    });
    expect(eval50.blocked).toBe(true);
    expect(eval50.blockReason).toContain("19:30");

    // Unlock 19:30 and assign to CS小王 -> now CS小王 can book 50-min at 19:00, CS小李 still blocked
    const s2 = runAs(s1, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:30" }],
      assignedToAccountId: ctx.csWang.id,
    }).state;
    expect(
      evaluateTeacherSlotLock(s2, {
        teacherId: ctx.teacher.id,
        date: "2026-12-29",
        time: "19:00",
        duration: 50,
        actorAccountId: ctx.csWang.id,
      }).blocked,
    ).toBe(false);
    expect(
      evaluateTeacherSlotLock(s2, {
        teacherId: ctx.teacher.id,
        date: "2026-12-29",
        time: "19:00",
        duration: 50,
        actorAccountId: ctx.csLi.id,
      }).blocked,
    ).toBe(true);
  });
});

describe("Cross-module integration: scheduling engines, teacher.save cleanup, scope visibility, delta sync, and OP payroll", () => {
  it("filters locked slots in one-click fixed plans, teacher match, and fixed fill-remaining expansion", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();
    // Keep only teacherA in A队 to make plan check unambiguous
    ctx.state.teachers = [ctx.teacher];

    // Lock Tuesday 19:00 + following, then unlock+assign 2026-12-29 + following to CS小王
    let s = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
    }).state;

    const intent = {
      mode: "fixed" as const,
      startDate: "2026-12-28",
      weeks: 4,
      duration: 25,
      frequency: 1,
      windows: [{ day: 2, start: "19:00", end: "19:30" }],
      materialIds: [ctx.material.id],
    };

    // Locked -> neither CS小王 nor CS小李 gets any covered slots
    expect(
      getFixedSchedulePlans(s, ctx.student.id, intent, ctx.csWang.id)[0]?.coveredCount ?? 0,
    ).toBe(0);
    expect(
      getTeacherScheduleMatch(s, ctx.teacher.id, ctx.student.id, intent, ctx.csWang.id).matchedCount,
    ).toBe(0);

    // Unlock & assign 2026-12-29 + following to CS小王 (keep 2027-01-12 locked as single override)
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
      assignedToAccountId: ctx.csWang.id,
    }).state;
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.relock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2027-01-12", time: "19:00" }],
      applyFollowing: false,
    }).state;

    // CS小王 sees 3 out of 4 weeks (skips 01-12 which was relocked); CS小李 sees 0
    const wangPlan = getFixedSchedulePlans(s, ctx.student.id, intent, ctx.csWang.id)[0]!;
    expect(wangPlan.coveredCount).toBe(3);
    expect(wangPlan.slots.find((sl) => sl.date === "2027-01-12")?.teacherId).toBe("");
    expect(
      getFixedSchedulePlans(s, ctx.student.id, intent, ctx.csLi.id)[0]?.coveredCount ?? 0,
    ).toBe(0);

    // Fill-remaining expansion skips 2027-01-12 for CS小王 with lock reason
    const expanded = expandTeacherFixedRemainingSlots(s, {
      teacherId: ctx.teacher.id,
      studentId: ctx.student.id,
      baseSlots: [{ date: "2026-12-29", time: "19:00" }],
      duration: 25,
      unitsPerLesson: 1,
      maxWeeks: 5,
      actorAccountId: ctx.csWang.id,
    });
    expect(expanded.slots.some((sl) => sl.date === "2026-12-29")).toBe(true);
    expect(expanded.slots.some((sl) => sl.date === "2027-01-05")).toBe(true);
    const skippedJan12 = expanded.skipped.find((sl) => sl.date === "2027-01-12");
    expect(skippedJan12?.reasons.some((r) => r.includes("已锁课") || r.includes("锁课"))).toBe(true);

    const expandedCustomOther = expandStudentCustomFixedRemainingSlots(s, {
      studentId: ctx.student.id,
      baseSlots: [
        {
          date: "2026-12-29",
          time: "19:00",
          teacherId: ctx.teacher.id,
          material: ctx.material.name,
        },
      ],
      duration: 25,
      unitsPerLesson: 1,
      maxWeeks: 3,
      actorAccountId: ctx.csLi.id,
    });
    expect(expandedCustomOther.slots).toHaveLength(0);
    expect(expandedCustomOther.skipped[0]?.reasons[0]).toContain("CS小王");
  });

  it("prunes future locks when teacher shrinks availability, hides locks from teacher H5, syncs via delta, and never affects OP payroll", () => {
    configureBusinessClock(Date.parse("2026-12-25T10:00:00+08:00"));
    const ctx = makeSlotLockTestState();

    // Baseline OP payroll before locking
    const sumBase = (stmt: ReturnType<typeof halfMonthStatement>) => ({
      teacherBase: stmt.rows
        .filter((r) => r.category === "底薪")
        .reduce((acc, r) => acc + r.teacher, 0),
      officeBase: stmt.rows
        .filter((r) => r.category === "底薪")
        .reduce((acc, r) => acc + r.office, 0),
    });
    const beforePay = sumBase(halfMonthStatement(ctx.state, ctx.teacher, "2026-12-2"));
    expect(beforePay.teacherBase).toBeGreaterThan(0);

    // Lock 12-29 19:00 + following and unlock 12-29 to CS小王
    let s = runAs(ctx.state, ctx.adminId, {
      type: "teacherSlotLock.lock",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      applyFollowing: true,
    }).state;
    s = runAs(s, ctx.adminId, {
      type: "teacherSlotLock.unlockAssign",
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      assignedToAccountId: ctx.csWang.id,
    }).state;
    s = runAs(s, ctx.csWangId, {
      type: "lesson.schedule",
      studentId: ctx.student.id,
      teacherId: ctx.teacher.id,
      slots: [{ date: "2026-12-29", time: "19:00" }],
      duration: 25,
      kind: "临时课",
      material: ctx.material.name,
    }).state;

    // 1. OP payroll base pay is unaffected by slot locking
    const afterPay = sumBase(halfMonthStatement(s, s.teachers[0]!, "2026-12-2"));
    expect(afterPay.teacherBase).toBe(beforePay.teacherBase);
    expect(afterPay.officeBase).toBe(beforePay.officeBase);

    // 2. Teacher H5 scopeState hides teacherSlotLocks, logs, slotLockMeta, and lock events
    const teacherView = scopeState(s, ctx.teacherIdentity);
    expect(teacherView.teacherSlotLocks).toEqual([]);
    expect(teacherView.teacherSlotLockLogs).toEqual([]);
    expect(teacherView.lessons[0]?.slotLockMeta).toBeUndefined();
    expect(
      teacherView.events.some((e) =>
        ["锁课", "解锁分配", "改派锁课", "收回锁课", "释放锁课"].includes(e.type),
      ),
    ).toBe(false);

    // 3. Internal CS sees slot locks for their team teacher
    const csView = scopeState(s, ctx.csWangId);
    expect(csView.teacherSlotLocks.length).toBeGreaterThan(0);

    // 4. Delta sync cleanly applies teacherSlotLocks updates
    const deltaApplied = applyStateDelta(ctx.state, {
      mode: "delta",
      baseRevision: ctx.state.revision,
      revision: s.revision,
      payrollRevision: 0,
      scopeHash: "test",
      collections: {
        teacherSlotLocks: {
          prepended: [],
          appended: s.teacherSlotLocks,
          updated: [],
          removedIds: [],
        },
        teacherSlotLockLogs: {
          prepended: s.teacherSlotLockLogs,
          appended: [],
          updated: [],
          removedIds: [],
        },
      },
    });
    expect(deltaApplied.teacherSlotLocks).toEqual(s.teacherSlotLocks);
    expect(deltaApplied.teacherSlotLockLogs).toEqual(s.teacherSlotLockLogs);

    // 5. Shrinking teacher availability via pendingSchedule effective 2027-01-04 truncates future Tuesday 19:00 lock series
    const shrunkSlots = ctx.teacher.availability.filter((slot) => slot.day !== 2);
    const sShrunk = runAs(s, ctx.adminId, {
      type: "teacher.save",
      teacher: { ...s.teachers[0]!, availability: shrunkSlots },
      scheduleEffectiveDate: "2027-01-04",
    }).state;
    // 2026-12-29 stays intact (before 2027-01-04), 2027-01-05 onward is pruned!
    expect(
      resolveTeacherSlotLock(
        sShrunk.teacherSlotLocks,
        ctx.teacher.id,
        "2026-12-29",
        "19:00",
      ).status,
    ).toBe("assigned");
    expect(
      resolveTeacherSlotLock(
        sShrunk.teacherSlotLocks,
        ctx.teacher.id,
        "2027-01-05",
        "19:00",
      ).status,
    ).toBe("open");
    expect(
      sShrunk.teacherSlotLockLogs.some((l) => l.action === "availability_cleanup"),
    ).toBe(true);
  });

  it("locks a released single date inside an assigned series on applyFollowing lock without reverting it to assigned, and ignores expired bounded series", () => {
    let seq = 1;
    const createId = () => `reg-${seq++}`;
    let locks = applyLockSlots([], {
      teacherId: "t1",
      slots: [{ date: "2026-12-28", time: "19:00" }],
      applyFollowing: true,
      note: "lock",
      operator: "Admin",
      at: "2026-12-25T10:00:00+08:00",
      createId,
    }).locks;
    locks = applyUnlockAssignSlots(locks, {
      teacherId: "t1",
      slots: [{ date: "2026-12-28", time: "19:00" }],
      applyFollowing: true,
      mode: "unlock",
      assignedToAccountId: "u3",
      assignedToName: "Roma",
      note: "for Roma",
      operator: "Admin",
      at: "2026-12-25T10:01:00+08:00",
      createId,
    }).locks;
    locks = applyReleaseSlots(locks, {
      teacherId: "t1",
      slots: [{ date: "2027-01-04", time: "19:00" }],
      applyFollowing: false,
      note: "open one week",
      operator: "Admin",
      at: "2026-12-25T10:02:00+08:00",
      createId,
    }).locks;
    expect(
      resolveTeacherSlotLock(locks, "t1", "2027-01-04", "19:00").status,
    ).toBe("open");

    const relocked = applyLockSlots(locks, {
      teacherId: "t1",
      slots: [{ date: "2027-01-04", time: "19:00" }],
      applyFollowing: true,
      note: "lock open date",
      operator: "Admin",
      at: "2026-12-25T10:03:00+08:00",
      createId,
    }).locks;
    expect(
      resolveTeacherSlotLock(relocked, "t1", "2027-01-04", "19:00").status,
    ).toBe("locked");
    expect(
      resolveTeacherSlotLock(relocked, "t1", "2027-01-11", "19:00").status,
    ).toBe("assigned");

    // Expired bounded series [2026-12-21, 2026-12-28) Monday viewed on Friday 2026-12-25
    const expiredBounded = {
      id: "bounded-1",
      teacherId: "t1",
      kind: "series" as const,
      day: 1,
      effectiveFrom: "2026-12-21",
      effectiveUntil: "2026-12-28",
      time: "19:00",
      status: "locked" as const,
      lockedAt: "2026-12-20T10:00:00+08:00",
      lockedBy: "Admin",
      lockNote: "",
      assignNote: "",
      updatedAt: "2026-12-20T10:00:00+08:00",
    };
    expect(
      nextActiveSlotLockOccurrence(
        expiredBounded,
        "2026-12-25",
        Date.parse("2026-12-25T10:00:00+08:00"),
      ),
    ).toBeNull();
    expect(
      summarizeTeacherSlotLocks([expiredBounded], "t1", "2026-12-25").hasAny,
    ).toBe(false);
  });
});
