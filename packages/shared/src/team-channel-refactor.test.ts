import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { getFixedSchedulePlans } from "./fixedPlans";
import { scopeState } from "./access";
import type { ScheduleIntent } from "./model";

describe("架构重构核心规则：同队共享禁止跨队 + TM直属隔离", () => {
  it("同队1组与2组教务共享同队老师一键匹配，硬禁止跨队排课与新建绑师，历史课程调课不受影响", () => {
    const data = createSeed();
    data.classInAccounts = data.students.map((s, i) => ({
      id: `ci-${s.id}`,
      phone: s.phone,
      uid: String(991000 + i),
      studentIds: [s.id],
    }));

    // 确保 A队 有 1组 和 2组 两名教务
    const opsA1 = {
      id: "u-a1",
      name: "CS-A1",
      phone: "13911110001",
      roleId: "ops",
      team: "A队",
      group: "一组",
      scope: "本组",
      classInUid: "770099",
      enabled: true,
    };
    const opsA2 = data.accounts.find((a) => a.id === "u2")!; // Rita: A队 二组
    const opsB1 = data.accounts.find((a) => a.id === "u3")!; // Roma: B队 一组
    data.accounts.push(opsA1);
    data.accounts.forEach((a, i) => {
      a.classInUid ||= String(770000 + i);
    });

    const aTeamTeacher = data.teachers.find((t) => t.id === "t2")!; // A队
    const bTeamTeacher = data.teachers.find((t) => t.id === "t1")!; // B队
    aTeamTeacher.classInUid = "880201";
    aTeamTeacher.materialIds = ["m1"];
    aTeamTeacher.availability = [{ day: 1, start: "18:00", end: "21:00" }];
    aTeamTeacher.availabilityFrom = "";
    bTeamTeacher.classInUid = "880202";
    bTeamTeacher.materialIds = ["m1"];
    bTeamTeacher.availability = [{ day: 1, start: "18:00", end: "21:00" }];
    bTeamTeacher.availabilityFrom = "";
    data.teachers = [aTeamTeacher, bTeamTeacher];

    const sA1 = {
      ...data.students[1],
      id: "s-a1",
      owner: opsA1.name,
      ownerAccountId: opsA1.id,
      teacherId: "",
      teacherName: "",
      balance: 10,
      materialIds: ["m1"],
      material: "Power Up 1",
    };
    const sA2 = {
      ...data.students[2],
      id: "s-a2",
      owner: opsA2.name,
      ownerAccountId: opsA2.id,
      teacherId: "",
      teacherName: "",
      balance: 10,
      materialIds: ["m1"],
      material: "Power Up 1",
    };
    const sB1 = {
      ...data.students[0],
      id: "s-b1",
      owner: opsB1.name,
      ownerAccountId: opsB1.id,
      teacherId: "",
      teacherName: "",
      balance: 10,
      materialIds: ["m1"],
      material: "Power Up 1",
    };
    data.students.push(sA1, sA2, sB1);
    data.classInAccounts.push(
      { id: "ci-sa1", phone: sA1.phone, uid: "991101", studentIds: [sA1.id] },
      { id: "ci-sa2", phone: sA2.phone, uid: "991102", studentIds: [sA2.id] },
      { id: "ci-sb1", phone: sB1.phone, uid: "991103", studentIds: [sB1.id] },
    );

    const intent: ScheduleIntent = {
      mode: "fixed",
      materialIds: ["m1"],
      startDate: "2026-11-23",
      weeks: 1,
      frequency: 1,
      duration: 25,
      windows: [{ day: 1, start: "18:00", end: "20:00" }],
    };

    // 1. A队 1组与 2组学员均一键匹配 A队老师
    expect(getFixedSchedulePlans(data, sA1.id, intent).map((p) => p.primaryTeacherId)).toEqual([aTeamTeacher.id]);
    expect(getFixedSchedulePlans(data, sA2.id, intent).map((p) => p.primaryTeacherId)).toEqual([aTeamTeacher.id]);
    // 2. B队学员不匹配 A队老师
    expect(getFixedSchedulePlans(data, sB1.id, intent).map((p) => p.primaryTeacherId)).toEqual([bTeamTeacher.id]);

    // 3. 后端排课硬拦截跨队
    expect(() =>
      transition(data, {
        type: "lesson.schedule",
        studentId: sB1.id,
        teacherId: aTeamTeacher.id,
        slots: [{ date: "2026-11-23", time: "18:00" }],
        duration: 25,
        kind: "固定课",
        material: "Power Up 1",
      }),
    ).toThrow(/属于 A队，不能为 B队 学员排课/);

    // 4. 新建学员初始绑定跨队老师被硬拦截
    const { id: _ignoreId, ...sB1Input } = sB1;
    expect(() =>
      transition(data, {
        type: "student.create",
        student: {
          ...sB1Input,
          chineseName: "跨队新学员",
          teacherId: aTeamTeacher.id,
          teacherName: aTeamTeacher.name,
        },
      }),
    ).toThrow(/不能为 B队 学员排课/);

    // 5. 历史遗留跨队未开始课程，调课时间（不换老师）仍允许
    const legacyLesson = {
      ...data.lessons[0],
      id: "legacy-cross-team",
      studentId: sB1.id,
      teacherId: aTeamTeacher.id,
      date: "2026-11-23",
      time: "18:00",
      duration: 25,
      status: "未开始" as const,
      kind: "固定课" as const,
      material: "Power Up 1",
    };
    const withLegacy = { ...data, lessons: [...data.lessons, legacyLesson] };
    expect(() =>
      transition(withLegacy, {
        type: "lesson.reschedule",
        id: legacyLesson.id,
        teacherId: aTeamTeacher.id,
        date: "2026-11-23",
        time: "18:30",
        reason: "历史课程改时间",
      }),
    ).not.toThrow();
  });

  it("TM 账号不区分队组，scope 固定直属老师且仅可见直属老师关联学员与反馈", () => {
    let state = createSeed();
    const tm = state.accounts.find((a) => a.id === "u4" && a.roleId === "tm")!;

    // 保存 TM 时即使传入旧队组，也会清空且 scope 收敛为直属老师
    state = transition(state, {
      type: "account.save",
      account: { ...tm, team: "A队", group: "二组", scope: "本组" },
    }).data;
    const savedTm = state.accounts.find((a) => a.id === tm.id)!;
    expect(savedTm.scope).toBe("直属老师");
    expect(savedTm.team).toBeUndefined();
    expect(savedTm.group).toBeUndefined();

    // 仅 t2 归属 TM Tina
    for (const t of state.teachers) {
      t.tmAccountId = t.id === "t2" ? tm.id : "other-tm";
    }
    const scoped = scopeState(state, {
      accountId: tm.id,
      roleId: "tm",
      name: tm.name,
    });
    expect(scoped.teachers.map((t) => t.id)).toEqual(["t2"]);

    const expectedStudentIds = new Set([
      ...state.students.filter((s) => s.teacherId === "t2").map((s) => s.id),
      ...state.lessons.filter((l) => l.teacherId === "t2").map((l) => l.studentId),
      ...state.feedback.filter((f) => f.teacherId === "t2").map((f) => f.studentId),
    ]);
    expect(new Set(scoped.students.map((s) => s.id))).toEqual(expectedStudentIds);
    expect(scoped.feedback.every((f) => f.teacherId === "t2" && expectedStudentIds.has(f.studentId))).toBe(true);
  });
});
