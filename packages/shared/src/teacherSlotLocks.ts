import { isRegularTime, isScheduleDate } from "./availability";
import {
  addDays,
  isExternalScope,
  isTeacherAccount,
  type Account,
  type DemoState,
  type Lesson,
  type Teacher,
  type TeacherSlotLock,
} from "./model";

export const TEACHER_SLOT_LOCK_PERMISSION = "schedule.slot_lock_manage";

const DAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function weekdayOfDate(date: string): number {
  return new Date(`${date}T12:00:00+08:00`).getUTCDay();
}

export function formatWeekdayLabel(day: number): string {
  return DAY_NAMES[day] ?? "";
}

function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function formatClock(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function isHalfHourClock(time: string): boolean {
  return /^([01]\d|2[0-3]):(00|30)$/.test(time);
}

export function hasActiveLessonAtSlot(
  lessons: Pick<Lesson, "teacherId" | "date" | "time" | "duration" | "status">[],
  teacherId: string,
  date: string,
  time: string,
): boolean {
  if (!isHalfHourClock(time)) return false;
  const blockStart = toMinutes(time);
  const blockEnd = blockStart + 30;
  return lessons.some((lesson) => {
    if (
      lesson.teacherId !== teacherId ||
      lesson.status === "已取消" ||
      lesson.date !== date
    ) {
      return false;
    }
    const start = toMinutes(lesson.time);
    const end = start + lesson.duration;
    return blockStart < end && start < blockEnd;
  });
}

/**
 * Returns every 30-minute aligned block start time overlapped by `[time, time + duration)`.
 * Example: ("19:00", 25) -> ["19:00"], ("19:00", 50) -> ["19:00", "19:30"].
 */
export function halfHourSlotsForLesson(time: string, duration: number): string[] {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isFinite(duration) || duration <= 0) {
    return [];
  }
  const start = toMinutes(time);
  const end = Math.min(24 * 60, start + duration);
  const blocks: string[] = [];
  for (let blockStart = Math.floor(start / 30) * 30; blockStart < end; blockStart += 30) {
    blocks.push(formatClock(blockStart));
  }
  return blocks;
}

export function canAccountManageSlotLocks(
  state: Pick<DemoState, "accounts" | "roles">,
  accountId?: string,
): boolean {
  if (!accountId) return false;
  const account = state.accounts.find(
    (item) => item.id === accountId && item.enabled,
  );
  if (!account) return false;
  if (account.roleId === "admin") return true;
  return Boolean(
    state.roles
      .find((role) => role.id === account.roleId)
      ?.permissions.includes(TEACHER_SLOT_LOCK_PERMISSION),
  );
}

export function resolveEffectiveActorAccountId(
  data: Pick<DemoState, "accounts">,
  roleId?: string,
  accountId?: string,
): string | undefined {
  if (accountId) return accountId;
  if (!roleId) return undefined;
  const fallback = data.accounts.find(
    (account) => account.enabled && account.roleId === roleId,
  );
  if (fallback) return fallback.id;
  return roleId === "admin" ? "u1" : undefined;
}

export function accountHasScheduleCreate(
  state: Pick<DemoState, "roles">,
  account: Pick<Account, "roleId">,
): boolean {
  if (account.roleId === "admin") return true;
  return Boolean(
    state.roles
      .find((role) => role.id === account.roleId)
      ?.permissions.includes("schedule.create"),
  );
}

export function validateSlotLockAssignee(
  state: Pick<DemoState, "accounts" | "roles">,
  teacher: Pick<Teacher, "id" | "name" | "team">,
  assignedToAccountId: string,
): { ok: true; account: Account } | { ok: false; error: string } {
  const account = state.accounts.find((item) => item.id === assignedToAccountId);
  if (!account || !account.enabled) {
    return { ok: false, error: "所选分配人员账号不存在或已停用" };
  }
  if (isTeacherAccount(account)) {
    return { ok: false, error: "不能将锁定时段分配给老师账号" };
  }
  if (!accountHasScheduleCreate(state, account)) {
    return { ok: false, error: `${account.name} 没有排课权限，无法承接解锁课节` };
  }
  const role = state.roles.find((r) => r.id === account.roleId);
  if (isExternalScope(account, role)) {
    return { ok: false, error: "渠道方或 SOA 外部账号不可承接老师锁定时段" };
  }
  const effectiveScope = account.scope || role?.scope || "";
  const isUnrestricted = account.roleId === "admin" || effectiveScope === "全部";
  if (
    !isUnrestricted &&
    teacher.team &&
    account.team &&
    account.team !== teacher.team
  ) {
    return {
      ok: false,
      error: `${account.name} 属于 ${account.team}，与 ${teacher.name} 所属队伍（${teacher.team}）不一致，无法承接该老师排课`,
    };
  }
  return { ok: true, account };
}

export function listAssignableAccountsForTeacher(
  state: Pick<DemoState, "accounts" | "roles">,
  teacher: Pick<Teacher, "id" | "name" | "team">,
): Account[] {
  return state.accounts
    .filter((account) => {
      if (!account.enabled || isTeacherAccount(account)) return false;
      return validateSlotLockAssignee(state, teacher, account.id).ok;
    })
    .sort((a, b) => {
      const aSameTeam = Number(Boolean(teacher.team && a.team === teacher.team));
      const bSameTeam = Number(Boolean(teacher.team && b.team === teacher.team));
      if (aSameTeam !== bSameTeam) return bSameTeam - aSameTeam;
      const aAdmin = Number(a.roleId === "admin");
      const bAdmin = Number(b.roleId === "admin");
      if (aAdmin !== bAdmin) return aAdmin - bAdmin;
      return a.name.localeCompare(b.name, "zh-CN");
    });
}

export type ResolvedTeacherSlotLock =
  | { status: "open"; releasedByLock?: TeacherSlotLock }
  | { status: "locked"; lock: TeacherSlotLock; source: "single" | "series" }
  | {
      status: "assigned";
      lock: TeacherSlotLock;
      source: "single" | "series";
      assignedToAccountId: string;
      assignedToName: string;
    };

function findCoveringSeries(
  locks: TeacherSlotLock[],
  teacherId: string,
  day: number,
  time: string,
  date: string,
): TeacherSlotLock | undefined {
  return locks.find(
    (lock) =>
      lock.teacherId === teacherId &&
      lock.kind === "series" &&
      lock.day === day &&
      lock.time === time &&
      lock.status !== "released" &&
      (!lock.effectiveFrom || date >= lock.effectiveFrom) &&
      (!lock.effectiveUntil || date < lock.effectiveUntil),
  );
}

export function resolveTeacherSlotLock(
  locks: TeacherSlotLock[] | undefined,
  teacherId: string,
  date: string,
  time: string,
): ResolvedTeacherSlotLock {
  if (!locks?.length || !isScheduleDate(date) || !isHalfHourClock(time)) {
    return { status: "open" };
  }
  const single = locks.find(
    (lock) =>
      lock.teacherId === teacherId &&
      lock.kind === "single" &&
      lock.date === date &&
      lock.time === time,
  );
  if (single) {
    if (single.status === "released") {
      return { status: "open", releasedByLock: single };
    }
    if (single.status === "assigned" && single.assignedToAccountId) {
      return {
        status: "assigned",
        lock: single,
        source: "single",
        assignedToAccountId: single.assignedToAccountId,
        assignedToName: single.assignedToName || "",
      };
    }
    return { status: "locked", lock: single, source: "single" };
  }
  const day = weekdayOfDate(date);
  const series = findCoveringSeries(locks, teacherId, day, time, date);
  if (series) {
    if (series.status === "assigned" && series.assignedToAccountId) {
      return {
        status: "assigned",
        lock: series,
        source: "series",
        assignedToAccountId: series.assignedToAccountId,
        assignedToName: series.assignedToName || "",
      };
    }
    return { status: "locked", lock: series, source: "series" };
  }
  return { status: "open" };
}

export type TeacherSlotLockEvaluation = {
  blocked: boolean;
  blockReason: string;
  blockedStatus?: "locked" | "assigned_other";
  blockedTime?: string;
  assignedToAccountId?: string;
  assignedToName?: string;
  isAssignedToSelf: boolean;
  matchedAssignedLocks: TeacherSlotLock[];
};

export function evaluateTeacherSlotLock(
  data: Pick<DemoState, "teacherSlotLocks">,
  params: {
    teacherId: string;
    date: string;
    time: string;
    duration: number;
    actorAccountId?: string;
  },
): TeacherSlotLockEvaluation {
  const locks = data.teacherSlotLocks;
  if (!locks?.length) {
    return {
      blocked: false,
      blockReason: "",
      isAssignedToSelf: false,
      matchedAssignedLocks: [],
    };
  }
  const blocks = halfHourSlotsForLesson(params.time, params.duration);
  const matchedAssignedMap = new Map<string, TeacherSlotLock>();
  let firstOtherAssigned:
    | { time: string; accountId: string; name: string }
    | undefined;

  for (const blockTime of blocks) {
    const resolved = resolveTeacherSlotLock(
      locks,
      params.teacherId,
      params.date,
      blockTime,
    );
    if (resolved.status === "locked") {
      const reason =
        blockTime === params.time
          ? "该时段已被锁课（优质师资保护），请先由管理员解锁并分配后再排课"
          : `所选课程覆盖的 ${blockTime} 时段已被锁课（优质师资保护），请先由管理员解锁并分配后再排课`;
      return {
        blocked: true,
        blockReason: reason,
        blockedStatus: "locked",
        blockedTime: blockTime,
        isAssignedToSelf: false,
        matchedAssignedLocks: [],
      };
    }
    if (resolved.status === "assigned") {
      if (
        !params.actorAccountId ||
        resolved.assignedToAccountId !== params.actorAccountId
      ) {
        if (!firstOtherAssigned) {
          firstOtherAssigned = {
            time: blockTime,
            accountId: resolved.assignedToAccountId,
            name: resolved.assignedToName || "指定人员",
          };
        }
      } else {
        matchedAssignedMap.set(resolved.lock.id, resolved.lock);
      }
    }
  }

  if (firstOtherAssigned) {
    const reason =
      firstOtherAssigned.time === params.time
        ? `该锁定时段已定向分配给 ${firstOtherAssigned.name}，仅指定人员本人可排课`
        : `所选课程覆盖的 ${firstOtherAssigned.time} 时段已定向分配给 ${firstOtherAssigned.name}，仅指定人员本人可排课`;
    return {
      blocked: true,
      blockReason: reason,
      blockedStatus: "assigned_other",
      blockedTime: firstOtherAssigned.time,
      assignedToAccountId: firstOtherAssigned.accountId,
      assignedToName: firstOtherAssigned.name,
      isAssignedToSelf: false,
      matchedAssignedLocks: [],
    };
  }

  const matchedAssignedLocks = [...matchedAssignedMap.values()];
  return {
    blocked: false,
    blockReason: "",
    isAssignedToSelf: matchedAssignedLocks.length > 0,
    matchedAssignedLocks,
  };
}

export function evaluateTeacherSlotLocksForSlots(
  data: Pick<DemoState, "teacherSlotLocks">,
  slots: { teacherId: string; date: string; time: string }[],
  options: { duration: number; actorAccountId?: string },
) {
  const items = slots.map((slot) => ({
    ...slot,
    evaluation: evaluateTeacherSlotLock(data, {
      teacherId: slot.teacherId,
      date: slot.date,
      time: slot.time,
      duration: options.duration,
      actorAccountId: options.actorAccountId,
    }),
  }));
  const blockedItems = items.filter((item) => item.evaluation.blocked);
  return { items, blockedItems };
}

export function buildSlotLockMetaFromEvaluation(
  evaluation: TeacherSlotLockEvaluation,
  fallbackAccountName?: string,
) {
  if (!evaluation.isAssignedToSelf || !evaluation.matchedAssignedLocks.length) {
    return undefined;
  }
  const primary = evaluation.matchedAssignedLocks[0]!;
  return {
    lockIds: evaluation.matchedAssignedLocks.map((item) => item.id),
    assignedToAccountId: primary.assignedToAccountId || "",
    assignedToName: primary.assignedToName || fallbackAccountName || "",
    ...(primary.assignedBy ? { assignedBy: primary.assignedBy } : {}),
    ...(primary.assignedAt ? { assignedAt: primary.assignedAt } : {}),
    ...(primary.assignNote ? { assignNote: primary.assignNote } : {}),
  };
}

function seriesIntersectsFrom(lock: TeacherSlotLock, startDate: string): boolean {
  if (lock.kind !== "series") return false;
  return !lock.effectiveUntil || lock.effectiveUntil > startDate;
}

export function normalizeTeacherSlotLocks(
  locks: TeacherSlotLock[],
): TeacherSlotLock[] {
  const seriesByTrack = new Map<string, TeacherSlotLock[]>();
  const singleMap = new Map<string, TeacherSlotLock>();

  for (const raw of locks) {
    if (raw.kind === "series") {
      if (raw.status === "released") continue;
      if (raw.day === undefined || !raw.effectiveFrom) continue;
      if (raw.effectiveUntil && raw.effectiveFrom >= raw.effectiveUntil) continue;
      const key = `${raw.teacherId}|${raw.day}|${raw.time}`;
      const list = seriesByTrack.get(key) ?? [];
      list.push({ ...raw, date: undefined });
      seriesByTrack.set(key, list);
    } else {
      if (!raw.date) continue;
      const day = raw.day ?? weekdayOfDate(raw.date);
      const key = `${raw.teacherId}|${raw.date}|${raw.time}`;
      singleMap.set(key, {
        ...raw,
        day,
        effectiveFrom: undefined,
        effectiveUntil: undefined,
      });
    }
  }

  const normalizedSeries: TeacherSlotLock[] = [];
  for (const list of seriesByTrack.values()) {
    list.sort((a, b) => (a.effectiveFrom || "").localeCompare(b.effectiveFrom || ""));
    const merged: TeacherSlotLock[] = [];
    for (const item of list) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.effectiveUntil &&
        prev.effectiveUntil === item.effectiveFrom &&
        prev.status === item.status &&
        (prev.assignedToAccountId ?? "") === (item.assignedToAccountId ?? "") &&
        prev.lockNote === item.lockNote &&
        prev.assignNote === item.assignNote
      ) {
        prev.effectiveUntil = item.effectiveUntil;
        if (item.updatedAt > prev.updatedAt) prev.updatedAt = item.updatedAt;
      } else {
        merged.push(item);
      }
    }
    normalizedSeries.push(...merged);
  }

  const normalizedSingles: TeacherSlotLock[] = [];
  for (const single of singleMap.values()) {
    const covering = findCoveringSeries(
      normalizedSeries,
      single.teacherId,
      single.day!,
      single.time,
      single.date!,
    );
    if (single.status === "released") {
      if (!covering) continue;
      normalizedSingles.push(single);
      continue;
    }
    if (single.status === "locked") {
      if (covering?.status === "locked") continue;
      normalizedSingles.push(single);
      continue;
    }
    if (single.status === "assigned") {
      if (
        covering?.status === "assigned" &&
        covering.assignedToAccountId === single.assignedToAccountId
      ) {
        continue;
      }
      normalizedSingles.push(single);
    }
  }

  const combined = [...normalizedSeries, ...normalizedSingles];
  combined.sort((a, b) => {
    const ta = a.teacherId.localeCompare(b.teacherId);
    if (ta !== 0) return ta;
    const da = (a.date || a.effectiveFrom || "").localeCompare(
      b.date || b.effectiveFrom || "",
    );
    if (da !== 0) return da;
    const ti = a.time.localeCompare(b.time);
    if (ti !== 0) return ti;
    return a.id.localeCompare(b.id);
  });
  return combined;
}

export function dedupeSlotCoords(
  slots: { date: string; time: string }[],
): { date: string; time: string }[] {
  const seen = new Set<string>();
  const out: { date: string; time: string }[] = [];
  for (const slot of slots) {
    const key = `${slot.date}|${slot.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: slot.date, time: slot.time });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  return out;
}

export function applyLockSlots(
  existingLocks: TeacherSlotLock[],
  params: {
    teacherId: string;
    slots: { date: string; time: string }[];
    applyFollowing: boolean;
    note: string;
    operator: string;
    operatorAccountId?: string;
    at: string;
    createId: () => string;
    bookedSlots?: { date: string; time: string }[];
  },
): {
  locks: TeacherSlotLock[];
  affectedCount: number;
  skippedAssigned: { date: string; time: string; name: string }[];
  skippedBooked: { date: string; time: string }[];
} {
  const uniqueSlots = dedupeSlotCoords(params.slots);
  const anchorStates = uniqueSlots.map((slot) => ({
    ...slot,
    day: weekdayOfDate(slot.date),
    resolved: resolveTeacherSlotLock(
      existingLocks,
      params.teacherId,
      slot.date,
      slot.time,
    ),
  }));

  for (const item of anchorStates) {
    if (item.resolved.status === "assigned") {
      throw new Error(
        `${item.date} ${item.time} 已分配给 ${item.resolved.assignedToName || "指定人员"}，如需收回请使用「取消分配并重新锁课」`,
      );
    }
  }
  if (
    !params.applyFollowing &&
    anchorStates.every((item) => item.resolved.status === "locked")
  ) {
    throw new Error("所选课节均已处于锁课状态");
  }

  let next = existingLocks.map((lock) => ({ ...lock }));
  const skippedAssigned: { date: string; time: string; name: string }[] = [];
  const skippedBooked: { date: string; time: string }[] = [];

  if (!params.applyFollowing) {
    for (const item of anchorStates) {
      if (item.resolved.status === "locked") continue;
      next = next.filter(
        (lock) =>
          !(
            lock.teacherId === params.teacherId &&
            lock.kind === "single" &&
            lock.date === item.date &&
            lock.time === item.time
          ),
      );
      next.push({
        id: params.createId(),
        teacherId: params.teacherId,
        kind: "single",
        date: item.date,
        day: item.day,
        time: item.time,
        status: "locked",
        lockedAt: params.at,
        lockedBy: params.operator,
        lockedByAccountId: params.operatorAccountId,
        lockNote: params.note,
        assignNote: "",
        updatedAt: params.at,
      });
    }
  } else {
    // Earliest date per (day, time)
    const trackStart = new Map<string, { day: number; time: string; startDate: string }>();
    for (const item of anchorStates) {
      const key = `${item.day}|${item.time}`;
      if (!trackStart.has(key)) {
        trackStart.set(key, {
          day: item.day,
          time: item.time,
          startDate: item.date,
        });
      }
    }

    for (const { day, time, startDate } of trackStart.values()) {
      const preservedAssignedSeries: TeacherSlotLock[] = [];
      const releasedSingleDates: string[] = [];
      const lockedSingles: TeacherSlotLock[] = [];
      const kept: TeacherSlotLock[] = [];

      for (const lock of next) {
        if (lock.teacherId !== params.teacherId || lock.time !== time) {
          kept.push(lock);
          continue;
        }
        const lockDay =
          lock.kind === "series"
            ? lock.day
            : lock.date
              ? weekdayOfDate(lock.date)
              : undefined;
        if (lockDay !== day) {
          kept.push(lock);
          continue;
        }
        if (lock.kind === "single") {
          if (lock.date && lock.date >= startDate) {
            if (lock.status === "assigned") {
              kept.push(lock);
              skippedAssigned.push({
                date: lock.date,
                time: lock.time,
                name: lock.assignedToName || "指定人员",
              });
            } else if (lock.status === "released") {
              releasedSingleDates.push(lock.date);
            } else if (lock.status === "locked") {
              lockedSingles.push(lock);
            }
            // Drop released & locked singles >= startDate (covered by new locked series or preserved under assigned series below)
          } else {
            kept.push(lock);
          }
          continue;
        }
        // series
        if (!seriesIntersectsFrom(lock, startDate)) {
          kept.push(lock);
          continue;
        }
        if (lock.status === "assigned") {
          kept.push(lock);
          preservedAssignedSeries.push(lock);
          skippedAssigned.push({
            date:
              lock.effectiveFrom && lock.effectiveFrom > startDate
                ? lock.effectiveFrom
                : startDate,
            time: lock.time,
            name: lock.assignedToName || "指定人员",
          });
          continue;
        }
        // locked series intersecting [startDate, ∞): keep prefix before startDate if any
        if (lock.effectiveFrom && lock.effectiveFrom < startDate) {
          kept.push({ ...lock, effectiveUntil: startDate });
        }
      }

      preservedAssignedSeries.sort((a, b) =>
        (a.effectiveFrom || "").localeCompare(b.effectiveFrom || ""),
      );

      let cursor: string | undefined = startDate;
      for (const assignedSeries of preservedAssignedSeries) {
        const aStart = assignedSeries.effectiveFrom || startDate;
        if (cursor && aStart > cursor) {
          kept.push({
            id: params.createId(),
            teacherId: params.teacherId,
            kind: "series",
            day,
            effectiveFrom: cursor,
            effectiveUntil: aStart,
            time,
            status: "locked",
            lockedAt: params.at,
            lockedBy: params.operator,
            lockedByAccountId: params.operatorAccountId,
            lockNote: params.note,
            assignNote: "",
            updatedAt: params.at,
          });
        }
        if (!assignedSeries.effectiveUntil) {
          cursor = undefined;
          break;
        }
        if (!cursor || assignedSeries.effectiveUntil > cursor) {
          cursor = assignedSeries.effectiveUntil;
        }
      }
      if (cursor) {
        kept.push({
          id: params.createId(),
          teacherId: params.teacherId,
          kind: "series",
          day,
          effectiveFrom: cursor,
          time,
          status: "locked",
          lockedAt: params.at,
          lockedBy: params.operator,
          lockedByAccountId: params.operatorAccountId,
          lockNote: params.note,
          assignNote: "",
          updatedAt: params.at,
        });
      }

      // Skip already-booked future occurrences on this track so booked lessons are never locked
      const matchingBooked = dedupeSlotCoords(
        (params.bookedSlots ?? []).filter(
          (b) =>
            b.time === time &&
            b.date >= startDate &&
            weekdayOfDate(b.date) === day,
        ),
      );
      const bookedDateSet = new Set(matchingBooked.map((b) => b.date));

      // If startDate or any previously released (open) date >= startDate sits under a preserved assigned series,
      // add a single locked override (or preserve released if booked) so open dates never revert back to assigned.
      // Likewise preserve any existing single locked override inside a preserved assigned series so locking earlier
      // dates never accidentally unlocks a previously relocked future occurrence back to assigned.
      if (preservedAssignedSeries.length) {
        const openDatesToHandle = new Set<string>([
          startDate,
          ...releasedSingleDates,
        ]);
        for (const singleLock of lockedSingles) {
          if (!singleLock.date || openDatesToHandle.has(singleLock.date)) continue;
          const coveredByAssigned = preservedAssignedSeries.some(
            (assignedSeries) =>
              (!assignedSeries.effectiveFrom ||
                singleLock.date! >= assignedSeries.effectiveFrom) &&
              (!assignedSeries.effectiveUntil ||
                singleLock.date! < assignedSeries.effectiveUntil),
          );
          if (!coveredByAssigned || bookedDateSet.has(singleLock.date)) continue;
          kept.push(singleLock);
        }
        for (const targetDate of openDatesToHandle) {
          const coveredByAssigned = preservedAssignedSeries.some(
            (assignedSeries) =>
              (!assignedSeries.effectiveFrom ||
                targetDate >= assignedSeries.effectiveFrom) &&
              (!assignedSeries.effectiveUntil ||
                targetDate < assignedSeries.effectiveUntil),
          );
          if (!coveredByAssigned) continue;
          if (bookedDateSet.has(targetDate)) {
            skippedBooked.push({ date: targetDate, time });
            kept.push({
              id: params.createId(),
              teacherId: params.teacherId,
              kind: "single",
              date: targetDate,
              day,
              time,
              status: "released",
              lockedAt: params.at,
              lockedBy: params.operator,
              lockedByAccountId: params.operatorAccountId,
              lockNote: "",
              assignNote: "",
              updatedAt: params.at,
            });
          } else {
            kept.push({
              id: params.createId(),
              teacherId: params.teacherId,
              kind: "single",
              date: targetDate,
              day,
              time,
              status: "locked",
              lockedAt: params.at,
              lockedBy: params.operator,
              lockedByAccountId: params.operatorAccountId,
              lockNote: params.note,
              assignNote: "",
              updatedAt: params.at,
            });
          }
        }
      }

      for (const booked of matchingBooked) {
        const coveredByAssigned = preservedAssignedSeries.some(
          (s) =>
            (!s.effectiveFrom || booked.date >= s.effectiveFrom) &&
            (!s.effectiveUntil || booked.date < s.effectiveUntil),
        );
        const alreadySingleAssigned = kept.some(
          (l) =>
            l.teacherId === params.teacherId &&
            l.kind === "single" &&
            l.date === booked.date &&
            l.time === booked.time &&
            l.status === "assigned",
        );
        if (coveredByAssigned || alreadySingleAssigned) continue;
        skippedBooked.push({ date: booked.date, time: booked.time });
        kept.push({
          id: params.createId(),
          teacherId: params.teacherId,
          kind: "single",
          date: booked.date,
          day,
          time: booked.time,
          status: "released",
          lockedAt: params.at,
          lockedBy: params.operator,
          lockedByAccountId: params.operatorAccountId,
          lockNote: "",
          assignNote: "",
          updatedAt: params.at,
        });
      }

      next = kept;
    }
  }

  return {
    locks: normalizeTeacherSlotLocks(next),
    affectedCount: anchorStates.length,
    skippedAssigned,
    skippedBooked: dedupeSlotCoords(skippedBooked),
  };
}

export function applyUnlockAssignSlots(
  existingLocks: TeacherSlotLock[],
  params: {
    teacherId: string;
    slots: { date: string; time: string }[];
    applyFollowing: boolean;
    mode: "unlock" | "reassign";
    assignedToAccountId: string;
    assignedToName: string;
    note: string;
    operator: string;
    operatorAccountId?: string;
    at: string;
    createId: () => string;
  },
): {
  locks: TeacherSlotLock[];
  affectedCount: number;
  sourceAccountId?: string;
  sourceAccountName?: string;
  skippedOtherAssigned: { date: string; time: string; name: string }[];
} {
  const uniqueSlots = dedupeSlotCoords(params.slots);
  const anchorStates = uniqueSlots.map((slot) => ({
    ...slot,
    day: weekdayOfDate(slot.date),
    resolved: resolveTeacherSlotLock(
      existingLocks,
      params.teacherId,
      slot.date,
      slot.time,
    ),
  }));

  for (const item of anchorStates) {
    if (params.mode === "unlock") {
      if (item.resolved.status === "open") {
        throw new Error(`${item.date} ${item.time} 当前未处于锁课状态，无需解锁`);
      }
      if (item.resolved.status === "assigned") {
        throw new Error(
          `${item.date} ${item.time} 已分配给 ${item.resolved.assignedToName || "指定人员"}，如需更换请使用「改派 CS」`,
        );
      }
    } else {
      if (item.resolved.status !== "assigned") {
        throw new Error(`${item.date} ${item.time} 当前未处于已分配状态，无法改派`);
      }
    }
  }

  if (
    params.mode === "reassign" &&
    anchorStates.every(
      (item) =>
        item.resolved.status === "assigned" &&
        item.resolved.assignedToAccountId === params.assignedToAccountId,
    )
  ) {
    throw new Error("所选课节已分配给该人员，无需重复改派");
  }

  const firstSource = anchorStates.find((item) => item.resolved.status === "assigned");
  const sourceAccountId =
    firstSource?.resolved.status === "assigned"
      ? firstSource.resolved.assignedToAccountId
      : undefined;
  const sourceAccountName =
    firstSource?.resolved.status === "assigned"
      ? firstSource.resolved.assignedToName
      : undefined;

  let next = existingLocks.map((lock) => ({ ...lock }));
  const skippedOtherAssigned: { date: string; time: string; name: string }[] = [];

  if (!params.applyFollowing) {
    for (const item of anchorStates) {
      const prevLock =
        item.resolved.status === "open" ? undefined : item.resolved.lock;
      next = next.filter(
        (lock) =>
          !(
            lock.teacherId === params.teacherId &&
            lock.kind === "single" &&
            lock.date === item.date &&
            lock.time === item.time
          ),
      );
      next.push({
        id: params.createId(),
        teacherId: params.teacherId,
        kind: "single",
        date: item.date,
        day: item.day,
        time: item.time,
        status: "assigned",
        lockedAt: prevLock?.lockedAt || params.at,
        lockedBy: prevLock?.lockedBy || params.operator,
        lockedByAccountId: prevLock?.lockedByAccountId ?? params.operatorAccountId,
        lockNote: prevLock?.lockNote || "",
        assignedToAccountId: params.assignedToAccountId,
        assignedToName: params.assignedToName,
        assignedAt: params.at,
        assignedBy: params.operator,
        assignedByAccountId: params.operatorAccountId,
        assignNote: params.note || (params.mode === "reassign" ? prevLock?.assignNote || "" : ""),
        updatedAt: params.at,
      });
    }
  } else if (params.mode === "unlock") {
    const trackStart = new Map<string, { day: number; time: string; startDate: string }>();
    for (const item of anchorStates) {
      const key = `${item.day}|${item.time}`;
      if (!trackStart.has(key)) {
        trackStart.set(key, {
          day: item.day,
          time: item.time,
          startDate: item.date,
        });
      }
    }

    for (const { day, time, startDate } of trackStart.values()) {
      const updated: TeacherSlotLock[] = [];
      for (const lock of next) {
        if (lock.teacherId !== params.teacherId || lock.time !== time) {
          updated.push(lock);
          continue;
        }
        const lockDay =
          lock.kind === "series"
            ? lock.day
            : lock.date
              ? weekdayOfDate(lock.date)
              : undefined;
        if (lockDay !== day) {
          updated.push(lock);
          continue;
        }
        if (lock.kind === "single") {
          if (lock.date && lock.date >= startDate) {
            if (lock.status === "locked") {
              updated.push({
                ...lock,
                status: "assigned",
                assignedToAccountId: params.assignedToAccountId,
                assignedToName: params.assignedToName,
                assignedAt: params.at,
                assignedBy: params.operator,
                assignedByAccountId: params.operatorAccountId,
                assignNote: params.note,
                updatedAt: params.at,
              });
              continue;
            }
            if (
              lock.status === "assigned" &&
              lock.assignedToAccountId !== params.assignedToAccountId
            ) {
              skippedOtherAssigned.push({
                date: lock.date,
                time: lock.time,
                name: lock.assignedToName || "指定人员",
              });
            }
          }
          updated.push(lock);
          continue;
        }
        // series
        if (!seriesIntersectsFrom(lock, startDate)) {
          updated.push(lock);
          continue;
        }
        if (lock.status === "locked") {
          if (lock.effectiveFrom && lock.effectiveFrom < startDate) {
            updated.push({ ...lock, effectiveUntil: startDate });
            updated.push({
              ...lock,
              id: params.createId(),
              effectiveFrom: startDate,
              effectiveUntil: lock.effectiveUntil,
              status: "assigned",
              assignedToAccountId: params.assignedToAccountId,
              assignedToName: params.assignedToName,
              assignedAt: params.at,
              assignedBy: params.operator,
              assignedByAccountId: params.operatorAccountId,
              assignNote: params.note,
              updatedAt: params.at,
            });
          } else {
            updated.push({
              ...lock,
              status: "assigned",
              assignedToAccountId: params.assignedToAccountId,
              assignedToName: params.assignedToName,
              assignedAt: params.at,
              assignedBy: params.operator,
              assignedByAccountId: params.operatorAccountId,
              assignNote: params.note,
              updatedAt: params.at,
            });
          }
          continue;
        }
        if (
          lock.status === "assigned" &&
          lock.assignedToAccountId !== params.assignedToAccountId
        ) {
          skippedOtherAssigned.push({
            date:
              lock.effectiveFrom && lock.effectiveFrom > startDate
                ? lock.effectiveFrom
                : startDate,
            time: lock.time,
            name: lock.assignedToName || "指定人员",
          });
        }
        updated.push(lock);
      }
      next = updated;
    }
  } else {
    // reassign + applyFollowing: reassign all future slices belonging to the same source account per (day, time)
    const groups = new Map<
      string,
      { day: number; time: string; sourceId: string; startDate: string }
    >();
    for (const item of anchorStates) {
      if (item.resolved.status !== "assigned") continue;
      const key = `${item.day}|${item.time}|${item.resolved.assignedToAccountId}`;
      if (!groups.has(key)) {
        groups.set(key, {
          day: item.day,
          time: item.time,
          sourceId: item.resolved.assignedToAccountId,
          startDate: item.date,
        });
      }
    }

    for (const { day, time, sourceId, startDate } of groups.values()) {
      if (sourceId === params.assignedToAccountId) continue;
      const updated: TeacherSlotLock[] = [];
      for (const lock of next) {
        if (lock.teacherId !== params.teacherId || lock.time !== time) {
          updated.push(lock);
          continue;
        }
        const lockDay =
          lock.kind === "series"
            ? lock.day
            : lock.date
              ? weekdayOfDate(lock.date)
              : undefined;
        if (lockDay !== day) {
          updated.push(lock);
          continue;
        }
        if (lock.kind === "single") {
          if (
            lock.date &&
            lock.date >= startDate &&
            lock.status === "assigned" &&
            lock.assignedToAccountId === sourceId
          ) {
            updated.push({
              ...lock,
              assignedToAccountId: params.assignedToAccountId,
              assignedToName: params.assignedToName,
              assignedAt: params.at,
              assignedBy: params.operator,
              assignedByAccountId: params.operatorAccountId,
              assignNote: params.note || lock.assignNote,
              updatedAt: params.at,
            });
            continue;
          }
          updated.push(lock);
          continue;
        }
        if (
          lock.status === "assigned" &&
          lock.assignedToAccountId === sourceId &&
          seriesIntersectsFrom(lock, startDate)
        ) {
          if (lock.effectiveFrom && lock.effectiveFrom < startDate) {
            updated.push({ ...lock, effectiveUntil: startDate });
            updated.push({
              ...lock,
              id: params.createId(),
              effectiveFrom: startDate,
              effectiveUntil: lock.effectiveUntil,
              assignedToAccountId: params.assignedToAccountId,
              assignedToName: params.assignedToName,
              assignedAt: params.at,
              assignedBy: params.operator,
              assignedByAccountId: params.operatorAccountId,
              assignNote: params.note || lock.assignNote,
              updatedAt: params.at,
            });
          } else {
            updated.push({
              ...lock,
              assignedToAccountId: params.assignedToAccountId,
              assignedToName: params.assignedToName,
              assignedAt: params.at,
              assignedBy: params.operator,
              assignedByAccountId: params.operatorAccountId,
              assignNote: params.note || lock.assignNote,
              updatedAt: params.at,
            });
          }
          continue;
        }
        updated.push(lock);
      }
      next = updated;
    }
  }

  return {
    locks: normalizeTeacherSlotLocks(next),
    affectedCount: anchorStates.length,
    sourceAccountId,
    sourceAccountName,
    skippedOtherAssigned,
  };
}

export function applyRelockSlots(
  existingLocks: TeacherSlotLock[],
  params: {
    teacherId: string;
    slots: { date: string; time: string }[];
    applyFollowing: boolean;
    note: string;
    operator: string;
    operatorAccountId?: string;
    at: string;
    createId: () => string;
  },
): {
  locks: TeacherSlotLock[];
  affectedCount: number;
  sourceAccountId?: string;
  sourceAccountName?: string;
} {
  const uniqueSlots = dedupeSlotCoords(params.slots);
  const anchorStates = uniqueSlots.map((slot) => ({
    ...slot,
    day: weekdayOfDate(slot.date),
    resolved: resolveTeacherSlotLock(
      existingLocks,
      params.teacherId,
      slot.date,
      slot.time,
    ),
  }));

  for (const item of anchorStates) {
    if (item.resolved.status !== "assigned") {
      throw new Error(`${item.date} ${item.time} 当前未处于已分配状态，无需取消分配`);
    }
  }

  const firstSource = anchorStates[0]?.resolved;
  const sourceAccountId =
    firstSource?.status === "assigned" ? firstSource.assignedToAccountId : undefined;
  const sourceAccountName =
    firstSource?.status === "assigned" ? firstSource.assignedToName : undefined;

  let next = existingLocks.map((lock) => ({ ...lock }));

  if (!params.applyFollowing) {
    for (const item of anchorStates) {
      const prevLock = item.resolved.status === "assigned" ? item.resolved.lock : undefined;
      next = next.filter(
        (lock) =>
          !(
            lock.teacherId === params.teacherId &&
            lock.kind === "single" &&
            lock.date === item.date &&
            lock.time === item.time
          ),
      );
      next.push({
        id: params.createId(),
        teacherId: params.teacherId,
        kind: "single",
        date: item.date,
        day: item.day,
        time: item.time,
        status: "locked",
        lockedAt: prevLock?.lockedAt || params.at,
        lockedBy: prevLock?.lockedBy || params.operator,
        lockedByAccountId: prevLock?.lockedByAccountId ?? params.operatorAccountId,
        lockNote: params.note || prevLock?.lockNote || "",
        assignNote: "",
        updatedAt: params.at,
      });
    }
  } else {
    const groups = new Map<
      string,
      { day: number; time: string; sourceId: string; startDate: string }
    >();
    for (const item of anchorStates) {
      if (item.resolved.status !== "assigned") continue;
      const key = `${item.day}|${item.time}|${item.resolved.assignedToAccountId}`;
      if (!groups.has(key)) {
        groups.set(key, {
          day: item.day,
          time: item.time,
          sourceId: item.resolved.assignedToAccountId,
          startDate: item.date,
        });
      }
    }

    for (const { day, time, sourceId, startDate } of groups.values()) {
      const updated: TeacherSlotLock[] = [];
      for (const lock of next) {
        if (lock.teacherId !== params.teacherId || lock.time !== time) {
          updated.push(lock);
          continue;
        }
        const lockDay =
          lock.kind === "series"
            ? lock.day
            : lock.date
              ? weekdayOfDate(lock.date)
              : undefined;
        if (lockDay !== day) {
          updated.push(lock);
          continue;
        }
        if (lock.kind === "single") {
          if (
            lock.date &&
            lock.date >= startDate &&
            lock.status === "assigned" &&
            lock.assignedToAccountId === sourceId
          ) {
            updated.push({
              ...lock,
              status: "locked",
              lockNote: params.note || lock.lockNote,
              assignedToAccountId: undefined,
              assignedToName: undefined,
              assignedAt: undefined,
              assignedBy: undefined,
              assignedByAccountId: undefined,
              assignNote: "",
              updatedAt: params.at,
            });
            continue;
          }
          updated.push(lock);
          continue;
        }
        if (
          lock.status === "assigned" &&
          lock.assignedToAccountId === sourceId &&
          seriesIntersectsFrom(lock, startDate)
        ) {
          if (lock.effectiveFrom && lock.effectiveFrom < startDate) {
            updated.push({ ...lock, effectiveUntil: startDate });
            updated.push({
              ...lock,
              id: params.createId(),
              effectiveFrom: startDate,
              effectiveUntil: lock.effectiveUntil,
              status: "locked",
              lockNote: params.note || lock.lockNote,
              assignedToAccountId: undefined,
              assignedToName: undefined,
              assignedAt: undefined,
              assignedBy: undefined,
              assignedByAccountId: undefined,
              assignNote: "",
              updatedAt: params.at,
            });
          } else {
            updated.push({
              ...lock,
              status: "locked",
              lockNote: params.note || lock.lockNote,
              assignedToAccountId: undefined,
              assignedToName: undefined,
              assignedAt: undefined,
              assignedBy: undefined,
              assignedByAccountId: undefined,
              assignNote: "",
              updatedAt: params.at,
            });
          }
          continue;
        }
        updated.push(lock);
      }
      next = updated;
    }
  }

  return {
    locks: normalizeTeacherSlotLocks(next),
    affectedCount: anchorStates.length,
    sourceAccountId,
    sourceAccountName,
  };
}

export function applyReleaseSlots(
  existingLocks: TeacherSlotLock[],
  params: {
    teacherId: string;
    slots: { date: string; time: string }[];
    applyFollowing: boolean;
    note: string;
    operator: string;
    operatorAccountId?: string;
    at: string;
    createId: () => string;
  },
): {
  locks: TeacherSlotLock[];
  affectedCount: number;
} {
  const uniqueSlots = dedupeSlotCoords(params.slots);
  const anchorStates = uniqueSlots.map((slot) => ({
    ...slot,
    day: weekdayOfDate(slot.date),
    resolved: resolveTeacherSlotLock(
      existingLocks,
      params.teacherId,
      slot.date,
      slot.time,
    ),
  }));

  for (const item of anchorStates) {
    if (item.resolved.status === "open") {
      throw new Error(`${item.date} ${item.time} 当前未锁课，无需释放`);
    }
  }

  let next = existingLocks.map((lock) => ({ ...lock }));

  if (!params.applyFollowing) {
    for (const item of anchorStates) {
      next = next.filter(
        (lock) =>
          !(
            lock.teacherId === params.teacherId &&
            lock.kind === "single" &&
            lock.date === item.date &&
            lock.time === item.time
          ),
      );
      const covering = findCoveringSeries(
        next,
        params.teacherId,
        item.day,
        item.time,
        item.date,
      );
      if (covering) {
        next.push({
          id: params.createId(),
          teacherId: params.teacherId,
          kind: "single",
          date: item.date,
          day: item.day,
          time: item.time,
          status: "released",
          lockedAt: covering.lockedAt,
          lockedBy: covering.lockedBy,
          lockedByAccountId: covering.lockedByAccountId,
          lockNote: params.note,
          assignNote: "",
          updatedAt: params.at,
        });
      }
    }
  } else {
    const trackStart = new Map<string, { day: number; time: string; startDate: string }>();
    for (const item of anchorStates) {
      const key = `${item.day}|${item.time}`;
      if (!trackStart.has(key)) {
        trackStart.set(key, {
          day: item.day,
          time: item.time,
          startDate: item.date,
        });
      }
    }

    for (const { day, time, startDate } of trackStart.values()) {
      const kept: TeacherSlotLock[] = [];
      for (const lock of next) {
        if (lock.teacherId !== params.teacherId || lock.time !== time) {
          kept.push(lock);
          continue;
        }
        const lockDay =
          lock.kind === "series"
            ? lock.day
            : lock.date
              ? weekdayOfDate(lock.date)
              : undefined;
        if (lockDay !== day) {
          kept.push(lock);
          continue;
        }
        if (lock.kind === "single") {
          if (lock.date && lock.date >= startDate) {
            continue;
          }
          kept.push(lock);
          continue;
        }
        if (!seriesIntersectsFrom(lock, startDate)) {
          kept.push(lock);
          continue;
        }
        if (lock.effectiveFrom && lock.effectiveFrom < startDate) {
          kept.push({ ...lock, effectiveUntil: startDate });
        }
      }
      next = kept;
    }
  }

  return {
    locks: normalizeTeacherSlotLocks(next),
    affectedCount: anchorStates.length,
  };
}

function firstMatchingWeekdayOnOrAfter(startDate: string, targetDay: number): string {
  const currentDay = weekdayOfDate(startDate);
  const diff = (targetDay - currentDay + 7) % 7;
  return addDays(startDate, diff);
}

/**
 * Cleans up or truncates active/future slot locks when a teacher's availability shrinks.
 */
export function pruneSlotLocksAfterAvailabilityChange(
  existingLocks: TeacherSlotLock[],
  teacher: Teacher,
  effectiveDate: string,
): {
  locks: TeacherSlotLock[];
  prunedSlots: { date: string; time: string }[];
} {
  if (!existingLocks.length) return { locks: existingLocks, prunedSlots: [] };
  const prunedSlots: { date: string; time: string }[] = [];
  const next: TeacherSlotLock[] = [];

  for (const lock of existingLocks) {
    if (lock.teacherId !== teacher.id) {
      next.push(lock);
      continue;
    }
    if (lock.kind === "single") {
      if (
        lock.date &&
        lock.date >= effectiveDate &&
        !isRegularTime(teacher, lock.date, lock.time, 30)
      ) {
        if (lock.status !== "released") {
          prunedSlots.push({ date: lock.date, time: lock.time });
        }
        continue;
      }
      next.push(lock);
      continue;
    }
    // series
    if (
      lock.day === undefined ||
      !lock.effectiveFrom ||
      (lock.effectiveUntil && lock.effectiveUntil <= effectiveDate)
    ) {
      next.push(lock);
      continue;
    }
    const pendingEffectiveDate =
      teacher.pendingSchedule?.effectiveDate &&
      teacher.pendingSchedule.effectiveDate > effectiveDate
        ? teacher.pendingSchedule.effectiveDate
        : undefined;
    const probeBase =
      lock.effectiveFrom > effectiveDate ? lock.effectiveFrom : effectiveDate;
    const probeDate = firstMatchingWeekdayOnOrAfter(probeBase, lock.day);
    if (lock.effectiveUntil && probeDate >= lock.effectiveUntil) {
      next.push(lock);
      continue;
    }
    if (!isRegularTime(teacher, probeDate, lock.time, 30)) {
      prunedSlots.push({ date: probeDate, time: lock.time });
      const keepPrefix = lock.effectiveFrom < effectiveDate;
      if (keepPrefix) {
        next.push({ ...lock, effectiveUntil: effectiveDate });
      }
      // If the teacher has a future pendingSchedule that reopens this weekday/slot,
      // preserve the portion of the series starting from pendingSchedule.effectiveDate.
      if (
        pendingEffectiveDate &&
        (!lock.effectiveUntil || lock.effectiveUntil > pendingEffectiveDate)
      ) {
        const pendingBase =
          lock.effectiveFrom > pendingEffectiveDate
            ? lock.effectiveFrom
            : pendingEffectiveDate;
        const pendingProbeDate = firstMatchingWeekdayOnOrAfter(
          pendingBase,
          lock.day,
        );
        if (
          (!lock.effectiveUntil || pendingProbeDate < lock.effectiveUntil) &&
          isRegularTime(teacher, pendingProbeDate, lock.time, 30)
        ) {
          next.push({
            ...lock,
            id: keepPrefix
              ? `${lock.id}::pending:${pendingEffectiveDate}`
              : lock.id,
            effectiveFrom: pendingBase,
          });
        }
      }
      continue;
    }
    next.push(lock);
  }

  return {
    locks: normalizeTeacherSlotLocks(next),
    prunedSlots: dedupeSlotCoords(prunedSlots),
  };
}

/**
 * Resolves the next active occurrence date for a lock rule on or after `today`
 * (and strictly after `nowMs` when provided). Returns `null` if the lock has no remaining occurrences.
 */
export function nextActiveSlotLockOccurrence(
  lock: TeacherSlotLock,
  today: string,
  nowMs?: number,
): string | null {
  if (lock.status === "released") return null;
  if (lock.kind === "single") {
    if (!lock.date || lock.date < today) return null;
    if (nowMs !== undefined) {
      const startMs = Date.parse(`${lock.date}T${lock.time}:00+08:00`);
      if (Number.isFinite(startMs) && startMs <= nowMs) return null;
    }
    return lock.date;
  }
  if (lock.day === undefined) return null;
  if (lock.effectiveUntil && lock.effectiveUntil <= today) return null;
  const base =
    lock.effectiveFrom && lock.effectiveFrom > today ? lock.effectiveFrom : today;
  let candidate = firstMatchingWeekdayOnOrAfter(base, lock.day);
  if (nowMs !== undefined) {
    const startMs = Date.parse(`${candidate}T${lock.time}:00+08:00`);
    if (Number.isFinite(startMs) && startMs <= nowMs) {
      candidate = addDays(candidate, 7);
    }
  }
  if (lock.effectiveUntil && candidate >= lock.effectiveUntil) {
    return null;
  }
  return candidate;
}

/**
 * Counts currently active/future lock rules for a teacher (for teacher list badges/filters).
 */
export function summarizeTeacherSlotLocks(
  locks: TeacherSlotLock[] | undefined,
  teacherId: string,
  today: string,
  nowMs?: number,
): { lockedCount: number; assignedCount: number; hasAny: boolean } {
  if (!locks?.length) {
    return { lockedCount: 0, assignedCount: 0, hasAny: false };
  }
  let lockedCount = 0;
  let assignedCount = 0;
  for (const lock of locks) {
    if (lock.teacherId !== teacherId || lock.status === "released") continue;
    if (!nextActiveSlotLockOccurrence(lock, today, nowMs)) continue;
    if (lock.status === "locked") lockedCount += 1;
    else if (lock.status === "assigned") assignedCount += 1;
  }
  return {
    lockedCount,
    assignedCount,
    hasAny: lockedCount > 0 || assignedCount > 0,
  };
}
