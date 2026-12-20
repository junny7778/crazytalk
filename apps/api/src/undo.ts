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

  for (const before of snapshot.before) {
    const current = state.lessons.find((lesson) => lesson.id === before.id);
    const completed = snapshot.after.find((lesson) => lesson.id === before.id);
    if (!current || !completed || !isDeepStrictEqual(current, completed))
      throw new Error("课程已有新的变更，请在上课记录中更正");
    if (current.deducted && !before.deducted) {
      const order = state.orders?.find((order) => order.id === current.orderId);
      if (!order || current.confirmedUnits === undefined)
        throw new Error("找不到原扣课套餐，无法撤销");
      order.balance += current.confirmedUnits;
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
    }
    if (
      current.outcome?.compensatedCreditId &&
      current.outcome.compensatedUnits &&
      !before.outcome?.compensatedCreditId
    ) {
      const order =
        state.orders?.find((order) => order.id === current.orderId) ??
        state.orders?.find((order) =>
          order.studentIds.includes(current.studentId),
        );
      if (order) {
        order.balance = Math.max(
          0,
          Math.round((order.balance - current.outcome.compensatedUnits) * 1e8) /
            1e8,
        );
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
