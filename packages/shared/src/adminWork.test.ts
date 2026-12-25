import { describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { assertCommandAccess, canBusiness, scopeState } from "./access";
import {
  buildAdminNotifications,
  buildAdminTodos,
  formatLeaveReviewSummary,
} from "./adminWork";
import { scanMissingCheckInAlerts } from "./checkIn";
import { DEMO_TODAY, addDays } from "./model";
import { tryBuildScopedDelta } from "../../../apps/api/src/state-response";
import type { StateChangelogEntry } from "../../../apps/api/src/store";

describe("通知与全局待办事项核心规则（第一期）", () => {
  it("档位1待办包含互动/异常事项及未归档反馈，不展开课后待确认，且摘要不重复冗余信息", () => {
    const state = createSeed();
    expect(state.lessons.some((l) => l.status === "待确认")).toBe(true);
    expect(state.feedback.some((f) => f.status !== "已完成")).toBe(true);

    const todos = buildAdminTodos(state, {
      roleId: "admin",
      accountId: "u1",
      can: () => true,
    });
    const kinds = new Set(todos.map((t) => t.kind));
    expect((kinds as Set<string>).has("lesson_confirm")).toBe(false);
    expect((kinds as Set<string>).has("feedback")).toBe(true);
    expect(todos.some((t) => t.kind === "missed_checkin")).toBe(true);
    expect(todos.some((t) => t.kind === "sync_issue")).toBe(false);
    expect(todos.some((t) => t.kind === "task_other")).toBe(true);

    const adminNotifs = buildAdminNotifications(state, {
      roleId: "admin",
      accountId: "u1",
      can: () => true,
    });
    expect(adminNotifs.find((n) => n.kind === "sync_issue")?.hasTodo).toBe(false);
    expect(adminNotifs.some((n) => n.kind === "feedback")).toBe(true);

    const checkinTodo = todos.find((t) => t.kind === "missed_checkin")!;
    expect(checkinTodo.summary).toMatch(/^\d{2}-\d{2} 首课 \d{2}:\d{2}–\d{2}:\d{2}$/);
    expect(checkinTodo.summary).not.toContain("学员");
    expect(checkinTodo.opsOwnerName || checkinTodo.tmOwnerName).toBeTruthy();
  });

  it("CS发起反馈与ClassIn 1–2星评价进入教务+TM协同待办与小铃铛，ClassIn 3–5星自动归档不进入待办或铃铛", () => {
    const state = createSeed();
    state.feedback = [];
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    t1.tmAccountId = tm.id;
    const studentA = state.students[0];
    studentA.owner = opsA.name;
    studentA.ownerAccountId = opsA.id;

    let cur = transition(state, {
      type: "feedback.create",
      feedback: {
        studentId: studentA.id,
        teacherId: t1.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: opsA.name,
        source: studentA.project,
        teacherName: t1.name,
        so: t1.so,
        stage: "首月",
        grade: "二星",
        categories: ["老师相关 / 教学问题 / 缺乏互动"],
        rating: "差评",
        content: "ClassIn 2星差评测试",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: false,
      classInScore: 2,
      classInComment: "ClassIn 2星差评测试",
      operator: "ClassIn 回调",
    }).data;
    const lowStarId = cur.feedback[0].id;

    cur = transition(cur, {
      type: "feedback.create",
      feedback: {
        studentId: studentA.id,
        teacherId: t1.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: opsA.name,
        source: studentA.project,
        teacherName: t1.name,
        so: t1.so,
        stage: "",
        grade: "四星",
        categories: [],
        rating: "好评",
        content: "ClassIn 4星归档测试",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: true,
      classInScore: 4,
      classInComment: "ClassIn 4星归档测试",
      operator: "ClassIn 回调",
    }).data;
    const archivedId = cur.feedback[0].id;

    const ritaTodos = buildAdminTodos(cur, { roleId: opsA.roleId, accountId: opsA.id, can: () => true });
    const tinaNotifs = buildAdminNotifications(cur, { roleId: tm.roleId, accountId: tm.id, can: () => true });
    const ritaNotifs = buildAdminNotifications(cur, { roleId: opsA.roleId, accountId: opsA.id, can: () => true });
    const romaNotifs = buildAdminNotifications(cur, { roleId: opsB.roleId, accountId: opsB.id, can: () => true });

    const lowTodo = ritaTodos.find((t) => t.feedbackId === lowStarId);
    expect(lowTodo).toBeTruthy();
    expect(lowTodo?.ownerRole).toBe("ops_and_tm");
    expect(lowTodo?.status).toBe("待处理");
    expect(ritaTodos.some((t) => t.feedbackId === archivedId)).toBe(false);

    expect(ritaNotifs.some((n) => n.id === `feedback:${lowStarId}`)).toBe(true);
    expect(tinaNotifs.some((n) => n.id === `feedback:${lowStarId}`)).toBe(true);
    expect(romaNotifs.some((n) => n.id === `feedback:${lowStarId}`)).toBe(false);
    expect(ritaNotifs.some((n) => n.id === `feedback:${archivedId}`)).toBe(false);
    expect(tinaNotifs.some((n) => n.id === `feedback:${archivedId}`)).toBe(false);

    cur = transition(cur, {
      type: "feedback.customer",
      id: lowStarId,
      progress: "已完成",
      result: "处理成功",
      note: "已与学员确认无异议",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    const doneTodo = buildAdminTodos(cur, { roleId: opsA.roleId, accountId: opsA.id, can: () => true })
      .find((t) => t.feedbackId === lowStarId);
    expect(doneTodo?.status).toBe("已完成");
    expect(doneTodo?.completedBy).toBe(opsA.name);
    expect(
      buildAdminNotifications(cur, { roleId: opsA.roleId, accountId: opsA.id, can: () => true })
        .some((n) => n.id === `feedback:${lowStarId}`),
    ).toBe(false);
  });

  it("完整覆盖9类档位1待办构建、权限边界与自动/手动闭环", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita A队二组
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma B队一组
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    const t2 = state.teachers.find((t) => t.id === "t2")!;
    const t3 = state.teachers.find((t) => t.id === "t3")!;
    t1.tmAccountId = tm.id;
    t2.tmAccountId = tm.id;
    t3.tmAccountId = tm.id;

    const studentA = state.students[0];
    studentA.owner = opsA.name;
    studentA.ownerAccountId = opsA.id;
    const studentA2 = state.students[2];
    studentA2.owner = opsA.name;
    studentA2.ownerAccountId = opsA.id;

    const sample = state.lessons[0];
    state.lessons = [
      {
        ...sample,
        id: "l-offboard-notice",
        studentId: studentA.id,
        teacherId: t1.id,
        date: "2099-02-01",
        time: "19:00",
        status: "未开始",
        deducted: false,
      },
      {
        ...sample,
        id: "l-leave-1",
        studentId: studentA2.id,
        teacherId: t3.id,
        date: "2099-02-10",
        time: "19:00",
        status: "未开始",
        deducted: false,
      },
      {
        ...sample,
        id: "l-absence-stu",
        studentId: studentA.id,
        teacherId: t2.id,
        date: "2099-01-15",
        time: "17:50",
        duration: 25,
        status: "未开始",
        teacherIn: "",
        studentIn: "",
        classInAttendanceReceived: false,
        attendanceFinal: undefined,
        deducted: false,
      },
      {
        ...sample,
        id: "l-absence-tea",
        studentId: studentA2.id,
        teacherId: t2.id,
        date: "2099-01-15",
        time: "17:45",
        duration: 25,
        status: "未开始",
        teacherIn: "",
        studentIn: "",
        classInAttendanceReceived: false,
        attendanceFinal: undefined,
        deducted: false,
      },
      {
        ...sample,
        id: "l-sync-err",
        studentId: studentA.id,
        teacherId: t3.id,
        date: DEMO_TODAY,
        time: "12:00",
        status: "未开始",
        sync: "未同步",
        syncReason: "ClassIn 课程时间未同步",
      },
    ];
    state.feedback = [];

    // 1. 离职通知 (offboard_notice)
    let cur = transition(state, {
      type: "teacher.offboard",
      teacherId: t1.id,
      effectiveDate: addDays(DEMO_TODAY, 5),
      reason: "个人原因",
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;

    // 2. 老师请假 (teacher_leave)
    cur = transition(cur, {
      type: "teacher.leave",
      teacherId: t3.id,
      start: "2099-02-10",
      end: "2099-02-10",
      reason: "家庭事务",
      cancelLessons: false,
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;

    // 3. 缩减老师可用时间存在未开始课程冲突时直接拦截，且历史遗留 availability 任务不再展示在待办与通知中
    expect(() =>
      transition(cur, {
        type: "teacher.save",
        teacher: { ...t3, availability: [] },
        operator: tm.name,
        operatorAccountId: tm.id,
      }),
    ).toThrow(/未开始课程冲突/);
    cur.tasks.push({
      id: "legacy-avail-task",
      studentId: studentA2.id,
      teacherId: t3.id,
      title: `${t3.name}调整可上课时间`,
      owner: opsB.name,
      ownerAccountId: opsB.id,
      dueDate: "2099-02-12",
      note: "涉及 1 节课，请核对安排并联系学员。",
      status: "待处理",
      result: "",
      completedAt: "",
      sourceType: "teacher",
      sourceId: `availability:${t3.id}:legacy`,
      lessonIds: ["l-avail-1"],
    });

    // 4. 学员与老师开课未进教室 (student_absence & teacher_absence)
    cur = transition(cur, {
      type: "lesson.attendance",
      id: "l-absence-stu",
      person: "学员",
      result: "未到堂",
      at: "2026-10-31T17:52:00+08:00",
    }).data;
    cur = transition(cur, {
      type: "lesson.attendance",
      id: "l-absence-tea",
      person: "老师",
      result: "未到堂",
      at: "2026-10-31T17:47:00+08:00",
    }).data;

    const opsBTodos = buildAdminTodos(cur, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p) => canBusiness(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    });

    const leaveTodo = opsBTodos.find((t) => t.kind === "teacher_leave")!;
    const stuAbsenceTodo = opsBTodos.find((t) => t.kind === "student_absence")!;
    const teaAbsenceTodo = opsBTodos.find((t) => t.kind === "teacher_absence")!;
    expect(opsBTodos.some((t) => t.kind === "sync_issue")).toBe(false);
    expect(opsBTodos.some((t) => t.kind === "availability_conflict")).toBe(false);
    expect(
      buildAdminNotifications(cur, {
        roleId: opsB.roleId,
        accountId: opsB.id,
        can: (p) => canBusiness(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
      }).some((n) => n.kind === "availability_conflict"),
    ).toBe(false);

    expect(leaveTodo.summary).toBe("02-10 请假 · 涉及 1 节已排课");
    expect(leaveTodo.teacherName).toBe(t3.name);
    expect(leaveTodo.actionPath).toContain("lessons=");
    expect(stuAbsenceTodo.summary).toBe("01-15 17:50 开课未进教室");
    expect(teaAbsenceTodo.summary).toBe("01-15 17:45 开课未进教室");

    // 跨组教务 opsB 对 opsA 的学员无 navigate 权限（保持数据范围隔离），但可协同代办「老师未到堂」与「学员未到堂」
    expect(leaveTodo.canNavigateStudent).toBe(false);
    expect(leaveTodo.canAct).toBe(true);
    expect(stuAbsenceTodo.canAct).toBe(true);
    expect(teaAbsenceTodo.ownerRole).toBe("ops_and_tm");
    expect(teaAbsenceTodo.canAct).toBe(true);

    // 5. 跨组教务 opsB 直接代勾选离职通知 -> 进入 scheduled 并生成 offboard_rebooking
    cur = transition(cur, {
      type: "teacher.offboard.notifyStudent",
      teacherId: t1.id,
      studentId: studentA.id,
      notified: true,
      operator: opsB.name,
      operatorAccountId: opsB.id,
    }).data;

    const afterNotifyTodos = buildAdminTodos(cur, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    const rebookTodo = afterNotifyTodos.find((t) => t.kind === "offboard_rebooking")!;
    expect(rebookTodo).toBeTruthy();
    expect(rebookTodo.summary).toMatch(/^需重排 \d+ 节课$/);
    expect(rebookTodo.canNavigateStudent).toBe(true);
    expect(rebookTodo.canNavigateTeacher).toBe(true);

    // 6. 跨组教务 opsB 解决未打卡提醒与学员未到堂提醒
    const missedCheckIn = (cur.teacherCheckIns ?? []).find((c) => c.status === "missed")!;
    cur = transition(cur, {
      type: "checkin.resolve",
      id: missedCheckIn.id,
      note: "已联系老师准备上课",
      operator: opsB.name,
      operatorAccountId: opsB.id,
    }).data;
    cur = transition(cur, {
      type: "lesson.attendanceFollowUp.resolve",
      lessonId: "l-absence-stu",
      person: "学员",
      note: "已通知家长上线",
      operator: opsB.name,
      operatorAccountId: opsB.id,
    }).data;

    const finalTodos = buildAdminTodos(cur, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p) => canBusiness(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    });
    const resolvedCheckIn = finalTodos.find((t) => t.checkInId === missedCheckIn.id)!;
    const resolvedStuAbs = finalTodos.find((t) => t.id === stuAbsenceTodo.id)!;
    expect(resolvedCheckIn.status).toBe("已完成");
    expect(resolvedCheckIn.completedBy).toBe(opsB.name);
    expect(resolvedCheckIn.result).toBe("已联系老师准备上课");
    expect(resolvedStuAbs.status).toBe("已完成");
    expect(resolvedStuAbs.completedBy).toBe(opsB.name);
    expect(resolvedStuAbs.isProxyCompletion).toBe(true);

    // 本人 opsA 完成自己的待办时 isProxyCompletion 为 false
    cur = transition(cur, {
      type: "task.complete",
      id: leaveTodo.taskId!,
      result: "已自行跟进",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    const selfDone = buildAdminTodos(cur, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    }).find((t) => t.id === leaveTodo.id)!;
    expect(selfDone.status).toBe("已完成");
    expect(selfDone.isProxyCompletion).toBe(false);
  });

  it("任意教务可跨组查看并代办离职通知与教务待办，完成后标记代办并记录实际处理人", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita A队二组
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma B队一组
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    t1.tmAccountId = tm.id;

    const studentA = state.students[0];
    studentA.owner = opsA.name;
    studentA.ownerAccountId = opsA.id;

    const sample = state.lessons[0];
    state.lessons = [
      {
        ...sample,
        id: "future-offboard-lesson",
        studentId: studentA.id,
        teacherId: t1.id,
        date: "2099-02-01",
        time: "19:00",
        status: "未开始",
        deducted: false,
      },
    ];
    state.feedback = [];

    let cur = transition(state, {
      type: "teacher.offboard",
      teacherId: t1.id,
      effectiveDate: addDays(DEMO_TODAY, 5),
      reason: "个人原因",
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;

    cur = transition(cur, {
      type: "task.add",
      studentId: studentA.id,
      title: "回访教材适应情况",
      owner: opsA.name,
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    const opsBCan = (p: string) => canBusiness(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p);
    const scopedOpsB = scopeState(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name });
    expect(scopedOpsB.students.some((s) => s.id === studentA.id)).toBe(false);
    const offboardTodo = scopedOpsB.adminTodos?.find((t) => t.kind === "offboard_notice");
    const manualTodo = scopedOpsB.adminTodos?.find((t) => t.title === "回访教材适应情况");
    expect(offboardTodo?.ownerName).toBe(opsA.name);
    expect(offboardTodo?.canDirectNotifyOffboard).toBe(true);
    expect(manualTodo?.canAct).toBe(true);

    const notifyCmd = {
      type: "teacher.offboard.notifyStudent" as const,
      teacherId: t1.id,
      studentId: studentA.id,
      notified: true,
      operator: opsB.name,
      operatorAccountId: opsB.id,
    };
    expect(() =>
      assertCommandAccess(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, notifyCmd),
    ).not.toThrow();
    cur = transition(cur, notifyCmd).data;

    const completeCmd = {
      type: "task.complete" as const,
      id: manualTodo!.taskId!,
      result: "值班代回访完成",
      operator: opsB.name,
      operatorAccountId: opsB.id,
    };
    expect(() =>
      assertCommandAccess(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, completeCmd),
    ).not.toThrow();
    cur = transition(cur, completeCmd).data;

    const doneTodos = buildAdminTodos(cur, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: opsBCan,
    });
    const doneOffboard = doneTodos.find((t) => t.id === offboardTodo!.id)!;
    const doneManual = doneTodos.find((t) => t.id === manualTodo!.id)!;
    expect(doneOffboard.status).toBe("已完成");
    expect(doneOffboard.ownerName).toBe(opsA.name);
    expect(doneOffboard.completedBy).toBe(opsB.name);
    expect(doneOffboard.isProxyCompletion).toBe(true);

    expect(doneManual.status).toBe("已完成");
    expect(doneManual.completedBy).toBe(opsB.name);
    expect(doneManual.isProxyCompletion).toBe(true);
    expect(doneManual.result).toBe("值班代回访完成");
  });

  it("老师未到堂通知仍优先推送直属TM与学员负责教务；全体TM均可协同待办与处理", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina
    const otherTm = { ...tm, id: "u-tm-other", name: "其他TM" };
    state.accounts.push(otherTm);

    const lesson = {
      ...state.lessons[0]!,
      date: "2099-01-15",
      time: "17:50",
      duration: 25,
      status: "未开始" as const,
      deducted: false,
      teacherIn: "",
      studentIn: "",
    };
    state.lessons = [lesson];
    const student = state.students.find((s) => s.id === lesson.studentId)!;
    student.owner = opsA.name;
    student.ownerAccountId = opsA.id;
    const t = state.teachers.find((item) => item.id === lesson.teacherId)!;
    t.tmAccountId = tm.id;

    let cur = transition(state, {
      type: "lesson.attendance",
      id: lesson.id,
      person: "老师",
      result: "未到堂",
      at: "2026-10-31T17:52:00+08:00",
    }).data;

    const resolveTeacherCmd = {
      type: "lesson.attendanceFollowUp.resolve" as const,
      lessonId: lesson.id,
      person: "老师" as const,
      note: "已联系老师准备上课",
    };

    // 通知仍只推送给直属 TM（不推给非直属 TM），但任意 TM 均可协同查看待办与处理
    const otherTmNotifs = buildAdminNotifications(cur, {
      roleId: otherTm.roleId,
      accountId: otherTm.id,
      can: (p) => canBusiness(cur, { accountId: otherTm.id, roleId: otherTm.roleId, name: otherTm.name }, p),
    });
    expect(otherTmNotifs.some((n) => n.id === `attendance:${lesson.id}:老师`)).toBe(false);
    expect(() =>
      assertCommandAccess(cur, { accountId: otherTm.id, roleId: otherTm.roleId, name: otherTm.name }, resolveTeacherCmd),
    ).not.toThrow();

    // 直属 TM 与学员教务均可收到「老师开课未进教室」通知，另一组无关联教务不收通知
    const tmNotifs = buildAdminNotifications(cur, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p) => canBusiness(cur, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    });
    const opsANotifs = buildAdminNotifications(cur, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    const opsBNotifs = buildAdminNotifications(cur, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p) => canBusiness(cur, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    });
    expect(tmNotifs.some((n) => n.id === `attendance:${lesson.id}:老师` && n.title === "老师开课未进教室")).toBe(true);
    expect(opsANotifs.some((n) => n.id === `attendance:${lesson.id}:老师` && n.title === "老师开课未进教室")).toBe(true);
    expect(opsBNotifs.some((n) => n.id === `attendance:${lesson.id}:老师`)).toBe(false);

    // 教务与直属 TM 在待办表均可见且可操作完成
    const opsTodos = buildAdminTodos(cur, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    const teacherAbsenceTodo = opsTodos.find((item) => item.kind === "teacher_absence")!;
    expect(teacherAbsenceTodo.ownerRole).toBe("ops_and_tm");
    expect(teacherAbsenceTodo.canAct).toBe(true);

    expect(() =>
      assertCommandAccess(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, resolveTeacherCmd),
    ).not.toThrow();
    expect(() =>
      assertCommandAccess(cur, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, resolveTeacherCmd),
    ).not.toThrow();
    cur = transition(cur, {
      ...resolveTeacherCmd,
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    const afterTodos = buildAdminTodos(cur, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    expect(afterTodos.find((item) => item.id === teacherAbsenceTodo.id)?.status).toBe("已完成");
    expect(afterTodos.find((item) => item.id === teacherAbsenceTodo.id)?.completedBy).toBe(opsA.name);
  });

  it("通知定向过滤、我已知晓全局仅记录首位点击人并同步展示到待办", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma
    const lead = state.accounts.find((a) => a.id === "u5")!; // Grace A队二组组长
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina

    const opsANotifs = buildAdminNotifications(state, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    const opsBNotifs = buildAdminNotifications(state, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p) => canBusiness(state, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    });

    const checkinNotif = opsANotifs.find((n) => n.kind === "missed_checkin")!;
    expect(checkinNotif).toBeTruthy();
    expect(opsBNotifs.some((n) => n.kind === "missed_checkin")).toBe(false);
    expect(opsANotifs.some((n) => n.kind === "sync_issue")).toBe(false);

    const studentInGroupA = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const lessonA = state.lessons.find(
      (l) => l.studentId === studentInGroupA.id && l.status === "待确认" && !l.studentIn,
    )!;
    lessonA.date = "2099-01-15";
    lessonA.status = "未开始";
    lessonA.studentIn = "";
    lessonA.teacherIn = "";
    let cur = transition(state, {
      type: "lesson.attendance",
      id: lessonA.id,
      person: "学员",
      result: "未到堂",
      at: "2026-10-31T18:05:00+08:00",
    }).data;
    const leadNotifs = buildAdminNotifications(
      scopeState(cur, { accountId: lead.id, roleId: lead.roleId, name: lead.name }),
      {
        roleId: lead.roleId,
        accountId: lead.id,
        can: (p) => canBusiness(cur, { accountId: lead.id, roleId: lead.roleId, name: lead.name }, p),
      },
    );
    expect(leadNotifs.some((n) => n.id === `attendance:${lessonA.id}:学员`)).toBe(true);

    // 1. opsA 首次点击确认知晓
    cur = transition(cur, {
      type: "notification.ack",
      id: checkinNotif.id,
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    // 2. 同账号重复点击、其他账号 (tm) 再次点击、或 ackAll 都不会追加或覆盖首位点击人
    const afterSameUser = transition(cur, {
      type: "notification.ack",
      id: checkinNotif.id,
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    const secondAckResult = transition(afterSameUser, {
      type: "notification.ack",
      id: checkinNotif.id,
      operator: tm.name,
      operatorAccountId: tm.id,
    });
    expect(secondAckResult.message).toBe(`${opsA.name} 已确认知晓`);
    const afterAllAck = transition(secondAckResult.data, {
      type: "notification.ackAll",
      ids: [checkinNotif.id],
      operator: opsB.name,
      operatorAccountId: opsB.id,
    }).data;
    expect(afterAllAck.notificationAcks?.[checkinNotif.id]).toHaveLength(1);
    expect(afterAllAck.notificationAcks?.[checkinNotif.id]?.[0]?.name).toBe(opsA.name);

    const opsAAfter = buildAdminNotifications(afterAllAck, {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p) => canBusiness(afterAllAck, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    });
    const tmAfter = buildAdminNotifications(afterAllAck, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p) => canBusiness(afterAllAck, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    });
    const opsANotifAfter = opsAAfter.find((n) => n.id === checkinNotif.id)!;
    const tmNotifAfter = tmAfter.find((n) => n.id === checkinNotif.id)!;
    expect(opsANotifAfter.ackedByMe).toBe(true);
    expect(opsANotifAfter.myAck?.accountId).toBe(opsA.id);
    expect(tmNotifAfter.ackedByMe).toBe(true);
    expect(tmNotifAfter.myAck).toBeUndefined();
    expect(tmNotifAfter.acks.map((a) => a.name)).toEqual([opsA.name]);

    const todo = buildAdminTodos(afterAllAck, {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p) => canBusiness(afterAllAck, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    }).find((t) => t.notificationId === checkinNotif.id)!;
    expect(todo.acks?.map((a) => a.name)).toEqual([opsA.name]);

    // 历史兼容：即便存储中存在多人知晓数组，构建通知与待办也仅展示首位点击人
    const legacyMultiAck = structuredClone(afterAllAck);
    legacyMultiAck.notificationAcks![checkinNotif.id] = [
      { accountId: opsA.id, name: opsA.name, at: "2026-10-31T18:05:00+08:00" },
      { accountId: tm.id, name: tm.name, at: "2026-10-31T18:10:00+08:00" },
    ];
    expect(
      buildAdminTodos(legacyMultiAck, { roleId: tm.roleId, accountId: tm.id, can: () => true })
        .find((t) => t.notificationId === checkinNotif.id)
        ?.acks?.map((a) => a.name),
    ).toEqual([opsA.name]);
    expect(
      buildAdminNotifications(legacyMultiAck, { roleId: tm.roleId, accountId: tm.id, can: () => true })
        .find((n) => n.id === checkinNotif.id)
        ?.acks.map((a) => a.name),
    ).toEqual([opsA.name]);

    const changelog: StateChangelogEntry = {
      revision: afterAllAck.revision,
      baseRevision: cur.revision,
      payrollRevision: 1,
      scopeAffecting: false,
      settingsPatch: {
        notificationAcks: afterAllAck.notificationAcks,
      },
      collections: {},
    };
    const delta = tryBuildScopedDelta(
      afterAllAck,
      { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name },
      [changelog],
      "zh",
      "hash-opsB",
      1,
      cur.revision,
    );
    expect(delta?.settingsPatch?.adminTodos).toBeDefined();
  });

  it("resolves teacherId and teacherName for teacher_leave and lesson tasks lacking task.teacherId, and skips retired availability tasks", () => {
    const state = createSeed();
    const lesson = state.lessons[0];
    const expectedTeacher = state.teachers.find((t) => t.id === lesson.teacherId)!;
    state.tasks.unshift(
      {
        id: "t-avail-no-tid",
        studentId: lesson.studentId,
        title: `${expectedTeacher.name}调整可上课时间`,
        owner: "林悦",
        dueDate: "",
        note: "涉及 1 节课，请核对安排并联系学员。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-10-31T08:00:00+08:00",
        sourceType: "teacher",
        sourceId: `availability:${expectedTeacher.id}:[]`,
        lessonIds: [lesson.id],
      },
      {
        id: "t-leave-no-tid",
        studentId: lesson.studentId,
        title: "通知学员老师请假",
        owner: "林悦",
        dueDate: "",
        note: "涉及 1 节课，请核对安排并联系学员。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-10-31T08:02:00+08:00",
        sourceType: "teacher",
        sourceId: "leave:legacy-no-tid",
        lessonIds: [lesson.id],
      },
      {
        id: "t-lesson-no-tid",
        studentId: lesson.studentId,
        title: "核实取消课程课时",
        owner: "林悦",
        dueDate: "",
        note: "请核实是否扣课。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-10-31T08:05:00+08:00",
        sourceType: "lesson",
        sourceId: lesson.id,
        lessonIds: [lesson.id],
      },
    );
    const todos = buildAdminTodos(state, {
      roleId: "admin",
      can: () => true,
    });
    expect(todos.some((t) => t.taskId === "t-avail-no-tid")).toBe(false);
    const leaveTodo = todos.find((t) => t.taskId === "t-leave-no-tid")!;
    const lessonTodo = todos.find((t) => t.taskId === "t-lesson-no-tid")!;
    expect(leaveTodo.teacherId).toBe(expectedTeacher.id);
    expect(leaveTodo.teacherName).toBe(expectedTeacher.name);
    expect(lessonTodo.teacherId).toBe(expectedTeacher.id);
    expect(lessonTodo.teacherName).toBe(expectedTeacher.name);
  });

  it("手动核实当天未打卡后再次扫描不复活；首课变更则重新告警", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const teacher = state.teachers[0];
    const student = state.students[0];
    teacher.tmAccountId = tm.id;
    teacher.status = "在职";
    student.owner = opsA.name;
    student.ownerAccountId = opsA.id;
    state.lessons = [
      {
        ...state.lessons[0],
        id: "l-chk-today-1",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "18:00",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
      {
        ...state.lessons[0],
        id: "l-chk-today-2",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "19:00",
        duration: 25,
        status: "未开始",
        deducted: false,
      },
    ];
    state.teacherCheckIns = [];
    const t1740 = Date.parse(`${DEMO_TODAY}T17:40:00+08:00`);
    const alerted = scanMissingCheckInAlerts(state, t1740);
    const chk = alerted.teacherCheckIns!.find((c) => c.teacherId === teacher.id && c.date === DEMO_TODAY)!;
    expect(chk.firstLessonId).toBe("l-chk-today-1");

    const resolved = transition(alerted, {
      type: "checkin.resolve",
      id: chk.id,
      note: "已确认老师在准备中",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    // 当天同一首课再次扫描（无新变化），不得复活为未处理
    const rescanned = scanMissingCheckInAlerts(resolved, t1740 + 60_000);
    const afterRescan = rescanned.teacherCheckIns!.find((c) => c.id === chk.id)!;
    expect(afterRescan.resolvedAt).toBeTruthy();
    expect(afterRescan.resolvedBy).toBe(opsA.name);

    // 若 18:00 课被取消导致首课变为 19:00，则清除旧处理状态重新告警
    const canceledFirst = transition(rescanned, {
      type: "lesson.cancel",
      id: "l-chk-today-1",
      reason: "学员请假",
      responsibility: "学员",
    }).data;
    const t1840 = Date.parse(`${DEMO_TODAY}T18:40:00+08:00`);
    const reAlerted = scanMissingCheckInAlerts(canceledFirst, t1840);
    const nextChk = reAlerted.teacherCheckIns!.find((c) => c.id === chk.id)!;
    expect(nextChk.firstLessonId).toBe("l-chk-today-2");
    expect(nextChk.resolvedAt).toBeUndefined();
    expect(nextChk.resolvedBy).toBeUndefined();
  });

  it("未到堂处理或取消后移除通知，同步异常按单课独立知晓且角色通知严格隔离", () => {
    const state = createSeed();
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const lesson = state.lessons.find((l) => l.status === "待确认" && l.sync === "已同步") ?? state.lessons.find((l) => l.status === "待确认")!;
    lesson.date = "2099-01-15";
    lesson.status = "未开始";
    lesson.sync = "已同步";
    lesson.studentIn = "";
    lesson.teacherIn = "";
    const teacher = state.teachers.find((t) => t.id === lesson.teacherId)!;
    teacher.tmAccountId = tm.id;

    // 1. 学员未到堂生成通知 -> 手动完成或取消后从通知中心消隐
    let cur = transition(state, {
      type: "lesson.attendance",
      id: lesson.id,
      person: "学员",
      result: "未到堂",
      at: "2026-10-31T18:05:00+08:00",
    }).data;
    expect(
      buildAdminNotifications(cur, { roleId: "admin", accountId: "u1", can: () => true }).some(
        (n) => n.id === `attendance:${lesson.id}:学员`,
      ),
    ).toBe(true);
    cur = transition(cur, {
      type: "lesson.attendanceFollowUp.resolve",
      lessonId: lesson.id,
      person: "学员",
      note: "已跟进",
      operator: "管理员",
      operatorAccountId: "u1",
    }).data;
    expect(
      buildAdminNotifications(cur, { roleId: "admin", accountId: "u1", can: () => true }).some(
        (n) => n.id === `attendance:${lesson.id}:学员`,
      ),
    ).toBe(false);

    // 2. 同步异常不再进入待办事项，仅保留在有权限管理员的纯通知中，且按单课独立知晓；修好其中 1 条不影响另一条已保留的知晓记录
    expect(
      buildAdminTodos(cur, { roleId: "admin", accountId: "u1", can: () => true }).some(
        (t) => t.kind === "sync_issue",
      ),
    ).toBe(false);

    const syncNotifBefore = buildAdminNotifications(cur, { roleId: "admin", accountId: "u1", can: () => true }).find(
      (n) => n.kind === "sync_issue",
    )!;
    expect(syncNotifBefore.hasTodo).toBe(false);
    const ackIds = syncNotifBefore.ackIds ?? [];
    expect(ackIds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ackIds).size).toBe(ackIds.length);

    cur = transition(cur, {
      type: "notification.ack",
      id: ackIds[0],
      operator: "管理员",
      operatorAccountId: "u1",
    }).data;

    const syncNotifPartial = buildAdminNotifications(cur, { roleId: "admin", accountId: "u1", can: () => true }).find(
      (n) => n.kind === "sync_issue",
    )!;
    expect(syncNotifPartial.ackedByMe).toBe(false);
    expect(syncNotifPartial.acks).toHaveLength(1);
    expect(syncNotifPartial.detailLine).toContain("待知晓");

    // 修好第 2 条，第 1 条的知晓记录不丢失，且汇总通知变为已全部知晓
    const secondLessonId = ackIds[1].replace(/^sync:/, "");
    const curFixedSecond = structuredClone(cur);
    const fixedLesson = curFixedSecond.lessons.find((l) => l.id === secondLessonId)!;
    fixedLesson.sync = "已同步";
    fixedLesson.attendance = "正常";
    const syncNotifAfterFix = buildAdminNotifications(curFixedSecond, { roleId: "admin", accountId: "u1", can: () => true }).find(
      (n) => n.kind === "sync_issue",
    )!;
    expect(syncNotifAfterFix.acks).toHaveLength(1);
    expect(syncNotifAfterFix.ackedByMe).toBe(true);

    // 3. 财务无 accountId 切角色时不收打卡或老师变动通知；TM 不收未分配教务学员的老师变动通知，且可点直属老师详情
    const financeNotifs = buildAdminNotifications(cur, {
      roleId: "finance",
      can: (p) => canBusiness(cur, { accountId: "u-fin", roleId: "finance", name: "财务" }, p),
    });
    expect(financeNotifs).toEqual([]);

    const unassignedStu = cur.students[0];
    unassignedStu.owner = "";
    unassignedStu.ownerAccountId = undefined;
    cur.tasks.unshift({
      id: "t-unassigned-leave-check",
      studentId: unassignedStu.id,
      teacherId: teacher.id,
      title: `${teacher.name}请假影响已排课程`,
      owner: "",
      dueDate: "",
      note: "涉及 1 节课",
      status: "待处理",
      result: "",
      completedAt: "",
      createdAt: "2026-10-31T09:00:00+08:00",
      sourceType: "teacher",
      sourceId: `leave:${teacher.id}:check`,
      lessonIds: [lesson.id],
    });
    const tmScopeId = { accountId: tm.id, roleId: tm.roleId, name: tm.name };
    const tmNotifs = buildAdminNotifications(cur, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p) => canBusiness(cur, tmScopeId, p),
    });
    expect(tmNotifs.some((n) => n.id === "task:t-unassigned-leave-check")).toBe(false);

    const tmTodos = buildAdminTodos(cur, {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p) => canBusiness(cur, tmScopeId, p),
    });
    expect(tmTodos.find((t) => t.taskId === "t-unassigned-leave-check")?.canNavigateTeacher).toBe(true);
  });

  it("老师请假跨天日期与精确受影响课程跳转参数同步生成到待办和通知", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = state.teachers[0];
    state.tasks.unshift({
      id: "t-multiday-leave",
      studentId: student.id,
      teacherId: teacher.id,
      title: `${teacher.name}请假，需要核对课程`,
      owner: opsA.name,
      ownerAccountId: opsA.id,
      dueDate: "",
      note: "涉及 2 节课，请核对安排并联系学员。",
      status: "待处理",
      result: "",
      completedAt: "",
      createdAt: "2026-12-10T10:00:00+08:00",
      sourceType: "teacher",
      sourceId: `leave:${teacher.id}:2026-12-18:2026-12-20`,
      lessonIds: ["l-impact-1", "l-impact-2"],
    });

    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const todo = buildAdminTodos(state, opsIdentity).find((t) => t.taskId === "t-multiday-leave")!;
    expect(todo.summary).toBe("12-18 至 12-20 请假 · 涉及 2 节已排课");
    expect(todo.actionPath).toBe(`/lessons?student=${encodeURIComponent(student.id)}&lessons=l-impact-1%2Cl-impact-2`);

    const notif = buildAdminNotifications(state, opsIdentity).find((n) => n.id === "task:t-multiday-leave")!;
    expect(notif.detailLine).toBe("12-18 至 12-20 请假 · 涉及 2 节已排课");
    expect(notif.actions[0]?.path).toBe(`/lessons?student=${encodeURIComponent(student.id)}&lessons=l-impact-1%2Cl-impact-2`);
  });

  it("课中未到堂在进教室或下课后自动收口，课后考勤缺席仅生成纯通知不进待办", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita
    const tm = state.accounts.find((a) => a.id === "u4")!; // Tina
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = state.teachers[0]!;
    teacher.tmAccountId = tm.id;
    const sample = state.lessons[0]!;
    state.lessons = [
      {
        ...sample,
        id: "l-enter-later",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "17:50",
        duration: 25,
        status: "未开始",
        sync: "已同步",
        attendance: "正常",
        teacherIn: "",
        studentIn: "",
        deducted: false,
      },
      {
        ...sample,
        id: "l-end-auto",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "17:45",
        duration: 25,
        status: "未开始",
        sync: "已同步",
        attendance: "正常",
        teacherIn: "",
        studentIn: "",
        deducted: false,
      },
      {
        ...sample,
        id: "l-postclass-absent",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "15:00",
        duration: 25,
        status: "待确认",
        sync: "已同步",
        attendance: "正常",
        deducted: false,
      },
    ];
    state.teacherCheckIns = [];

    const nowInClass = Date.parse(`${DEMO_TODAY}T18:00:00+08:00`);
    let cur = transition(state, {
      type: "lesson.attendance",
      id: "l-enter-later",
      person: "老师",
      result: "未到堂",
      at: `${DEMO_TODAY}T17:51:00+08:00`,
    }).data;
    cur = transition(cur, {
      type: "lesson.attendance",
      id: "l-end-auto",
      person: "学员",
      result: "未到堂",
      at: `${DEMO_TODAY}T17:46:00+08:00`,
    }).data;

    // 1. 第 3 分钟老师进入教室 -> 待办自动变为已完成（已到堂），通知立即消失
    cur = transition(cur, {
      type: "lesson.attendance",
      id: "l-enter-later",
      person: "老师",
      result: "到堂",
      at: `${DEMO_TODAY}T17:53:00+08:00`,
    }).data;
    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(cur, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(cur, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };
    const enteredTodo = buildAdminTodos(cur, opsIdentity, nowInClass).find(
      (t) => t.id === "todo:attendance:l-enter-later:老师",
    )!;
    expect(enteredTodo.status).toBe("已完成");
    expect(enteredTodo.completedBy).toBe(`${teacher.name}（已到堂）`);
    expect(enteredTodo.result).toBe("17:53 已进入教室");
    expect(
      buildAdminNotifications(cur, opsIdentity, nowInClass).some(
        (n) => n.id === "attendance:l-enter-later:老师",
      ),
    ).toBe(false);

    // 2. 到下课时间（18:10）未进入教室的课中催课自动结束，不再留在待处理列表
    const nowAfterEnd = Date.parse(`${DEMO_TODAY}T18:11:00+08:00`);
    const endedTodo = buildAdminTodos(cur, opsIdentity, nowAfterEnd).find(
      (t) => t.id === "todo:attendance:l-end-auto:学员",
    )!;
    expect(endedTodo.status).toBe("已完成");
    expect(endedTodo.completedBy).toBe("下课自动结束");
    expect(
      buildAdminNotifications(cur, opsIdentity, nowAfterEnd).some(
        (n) => n.id === "attendance:l-end-auto:学员",
      ),
    ).toBe(false);

    // 3. 课后 ClassIn 汇总判定老师缺席 (result: "缺席") -> 不生成待办，只生成纯通知给 TM + 学员教务
    cur = transition(cur, {
      type: "lesson.attendance",
      id: "l-postclass-absent",
      person: "老师",
      result: "缺席",
      at: `${DEMO_TODAY}T15:30:00+08:00`,
      operator: "ClassIn 回调",
    }).data;
    expect(
      buildAdminTodos(cur, opsIdentity, nowAfterEnd).some(
        (t) => t.lessonId === "l-postclass-absent",
      ),
    ).toBe(false);
    const opsPostNotif = buildAdminNotifications(cur, opsIdentity, nowAfterEnd).find(
      (n) => n.id === "absence:l-postclass-absent:老师",
    )!;
    const tmPostNotif = buildAdminNotifications(cur, tmIdentity, nowAfterEnd).find(
      (n) => n.id === "absence:l-postclass-absent:老师",
    )!;
    expect(opsPostNotif.title).toBe("课后考勤：老师缺席");
    expect(opsPostNotif.hasTodo).toBe(false);
    expect(opsPostNotif.todoId).toBeUndefined();
    expect(tmPostNotif.id).toBe(opsPostNotif.id);

    // 首位点击「我已知晓」后双方同步移入已知晓
    cur = transition(cur, {
      type: "notification.ack",
      id: opsPostNotif.id,
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;
    expect(
      buildAdminNotifications(cur, opsIdentity, nowAfterEnd).find(
        (n) => n.id === opsPostNotif.id,
      )?.ackedByMe,
    ).toBe(true);
  });

  it("学员退费不再生成待办，历史遗留退费待办也不会展示在待办与通知中", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    // V3：退费前先取消未开始课程
    state.lessons = state.lessons.map((l) =>
      l.studentId === student.id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    const afterRefund = transition(state, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "退费",
      reason: "学员确认退费",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    expect(
      afterRefund.tasks.some(
        (task) => task.studentId === student.id && task.sourceType === "student",
      ),
    ).toBe(false);

    afterRefund.tasks.unshift({
      id: "legacy-refund-stop",
      studentId: student.id,
      title: "退款停用：候课名单",
      owner: opsA.name,
      ownerAccountId: opsA.id,
      dueDate: "",
      note: "历史遗留待办",
      status: "待处理",
      result: "",
      completedAt: "",
      sourceType: "student",
      sourceId: `refund:${student.id}:候课名单`,
      createdAt: "2026-12-10T10:00:00+08:00",
    });

    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(afterRefund, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    expect(buildAdminTodos(afterRefund, opsIdentity).some((t) => t.taskId === "legacy-refund-stop")).toBe(false);
    expect(buildAdminNotifications(afterRefund, opsIdentity).some((n) => n.id === "task:legacy-refund-stop")).toBe(false);
  });

  it("老师 24h 内请假先由 TM 无紧急审批，审批通过后才向教务推送「24h内临时请假」紧急待办且优先排序", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(`${DEMO_TODAY}T10:00:00+08:00`));
      const state = createSeed();
    const admin = state.accounts.find((a) => a.id === "u1")!;
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = state.teachers[0]!;
    teacher.tmAccountId = tm.id;
    const sample = state.lessons[0]!;
    state.lessons = [
      {
        ...sample,
        id: "l-leave-urgent",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "20:00",
        duration: 25,
        status: "未开始",
        leaveFlag: false,
      },
      {
        ...sample,
        id: "l-leave-advance",
        studentId: student.id,
        teacherId: teacher.id,
        date: addDays(DEMO_TODAY, 3),
        time: "20:00",
        duration: 25,
        status: "未开始",
        leaveFlag: false,
      },
    ];
    state.tasks = [
      {
        id: "t-other-pending",
        studentId: student.id,
        title: "常规教务核实",
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: DEMO_TODAY,
        note: "普通待办",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T23:50:00+08:00`,
        sourceType: "lesson",
        sourceId: "l-leave-advance",
        lessonIds: ["l-leave-advance"],
      },
    ];

    const submitted = transition(state, {
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: ["l-leave-urgent"],
        reason: "突发高烧无法上课",
      },
      operator: teacher.name,
    }).data;

    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(submitted, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(submitted, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };

    // 1. 审批前：TM 收到普通 leave_review（不标 urgent），教务尚未收到任何 teacher_leave 待办或通知
    const pendingReview = submitted.leaves.find((lv) => lv.teacherId === teacher.id && lv.status === "待审批")!;
    const tmReviewTodo = buildAdminTodos(submitted, tmIdentity).find((t) => t.leaveId === pendingReview.id)!;
    const tmReviewNotif = buildAdminNotifications(submitted, tmIdentity).find((n) => n.id === `leave-review:${pendingReview.id}`)!;
    expect(tmReviewTodo.kind).toBe("leave_review");
    expect(tmReviewTodo.urgent).toBeUndefined();
    expect(tmReviewNotif.urgent).toBeUndefined();
    expect(buildAdminTodos(submitted, opsIdentity).some((t) => t.kind === "teacher_leave")).toBe(false);
    expect(buildAdminNotifications(submitted, opsIdentity).some((n) => n.kind === "teacher_leave")).toBe(false);

    // 2. TM 审批通过 24h 内请假 -> 教务收到紧急「24h内临时请假」，并排在更新创建时间的普通待办之前
    const approvedUrgent = transition(submitted, {
      type: "leave.review",
      id: pendingReview.id,
      approve: true,
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;
    // Also approve a >24h leave for comparison
    const submittedAdv = transition(approvedUrgent, {
      type: "leave.request",
      leave: {
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: ["l-leave-advance"],
        reason: "三天后家中有事",
      },
      operator: teacher.name,
    }).data;
    const pendingAdv = submittedAdv.leaves.find((lv) => lv.status === "待审批")!;
    const approvedBoth = transition(submittedAdv, {
      type: "leave.review",
      id: pendingAdv.id,
      approve: true,
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;

    const opsBothIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(approvedBoth, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const adminIdentity = {
      roleId: admin.roleId,
      accountId: admin.id,
      can: (p: string) => canBusiness(approvedBoth, { accountId: admin.id, roleId: admin.roleId, name: admin.name }, p),
    };
    const opsTodos = buildAdminTodos(approvedBoth, opsBothIdentity);
    const urgentTodo = opsTodos.find((t) => t.lessonId === "l-leave-urgent" && t.kind === "teacher_leave")!;
    const advanceTodo = opsTodos.find((t) => t.lessonId === "l-leave-advance" && t.kind === "teacher_leave")!;
    expect(urgentTodo.categoryLabel).toBe("24h内临时请假");
    expect(urgentTodo.urgent).toBe(true);
    expect(advanceTodo.categoryLabel).toBe("老师请假");
    expect(advanceTodo.urgent).toBeUndefined();

    // 紧急待办应排在普通待办（createdAt 更晚的 t-other-pending）之前
    const pendingAdminTodos = buildAdminTodos(approvedBoth, adminIdentity).filter((t) => t.status === "待处理");
    const urgentIdx = pendingAdminTodos.findIndex((t) => t.id === urgentTodo.id);
    const otherIdx = pendingAdminTodos.findIndex((t) => t.taskId === "t-other-pending");
    expect(urgentIdx).toBeGreaterThanOrEqual(0);
    expect(otherIdx).toBeGreaterThan(urgentIdx);

    const opsNotifs = buildAdminNotifications(approvedBoth, opsBothIdentity);
    const urgentNotif = opsNotifs.find((n) => n.todoId === urgentTodo.id)!;
    const advanceNotif = opsNotifs.find((n) => n.todoId === advanceTodo.id)!;
    expect(urgentNotif.categoryLabel).toBe("24h内临时请假");
    expect(urgentNotif.urgent).toBe(true);
    expect(urgentNotif.tone).toBe("danger");
    expect(advanceNotif.categoryLabel).toBe("老师请假");
    expect(advanceNotif.urgent).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("课中网络异常生成高优待办与通知（含老师侧协同 TM，仅学员侧仅教务），支持人工处理及下课自动收口", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const teacher = state.teachers[0]!;
    teacher.tmAccountId = tm.id;
    const sample = state.lessons[0]!;
    state.teacherCheckIns = [];
    state.lessons = [
      {
        ...sample,
        id: "l-net-both",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "17:45",
        duration: 25,
        status: "未开始",
        networkAlertAt: `${DEMO_TODAY}T17:52:00+08:00`,
        networkAlertSides: ["老师", "学员"],
      },
      {
        ...sample,
        id: "l-net-student-only",
        studentId: student.id,
        teacherId: teacher.id,
        date: DEMO_TODAY,
        time: "17:45",
        duration: 25,
        status: "未开始",
        networkAlertAt: `${DEMO_TODAY}T17:55:00+08:00`,
        networkAlertSides: ["学员"],
      },
    ];

    const nowInClass = Date.parse(`${DEMO_TODAY}T18:00:00+08:00`);
    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(state, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };

    const opsTodos = buildAdminTodos(state, opsIdentity, nowInClass);
    const tmTodos = buildAdminTodos(state, tmIdentity, nowInClass);

    const bothOps = opsTodos.find((t) => t.lessonId === "l-net-both" && t.kind === "in_class_network")!;
    const bothTm = tmTodos.find((t) => t.lessonId === "l-net-both" && t.kind === "in_class_network")!;
    expect(bothOps.urgent).toBe(true);
    expect(bothOps.ownerRole).toBe("ops_and_tm");
    expect(bothOps.actionPath).toBe("/lessons?lesson=l-net-both&detailTab=network");
    expect(bothOps.canAct).toBe(true);
    expect(bothTm.canAct).toBe(true);

    const stuOnlyOps = opsTodos.find((t) => t.lessonId === "l-net-student-only" && t.kind === "in_class_network")!;
    const stuOnlyTm = tmTodos.find((t) => t.lessonId === "l-net-student-only" && t.kind === "in_class_network")!;
    expect(stuOnlyOps.ownerRole).toBe("ops");
    expect(stuOnlyOps.canAct).toBe(true);
    expect(stuOnlyTm.canAct).toBe(false);

    const tmNotifs = buildAdminNotifications(state, tmIdentity, nowInClass);
    expect(tmNotifs.some((n) => n.id === "network:l-net-both")).toBe(true);
    expect(tmNotifs.some((n) => n.id === "network:l-net-student-only")).toBe(false);

    // 人工标记已处理 -> 待办完成、通知消失
    const resolved = transition(state, {
      type: "lesson.networkAlert.resolve",
      lessonId: "l-net-both",
      note: "已协助切换热点恢复通话",
      operator: tm.name,
      operatorAccountId: tm.id,
    }).data;
    const doneBoth = buildAdminTodos(resolved, opsIdentity, nowInClass).find((t) => t.id === bothOps.id)!;
    expect(doneBoth.status).toBe("已完成");
    expect(doneBoth.result).toBe("已协助切换热点恢复通话");
    expect(
      buildAdminNotifications(resolved, opsIdentity, nowInClass).some((n) => n.id === "network:l-net-both"),
    ).toBe(false);

    // 未人工处理但在下课后自动收口
    const nowAfterEnd = Date.parse(`${DEMO_TODAY}T18:15:00+08:00`);
    const autoClosed = buildAdminTodos(resolved, opsIdentity, nowAfterEnd).find((t) => t.id === stuOnlyOps.id)!;
    expect(autoClosed.status).toBe("已完成");
    expect(autoClosed.completedBy).toBe("下课自动结束");
    expect(
      buildAdminNotifications(resolved, opsIdentity, nowAfterEnd).some((n) => n.id === "network:l-net-student-only"),
    ).toBe(false);
  });

  it("学员请假频繁预警与缺席频繁高危待办及通知仅对教务/管理员生成，不推给 TM", () => {
    const state = createSeed();
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    state.tasks = [
      {
        id: "risk-cancel-1",
        studentId: student.id,
        title: `学员请假频繁预警：${student.name}`,
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: "",
        note: "近 14 天学员原因取消 4 次（预警黄标），请及时回访跟进。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T10:00:00+08:00`,
        sourceType: "risk",
        sourceId: `student-risk:cancel:${student.id}:l4`,
        lessonIds: ["l1", "l2", "l3", "l4"],
      },
      {
        id: "risk-absence-1",
        studentId: student.id,
        title: `学员缺席频繁高危：${student.name}`,
        owner: opsA.name,
        ownerAccountId: opsA.id,
        dueDate: "",
        note: "近 14 天学员缺席 3 次（高危红标），请及时回访跟进。",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: `${DEMO_TODAY}T11:00:00+08:00`,
        sourceType: "risk",
        sourceId: `student-risk:absence:${student.id}:a3`,
        lessonIds: ["a1", "a2", "a3"],
      },
    ];

    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(state, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };

    const opsTodos = buildAdminTodos(state, opsIdentity);
    const cancelTodo = opsTodos.find((t) => t.kind === "student_frequent_cancel")!;
    const absenceTodo = opsTodos.find((t) => t.kind === "student_frequent_absence")!;
    expect(cancelTodo.categoryLabel).toBe("请假频繁");
    expect(cancelTodo.summary).toBe("近 14 天学员原因取消 4 次");
    expect(cancelTodo.urgent).toBeUndefined();
    expect(cancelTodo.actionPath).toContain(`/lessons?student=${encodeURIComponent(student.id)}`);
    expect(absenceTodo.categoryLabel).toBe("缺席频繁");
    expect(absenceTodo.summary).toBe("近 14 天学员缺席 3 次");
    expect(absenceTodo.urgent).toBe(true);

    const opsNotifs = buildAdminNotifications(state, opsIdentity);
    const cancelNotif = opsNotifs.find((n) => n.kind === "student_frequent_cancel")!;
    const absenceNotif = opsNotifs.find((n) => n.kind === "student_frequent_absence")!;
    expect(cancelNotif.detailLine).toBe("近 14 天学员原因取消 4 次");
    expect(cancelNotif.tone).toBe("warning");
    expect(cancelNotif.urgent).toBeUndefined();
    expect(absenceNotif.detailLine).toBe("近 14 天学员缺席 3 次");
    expect(absenceNotif.tone).toBe("danger");
    expect(absenceNotif.urgent).toBe(true);

    const tmTodos = buildAdminTodos(state, tmIdentity);
    expect(tmTodos.find((t) => t.kind === "student_frequent_cancel")?.canAct).toBe(false);
    expect(tmTodos.find((t) => t.kind === "student_frequent_absence")?.canAct).toBe(false);
    expect(
      buildAdminNotifications(state, tmIdentity).some(
        (n) => n.kind === "student_frequent_cancel" || n.kind === "student_frequent_absence",
      ),
    ).toBe(false);
  });

  it("formatLeaveReviewSummary 与 leave_review 待办/通知输出精简结构化文案", () => {
    expect(
      formatLeaveReviewSummary({
        mode: "lessons",
        start: "2026-12-19T19:00",
        end: "2026-12-19T19:25",
        impactedCount: 1,
        lessonIdsLength: 1,
      }),
    ).toBe("申请取消 1 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "lessons",
        start: "2026-12-19T19:00",
        end: "2026-12-20T20:25",
        impactedCount: 0,
        lessonIdsLength: 2,
      }),
    ).toBe("申请取消 2 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T00:00:00",
        end: "2026-12-22T23:59:59",
        impactedCount: 1,
      }),
    ).toBe("请假 1 天（12-22）· 涉及 1 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22",
        end: "2026-12-24",
        impactedCount: 5,
      }),
    ).toBe("请假 3 天（12-22 至 12-24）· 涉及 5 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T18:00:00",
        end: "2026-12-22T21:00:00",
        impactedCount: 1,
      }),
    ).toBe("请假 3 小时（12-22 18:00–21:00）· 涉及 1 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T18:00:00",
        end: "2026-12-22T20:30:00",
        impactedCount: 0,
      }),
    ).toBe("请假 2.5 小时（12-22 18:00–20:30）· 无已排课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T18:00:00",
        end: "2026-12-22T18:45:00",
        impactedCount: 1,
      }),
    ).toBe("请假 45 分钟（12-22 18:00–18:45）· 涉及 1 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T18:00:00",
        end: "2026-12-23T12:00:00",
        impactedCount: 2,
      }),
    ).toBe("请假 18 小时（12-22 18:00 至 12-23 12:00）· 涉及 2 节课");
    expect(
      formatLeaveReviewSummary({
        mode: "time_range",
        start: "2026-12-22T18:00:00",
        end: "2026-12-24T06:00:00",
        impactedCount: 3,
      }),
    ).toBe("请假 1.5 天（12-22 18:00 至 12-24 06:00）· 涉及 3 节课");

    const state = createSeed();
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const teacher = state.teachers[0]!;
    teacher.tmAccountId = tm.id;
    state.lessons = [];
    state.leaves = [
      {
        id: "lv-copy-time",
        teacherId: teacher.id,
        mode: "time_range",
        start: "2099-12-22T18:00:00",
        end: "2099-12-22T21:00:00",
        reason: "家中有事需请假半天",
        status: "待审批",
        source: "teacher",
        submittedAt: "2099-12-20T10:00:00+08:00",
      },
      {
        id: "lv-copy-cancel",
        teacherId: teacher.id,
        mode: "lessons",
        start: "2099-12-23T19:00",
        end: "2099-12-23T19:25",
        lessonIds: ["missing-lesson-id"],
        reason: "临时身体不适申请取消本节课",
        status: "待审批",
        source: "teacher",
        submittedAt: "2099-12-20T11:00:00+08:00",
      },
    ];

    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(state, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };
    const todos = buildAdminTodos(state, tmIdentity);
    const timeTodo = todos.find((t) => t.leaveId === "lv-copy-time")!;
    const cancelTodo = todos.find((t) => t.leaveId === "lv-copy-cancel")!;
    expect(timeTodo.summary).toBe("请假 3 小时（12-22 18:00–21:00）· 无已排课");
    expect(timeTodo.leaveReason).toBe("家中有事需请假半天");
    expect(cancelTodo.summary).toBe("申请取消 1 节课");
    expect(cancelTodo.leaveReason).toBe("临时身体不适申请取消本节课");

    const notifs = buildAdminNotifications(state, tmIdentity);
    const timeNotif = notifs.find((n) => n.id === "leave-review:lv-copy-time")!;
    const cancelNotif = notifs.find((n) => n.id === "leave-review:lv-copy-cancel")!;
    expect(timeNotif.detailLine).toBe("请假 3 小时（12-22 18:00–21:00）· 无已排课");
    expect(timeNotif.body).toContain("原因：家中有事需请假半天");
    expect(cancelNotif.detailLine).toBe("申请取消 1 节课");
    expect(cancelNotif.body).toContain("原因：临时身体不适申请取消本节课");
  });

  it("ClassIn 外部取消在待办生成「去核实」标识，支持跨组值班教务通过 lesson.verifyCancel 自动闭环", () => {
    const state = createSeed();
    state.tasks = [];
    state.teacherCheckIns = [];
    const opsA = state.accounts.find((a) => a.id === "u2")!; // Rita
    const opsB = state.accounts.find((a) => a.id === "u3")!; // Roma (跨组值班)
    const student = state.students.find((s) => s.ownerAccountId === opsA.id)!;
    const lesson = state.lessons.find(
      (l) => l.studentId === student.id && l.status === "未开始",
    )!;

    const afterCancel = transition(state, {
      type: "lesson.cancel",
      id: lesson.id,
      reason: "ClassIn 外部取消，扣课责任待核实",
      responsibility: "平台",
      operator: "ClassIn 同步",
    }).data;

    const opsBIdentity = {
      roleId: opsB.roleId,
      accountId: opsB.id,
      can: (p: string) =>
        canBusiness(afterCancel, { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name }, p),
    };
    const pendingTodos = buildAdminTodos(afterCancel, opsBIdentity);
    const verifyTodo = pendingTodos.find(
      (t) => t.lessonId === lesson.id && t.categoryLabel === "取消课核实",
    )!;
    expect(verifyTodo.categoryLabel).toBe("取消课核实");
    expect(verifyTodo.canVerifyExternalCancel).toBe(true);
    expect(verifyTodo.completionMode).toBe("auto");

    const cmd = {
      type: "lesson.verifyCancel" as const,
      id: lesson.id,
      responsibility: "老师" as const,
      kind: "老师取消",
      reason: "与老师确认外部临时取消，不扣学员课时",
      operator: opsB.name,
      operatorAccountId: opsB.id,
    };
    assertCommandAccess(
      afterCancel,
      { accountId: opsB.id, roleId: opsB.roleId, name: opsB.name },
      cmd,
    );
    const afterVerify = transition(afterCancel, cmd).data;

    const doneTodos = buildAdminTodos(afterVerify, opsBIdentity);
    const completedVerifyTodo = doneTodos.find((t) => t.id === verifyTodo.id)!;
    expect(completedVerifyTodo.status).toBe("已完成");
    expect(completedVerifyTodo.completedBy).toBe(opsB.name);
    expect(completedVerifyTodo.isProxyCompletion).toBe(true);
    expect(completedVerifyTodo.result).toContain("老师（老师取消）");
  });

  it("tryBuildScopedDelta 在反馈变更时重算 adminTodos，并对老师端过滤 autoArchived 3–5星且放行 TM 处理成功差评", () => {
    const state = createSeed();
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    const s1 = state.students.find((s) => s.teacherId === t1.id) ?? state.students[0];
    const teacherAcc = {
      id: "acc-t1-delta",
      name: t1.name,
      phone: "13900003333",
      roleId: "teacher",
      teacherId: t1.id,
      scope: "本人",
      enabled: true,
    };
    state.accounts.push(teacherAcc);
    const opsA = state.accounts.find((a) => a.id === "u2")!;

    const afterArchived = transition(state, {
      type: "feedback.create",
      feedback: {
        studentId: s1.id,
        teacherId: t1.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: s1.owner,
        source: s1.project,
        teacherName: t1.name,
        so: t1.so,
        stage: "",
        grade: "四星",
        categories: [],
        rating: "好评",
        content: "delta 归档 4 星",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: true,
      classInScore: 4,
      classInComment: "delta 归档 4 星",
    }).data;
    const archivedFb = afterArchived.feedback[0];

    let afterTm = transition(afterArchived, {
      type: "feedback.create",
      feedback: {
        studentId: s1.id,
        teacherId: t1.id,
        lessonId: "",
        date: DEMO_TODAY,
        owner: s1.owner,
        source: s1.project,
        teacherName: t1.name,
        so: t1.so,
        stage: "",
        grade: "一星",
        categories: [],
        rating: "差评",
        content: "delta 待核差评",
        screenshots: [],
      },
      entrySource: "classin",
      autoArchived: false,
      classInScore: 1,
      classInComment: "delta 待核差评",
    }).data;
    const complaintFbId = afterTm.feedback[0].id;
    afterTm = transition(afterTm, {
      type: "feedback.customer",
      id: complaintFbId,
      progress: "待TM判定",
      result: "",
      note: "转交 TM",
    }).data;
    afterTm = transition(afterTm, {
      type: "feedback.tm",
      id: complaintFbId,
      jointVerdict: "一星",
      result: "处理成功",
      date: DEMO_TODAY,
      note: "TM 判定处理成功（未结单）",
    }).data;
    const complaintFb = afterTm.feedback.find((f) => f.id === complaintFbId)!;
    expect(complaintFb.status).toBe("处理中");

    const changelog: StateChangelogEntry = {
      revision: afterTm.revision + 1,
      baseRevision: state.revision,
      payrollRevision: 1,
      scopeAffecting: false,
      settingsPatch: {},
      collections: {
        feedback: {
          prepended: [complaintFb, archivedFb],
          appended: [],
          updated: [],
          removedIds: [],
        },
      },
    };

    const opsDelta = tryBuildScopedDelta(
      afterTm,
      { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name },
      [changelog],
      "zh",
      "hash-ops",
      1,
      state.revision,
    );
    const opsTodos = (opsDelta?.settingsPatch?.adminTodos ?? []) as Array<{
      feedbackId?: string;
    }>;
    expect(opsTodos.some((t) => t.feedbackId === complaintFbId)).toBe(true);
    expect(opsTodos.some((t) => t.feedbackId === archivedFb.id)).toBe(false);

    const teacherDelta = tryBuildScopedDelta(
      afterTm,
      {
        accountId: teacherAcc.id,
        roleId: teacherAcc.roleId,
        teacherId: teacherAcc.teacherId,
        name: teacherAcc.name,
      },
      [changelog],
      "zh",
      "hash-teacher",
      1,
      state.revision,
    );
    const teacherFbIds = (
      (teacherDelta?.collections.feedback?.prepended ?? []) as Array<{ id: string }>
    ).map((r) => r.id);
    expect(teacherFbIds).toContain(complaintFbId);
    expect(teacherFbIds).not.toContain(archivedFb.id);
  });

  it("取消课核实与退费停用会在管理端通知抽屉显示，且 sync_issue 浮出最新未确认记录", () => {
    const state = createSeed();
    const admin = state.accounts.find((a) => a.roleId === "admin")!;
    const opsA = state.accounts.find((a) => a.id === "u2")!;
    const tm = state.accounts.find((a) => a.id === "u4")!;
    const student = state.students.find((s) => s.ownerAccountId === opsA.id && s.status === "在读")!;
    const lesson = state.lessons.find((l) => l.studentId === student.id && l.status === "未开始")!;

    const opsIdentity = {
      roleId: opsA.roleId,
      accountId: opsA.id,
      can: (p: string) => canBusiness(state, { accountId: opsA.id, roleId: opsA.roleId, name: opsA.name }, p),
    };
    const tmIdentity = {
      roleId: tm.roleId,
      accountId: tm.id,
      can: (p: string) => canBusiness(state, { accountId: tm.id, roleId: tm.roleId, name: tm.name }, p),
    };
    const adminIdentity = {
      roleId: admin.roleId,
      accountId: admin.id,
      can: () => true,
    };

    // 1. 取消课核实 (不传 kind -> sourceType: "lesson")
    let cur = transition(state, {
      type: "lesson.cancel",
      id: lesson.id,
      responsibility: "学员",
      reason: "测试取消课核实通知",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    // 2. 先取消剩余未开始课程，再办理学员退费停用 (status: "退费")
    cur.lessons = cur.lessons.map((l) =>
      l.studentId === student.id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    cur = transition(cur, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "退费",
      reason: "测试退费通知",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    // 静态 seed 中的 s6 (周安娜, 无退费事件也无 serviceStopResults) 不应混入退费通知
    const opsNotifs = buildAdminNotifications(cur, opsIdentity);
    expect(opsNotifs.some((n) => n.id.startsWith("refund:s6:"))).toBe(false);

    const cancelNotif = opsNotifs.find((n) => n.kind === "cancel_verify" && n.studentName === student.name);
    expect(cancelNotif).toBeTruthy();
    expect(cancelNotif?.hasTodo).toBe(true);
    expect(buildAdminNotifications(cur, tmIdentity).some((n) => n.kind === "cancel_verify")).toBe(false);

    const refundNotif = opsNotifs.find((n) => n.kind === "refund_stop" && n.studentName === student.name);
    expect(refundNotif).toBeTruthy();
    expect(refundNotif?.hasTodo).toBe(false);
    expect(refundNotif?.title).toBe(`学员退费停用：${student.name}`);
    expect(buildAdminNotifications(cur, tmIdentity).some((n) => n.kind === "refund_stop")).toBe(false);

    // 未来课程同步退费失败 -> 通知升级为待处理 danger 且生成新的未确认 ID
    const withPendingStop = structuredClone(cur);
    const targetStudent = withPendingStop.students.find((s) => s.id === student.id)!;
    targetStudent.serviceStopResults = [
      { step: "未来课程", status: "待处理", detail: "1 节未来课取消失败" },
    ];
    const pendingRefundNotif = buildAdminNotifications(withPendingStop, opsIdentity).find(
      (n) => n.kind === "refund_stop" && n.studentName === student.name,
    );
    expect(pendingRefundNotif?.tone).toBe("danger");
    expect(pendingRefundNotif?.title).toBe(`学员退费停用待处理：${student.name}`);

    // 3. sync_issue 具备有效 sortAt 与最新异常摘要
    const nowMs = Date.parse(`${DEMO_TODAY}T18:00:00+08:00`);
    const syncNotif = buildAdminNotifications(cur, adminIdentity, nowMs).find((n) => n.kind === "sync_issue");
    expect(syncNotif).toBeTruthy();
    expect(syncNotif!.sortAt).toBeGreaterThan(0);
    expect(syncNotif!.detailLine).toContain("最新：");
    expect(syncNotif!.timestamp).toBeTruthy();
  });
});
