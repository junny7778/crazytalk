import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  lessonSchema,
  DEMO_TODAY,
  type DemoState,
} from "../../../packages/shared/src/model";
import { refreshPackageBalances } from "../../../packages/shared/src/packageBalances";
import { getRenewalCurrentBalance } from "../../../packages/shared/src/renewals";
export const undoSchema = z.object({
  before: z.array(lessonSchema),
  after: z.array(lessonSchema),
  decision: z.string(),
  capturedPayIds: z.array(z.string()).optional(),
});
export function undoConfirmation(
  beforeState: DemoState,
  snapshot: z.infer<typeof undoSchema>,
  operator: string,
) {
  const targetIds = new Set(snapshot.before.map((b) => b.id));
  const studentIds = new Set<string>();
  const teacherIds = new Set<string>();
  const state: DemoState = {
    ...beforeState,
    lessons: beforeState.lessons.map((l) => {
      if (!targetIds.has(l.id)) return l;
      studentIds.add(l.studentId);
      teacherIds.add(l.teacherId);
      return structuredClone(l);
    }),
    credits: [...beforeState.credits],
    events: [...beforeState.events],
    lessonPayBasis: beforeState.lessonPayBasis
      ? { ...beforeState.lessonPayBasis }
      : undefined,
  };
  state.orders = beforeState.orders?.map((o) =>
    o.studentIds.some((id) => studentIds.has(id)) ? structuredClone(o) : o,
  );
  state.payroll = beforeState.payroll.map((p) =>
    teacherIds.has(p.teacherId) ? structuredClone(p) : p,
  );
  state.students = beforeState.students.map((s) =>
    studentIds.has(s.id) ? structuredClone(s) : s,
  );

  const roundUnits = (n: number) => Math.round(n * 1e8) / 1e8;

  for (const before of snapshot.before) {
    const current = state.lessons.find((lesson) => lesson.id === before.id);
    const completed = snapshot.after.find((lesson) => lesson.id === before.id);
    if (!current || !completed || !isDeepStrictEqual(current, completed))
      throw new Error("课程已有新的变更，请在上课记录中更正");

    const beforeDeducted = Boolean(before.deducted);
    const currentDeducted = Boolean(current.deducted);
    const beforeUnits = before.confirmedUnits ?? 0;
    const currentUnits = current.confirmedUnits ?? 0;

    if (currentDeducted && !beforeDeducted) {
      const order = state.orders?.find((order) => order.id === current.orderId);
      if (order && current.confirmedUnits !== undefined) {
        order.balance = roundUnits(order.balance + current.confirmedUnits);
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课",
          units: current.confirmedUnits,
          balance: order.balance,
          orderId: order.id,
          lessonId: current.id,
          note: "撤销本次确认",
          operator,
        });
      } else if (!state.orders?.some((o) => o.studentIds.includes(current.studentId)) && current.confirmedUnits !== undefined) {
        const stu = state.students.find((s) => s.id === current.studentId);
        if (!stu) throw new Error("找不到原扣课套餐，无法撤销");
        stu.balance = roundUnits(stu.balance + current.confirmedUnits);
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课",
          units: current.confirmedUnits,
          balance: stu.balance,
          lessonId: current.id,
          note: "撤销本次确认",
          operator,
        });
      } else {
        throw new Error("找不到原扣课套餐，无法撤销");
      }
    } else if (beforeDeducted && !currentDeducted) {
      const targetOrderId = before.orderId ?? current.orderId;
      const order = targetOrderId
        ? state.orders?.find((o) => o.id === targetOrderId)
        : undefined;
      if (order && before.confirmedUnits !== undefined) {
        const nextBalance = roundUnits(order.balance - before.confirmedUnits);
        if (nextBalance < 0)
          throw new Error("套餐余额不足，无法撤销本次不扣课确认");
        order.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课退回",
          units: -before.confirmedUnits,
          balance: order.balance,
          orderId: order.id,
          lessonId: current.id,
          note: "撤销本次确认（恢复原扣课）",
          operator,
        });
      } else if (!state.orders?.some((o) => o.studentIds.includes(current.studentId)) && before.confirmedUnits !== undefined) {
        const stu = state.students.find((s) => s.id === current.studentId);
        if (!stu) throw new Error("找不到原扣课套餐，无法撤销");
        const nextBalance = roundUnits(stu.balance - before.confirmedUnits);
        if (nextBalance < 0)
          throw new Error("学员余额不足，无法撤销本次不扣课确认");
        stu.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课退回",
          units: -before.confirmedUnits,
          balance: stu.balance,
          lessonId: current.id,
          note: "撤销本次确认（恢复原扣课）",
          operator,
        });
      } else {
        throw new Error("找不到原扣课套餐，无法撤销");
      }
    } else if (
      beforeDeducted &&
      currentDeducted &&
      roundUnits(currentUnits - beforeUnits) !== 0
    ) {
      const diff = roundUnits(currentUnits - beforeUnits);
      const targetOrderId = current.orderId ?? before.orderId;
      const order = targetOrderId
        ? state.orders?.find((o) => o.id === targetOrderId)
        : undefined;
      if (order) {
        const nextBalance = roundUnits(order.balance + diff);
        if (nextBalance < 0)
          throw new Error("套餐余额不足，无法撤销本次扣课变更");
        order.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课更正",
          units: diff,
          balance: order.balance,
          orderId: order.id,
          lessonId: current.id,
          note: "撤销本次确认（恢复原扣课数量）",
          operator,
        });
      } else if (!state.orders?.some((o) => o.studentIds.includes(current.studentId))) {
        const stu = state.students.find((s) => s.id === current.studentId);
        if (!stu) throw new Error("找不到原扣课套餐，无法撤销");
        const nextBalance = roundUnits(stu.balance + diff);
        if (nextBalance < 0)
          throw new Error("学员余额不足，无法撤销本次扣课变更");
        stu.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销扣课更正",
          units: diff,
          balance: stu.balance,
          lessonId: current.id,
          note: "撤销本次确认（恢复原扣课数量）",
          operator,
        });
      } else {
        throw new Error("找不到原扣课套餐，无法撤销");
      }
    }

    if (
      current.outcome?.compensatedCreditId &&
      current.outcome.compensatedUnits &&
      !before.outcome?.compensatedCreditId
    ) {
      const compCredit = state.credits.find(
        (c) => c.id === current.outcome?.compensatedCreditId,
      );
      const order =
        (compCredit?.orderId
          ? state.orders?.find((o) => o.id === compCredit.orderId)
          : undefined) ??
        (current.orderId
          ? state.orders?.find((o) => o.id === current.orderId)
          : undefined);
      if (order) {
        const nextBalance = roundUnits(
          order.balance - current.outcome.compensatedUnits,
        );
        if (nextBalance < 0) {
          throw new Error("套餐余额不足，无法撤销本次老师缺席自动补偿");
        }
        order.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销补偿",
          units: -current.outcome.compensatedUnits,
          balance: order.balance,
          orderId: order.id,
          lessonId: current.id,
          note: "撤销本次老师缺席自动补偿",
          operator,
        });
      } else if (!state.orders?.some((o) => o.studentIds.includes(current.studentId))) {
        const stu = state.students.find((s) => s.id === current.studentId);
        if (!stu) throw new Error("找不到原补偿课包，无法撤销");
        const nextBalance = roundUnits(
          stu.balance - current.outcome.compensatedUnits,
        );
        if (nextBalance < 0) {
          throw new Error("学员余额不足，无法撤销本次老师缺席自动补偿");
        }
        stu.balance = nextBalance;
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销补偿",
          units: -current.outcome.compensatedUnits,
          balance: stu.balance,
          lessonId: current.id,
          note: "撤销本次老师缺席自动补偿",
          operator,
        });
      } else {
        throw new Error("找不到原补偿课包，无法撤销");
      }
    } else if (
      before.outcome?.compensatedCreditId &&
      before.outcome.compensatedUnits &&
      !current.outcome?.compensatedCreditId
    ) {
      const origCredit = state.credits.find(
        (c) => c.id === before.outcome?.compensatedCreditId,
      );
      const order =
        (origCredit?.orderId
          ? state.orders?.find((o) => o.id === origCredit.orderId)
          : undefined) ??
        (before.orderId
          ? state.orders?.find((o) => o.id === before.orderId)
          : undefined) ??
        (current.orderId
          ? state.orders?.find((o) => o.id === current.orderId)
          : undefined);
      if (order) {
        order.balance = roundUnits(
          order.balance + before.outcome.compensatedUnits,
        );
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销补偿退回",
          units: before.outcome.compensatedUnits,
          balance: order.balance,
          orderId: order.id,
          lessonId: current.id,
          note: "撤销本次确认（恢复原老师缺席补偿）",
          operator,
        });
      } else if (!state.orders?.some((o) => o.studentIds.includes(current.studentId))) {
        const stu = state.students.find((s) => s.id === current.studentId);
        if (!stu) throw new Error("找不到原补偿课包，无法撤销");
        stu.balance = roundUnits(
          stu.balance + before.outcome.compensatedUnits,
        );
        state.credits.unshift({
          id: randomUUID(),
          studentId: current.studentId,
          date: DEMO_TODAY,
          type: "撤销补偿退回",
          units: before.outcome.compensatedUnits,
          balance: stu.balance,
          lessonId: current.id,
          note: "撤销本次确认（恢复原老师缺席补偿）",
          operator,
        });
      } else {
        throw new Error("找不到原补偿课包，无法撤销");
      }
    }

    state.lessons[state.lessons.indexOf(current)] = {
      ...before,
      autoSettlementPaused: true,
    };
    const payroll = state.payroll.find(
      (item) =>
        item.teacherId === current.teacherId &&
        item.month === current.date.slice(0, 7) &&
        item.status === "待确认",
    );
    if (
      payroll &&
      currentDeducted &&
      !beforeDeducted &&
      snapshot.decision === "扣课" &&
      current.attendance === "正常"
    )
      payroll.lessons--;
  }
  for (const id of snapshot.capturedPayIds ?? []) delete state.lessonPayBasis?.[id];
  state.revision++;
  state.events.unshift({
    id: randomUUID(),
    studentId: "",
    teacherId: "",
    date: DEMO_TODAY,
    type: "撤销确认",
    content: "撤销 " + snapshot.before.length + " 节课的确认",
    operator,
  });
  refreshPackageBalances(state);
  state.renewals = (state.renewals ?? []).filter(
    (r) =>
      !(
        r.status === "待续费" &&
        r.triggerLessonId &&
        targetIds.has(r.triggerLessonId) &&
        getRenewalCurrentBalance(r, state) > state.rules.lowBalance
      ),
  );
  return state;
}
