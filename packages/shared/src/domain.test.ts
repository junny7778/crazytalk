import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { describe, expect, it } from "vitest";
import { createSeed as originalSeed } from "./seed";
import { transition, isAvailable } from "./domain";
import { demoRepository } from "./repository";
import type { Command, DemoState } from "./model";

function createSeed() {
  const state = bindSchedulingStaff(originalSeed());
  state.classInAccounts = state.students.map((student, index) => ({
    id: "account-" + student.id,
    phone: student.phone,
    uid: String(20000 + index),
    studentIds: [student.id],
  }));
  state.students.forEach(s => {s.materialIds = ["m2"];});
  return state;
}
function normalPending(data: DemoState) {
  const lesson = data.lessons.find(
    (item) => item.status === "待确认" && item.attendance === "正常",
  );
  if (!lesson) throw new Error("Seed must contain a normal pending lesson");
  return lesson;
}
function schedule(studentId: string, teacherId = "t1"): Command {
  return {
    type: "lesson.schedule",
    studentId,
    teacherId,
    slots: [{ date: "2026-11-20", time: "16:00" }],
    duration: 25,
    kind: "固定课",
    material: "Power Up 3",
  };
}

describe("运营业务闭环", () => {
  it("按原表正常订单建档与排课，手动确认课时并产生扣课流水", () => {
    let data = createSeed();
    const template = data.students[0];
    const {
      id: _id,
      createdAt: _createdAt,
      balance: _balance,
      lastLesson: _lastLesson,
      ...student
    } = template;
    data = transition(data, {
      type: "student.create",
      student: {
        ...student,
        name: "测试学员",
        chineseName: "测试学员",
        englishName: "Demo pupil",
        phone: "13812345678",
        status: "待排课",
        teacherId: "",
      },
    }).data;
    const created = data.students.find((s) => s.chineseName === "测试学员");
    expect(created).toBeDefined();
    if (!created) throw new Error("Creation did not return a student");
    expect(created).toMatchObject({balance: 0 });
    data = transition(data, {
      type: "credit.add",
      studentId: created.id,
      units: 24,
      kind: "新购",
      note: "",
    }).data;
    data = transition(data, {
      type: "student.bindClassIn",
      id: created.id,
      phone: "13812345678",
      uid: "29999",
    }).data;
    data = transition(data, schedule(created.id)).data;
    expect(data.students.find((s) => s.id === created.id)?.status).toBe(
      "待排课",
    );
    const lesson = data.lessons.find((l) => l.studentId === created.id);
    if (!lesson) throw new Error("Scheduling did not create a lesson");
    lesson.status = "待确认";
    data = transition(data, {
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      reason: "正常上完",
      units: 1,
    }).data;
    expect(data.students.find((s) => s.id === created.id)).toMatchObject({
      status: "在读",
      balance: 23,
      teacherId: "t1",
    });
    expect(
      data.credits
        .filter((c) => c.studentId === created.id)
        .map((c) => c.units),
    ).toEqual([-1, 24]);
  });

  it("同一节课重复确认不二次扣课", () => {
    const before = createSeed();
    const lesson = normalPending(before);
    const confirmed = transition(before, {
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      reason: "正常",
    }).data;
    expect(() =>
      transition(confirmed, {
        type: "lesson.resolve",
        ids: [lesson.id],
        decision: "扣课",
        reason: "正常",
      }),
    ).toThrow("已经处理");
    expect(
      confirmed.credits.filter((c) =>
        c.note.includes(`${lesson.date} ${lesson.time}`),
      ),
    ).toHaveLength(1);
  });

  it("零余额学员续费增加可用课时，补偿必须有原因", () => {
    const before = createSeed();
    const student = before.students.find((s) => s.balance === 0 && s.status === "在读");
    if (!student) throw new Error("缺少零余额在读学员");
    const after = transition(before, {
      type: "credit.add",
      studentId: student.id,
      units: 24,
      kind: "续费",
      note: "",
    }).data;
    expect(after.students.find((s) => s.id === student.id)?.balance).toBe(
      student.balance + 24,
    );
    expect(() =>
      transition(before, {
        type: "credit.add",
        studentId: student.id,
        units: 1,
        kind: "补偿",
        note: "",
      }),
    ).toThrow("原因");
  });

  it("批量排课中后一个时间冲突时，前一个也不写入", () => {
    const before = createSeed();
    const copy = structuredClone(before);
    expect(() =>
      transition(before, {
        type: "lesson.schedule",
        studentId: "s4",
        teacherId: "t1",
        slots: [
          { date: "2026-11-20", time: "16:00" },
          { date: "2026-11-20", time: "16:30" },
        ],
        duration: 50,
        kind: "固定课",
        material: "Power Up 3",
      }),
    ).toThrow("已经有课");
    expect(before).toEqual(copy);
  });

  it("老师未完成培训和关闭时间均阻断排课，不含少儿类别仍可为低龄学员排课", () => {
    const data = createSeed();
    const t8 = data.teachers.find((item) => item.id === "t8")!;
    t8.team = "B队";
    t8.availability = [{ day: 5, start: "16:00", end: "17:00" }];
    t8.availabilityFrom = "";
    expect(() =>
      transition(data, {
        ...schedule("s4", "t8"),
      } as Command),
    ).toThrow("培训");
    const t7 = data.teachers.find((item) => item.id === "t7")!;
    t7.availability = [{ day: 5, start: "16:00", end: "17:00" }];
    t7.availabilityFrom = "";
    expect(t7.categories).not.toContain("少儿");
    expect(() => transition(data, schedule("s4", "t7"))).not.toThrow();
    expect(isAvailable(data, "t1", "2026-11-20", "09:00", 25, "s4")).toContain(
      "不在老师的可上课时间内",
    );
  });

  it("无法确认的账号关联课使整个批量确认保持原状", () => {
    const data = createSeed();
    const normal = normalPending(data);
    const unlinked = data.lessons.find((l) => l.attendance === "账号待关联");
    if (!unlinked) throw new Error("Seed lacks unlinked account");
    const before = structuredClone(data);
    expect(() =>
      transition(data, {
        type: "lesson.resolve",
        ids: [normal.id, unlinked.id],
        decision: "扣课",
        reason: "正常",
      }),
    ).toThrow("关联");
    expect(data).toEqual(before);
  });

  it("退款停用前先拦截未开始课程，取消后再办理保留余额并冻结续费", () => {
    const before = createSeed();
    expect(() =>
      transition(before, {
        type: "student.lifecycle",
        studentId: "s1",
        status: "退费",
        reason: "家长确认退费",
      }),
    ).toThrow(/请先取消相关课程后再办理退费/);
    let prepared = before;
    for (const l of before.lessons.filter(
      (item) => item.studentId === "s1" && item.status === "未开始",
    )) {
      prepared = transition(prepared, {
        type: "lesson.cancel",
        id: l.id,
        responsibility: "学员",
        kind: "退费",
        outcomeCategory: "student_refund",
        reason: "退费前取消未来课",
      }).data;
    }
    const after = transition(prepared, {
      type: "student.lifecycle",
      studentId: "s1",
      status: "退费",
      reason: "家长确认退费",
    }).data;
    expect(after.students.find((s) => s.id === "s1")).toMatchObject({
      status: "退费",
      orderStatus: "退款",
      balance: before.students.find((student) => student.id === "s1")?.balance,
    });
    const future = after.lessons.filter(
      (l) => l.studentId === "s1" && l.date >= "2026-10-31",
    );
    expect(future.length).toBeGreaterThan(0);
    expect(future.every((l) => l.status === "已取消")).toBe(true);
    expect(() =>
      transition(after, {
        type: "credit.add",
        studentId: "s1",
        units: 24,
        kind: "续费",
        note: "",
      }),
    ).toThrow("冻结");
  });

  it("反馈处理、责任判定与待确认扣款确认，重复判定被拒绝", () => {
    let data = createSeed();
    data = transition(data, {
      type: "feedback.process",
      id: "FB20261030-0001",
      note: "设备问题属实",
      complete: false,
    }).data;
    data = transition(data, {
      type: "feedback.verdict",
      id: "FB20261030-0001",
      verdict: "老师有责",
      note: "需更换设备",
      measures: ["提醒", "扣款"],
      amount: 80,
      deductionConfirmed: false,
    }).data;
    const deduction = data.actions.find(
      (a) => a.feedbackId === "FB20261030-0001" && a.type === "扣款",
    );
    if (!deduction) throw new Error("Verdict lacks deduction");
    expect(deduction.status).toBe("待确认");
    data = transition(data, {
      type: "action.confirm",
      id: deduction.id,
      approve: true,
    }).data;
    expect(
      data.actions.find((a) => a.id === deduction.id)?.status,
    ).toBe("已确认");
    expect(() =>
      transition(data, {
        type: "feedback.verdict",
        id: "FB20261030-0001",
        verdict: "老师有责",
        note: "重复判定",
        measures: ["扣款"],
        amount: 80,
        deductionConfirmed: true,
      }),
    ).toThrow("已完成");
  });

  it("停用负责人需要转交，系统管理员不能停用", () => {
    const data = createSeed();
    const account = data.accounts.find((a) => a.name === "Rita");
    if (!account) throw new Error("Seed lacks Rita");
    expect(() =>
      transition(data, {
        type: "account.save",
        account: { ...account, enabled: false },
      }),
    ).toThrow("接手人");
    const after = transition(data, {
      type: "account.save",
      account: { ...account, enabled: false },
      handoverTo: "u3",
    }).data;
    expect(after.students.some((s) => s.owner === "Rita")).toBe(false);
    expect(
      after.feedback.some((f) => f.owner === "Rita" && f.status !== "已完成"),
    ).toBe(false);
  });
});

describe("撤销扣课", () => {
  it("撤销后恢复余额，并保留其间发生的续费流水", () => {
    demoRepository.reset();
    const before = demoRepository.read();
    const lesson = normalPending(before);
    const student = before.students.find((s) => s.id === lesson.studentId);
    if (!student) throw new Error("Seed lacks lesson student");
    const confirmation = demoRepository.execute({
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      reason: "正常",
    });
    demoRepository.execute({
      type: "credit.add",
      studentId: student.id,
      units: 24,
      kind: "续费",
      note: "确认后续费",
    });
    expect(confirmation.undo).toBeTypeOf("function");
    confirmation.undo?.();
    const after = demoRepository.read();
    expect(after.students.find((s) => s.id === student.id)?.balance).toBe(
      student.balance + 24,
    );
    expect(after.lessons.find((l) => l.id === lesson.id)?.status).toBe(
      "待确认",
    );
    expect(after.credits.some((c) => c.note === "确认后续费")).toBe(true);
    expect(after.credits.some((c) => c.type === "撤销扣课")).toBe(true);
    expect(() => confirmation.undo?.()).toThrow("撤销时间已过");
  });
});

describe("跨模块边界回归", () => {
  it("换师前先取消选定原老师未开始课，其他关系和历史不改变", () => {
    const data = createSeed();
    const student = data.students[0];
    let prepared = data;
    for (const l of data.lessons.filter(
      (item) =>
        item.studentId === student.id &&
        item.teacherId === student.teacherId &&
        item.status === "未开始",
    )) {
      prepared = transition(prepared, {
        type: "lesson.cancel",
        id: l.id,
        responsibility: "学员",
        kind: "换老师",
        outcomeCategory: "change_teacher",
        reason: "换师先取消原老师课程",
      }).data;
    }
    const changed = transition(prepared,{type:"lesson.changeTeacher",studentId:student.id,originalTeacherId:student.teacherId,reason:"家长要求"}).data;
    expect(changed.lessons.filter(l => l.studentId !== student.id || l.teacherId !== student.teacherId)).toEqual(data.lessons.filter(l => l.studentId !== student.id || l.teacherId !== student.teacherId));
    expect(changed.students[0].teacherId).toBe("");
  });

  it("部分时段请假不会封锁同一天其他上课时间", () => {
    const data = createSeed();
    const withLeave = transition(data, {
      type: "teacher.leave",
      teacherId: "t1",
      start: "2026-11-20T16:00",
      end: "2026-11-20T17:00",
      reason: "临时有事",
      cancelLessons: false,
    }).data;
    expect(
      isAvailable(withLeave, "t1", "2026-11-20", "15:00", 25, "s4"),
    ).toEqual([]);
    expect(
      isAvailable(withLeave, "t1", "2026-11-20", "16:00", 25, "s4"),
    ).toContain("老师这段时间请假");
  });
});
