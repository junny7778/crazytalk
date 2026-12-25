import { getStudentSummary } from "./studentSummary";
import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import {
  emptyStudentProfile,
  stateSchema,
  studentProfileSchema,
} from "./model";

describe("学生表单数字化业务", () => {
  it("无需业务编号建档，保留群名原文并以内部标识关联", () => {
    const data = transition(createSeed(), {
      type: "student.create",
      student: {
        ...emptyStudentProfile(),
        chineseName: "测试学生",
        name: "测试学生",
        groupName: "X0028测试学习群",
        orderStatus: "正常",
      },
    }).data;
    const student = data.students[0];
    expect(student).toMatchObject({
      name: "测试学生",
      groupName: "X0028测试学习群",
      orderStatus: "正常",
      status: "待排课",
      balance: 0,
    });
    expect(student).not.toHaveProperty("code");
    expect(student.id).toBeTruthy();

    expect(
      studentProfileSchema.safeParse({
        ...emptyStudentProfile(),
        chineseName: "无需编号",
        name: "无需编号",
      }).success,
    ).toBe(true);
  });

  it("导入按 ID 更新，同群同名不覆盖，重复或未知 ID 原子拒绝", () => {
    const before = createSeed();
    const profile = {
      ...emptyStudentProfile(),
      openingBalance:0, orderStatus:"正常",
      chineseName: "同名学生",
      name: "同名学生",
      groupName: "某学习群",
      totalUnits: 20,
    };
    const imported = transition(before, {
      type: "student.import",
      students: [profile],
      mode: "skip",
    }).data;
    const student = imported.students.at(-1)!;
    const updated = transition(imported, {
      type: "student.import",
      students: [{ ...profile, importStudentId: student.id, totalUnits: 40 }],
      mode: "update",
    }).data;
    expect(updated.students).toHaveLength(imported.students.length);
    expect(
      updated.students.find((item) => item.id === student.id)?.totalUnits,
    ).toBe(40);
    const renamed = transition(imported, {
      type: "student.import",
      students: [profile],
      mode: "update",
    }).data;
    expect(renamed.students).toHaveLength(imported.students.length + 1);
    expect(() =>
      transition(before, {
        type: "student.import",
        students: [0, 1].map(() => ({
          ...profile,
          importStudentId: before.students[0].id,
        })),
        mode: "skip",
      }),
    ).toThrow(/重复/);
    const snapshot = structuredClone(imported);
    expect(() =>
      transition(imported, {
        type: "student.import",
        students: [{ ...profile, importStudentId: "99999999" }],
        mode: "update",
      }),
    ).toThrow(/ID 不存在/);
    expect(imported).toEqual(snapshot);
  });

  it("停课等操作同步客户订单状态，资料编辑不能绕过服务操作", () => {
    const before = createSeed();
    const student = before.students[0];
    expect(() =>
      transition(before, {
        type: "student.profile",
        id: student.id,
        profile: {
          ...studentProfileSchema.parse(student),
          orderStatus: "退款",
        },
      }),
    ).toThrow(/服务停用/);
    // V3：停课前需先取消未开始课程
    let prepared = before;
    for (const l of before.lessons.filter(
      (item) => item.studentId === student.id && item.status === "未开始",
    )) {
      prepared = transition(prepared, {
        type: "lesson.cancel",
        id: l.id,
        responsibility: "学员",
        kind: "停课",
        outcomeCategory: "student_stop",
        reason: "停课前取消",
      }).data;
    }
    const stopped = transition(prepared, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "停课",
      reason: "家长申请",
    }).data;
    expect(stopped.students[0]).toMatchObject({
      orderStatus: "停课",
      status: "停课",
    });
    expect(
      stopped.lessons
        .filter(
          (lesson) =>
            lesson.studentId === student.id && lesson.date >= "2026-10-31",
        )
        .every((lesson) => lesson.status !== "未开始"),
    ).toBe(true);
    const resumed = transition(stopped, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "在读",
      reason: "家长确认复课",
    }).data;
    expect(resumed.students[0]).toMatchObject({
      orderStatus: "正常",
      status: "在读",
    });
  });

  it("已关联老师的资料编辑和覆盖导入均不能暗改老师或未来课程", () => {
    const before = createSeed();
    const student = before.students[0];
    const changed = {
      ...studentProfileSchema.parse(student),
      teacherName: "T. Destiny",
      teacherId: "t2",
      phone: "13812345678",
    };
    const snapshot = structuredClone(before);
    expect(() =>
      transition(before, {
        type: "student.profile",
        id: student.id,
        profile: changed,
      }),
    ).toThrow(/换老师/);
    expect(() =>
      transition(before, {
        type: "student.import",
        students: [{ ...changed, importStudentId: student.id }],
        mode: "update",
      }),
    ).toThrow(/换老师/);
    expect(before).toEqual(snapshot);
    const ordinary = transition(before, {
      type: "student.import",
      students: [
        {
          ...studentProfileSchema.parse(student),
          importStudentId: student.id,
          phone: "13812345678",
        },
      ],
      mode: "update",
    }).data;
    expect(ordinary.students[0].phone).toBe("13812345678");
    expect(ordinary.students[0].teacherId).toBe(student.teacherId);
    expect(ordinary.lessons).toEqual(before.lessons);
  });

  it("续费记录业务日期金额，汇总是否续课", () => {
    const before = createSeed();
    const student = before.students[0];
    before.lessons = before.lessons.map((l) =>
      l.studentId === student.id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    const after = transition(before, {
      type: "credit.add",
      studentId: student.id,
      units: 8,
      kind: "续费",
      date: "2026-10-28",
      amount: 640,
      note: "已确认充值",
    }).data;
    expect(after.students[0]).toMatchObject({
      balance: student.balance + 8,
      renewalStatus: student.renewalStatus,
    });
    expect(getStudentSummary(after, student.id).renewalStatus).toBe("是");
    expect(after.credits[0]).toMatchObject({
      studentId: student.id,
      type: "续费",
      date: "2026-10-28",
      amount: 640,
      units: 8,
      note: "已确认充值",
    });
    expect(() =>
      transition(before, {
        type: "credit.add",
        studentId: student.id,
        units: 8,
        kind: "充值",
        date: "2026-02-30",
        note: "",
      }),
    ).toThrow(/业务日期/);
    expect(before.students[0].balance).toBe(student.balance);
  });

  it("允许核实后的小数课时，续费保持服务状态，只有显式复课才恢复正常订单", () => {
    const before = createSeed();
    const student = before.students[0];
    student.balance = 1.5;
    before.lessons = before.lessons.map((l) =>
      l.studentId === student.id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    const opened = before;
    const ended = transition(opened, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "结课",
      reason: "阶段服务结束",
    }).data;
    const renewed = transition(ended, {
      type: "credit.add",
      studentId: student.id,
      units: 0.5,
      kind: "续费",
      note: "续费补课",
    }).data;
    expect(renewed.students[0]).toMatchObject({
      status: "结课",
      orderStatus: "结课",
      renewalStatus: student.renewalStatus,
      balance: 2,
    });
    expect(getStudentSummary(renewed, student.id).renewalStatus).toBe("是");
    const resumed = transition(renewed, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "在读",
      reason: "家长明确确认恢复上课",
    }).data;
    expect(resumed.students[0]).toMatchObject({
      status: "在读",
      orderStatus: "正常",
      balance: 2,
    });
  });

  it("转介绍单独登记关系，充值可关联，拒绝自己介绍自己和重复关系", () => {
    const before = createSeed();
    const [student, referrer] = before.students;
    const related = transition(before, {
      type: "referral.add",
      studentId: student.id,
      referrerStudentId: referrer.id,
      date: "2026-10-31",
      note: "家长介绍",
    }).data;
    expect(related.students[0].balance).toBe(student.balance);
    expect(related.referrals[0]).toMatchObject({
      studentId: student.id,
      referrerStudentId: referrer.id,
      note: "家长介绍",
    });
    const credited = transition(related, {
      type: "credit.add",
      studentId: student.id,
      units: 12,
      kind: "充值",
      note: "转介绍充值",
      referralId: related.referrals[0].id,
    }).data;
    expect(credited.credits[0].referralId).toBe(related.referrals[0].id);
    expect(() =>
      transition(related, {
        type: "referral.add",
        studentId: student.id,
        referrerStudentId: referrer.id,
        date: "2026-10-31",
        note: "",
      }),
    ).toThrow(/重复/);
    expect(() =>
      transition(before, {
        type: "referral.add",
        studentId: student.id,
        referrerStudentId: student.id,
        date: "2026-10-31",
        note: "",
      }),
    ).toThrow(/同一人/);
  });

  it("退款停用保留现有余额并记录只读停用进展，不生成退款停用待办", () => {
    const before = createSeed();
    const student = before.students[0];
    before.lessons = before.lessons.map((l) =>
      l.studentId === student.id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    const after = transition(before, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "退费",
      reason: "确认停止服务",
    }).data;
    expect(after.students[0]).toMatchObject({
      orderStatus: "退款",
      balance: student.balance,
    });
    expect(after.credits).toHaveLength(before.credits.length);
    expect(after.students[0].serviceStopResults).toHaveLength(4);
    expect(
      after.students[0].serviceStopResults.filter(
        (result) => result.status === "待确认范围",
      ),
    ).toHaveLength(2);
    expect(
      after.tasks.filter(
        (task) =>
          task.studentId === student.id && task.title.startsWith("退款停用"),
      ),
    ).toHaveLength(0);
    const resumed = transition(after, {
      type: "student.lifecycle",
      studentId: student.id,
      status: "在读",
      reason: "确认恢复服务",
    }).data;
    expect(resumed.students[0].serviceStopResults).toEqual([]);
    expect(
      resumed.events.some(
        (event) =>
          event.studentId === student.id && event.type === "历史停用结果",
      ),
    ).toBe(true);
  });

  it("待办按真实输入创建、保存处理结果并防重复完成，旧存储补空数组", () => {
    const before = createSeed();
    const added = transition(before, {
      type: "task.add",
      studentId: before.students[0].id,
      title: "确认下周上课安排",
      owner: "Roma",
      dueDate: "2026-11-02",
      note: "联系家长",
    }).data;
    const task = added.tasks[0];
    expect(task).toMatchObject({
      status: "待处理",
      owner: "Roma",
      dueDate: "2026-11-02",
    });
    expect(
      transition(added, { type: "task.complete", id: task.id, result: "" }).data
        .tasks[0],
    ).toMatchObject({ status: "已完成", result: "" });
    const completed = transition(added, {
      type: "task.complete",
      id: task.id,
      result: "家长确认周二19点",
    }).data;
    expect(completed.tasks[0]).toMatchObject({
      status: "已完成",
      result: "家长确认周二19点",
      completedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(() =>
      transition(completed, {
        type: "task.complete",
        id: task.id,
        result: "再次完成",
      }),
    ).toThrow(/重复/);
    const legacy: Record<string, unknown> = JSON.parse(JSON.stringify(before));
    delete legacy.tasks;
    delete legacy.referrals;
    expect(stateSchema.parse(legacy)).toMatchObject({
      tasks: [],
      referrals: [],
    });
  });

  it("55分钟不自动折算，手动确认的扣课数可准确退回", () => {
    const before = createSeed();
    const lesson = before.lessons.find(
      (item) => item.status === "待确认" && item.attendance === "正常",
    )!;
    lesson.duration = 55;
    delete lesson.confirmedUnits;
    expect(() =>
      transition(before, {
        type: "lesson.resolve",
        ids: [lesson.id],
        decision: "扣课",
        reason: "",
      }),
    ).toThrow(/明确确认/);
    const balance = before.students.find(
      (item) => item.id === lesson.studentId,
    )!.balance;
    const charged = transition(before, {
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      reason: "核实为1课时",
      units: 1,
    }).data;
    expect(
      charged.students.find((item) => item.id === lesson.studentId)?.balance,
    ).toBe(balance - 1);
    const returned = transition(charged, {
      type: "lesson.correct",
      id: lesson.id,
      deduct: false,
      reason: "取消扣课",
    }).data;
    expect(
      returned.students.find((item) => item.id === lesson.studentId)?.balance,
    ).toBe(balance);
  });

  it("ClassIn 外部同步取消不擅自扣课并生成核实待办；管理端指定类型取消不再生成核实待办；lesson.verifyCancel 完成扣课结算与待办闭环", () => {
    const before = createSeed();
    const unstarted = before.lessons.filter((item) => item.status === "未开始");
    const extLesson = unstarted[0]!;
    const manualPlatformLesson = unstarted[1]!;
    const manualRescheduleLesson = unstarted[2]!;
    const extStudent = before.students.find(
      (item) => item.id === extLesson.studentId,
    )!;
    const opsA = before.accounts.find((a) => a.id === "u2")!;

    // 1. ClassIn 外部同步取消（不传 kind）-> 生成「核实取消课程课时」待办且不改变余额
    const afterExt = transition(before, {
      type: "lesson.cancel",
      id: extLesson.id,
      reason: "ClassIn 外部取消，扣课责任待核实",
      responsibility: "平台",
      operator: "ClassIn 同步",
    }).data;
    expect(afterExt.lessons.find((item) => item.id === extLesson.id)?.status).toBe(
      "已取消",
    );
    expect(afterExt.students.find((item) => item.id === extStudent.id)?.balance).toBe(
      extStudent.balance,
    );
    expect(afterExt.credits).toHaveLength(before.credits.length);
    expect(afterExt.tasks[0]).toMatchObject({
      studentId: extStudent.id,
      title: "核实取消课程课时",
      sourceType: "lesson",
      sourceId: extLesson.id,
      status: "待处理",
    });

    // 2. 管理端手动取消选「平台 + 误操作」与「学员 + 换时间」-> 明确判 0 课时，不生成核实待办
    const afterPlatform = transition(afterExt, {
      type: "lesson.cancel",
      id: manualPlatformLesson.id,
      responsibility: "平台",
      kind: "误操作",
      reason: "误排重录",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    const afterReschedule = transition(afterPlatform, {
      type: "lesson.cancel",
      id: manualRescheduleLesson.id,
      responsibility: "学员",
      kind: "换时间",
      reason: "调到周末",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    expect(
      afterReschedule.tasks.filter((t) => t.sourceType === "lesson"),
    ).toHaveLength(afterExt.tasks.filter((t) => t.sourceType === "lesson").length);

    // 3. 通过 lesson.verifyCancel 按「学员 + 学员请假（3h 内未豁免）」核实外部取消 -> 补扣课时并自动完成待办
    const targetLesson = afterReschedule.lessons.find(
      (item) => item.id === extLesson.id,
    )!;
    const within1hIso = new Date(
      Date.parse(`${targetLesson.date}T${targetLesson.time}:00+08:00`) - 60 * 60_000,
    ).toISOString();
    const verified = transition(afterReschedule, {
      type: "lesson.verifyCancel",
      id: extLesson.id,
      responsibility: "学员",
      kind: "学员请假",
      cancelledAt: within1hIso,
      waived: false,
      waiverMode: "none",
      reason: "与家长确认系临时有事外部取消",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;

    const settledLesson = verified.lessons.find((item) => item.id === extLesson.id)!;
    expect(settledLesson.deducted).toBe(true);
    expect(settledLesson.cancellation).toMatchObject({
      responsibility: "学员",
      kind: "学员请假",
      waived: false,
    });
    expect(verified.students.find((item) => item.id === extStudent.id)?.balance).toBe(
      extStudent.balance - (settledLesson.confirmedUnits ?? 1),
    );
    expect(verified.tasks.find((t) => t.sourceId === extLesson.id)).toMatchObject({
      status: "已完成",
      completedBy: opsA.name,
      completedByAccountId: opsA.id,
    });

    // 4. 另测不扣课核实（如平台 / 误操作）
    const anotherExt = transition(before, {
      type: "lesson.cancel",
      id: manualPlatformLesson.id,
      reason: "ClassIn 外部取消，扣课责任待核实",
      responsibility: "平台",
      operator: "ClassIn 同步",
    }).data;
    const verifiedFree = transition(anotherExt, {
      type: "lesson.verifyCancel",
      id: manualPlatformLesson.id,
      responsibility: "平台",
      kind: "误操作",
      reason: "ClassIn 侧重复建课清理",
      operator: opsA.name,
      operatorAccountId: opsA.id,
    }).data;
    expect(verifiedFree.lessons.find((item) => item.id === manualPlatformLesson.id)?.deducted).toBe(
      false,
    );
    expect(verifiedFree.tasks.find((t) => t.sourceId === manualPlatformLesson.id)).toMatchObject({
      status: "已完成",
      completedBy: opsA.name,
    });
  });

  it("教学进度联动教材与页码，补录旧课不覆盖较新课程进度", () => {
    const before = createSeed();
    const student = before.students[0];
    const sample = before.lessons.find(
      (item) => item.studentId === student.id,
    )!;
    const older = { ...sample, id: "old-progress", date: "2026-10-28" };
    const newer = { ...sample, id: "new-progress", date: "2026-10-30" };
    before.lessons.push(older, newer);
    const report = (lessonId: string, material: string, to: string) => ({
      lessonId,
      studentId: student.id,
      teacherId: sample.teacherId,
      date: "2026-10-31",
      material,
      from: "p.1",
      to,
      rating: 4,
      comment: "课堂互动正常",
      suggestedLevel: "",
    });
    const recent = transition(before, {
      type: "report.save",
      report: report(newer.id, "新教材", "p.20"),
    }).data;
    const backfilled = transition(recent, {
      type: "report.save",
      report: report(older.id, "旧教材", "p.4"),
    }).data;
    expect(backfilled.students[0]).toMatchObject({
      material: "新教材",
      unit: "p.20",
    });
    expect(
      backfilled.reports.filter((item) =>
        [older.id, newer.id].includes(item.lessonId),
      ),
    ).toHaveLength(2);
  });

  it("今天已结束课程可提交进度，未来与未开始课程不能提前结课", () => {
    const before = createSeed();
    const sample = before.lessons[0];
    const today = {
      ...sample,
      id: "today-completed",
      date: "2026-10-31",
      status: "已完成" as const,
    };
    const future = { ...today, id: "future-completed", date: "2026-11-02" };
    const notStarted = {
      ...today,
      id: "today-planned",
      status: "未开始" as const,
    };
    before.lessons.push(today, future, notStarted);
    const report = (lessonId: string) => ({
      lessonId,
      studentId: sample.studentId,
      teacherId: sample.teacherId,
      date: "2026-10-31",
      material: "Book",
      from: "",
      to: "p.5",
      rating: 0,
      comment: "",
      suggestedLevel: "",
    });
    expect(() =>
      transition(before, { type: "report.save", report: report(today.id) }),
    ).not.toThrow();
    expect(() =>
      transition(before, { type: "report.save", report: report(future.id) }),
    ).toThrow(/提前结课/);
    expect(() =>
      transition(before, {
        type: "report.save",
        report: report(notStarted.id),
      }),
    ).toThrow(/提前结课/);
  });

  it("已结束课程在不同异常类型间切换及改回正常时，清理旧考勤标记、异常分钟与异常卡片", () => {
    const before = createSeed();
    const target = before.lessons.find((l) => l.status === "已完成")!;

    // 1. 改为老师迟到 8 分钟，保留扣课
    const afterLate = transition(before, {
      type: "lesson.incident",
      id: target.id,
      reason: "老师迟到",
      minutes: 8,
      note: "老师晚进教室 8 分钟",
      deduct: true,
      units: 1,
    }).data;
    const lateLesson = afterLate.lessons.find((l) => l.id === target.id)!;
    expect(lateLesson.attendance).toBe("老师迟到");
    expect(lateLesson.classInTeacherLateMinutes).toBe(8);
    expect(lateLesson.incident?.reason).toBe("老师迟到");

    // 2. 切换为学员缺席，应清掉老师迟到标记与分钟数
    const afterStudentAbsent = transition(afterLate, {
      type: "lesson.incident",
      id: target.id,
      reason: "学员缺席",
      note: "复核实际为学员未进教室",
      deduct: true,
      units: 1,
    }).data;
    const absentLesson = afterStudentAbsent.lessons.find(
      (l) => l.id === target.id,
    )!;
    expect(absentLesson.attendance).toBe("学员缺席");
    expect(absentLesson.teacherAttendance).toEqual(["正常"]);
    expect(absentLesson.studentAttendance).toEqual(["缺席"]);
    expect(absentLesson.classInTeacherLateMinutes).toBeUndefined();
    expect(absentLesson.classInTeacherExceptionMinutes).toBeUndefined();

    // 3. 切换为老师网络故障（不扣课时），应重置学员缺席并记录网络故障
    const afterNet = transition(afterStudentAbsent, {
      type: "lesson.incident",
      id: target.id,
      reason: "老师网络故障",
      note: "网络中断无法授课，不扣课时",
      deduct: false,
    }).data;
    const netLesson = afterNet.lessons.find((l) => l.id === target.id)!;
    expect(netLesson.attendance).toBe("正常");
    expect(netLesson.teacherAttendance).toEqual(["正常"]);
    expect(netLesson.studentAttendance).toEqual(["正常"]);
    expect(netLesson.deducted).toBe(false);
    expect(netLesson.incident).toMatchObject({
      reason: "老师网络故障",
      networkOutcome: "取消",
    });

    // 4. 通过 lesson.correct 改回正常并恢复扣课，应清理先前的网络异常卡片
    const afterRestore = transition(afterNet, {
      type: "lesson.correct",
      id: target.id,
      deduct: true,
      units: 1,
      attendance: "正常",
      result: "已完成",
      reason: "复核双方正常完成课程，恢复扣课",
    }).data;
    const restored = afterRestore.lessons.find((l) => l.id === target.id)!;
    expect(restored.attendance).toBe("正常");
    expect(restored.status).toBe("已完成");
    expect(restored.deducted).toBe(true);
    expect(restored.incident).toBeUndefined();
  });
});
