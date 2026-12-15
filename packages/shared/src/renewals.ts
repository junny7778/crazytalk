import { isDemoClockEnabled, operationsNow } from "./clock";
import {
  DEMO_TODAY,
  isOpsRole,
  type CreditEntry,
  type DemoState,
  type RenewalRecord,
  type Student,
} from "./model";
import { studentOrganization } from "./organization";
import { getStateIndexes, type StateIndexes } from "./stateIndexes";

export const DEFAULT_LOW_BALANCE_THRESHOLD = 10;
export const RENEWAL_POOL_MIGRATION_BATCH = "renewal-pool-v1";

const INACTIVE_STATUSES = new Set<Student["status"]>(["停课", "结课", "退费"]);
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidRenewalMonth(month: string): boolean {
  return MONTH_RE.test(month);
}

export function shiftRenewalMonth(ym: string, delta: number): string {
  if (!isValidRenewalMonth(ym)) return DEMO_TODAY.slice(0, 7);
  const [yStr, mStr] = ym.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function beijingDateFromIso(value?: string): string {
  const trimmed = (value || "").trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

export function resolveRenewalDateFromCredit(
  credit: Pick<CreditEntry, "date" | "occurredAt" | "recordedAt">,
): { date: string; month: string; at: string } {
  const occurredDate = beijingDateFromIso(credit.occurredAt);
  const date = occurredDate || beijingDateFromIso(credit.date) || credit.date.slice(0, 10);
  const month = date.slice(0, 7);
  const at =
    (credit.occurredAt && Number.isFinite(Date.parse(credit.occurredAt))
      ? new Date(Date.parse(credit.occurredAt)).toISOString()
      : "") ||
    (credit.recordedAt && Number.isFinite(Date.parse(credit.recordedAt))
      ? new Date(Date.parse(credit.recordedAt)).toISOString()
      : "") ||
    `${date}T12:00:00+08:00`;
  return { date, month, at };
}

export type RenewalUnit = {
  poolKey: string;
  orderId?: string;
  orderIds: string[];
  studentIds: string[];
  studentIdSet: Set<string>;
  members: Student[];
  activeMembers: Student[];
  primaryStudent: Student;
  balance: number;
  hasHistory: boolean;
};

function studentHasHistory(
  student: Student,
  indexes: StateIndexes,
  orders: NonNullable<DemoState["orders"]>,
): boolean {
  if (student.balance > 0) return true;
  if ((student.totalUnits ?? 0) > 0) return true;
  if (student.purchaseDate?.trim()) return true;
  if (orders.some((o) => o.units > 0)) return true;
  if ((indexes.creditsByStudentId.get(student.id)?.length ?? 0) > 0) return true;
  if ((indexes.lessonsByStudentId.get(student.id)?.length ?? 0) > 0) return true;
  return false;
}

export function resolveRenewalUnits(
  state: DemoState,
  indexes: StateIndexes = getStateIndexes(state),
): RenewalUnit[] {
  const orders = state.orders ?? [];
  const units: RenewalUnit[] = [];
  const assignedStudents = new Set<string>();
  const visitedOrders = new Set<string>();

  for (const seedOrder of orders) {
    if (visitedOrders.has(seedOrder.id)) continue;
    const compOrders: NonNullable<DemoState["orders"]> = [];
    const compStudentIds: string[] = [];
    const compStudentSet = new Set<string>();
    const orderQueue = [seedOrder];
    visitedOrders.add(seedOrder.id);

    while (orderQueue.length) {
      const order = orderQueue.shift()!;
      compOrders.push(order);
      for (const sid of order.studentIds) {
        if (!compStudentSet.has(sid)) {
          compStudentSet.add(sid);
          compStudentIds.push(sid);
        }
        for (const linked of indexes.ordersByStudentId.get(sid) ?? []) {
          if (!visitedOrders.has(linked.id)) {
            visitedOrders.add(linked.id);
            orderQueue.push(linked);
          }
        }
      }
    }

    const members = compStudentIds
      .map((id) => indexes.studentsById.get(id))
      .filter((s): s is Student => Boolean(s));
    if (!members.length) continue;

    for (const member of members) assignedStudents.add(member.id);
    const orderedIds = [...compOrders].map((o) => o.id).sort();
    const primaryOrderId = orderedIds[0];
    const activeMembers = members.filter((s) => !INACTIVE_STATUSES.has(s.status));
    const primaryStudent = activeMembers[0] ?? members[0];
    const balance = Number(
      compOrders.reduce((sum, o) => sum + o.balance, 0).toFixed(8),
    );
    const hasHistory =
      balance > 0 ||
      compOrders.some((o) => o.units > 0) ||
      members.some((m) => studentHasHistory(m, indexes, compOrders));

    units.push({
      poolKey: `order:${primaryOrderId}`,
      orderId: primaryOrderId,
      orderIds: orderedIds,
      studentIds: members.map((m) => m.id),
      studentIdSet: new Set(members.map((m) => m.id)),
      members,
      activeMembers,
      primaryStudent,
      balance,
      hasHistory,
    });
  }

  for (const student of state.students) {
    if (assignedStudents.has(student.id)) continue;
    const activeMembers = INACTIVE_STATUSES.has(student.status) ? [] : [student];
    units.push({
      poolKey: `student:${student.id}`,
      orderIds: [],
      studentIds: [student.id],
      studentIdSet: new Set([student.id]),
      members: [student],
      activeMembers,
      primaryStudent: student,
      balance: Number(student.balance.toFixed(8)),
      hasHistory: studentHasHistory(student, indexes, []),
    });
  }

  return units;
}

function resolveOpsAccountForStudent(
  state: DemoState,
  student: Student,
): { owner: string; ownerAccountId?: string } {
  if (student.ownerAccountId) {
    const acc = state.accounts.find((a) => a.id === student.ownerAccountId);
    if (acc) return { owner: acc.name, ownerAccountId: acc.id };
  }
  const ownerName = student.owner?.trim() || "待分配";
  if (ownerName !== "待分配") {
    const candidates = state.accounts.filter(
      (a) => isOpsRole(a.roleId) && a.name === ownerName,
    );
    if (candidates.length === 1) {
      return { owner: candidates[0].name, ownerAccountId: candidates[0].id };
    }
  }
  return { owner: ownerName, ownerAccountId: student.ownerAccountId };
}

function resolveUnitOrg(
  state: DemoState,
  unit: RenewalUnit,
  preferredStudentId?: string,
) {
  const preferred = preferredStudentId
    ? unit.members.find((m) => m.id === preferredStudentId)
    : undefined;
  const target = preferred ?? unit.primaryStudent;
  const org = studentOrganization(
    state.accounts,
    target.owner,
    target.roster,
    target.ownerAccountId,
  );
  const resolvedOwner = resolveOpsAccountForStudent(state, target);
  return {
    owner: resolvedOwner.owner,
    ownerAccountId: resolvedOwner.ownerAccountId,
    team: org.team || "待分配",
    group: org.group || "待分配",
    channel: target.channel || "",
    project: target.project || "",
  };
}

function recordMatchesUnit(record: RenewalRecord, unit: RenewalUnit): boolean {
  if (record.poolKey === unit.poolKey) return true;
  if (record.orderId && unit.orderIds.includes(record.orderId)) return true;
  return record.studentIds.some((id) => unit.studentIdSet.has(id));
}

function resolveExitReason(members: Student[]): string {
  const statuses = new Set(members.map((m) => m.status));
  if (statuses.has("退费")) return "退费";
  if (statuses.has("结课")) return "结课";
  if (statuses.has("停课")) return "停课";
  return "停用";
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, idx) => v === b[idx]);
}

function compareRecency(a: RenewalRecord, b: RenewalRecord): number {
  return (
    (a.renewedDate || a.notRenewedDate || a.enteredDate).localeCompare(
      b.renewedDate || b.notRenewedDate || b.enteredDate,
    ) ||
    (a.renewedAt || a.notRenewedAt || a.enteredAt).localeCompare(
      b.renewedAt || b.notRenewedAt || b.enteredAt,
    ) ||
    a.cycleNo - b.cycleNo ||
    a.id.localeCompare(b.id)
  );
}

export type SyncRenewalPoolOptions = {
  nowMs?: number;
  todayOverride?: string;
  triggerSource?: RenewalRecord["triggerSource"];
  triggerLessonId?: string;
  renewalCredit?: CreditEntry;
};

export function syncRenewalPool(
  input: DemoState,
  options?: SyncRenewalPoolOptions,
): DemoState {
  const nowMs = options?.nowMs ?? operationsNow();
  const today =
    options?.todayOverride ??
    (isDemoClockEnabled()
      ? DEMO_TODAY
      : new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10));
  const todayMonth = today.slice(0, 7);
  const recordedAt = new Date(nowMs).toISOString();
  const threshold = input.rules.lowBalance;
  const indexes = getStateIndexes(input);
  const units = resolveRenewalUnits(input, indexes);

  const unitByOrderId = new Map<string, RenewalUnit>();
  const unitByStudentId = new Map<string, RenewalUnit>();
  for (const unit of units) {
    for (const oid of unit.orderIds) unitByOrderId.set(oid, unit);
    for (const sid of unit.studentIds) unitByStudentId.set(sid, unit);
  }

  let renewals = input.renewals ?? [];
  let changed = false;
  const ensureCopy = () => {
    if (!changed) {
      renewals = renewals.map((item) => ({
        ...item,
        studentIds: [...item.studentIds],
      }));
      changed = true;
    }
  };

  // Step A: Handle explicit renewal credit ("续费")
  const renewalCredit = options?.renewalCredit;
  if (renewalCredit && renewalCredit.type === "续费") {
    const alreadyRecorded = renewals.some(
      (r) =>
        r.creditId === renewalCredit.id ||
        (Boolean(renewalCredit.purchaseId) && r.purchaseId === renewalCredit.purchaseId),
    );
    if (!alreadyRecorded) {
      const unit =
        (renewalCredit.orderId ? unitByOrderId.get(renewalCredit.orderId) : undefined) ??
        unitByStudentId.get(renewalCredit.studentId);
      if (unit) {
        const { date: renewedDate, month: renewedMonth, at: renewedAt } =
          resolveRenewalDateFromCredit(renewalCredit);
        const org = resolveUnitOrg(input, unit, renewalCredit.studentId);
        const reentryAfterBalance = unit.balance <= threshold ? unit.balance : undefined;
        const pendingMatches = renewals.filter(
          (r) => r.status === "待续费" && recordMatchesUnit(r, unit),
        );
        if (pendingMatches.length > 0) {
          ensureCopy();
          // Keep the earliest pending cycle and close duplicates if any
          const sortedPending = [...pendingMatches].sort(
            (a, b) =>
              a.enteredDate.localeCompare(b.enteredDate) ||
              a.enteredAt.localeCompare(b.enteredAt),
          );
          const primaryId = sortedPending[0].id;
          const duplicateIds = new Set(sortedPending.slice(1).map((d) => d.id));
          if (duplicateIds.size) {
            renewals = renewals.filter((r) => !duplicateIds.has(r.id));
          }
          const target = renewals.find((r) => r.id === primaryId)!;
          target.poolKey = unit.poolKey;
          target.studentId = renewalCredit.studentId;
          target.studentIds = [...unit.studentIds];
          target.orderId = unit.orderId;
          target.status = "已续费";
          target.reentryAfterBalance = reentryAfterBalance;
          target.renewedAt = renewedAt;
          target.renewedDate = renewedDate;
          target.renewedMonth = renewedMonth;
          target.creditId = renewalCredit.id;
          target.purchaseId = renewalCredit.purchaseId;
          target.renewedUnits = renewalCredit.units;
          target.renewedAmount = renewalCredit.amount;
          target.owner = org.owner;
          target.ownerAccountId = org.ownerAccountId;
          target.team = org.team;
          target.group = org.group;
          target.channel = org.channel;
          target.project = org.project;
        } else {
          const notRenewingMatches = renewals.filter(
            (r) =>
              r.status === "不续费" &&
              r.reentryAfterBalance !== undefined &&
              recordMatchesUnit(r, unit),
          );
          if (notRenewingMatches.length > 0) {
            ensureCopy();
            const sortedNotRenewing = [...notRenewingMatches].sort((a, b) =>
              compareRecency(b, a),
            );
            const target = renewals.find((r) => r.id === sortedNotRenewing[0].id)!;
            if (target.notRenewedMonth === renewedMonth) {
              target.poolKey = unit.poolKey;
              target.studentId = renewalCredit.studentId;
              target.studentIds = [...unit.studentIds];
              target.orderId = unit.orderId;
              target.status = "已续费";
              delete target.notRenewedAt;
              delete target.notRenewedDate;
              delete target.notRenewedMonth;
              delete target.notRenewedReason;
              delete target.notRenewedBy;
              delete target.notRenewedByAccountId;
              target.reentryAfterBalance = reentryAfterBalance;
              target.renewedAt = renewedAt;
              target.renewedDate = renewedDate;
              target.renewedMonth = renewedMonth;
              target.creditId = renewalCredit.id;
              target.purchaseId = renewalCredit.purchaseId;
              target.renewedUnits = renewalCredit.units;
              target.renewedAmount = renewalCredit.amount;
              target.owner = org.owner;
              target.ownerAccountId = org.ownerAccountId;
              target.team = org.team;
              target.group = org.group;
              target.channel = org.channel;
              target.project = org.project;
            } else {
              delete target.reentryAfterBalance;
              const maxCycle = renewals
                .filter((r) => recordMatchesUnit(r, unit))
                .reduce((max, r) => Math.max(max, r.cycleNo), 0);
              renewals.unshift({
                id: crypto.randomUUID(),
                poolKey: unit.poolKey,
                studentId: renewalCredit.studentId,
                studentIds: [...unit.studentIds],
                orderId: unit.orderId,
                cycleNo: maxCycle + 1,
                status: "已续费",
                enteredAt: renewedAt,
                enteredDate: renewedDate,
                enteredMonth: renewedMonth,
                enteredBalance: Math.max(0, Number((unit.balance - renewalCredit.units).toFixed(8))),
                triggerSource: "early_renewal",
                ...(reentryAfterBalance !== undefined ? { reentryAfterBalance } : {}),
                renewedAt,
                renewedDate,
                renewedMonth,
                creditId: renewalCredit.id,
                ...(renewalCredit.purchaseId ? { purchaseId: renewalCredit.purchaseId } : {}),
                renewedUnits: renewalCredit.units,
                ...(renewalCredit.amount !== undefined ? { renewedAmount: renewalCredit.amount } : {}),
                ...org,
              });
            }
          } else {
            const maxCycle = renewals
              .filter((r) => recordMatchesUnit(r, unit))
              .reduce((max, r) => Math.max(max, r.cycleNo), 0);
            ensureCopy();
            renewals.unshift({
              id: crypto.randomUUID(),
              poolKey: unit.poolKey,
              studentId: renewalCredit.studentId,
              studentIds: [...unit.studentIds],
              orderId: unit.orderId,
              cycleNo: maxCycle + 1,
              status: "已续费",
              enteredAt: renewedAt,
              enteredDate: renewedDate,
              enteredMonth: renewedMonth,
              enteredBalance: Math.max(0, Number((unit.balance - renewalCredit.units).toFixed(8))),
              triggerSource: "early_renewal",
              ...(reentryAfterBalance !== undefined ? { reentryAfterBalance } : {}),
              renewedAt,
              renewedDate,
              renewedMonth,
              creditId: renewalCredit.id,
              ...(renewalCredit.purchaseId ? { purchaseId: renewalCredit.purchaseId } : {}),
              renewedUnits: renewalCredit.units,
              ...(renewalCredit.amount !== undefined ? { renewedAmount: renewalCredit.amount } : {}),
              ...org,
            });
          }
        }
      }
    }
  }

  // Step B: Clear reentryAfterBalance once balance exceeds threshold; exit inactive units; sync active pending metadata
  for (const unit of units) {
    if (unit.balance <= threshold) continue;
    for (let i = 0; i < renewals.length; i++) {
      const r = renewals[i];
      if (
        r.status === "已续费" &&
        r.reentryAfterBalance !== undefined &&
        recordMatchesUnit(r, unit)
      ) {
        ensureCopy();
        delete renewals[i].reentryAfterBalance;
      }
    }
  }

  const seenPendingByPoolKey = new Map<string, RenewalRecord>();
  const duplicatePendingIds = new Set<string>();

  for (let i = 0; i < renewals.length; i++) {
    const r = renewals[i];
    if (r.status !== "待续费") continue;
    const unit =
      (r.orderId ? unitByOrderId.get(r.orderId) : undefined) ??
      r.studentIds.map((sid) => unitByStudentId.get(sid)).find(Boolean) ??
      unitByStudentId.get(r.studentId);

    if (!unit || unit.activeMembers.length === 0) {
      ensureCopy();
      const target = renewals[i];
      target.status = "已退池";
      target.exitedAt = recordedAt;
      target.exitedDate = today;
      target.exitedMonth = todayMonth;
      target.exitReason = unit
        ? resolveExitReason(unit.members)
        : "停用";
      continue;
    }

    const existing = seenPendingByPoolKey.get(unit.poolKey);
    if (existing) {
      if (
        r.enteredDate < existing.enteredDate ||
        (r.enteredDate === existing.enteredDate && r.enteredAt < existing.enteredAt)
      ) {
        duplicatePendingIds.add(existing.id);
        seenPendingByPoolKey.set(unit.poolKey, r);
      } else {
        duplicatePendingIds.add(r.id);
      }
      continue;
    }
    seenPendingByPoolKey.set(unit.poolKey, r);
  }

  if (duplicatePendingIds.size) {
    ensureCopy();
    renewals = renewals.filter((r) => !duplicatePendingIds.has(r.id));
  }

  for (let i = 0; i < renewals.length; i++) {
    const r = renewals[i];
    if (r.status !== "待续费") continue;
    const unit =
      (r.orderId ? unitByOrderId.get(r.orderId) : undefined) ??
      r.studentIds.map((sid) => unitByStudentId.get(sid)).find(Boolean) ??
      unitByStudentId.get(r.studentId);
    if (!unit) continue;
    const org = resolveUnitOrg(input, unit);
    if (
      r.poolKey !== unit.poolKey ||
      r.studentId !== unit.primaryStudent.id ||
      !stringArraysEqual(r.studentIds, unit.studentIds) ||
      r.orderId !== unit.orderId ||
      r.owner !== org.owner ||
      r.ownerAccountId !== org.ownerAccountId ||
      r.team !== org.team ||
      r.group !== org.group ||
      r.channel !== org.channel ||
      r.project !== org.project
    ) {
      ensureCopy();
      const target = renewals[i];
      target.poolKey = unit.poolKey;
      target.studentId = unit.primaryStudent.id;
      target.studentIds = [...unit.studentIds];
      target.orderId = unit.orderId;
      target.owner = org.owner;
      target.ownerAccountId = org.ownerAccountId;
      target.team = org.team;
      target.group = org.group;
      target.channel = org.channel;
      target.project = org.project;
    }
  }

  // Step C: Auto-enter active units whose balance <= threshold
  for (const unit of units) {
    if (unit.activeMembers.length === 0 || !unit.hasHistory || unit.balance > threshold) {
      continue;
    }
    if (renewals.some((r) => r.status === "待续费" && recordMatchesUnit(r, unit))) {
      continue;
    }
    const matchingClosed = renewals
      .filter((r) => (r.status === "已续费" || r.status === "不续费") && recordMatchesUnit(r, unit))
      .sort((a, b) => compareRecency(b, a));
    const latestClosed = matchingClosed[0];
    if (
      latestClosed?.reentryAfterBalance !== undefined &&
      unit.balance >= latestClosed.reentryAfterBalance
    ) {
      continue;
    }
    const maxCycle = renewals
      .filter((r) => recordMatchesUnit(r, unit))
      .reduce((max, r) => Math.max(max, r.cycleNo), 0);
    const org = resolveUnitOrg(input, unit);
    ensureCopy();
    renewals.unshift({
      id: crypto.randomUUID(),
      poolKey: unit.poolKey,
      studentId: unit.primaryStudent.id,
      studentIds: [...unit.studentIds],
      ...(unit.orderId ? { orderId: unit.orderId } : {}),
      cycleNo: maxCycle + 1,
      status: "待续费",
      enteredAt: recordedAt,
      enteredDate: today,
      enteredMonth: todayMonth,
      enteredBalance: unit.balance,
      triggerSource: options?.triggerSource ?? "lesson_deduct",
      ...(options?.triggerLessonId ? { triggerLessonId: options.triggerLessonId } : {}),
      ...org,
    });
  }

  if (!changed) return input;
  return {
    ...input,
    renewals,
  };
}

export function migrateRenewalPool(state: DemoState): boolean {
  if (state.importedBatches?.includes(RENEWAL_POOL_MIGRATION_BATCH)) return false;
  if (state.rules.lowBalance === 8 || state.rules.lowBalance === 4) {
    state.rules = {
      ...state.rules,
      lowBalance: DEFAULT_LOW_BALANCE_THRESHOLD,
    };
  }
  const indexes = getStateIndexes(state);
  const units = resolveRenewalUnits(state, indexes);
  const unitByOrderId = new Map<string, RenewalUnit>();
  const unitByStudentId = new Map<string, RenewalUnit>();
  for (const unit of units) {
    for (const oid of unit.orderIds) unitByOrderId.set(oid, unit);
    for (const sid of unit.studentIds) unitByStudentId.set(sid, unit);
  }

  const renewals: RenewalRecord[] = [...(state.renewals ?? [])];
  const seenCreditIds = new Set(renewals.map((r) => r.creditId).filter(Boolean));
  const seenPurchaseIds = new Set(renewals.map((r) => r.purchaseId).filter(Boolean));

  const historicalRenewals = [...state.credits]
    .filter((c) => c.type === "续费")
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.occurredAt || a.recordedAt || "").localeCompare(
          b.occurredAt || b.recordedAt || "",
        ) ||
        a.id.localeCompare(b.id),
    );

  for (const credit of historicalRenewals) {
    if (seenCreditIds.has(credit.id)) continue;
    if (credit.purchaseId && seenPurchaseIds.has(credit.purchaseId)) continue;
    const unit =
      (credit.orderId ? unitByOrderId.get(credit.orderId) : undefined) ??
      unitByStudentId.get(credit.studentId);
    if (!unit) continue;
    const { date, month, at } = resolveRenewalDateFromCredit(credit);
    const org = resolveUnitOrg(state, unit, credit.studentId);
    const maxCycle = renewals
      .filter((r) => recordMatchesUnit(r, unit))
      .reduce((max, r) => Math.max(max, r.cycleNo), 0);
    renewals.unshift({
      id: `init-renewal:${credit.purchaseId || credit.id}`,
      poolKey: unit.poolKey,
      studentId: credit.studentId,
      studentIds: [...unit.studentIds],
      ...(unit.orderId ? { orderId: unit.orderId } : {}),
      cycleNo: maxCycle + 1,
      status: "已续费",
      enteredAt: at,
      enteredDate: date,
      enteredMonth: month,
      enteredBalance: Math.max(0, Number((credit.balance - credit.units).toFixed(8))),
      triggerSource: "init",
      renewedAt: at,
      renewedDate: date,
      renewedMonth: month,
      creditId: credit.id,
      ...(credit.purchaseId ? { purchaseId: credit.purchaseId } : {}),
      renewedUnits: credit.units,
      ...(credit.amount !== undefined ? { renewedAmount: credit.amount } : {}),
      ...org,
    });
    seenCreditIds.add(credit.id);
    if (credit.purchaseId) seenPurchaseIds.add(credit.purchaseId);
  }

  state.renewals = renewals;
  const synced = syncRenewalPool(state, {
    nowMs: operationsNow(),
    todayOverride: DEMO_TODAY,
    triggerSource: "init",
  });
  state.renewals = synced.renewals;
  (state.importedBatches ??= []).push(RENEWAL_POOL_MIGRATION_BATCH);
  return true;
}

export function formatRenewalStudentNames(
  record: Pick<RenewalRecord, "studentId" | "studentIds">,
  studentsById: Map<string, Student>,
): { primaryName: string; sharedNames: string[]; displayName: string } {
  const ids = record.studentIds.length ? record.studentIds : [record.studentId];
  const names = ids.map((id) => studentsById.get(id)?.name || id);
  const primaryName = studentsById.get(record.studentId)?.name || names[0] || record.studentId;
  const sharedNames = ids
    .filter((id) => id !== record.studentId)
    .map((id) => studentsById.get(id)?.name || id);
  const displayName =
    sharedNames.length > 0 ? `${primaryName}（共用：${sharedNames.join("、")}）` : primaryName;
  return { primaryName, sharedNames, displayName };
}

export function getRenewalCurrentBalance(
  record: Pick<RenewalRecord, "studentId" | "studentIds" | "orderId">,
  state: DemoState,
  indexes: StateIndexes = getStateIndexes(state),
): number {
  if (record.orderId) {
    const order = indexes.ordersById.get(record.orderId);
    if (order) return Number(order.balance.toFixed(8));
  }
  const orders = indexes.ordersByStudentId.get(record.studentId);
  if (orders?.length) {
    return Number(orders.reduce((sum, o) => sum + o.balance, 0).toFixed(8));
  }
  return indexes.studentsById.get(record.studentId)?.balance ?? 0;
}

export function getRenewalRecordOrganization(
  state: DemoState,
  record: RenewalRecord,
  indexes: StateIndexes = getStateIndexes(state),
): { owner: string; ownerAccountId?: string; team: string; group: string } {
  if (record.status === "待续费") {
    const student = indexes.studentsById.get(record.studentId);
    if (student) {
      const org = studentOrganization(
        state.accounts,
        student.owner,
        student.roster,
        student.ownerAccountId,
      );
      const resolved = resolveOpsAccountForStudent(state, student);
      return {
        owner: resolved.owner,
        ownerAccountId: resolved.ownerAccountId,
        team: org.team || "待分配",
        group: org.group || "待分配",
      };
    }
  }
  return {
    owner: record.owner?.trim() || "待分配",
    ownerAccountId: record.ownerAccountId,
    team: record.team?.trim() || "待分配",
    group: record.group?.trim() || "待分配",
  };
}

export function findActivePendingRenewalForStudent(
  state: Pick<DemoState, "renewals">,
  studentId: string,
): RenewalRecord | undefined {
  return (state.renewals ?? []).find(
    (r) =>
      r.status === "待续费" &&
      (r.studentId === studentId || r.studentIds.includes(studentId)),
  );
}

export function findActiveNotRenewingForStudent(
  state: Pick<DemoState, "renewals">,
  studentId: string,
): RenewalRecord | undefined {
  return (state.renewals ?? []).find(
    (r) =>
      r.status === "不续费" &&
      r.reentryAfterBalance !== undefined &&
      (r.studentId === studentId || r.studentIds.includes(studentId)),
  );
}

export function createEarlyNotRenewingRecord(
  state: DemoState,
  studentId: string,
  params: {
    reason: string;
    operator: string;
    operatorAccountId?: string;
    recordedAt: string;
    today: string;
  },
): RenewalRecord {
  const indexes = getStateIndexes(state);
  const unit = resolveRenewalUnits(state, indexes).find((u) =>
    u.studentIdSet.has(studentId),
  );
  if (!unit || unit.activeMembers.length === 0) {
    throw new Error("当前学员已停课/结课/退费，无法标记不续费");
  }
  const renewals = state.renewals ?? [];
  const maxCycle = renewals
    .filter((r) => recordMatchesUnit(r, unit))
    .reduce((max, r) => Math.max(max, r.cycleNo), 0);
  const org = resolveUnitOrg(state, unit, studentId);
  const month = params.today.slice(0, 7);
  return {
    id: crypto.randomUUID(),
    poolKey: unit.poolKey,
    studentId,
    studentIds: [...unit.studentIds],
    ...(unit.orderId ? { orderId: unit.orderId } : {}),
    cycleNo: maxCycle + 1,
    status: "不续费",
    enteredAt: params.recordedAt,
    enteredDate: params.today,
    enteredMonth: month,
    enteredBalance: unit.balance,
    triggerSource: "early_not_renewing",
    reentryAfterBalance: -1,
    notRenewedAt: params.recordedAt,
    notRenewedDate: params.today,
    notRenewedMonth: month,
    notRenewedReason: params.reason,
    notRenewedBy: params.operator,
    ...(params.operatorAccountId
      ? { notRenewedByAccountId: params.operatorAccountId }
      : {}),
    ...org,
  };
}

export function isRenewalPendingAtMonthEnd(record: RenewalRecord, month: string): boolean {
  if (!month) return record.status === "待续费";
  if (record.enteredMonth > month) return false;
  if (record.status === "已续费" && record.renewedMonth && record.renewedMonth <= month) {
    return false;
  }
  if (record.status === "不续费" && record.notRenewedMonth && record.notRenewedMonth <= month) {
    return false;
  }
  if (record.status === "已退池" && record.exitedMonth && record.exitedMonth <= month) {
    return false;
  }
  return true;
}

export function isRenewalRenewedInMonth(record: RenewalRecord, month: string): boolean {
  return record.status === "已续费" && (!month || record.renewedMonth === month);
}

export function isRenewalNotRenewedInMonth(record: RenewalRecord, month: string): boolean {
  return record.status === "不续费" && (!month || record.notRenewedMonth === month);
}

export function isRenewalExitedInMonth(record: RenewalRecord, month: string): boolean {
  return record.status === "已退池" && (!month || record.exitedMonth === month);
}

export function isRenewalCarryOverInMonth(record: RenewalRecord, month: string): boolean {
  if (!month || record.enteredMonth >= month) return false;
  if (record.status === "已续费" && record.renewedMonth && record.renewedMonth < month) {
    return false;
  }
  if (record.status === "不续费" && record.notRenewedMonth && record.notRenewedMonth < month) {
    return false;
  }
  if (record.status === "已退池" && record.exitedMonth && record.exitedMonth < month) {
    return false;
  }
  return true;
}

export function filterRenewalRecordsForMonth(
  records: readonly RenewalRecord[],
  options: { month?: string; poolStatus?: "" | RenewalRecord["status"] } = {},
): RenewalRecord[] {
  const month = options.month?.trim() || "";
  const status = options.poolStatus || "";
  const matched = records.filter((r) => {
    if (!month) {
      return !status || r.status === status;
    }
    if (status === "已续费") return isRenewalRenewedInMonth(r, month);
    if (status === "待续费") return isRenewalPendingAtMonthEnd(r, month);
    if (status === "不续费") return isRenewalNotRenewedInMonth(r, month);
    if (status === "已退池") return isRenewalExitedInMonth(r, month);
    return (
      isRenewalRenewedInMonth(r, month) ||
      isRenewalPendingAtMonthEnd(r, month) ||
      isRenewalNotRenewedInMonth(r, month) ||
      isRenewalExitedInMonth(r, month)
    );
  });

  return [...matched].sort((a, b) => {
    const rank = (r: RenewalRecord) => {
      if (month) {
        if (isRenewalPendingAtMonthEnd(r, month)) return 0;
        if (isRenewalRenewedInMonth(r, month)) return 1;
        if (isRenewalNotRenewedInMonth(r, month)) return 2;
        return 3;
      }
      return r.status === "待续费"
        ? 0
        : r.status === "已续费"
          ? 1
          : r.status === "不续费"
            ? 2
            : 3;
    };
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const da = a.renewedDate || a.notRenewedDate || a.exitedDate || a.enteredDate;
    const db = b.renewedDate || b.notRenewedDate || b.exitedDate || b.enteredDate;
    return (
      db.localeCompare(da) ||
      (b.renewedAt || b.notRenewedAt || b.exitedAt || b.enteredAt).localeCompare(
        a.renewedAt || a.notRenewedAt || a.exitedAt || a.enteredAt,
      )
    );
  });
}

export type RenewalStatsBucket = {
  key: string;
  label: string;
  team?: string;
  group?: string;
  owner?: string;
  poolBase: number;
  carryOverCount: number;
  newEnteredCount: number;
  pendingEndCount: number;
  renewedCount: number;
  notRenewedCount: number;
  exitedCount: number;
  renewalRate: number | null;
  renewedUnits: number;
  renewedAmount: number;
};

export type RenewalOwnerStatsNode = RenewalStatsBucket;
export type RenewalGroupStatsNode = RenewalStatsBucket & {
  owners: RenewalOwnerStatsNode[];
};
export type RenewalTeamStatsNode = RenewalStatsBucket & {
  groups: RenewalGroupStatsNode[];
};

export type RenewalMonthlyTrendPoint = {
  month: string;
  label: string;
  poolBase: number;
  carryOverCount: number;
  newEnteredCount: number;
  pendingEndCount: number;
  renewedCount: number;
  notRenewedCount: number;
  exitedCount: number;
  renewalRate: number | null;
  renewedUnits: number;
  renewedAmount: number;
};

export type RenewalMonthlyStatsResult = {
  month: string;
  summary: RenewalMonthlyTrendPoint;
  monthlyTrend: RenewalMonthlyTrendPoint[];
  byTeam: RenewalTeamStatsNode[];
  byGroup: RenewalGroupStatsNode[];
  byOwner: RenewalOwnerStatsNode[];
};

function createEmptyBucket(
  key: string,
  label: string,
  meta?: { team?: string; group?: string; owner?: string },
): RenewalStatsBucket {
  return {
    key,
    label,
    ...meta,
    poolBase: 0,
    carryOverCount: 0,
    newEnteredCount: 0,
    pendingEndCount: 0,
    renewedCount: 0,
    notRenewedCount: 0,
    exitedCount: 0,
    renewalRate: null,
    renewedUnits: 0,
    renewedAmount: 0,
  };
}

function accumulateBucket(bucket: RenewalStatsBucket, r: RenewalRecord, month: string) {
  const renewed = isRenewalRenewedInMonth(r, month);
  const pendingEnd = isRenewalPendingAtMonthEnd(r, month);
  const notRenewed = isRenewalNotRenewedInMonth(r, month);
  const exited = isRenewalExitedInMonth(r, month);
  const carryOver = isRenewalCarryOverInMonth(r, month);
  const newEntered =
    r.enteredMonth === month &&
    r.triggerSource !== "early_renewal" &&
    r.triggerSource !== "early_not_renewing";

  if (carryOver) bucket.carryOverCount += 1;
  if (newEntered) bucket.newEnteredCount += 1;
  if (pendingEnd) bucket.pendingEndCount += 1;
  if (renewed) {
    bucket.renewedCount += 1;
    bucket.renewedUnits = Math.round((bucket.renewedUnits + (r.renewedUnits ?? 0)) * 100) / 100;
    bucket.renewedAmount = Math.round((bucket.renewedAmount + (r.renewedAmount ?? 0)) * 100) / 100;
  }
  if (notRenewed) bucket.notRenewedCount += 1;
  if (exited) bucket.exitedCount += 1;
  bucket.poolBase = bucket.renewedCount + bucket.pendingEndCount;
  bucket.renewalRate =
    bucket.poolBase > 0
      ? Math.round((bucket.renewedCount / bucket.poolBase) * 1000) / 10
      : null;
}

function compareLabelWithPendingLast(a: string, b: string): number {
  if (a === "待分配" && b !== "待分配") return 1;
  if (b === "待分配" && a !== "待分配") return -1;
  return a.localeCompare(b, "zh-CN");
}

function formatMonthTrendLabel(ym: string): string {
  const [y, m] = ym.split("-");
  return `${y.slice(2)}/${Number(m)}月`;
}

export function computeRenewalMonthlyStats(
  state: DemoState,
  options: {
    month: string;
    monthsCount?: number;
    team?: string;
    group?: string;
    owner?: string;
    channel?: string;
    project?: string;
  },
): RenewalMonthlyStatsResult {
  const month = isValidRenewalMonth(options.month)
    ? options.month
    : DEMO_TODAY.slice(0, 7);
  const monthsCount = Math.max(1, options.monthsCount ?? 6);
  const indexes = getStateIndexes(state);
  const filterTeam = options.team?.trim() || "";
  const filterGroup = options.group?.trim() || "";
  const filterOwner = options.owner?.trim() || "";
  const filterChannel =
    options.channel && options.channel !== "全部渠道" ? options.channel.trim() : "";
  const filterProject =
    options.project && options.project !== "全部项目" ? options.project.trim() : "";

  const scopedRecords = (state.renewals ?? [])
    .map((r) => ({
      record: r,
      org: getRenewalRecordOrganization(state, r, indexes),
    }))
    .filter(({ record, org }) => {
      const student = indexes.studentsById.get(record.studentId);
      const ch = record.channel || student?.channel || "";
      const proj = record.project || student?.project || "";
      if (filterChannel && ch !== filterChannel) return false;
      if (filterProject && proj !== filterProject) return false;
      if (filterTeam && org.team !== filterTeam) return false;
      if (filterGroup && org.group !== filterGroup) return false;
      if (filterOwner && org.owner !== filterOwner) return false;
      return true;
    });

  const trendMonths: string[] = [];
  for (let i = monthsCount - 1; i >= 0; i--) {
    trendMonths.push(shiftRenewalMonth(month, -i));
  }

  const monthlyTrend: RenewalMonthlyTrendPoint[] = trendMonths.map((ym) => {
    const bucket = createEmptyBucket(ym, formatMonthTrendLabel(ym));
    for (const { record } of scopedRecords) {
      accumulateBucket(bucket, record, ym);
    }
    return {
      month: ym,
      label: formatMonthTrendLabel(ym),
      poolBase: bucket.poolBase,
      carryOverCount: bucket.carryOverCount,
      newEnteredCount: bucket.newEnteredCount,
      pendingEndCount: bucket.pendingEndCount,
      renewedCount: bucket.renewedCount,
      notRenewedCount: bucket.notRenewedCount,
      exitedCount: bucket.exitedCount,
      renewalRate: bucket.renewalRate,
      renewedUnits: bucket.renewedUnits,
      renewedAmount: bucket.renewedAmount,
    };
  });

  const summary = monthlyTrend[monthlyTrend.length - 1]!;

  const teamMap = new Map<
    string,
    {
      bucket: RenewalStatsBucket;
      groups: Map<
        string,
        {
          bucket: RenewalStatsBucket;
          owners: Map<string, RenewalStatsBucket>;
        }
      >;
    }
  >();
  const flatGroupMap = new Map<string, RenewalGroupStatsNode>();
  const flatOwnerMap = new Map<string, RenewalOwnerStatsNode>();

  for (const { record, org } of scopedRecords) {
    const inMonthScope =
      isRenewalRenewedInMonth(record, month) ||
      isRenewalPendingAtMonthEnd(record, month) ||
      isRenewalNotRenewedInMonth(record, month) ||
      isRenewalExitedInMonth(record, month) ||
      isRenewalCarryOverInMonth(record, month);
    if (!inMonthScope) continue;

    let teamEntry = teamMap.get(org.team);
    if (!teamEntry) {
      teamEntry = {
        bucket: createEmptyBucket(org.team, org.team, { team: org.team }),
        groups: new Map(),
      };
      teamMap.set(org.team, teamEntry);
    }
    accumulateBucket(teamEntry.bucket, record, month);

    const groupKey = `${org.team}\u0000${org.group}`;
    let groupEntry = teamEntry.groups.get(groupKey);
    if (!groupEntry) {
      groupEntry = {
        bucket: createEmptyBucket(groupKey, `${org.team} · ${org.group}`, {
          team: org.team,
          group: org.group,
        }),
        owners: new Map(),
      };
      teamEntry.groups.set(groupKey, groupEntry);
    }
    accumulateBucket(groupEntry.bucket, record, month);

    const ownerKey = `${org.team}\u0000${org.group}\u0000${org.owner}`;
    let ownerBucket = groupEntry.owners.get(ownerKey);
    if (!ownerBucket) {
      ownerBucket = createEmptyBucket(ownerKey, org.owner, {
        team: org.team,
        group: org.group,
        owner: org.owner,
      });
      groupEntry.owners.set(ownerKey, ownerBucket);
    }
    accumulateBucket(ownerBucket, record, month);

    let flatGroup = flatGroupMap.get(groupKey);
    if (!flatGroup) {
      flatGroup = {
        ...createEmptyBucket(groupKey, `${org.team} · ${org.group}`, {
          team: org.team,
          group: org.group,
        }),
        owners: [],
      };
      flatGroupMap.set(groupKey, flatGroup);
    }
    accumulateBucket(flatGroup, record, month);

    const flatOwnerKey = `${org.owner}\u0000${org.team}\u0000${org.group}`;
    let flatOwner = flatOwnerMap.get(flatOwnerKey);
    if (!flatOwner) {
      flatOwner = createEmptyBucket(flatOwnerKey, org.owner, {
        team: org.team,
        group: org.group,
        owner: org.owner,
      });
      flatOwnerMap.set(flatOwnerKey, flatOwner);
    }
    accumulateBucket(flatOwner, record, month);
  }

  const byTeam: RenewalTeamStatsNode[] = [...teamMap.values()]
    .map((teamEntry) => ({
      ...teamEntry.bucket,
      groups: [...teamEntry.groups.values()]
        .map((groupEntry) => ({
          ...groupEntry.bucket,
          label: groupEntry.bucket.group || groupEntry.bucket.label,
          owners: [...groupEntry.owners.values()].sort((a, b) =>
            compareLabelWithPendingLast(a.label, b.label),
          ),
        }))
        .sort((a, b) => compareLabelWithPendingLast(a.label, b.label)),
    }))
    .sort((a, b) => compareLabelWithPendingLast(a.label, b.label));

  const byGroup: RenewalGroupStatsNode[] = [...flatGroupMap.values()].sort(
    (a, b) =>
      compareLabelWithPendingLast(a.team || "", b.team || "") ||
      compareLabelWithPendingLast(a.group || "", b.group || ""),
  );

  const byOwner: RenewalOwnerStatsNode[] = [...flatOwnerMap.values()].sort(
    (a, b) =>
      b.renewedCount - a.renewedCount ||
      b.poolBase - a.poolBase ||
      compareLabelWithPendingLast(a.label, b.label),
  );

  return {
    month,
    summary,
    monthlyTrend,
    byTeam,
    byGroup,
    byOwner,
  };
}
