import { afterEach, describe, expect, it } from "vitest";
import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import {
  assertCommandAccess,
  type BusinessIdentity,
} from "./access";
import { configureDemoClock } from "./clock";
import { transition } from "./domain";
import { halfMonthStatement } from "./halfMonthPayroll";
import { getStudentCancelEntitlement } from "./packageBalances";
import { createSeed } from "./seed";

function setupStudentWithOrders(shared = false) {
  let data = bindSchedulingStaff(createSeed());
  const baseA = data.students[0];
  const baseB = data.students[1];
  const buyer = { ...baseA, id: "90010001", balance: 0, owner: "Rita", ownerAccountId: "u2" };
  const sibling = { ...baseB, id: "90010002", balance: 0, owner: "Rita", ownerAccountId: "u2" };
  data.students.push(buyer, sibling);

  const teacher = data.teachers[0];
  teacher.team = "A队";
  teacher.payMode = "NP";
  teacher.rate = 180;
  teacher.availability = Array.from({ length: 7 }, (_, day) => ({
    day,
    start: "08:00",
    end: "22:00",
  }));
  teacher.availabilityFrom = "";
  teacher.trained = true;
  teacher.categories = ["少儿"];
  data.officePayRates = { ...data.officePayRates, [teacher.so]: 60 };

  const phone = shared ? "13900002222" : "13900001111";
  const uid = shared ? "9102" : "9101";
  data = transition(data, {
    type: "student.bindClassIn",
    id: buyer.id,
    phone,
    uid,
  }).data;
  if (shared) {
    data = transition(data, {
      type: "student.bindClassIn",
      id: sibling.id,
      phone,
      uid,
    }).data;
  }
  return { data, buyer, sibling, teacher };
}

function scheduleLesson(
  data: ReturnType<typeof createSeed>,
  studentId: string,
  teacherId: string,
  date: string,
  time: string,
) {
  const res = transition(data, {
    type: "lesson.schedule",
    studentId,
    teacherId,
    slots: [{ date, time }],
    duration: 25,
    kind: "临时课",
    material: data.students.find((s) => s.id === studentId)!.material,
    confirmedTeacher: true,
  });
  return {
    data: res.data,
    lesson: res.data.lessons.find(
      (l) => l.studentId === studentId && l.date === date && l.time === time,
    )!,
  };
}

describe("新购免扣权益与教务组长二次特批权限", () => {
  afterEach(() => {
    configureDemoClock();
  });

  it("仅新购 72/144 课时赠送 1 次权益并支持多单累计，续费/充值不赠送，共享课包按单仅送 1 次", () => {
    const { data, buyer, sibling } = setupStudentWithOrders();
    expect(getStudentCancelEntitlement(data, buyer.id)).toMatchObject({
      granted: 0,
      used: 0,
      remaining: 0,
    });

    // 1. 新购 72 课时 -> +1 次
    let next = transition(data, {
      type: "order.buy",
      id: "ord-new-72",
      studentId: buyer.id,
      studentIds: [buyer.id],
      units: 72,
      kind: "新购",
      date: "2026-10-20",
      note: "首单新购",
    }).data;
    expect(getStudentCancelEntitlement(next, buyer.id)).toMatchObject({
      granted: 1,
      used: 0,
      remaining: 1,
    });

    // 2. 续费 72 课时 -> 不增加权益（仍为 1 次）
    next = transition(next, {
      type: "order.buy",
      id: "ord-renew-72",
      studentId: buyer.id,
      studentIds: [buyer.id],
      units: 72,
      kind: "续费",
      date: "2026-10-22",
      note: "续费不送免扣",
    }).data;
    expect(getStudentCancelEntitlement(next, buyer.id).granted).toBe(1);

    // 3. 再新购 144 课时 -> 累计为 2 次
    next = transition(next, {
      type: "order.buy",
      id: "ord-new-144",
      studentId: buyer.id,
      studentIds: [buyer.id],
      units: 144,
      kind: "新购",
      date: "2026-10-25",
      note: "第二笔新购",
    }).data;
    expect(getStudentCancelEntitlement(next, buyer.id)).toMatchObject({
      granted: 2,
      used: 0,
      remaining: 2,
    });

    // 4. 多学员共享同一个新购订单：不按人头翻倍，全组共用 1 次
    const shared = setupStudentWithOrders(true);
    const afterSharedBuy = transition(shared.data, {
      type: "order.buy",
      id: "ord-shared-144",
      studentId: shared.buyer.id,
      studentIds: [shared.buyer.id, shared.sibling.id],
      units: 144,
      kind: "新购",
      date: "2026-10-20",
      note: "家庭共享新购",
    }).data;
    expect(getStudentCancelEntitlement(afterSharedBuy, shared.buyer.id)).toMatchObject({
      granted: 1,
      used: 0,
      remaining: 1,
      shared: true,
    });
    expect(getStudentCancelEntitlement(afterSharedBuy, shared.sibling.id)).toMatchObject({
      granted: 1,
      used: 0,
      remaining: 1,
      shared: true,
    });

    const schedA = scheduleLesson(afterSharedBuy, shared.buyer.id, shared.teacher.id, "2026-11-05", "19:00");
    const afterUse = transition(schedA.data, {
      type: "lesson.cancel",
      id: schedA.lesson.id,
      responsibility: "学员",
      kind: "学员请假",
      cancelledAt: "2026-11-05T17:00:00+08:00",
      waived: true,
      waiverMode: "entitlement",
      reason: "使用共享权益",
    }).data;
    // 任一位共享成员使用后，另一成员剩余也同步变为 0
    expect(getStudentCancelEntitlement(afterUse, shared.buyer.id).remaining).toBe(0);
    expect(getStudentCancelEntitlement(afterUse, shared.sibling.id).remaining).toBe(0);
  });

  it("提前≥3h请假不耗权益；用尽后仅教务组长(ops_lead)可特批且不占常规次数；30m内免扣照常计50%师酬", () => {
    const { data, buyer, teacher } = setupStudentWithOrders();
    const opsIdentity: BusinessIdentity = { accountId: "u2", roleId: "ops", name: "Rita" };
    const leadIdentity: BusinessIdentity = { accountId: "u5", roleId: "ops_lead", name: "Grace" };

    // 一笔新购 72 课时
    let state = transition(data, {
      type: "order.buy",
      id: "ord-single-72",
      studentId: buyer.id,
      studentIds: [buyer.id],
      units: 72,
      kind: "新购",
      date: "2026-10-20",
      note: "新购",
    }).data;
    expect(state.roles.find((r) => r.id === "ops")?.permissions).not.toContain("lesson.waive_extra");
    expect(state.roles.find((r) => r.id === "ops_lead")?.permissions).toContain("lesson.waive_extra");

    // 排 3 节课
    let s1 = scheduleLesson(state, buyer.id, teacher.id, "2026-11-06", "19:00");
    let s2 = scheduleLesson(s1.data, buyer.id, teacher.id, "2026-11-07", "19:00");
    let s3 = scheduleLesson(s2.data, buyer.id, teacher.id, "2026-11-08", "19:00");
    state = s3.data;

    // 1. 提前 4 小时取消（即使传入 waived）不扣课时也不耗权益
    const over3hCmd = {
      type: "lesson.cancel" as const,
      id: s1.lesson.id,
      responsibility: "学员" as const,
      kind: "学员请假",
      cancelledAt: "2026-11-06T15:00:00+08:00",
      waived: true,
      reason: "提前4小时请假",
    };
    assertCommandAccess(state, opsIdentity, over3hCmd);
    state = transition(state, over3hCmd).data;
    expect(state.students.find((s) => s.id === buyer.id)?.balance).toBe(72);
    expect(getStudentCancelEntitlement(state, buyer.id)).toMatchObject({ granted: 1, used: 0, remaining: 1 });

    // 2. 第 2 节在课前 20 分钟内使用唯一 1 次新购免扣权益 -> 不扣学员课时，剩余 0，NP 老师 & SO 仍得 50%
    const useEntitlementCmd = {
      type: "lesson.cancel" as const,
      id: s2.lesson.id,
      responsibility: "学员" as const,
      kind: "学员请假",
      cancelledAt: "2026-11-07T18:45:00+08:00",
      waived: true,
      waiverMode: "entitlement" as const,
      reason: "临时突发使用权益",
    };
    assertCommandAccess(state, opsIdentity, useEntitlementCmd);
    state = transition(state, useEntitlementCmd).data;
    expect(state.students.find((s) => s.id === buyer.id)?.balance).toBe(72);
    expect(state.lessons.find((l) => l.id === s2.lesson.id)?.cancellation).toMatchObject({
      waived: true,
      waiverType: "entitlement",
    });
    expect(getStudentCancelEntitlement(state, buyer.id)).toMatchObject({ granted: 1, used: 1, remaining: 0 });

    // 3. 第 3 节（权益已用完）在课前 15 分钟内取消：普通教务尝试豁免被拦截
    const secondWaiveAttempt = {
      type: "lesson.cancel" as const,
      id: s3.lesson.id,
      responsibility: "学员" as const,
      kind: "学员请假",
      cancelledAt: "2026-11-08T18:45:00+08:00",
      waived: true,
      waiverMode: "leader_override" as const,
      operator: leadIdentity.name,
      reason: "投诉特批",
    };
    expect(() => assertCommandAccess(state, opsIdentity, secondWaiveAttempt)).toThrow(/教务组长/);
    expect(() =>
      assertCommandAccess(state, opsIdentity, { ...secondWaiveAttempt, waiverMode: undefined }),
    ).toThrow(/教务组长/);

    // 4. 教务组长特批免扣成功 -> 学员不扣课时，overrideCount = 1，不占常规次数
    assertCommandAccess(state, leadIdentity, secondWaiveAttempt);
    state = transition(state, secondWaiveAttempt).data;
    expect(state.students.find((s) => s.id === buyer.id)?.balance).toBe(72);
    expect(state.lessons.find((l) => l.id === s3.lesson.id)?.cancellation).toMatchObject({
      waived: true,
      waiverType: "leader_override",
      waivedBy: "Grace",
    });
    expect(getStudentCancelEntitlement(state, buyer.id)).toMatchObject({
      granted: 1,
      used: 1,
      remaining: 0,
      overrideCount: 1,
    });

    // 5. 核对半月薪资：两节 30 分钟内免扣课程仍给 NP 老师(90)与 SO(30)各发 50%
    const statement = halfMonthStatement(state, teacher, "2026-11-1");
    expect(statement.rows.filter((r) => r.source === s2.lesson.id)[0]).toMatchObject({
      title: "NP 学员缺席",
      teacher: 90,
      office: 30,
    });
    expect(statement.rows.filter((r) => r.source === s3.lesson.id)[0]).toMatchObject({
      title: "NP 学员缺席",
      teacher: 90,
      office: 30,
    });
  });
});
