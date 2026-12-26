import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { UnauthorizedException } from "@nestjs/common";
import {
  canBusiness,
  scopeState,
  type BusinessIdentity,
} from "../../../packages/shared/src/access";
import { buildAdminTodos } from "../../../packages/shared/src/adminWork";
import { beijingDateString } from "../../../packages/shared/src/checkIn";
import { operationsNow } from "../../../packages/shared/src/clock";
import { resolveAccountVisibility } from "../../../packages/shared/src/organization";
import { isExternalScope, type DemoState } from "../../../packages/shared/src/model";
import { TEACHER_SLOT_LOCK_PERMISSION } from "../../../packages/shared/src/teacherSlotLocks";
import {
  mergeCollectionDeltas,
  type CollectionDelta,
  type StateCollectionKey,
  type StateDelta,
} from "../../../packages/shared/src/stateDelta";
import {
  getRevisionDeltasSince,
  type CollectionKey,
  type SnapshotView,
  type StateChangelogEntry,
} from "./store";

type FullCacheEntry = {
  rawJson: string;
  gz: Buffer;
  scopeHash: string;
  payrollRevision: number;
  revision: number;
  expiresAt: number;
};

const MAX_FULL_STATE_CACHE = 40;
const FULL_STATE_CACHE_TTL_MS = 30_000;
const fullStateCache = new Map<string, FullCacheEntry>();

function nextBeijingMidnightMs(nowMs: number): number {
  const today = beijingDateString(nowMs);
  const midnightMs = Date.parse(`${today}T00:00:00+08:00`);
  return Number.isFinite(midnightMs)
    ? midnightMs + 86_400_000
    : nowMs + FULL_STATE_CACHE_TTL_MS;
}

export function clearFullStateCache() {
  fullStateCache.clear();
}

function getCachedFullState(
  cacheKey: string,
  nowMs = operationsNow(),
): FullCacheEntry | undefined {
  const existing = fullStateCache.get(cacheKey);
  if (!existing) return undefined;
  if (nowMs >= existing.expiresAt) {
    fullStateCache.delete(cacheKey);
    return undefined;
  }
  fullStateCache.delete(cacheKey);
  fullStateCache.set(cacheKey, existing);
  return existing;
}

function setCachedFullState(cacheKey: string, entry: FullCacheEntry) {
  if (fullStateCache.size >= MAX_FULL_STATE_CACHE) {
    const oldest = fullStateCache.keys().next().value;
    if (oldest !== undefined) fullStateCache.delete(oldest);
  }
  fullStateCache.set(cacheKey, entry);
}

/**
 * Computes a short deterministic hash capturing everything that determines
 * how `scopeState` projects state for `identity` at `language`.
 */
export function computeScopeHash(
  state: DemoState,
  identity: BusinessIdentity,
  language: "zh" | "en",
): string {
  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  const role = state.roles.find((r) => r.id === identity.roleId);
  const material = JSON.stringify({
    accountId: identity.accountId,
    roleId: identity.roleId,
    teacherId: identity.teacherId ?? "",
    language,
    scope: account?.scope ?? "",
    team: account?.team ?? "",
    group: account?.group ?? "",
    channels: [...(account?.channels ?? [])].sort(),
    so: account?.so ?? "",
    enabled: account?.enabled ?? false,
    permissions: role?.permissions ?? [],
    beijingDate: beijingDateString(operationsNow()),
  });
  return createHash("sha256").update(material).digest("hex").slice(0, 16);
}

export function sendJsonOrPreGzipped(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  cacheEntry: FullCacheEntry,
) {
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Vary", "Accept-Encoding");
  if (/\bgzip\b/i.test(acceptEncoding)) {
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Length", String(cacheEntry.gz.length));
    res.end(cacheEntry.gz);
  } else {
    res.setHeader("Content-Length", String(Buffer.byteLength(cacheEntry.rawJson)));
    res.end(cacheEntry.rawJson);
  }
}

export function getOrBuildScopedFullCache(
  snapshot: SnapshotView,
  identity: BusinessIdentity,
  language: "zh" | "en",
  scopeHash: string,
): FullCacheEntry {
  const nowMs = operationsNow();
  const cacheKey = `${snapshot.fingerprint}:${snapshot.revision}:${scopeHash}`;
  const cached = getCachedFullState(cacheKey, nowMs);
  if (cached) return cached;

  const scoped = scopeState(snapshot.state, identity);
  scoped.language = language;
  scoped.events = [];
  const envelope = {
    mode: "full" as const,
    scopeHash,
    payrollRevision: snapshot.payrollRevision,
    data: scoped,
  };
  const rawJson = JSON.stringify(envelope);
  const gz = gzipSync(Buffer.from(rawJson), { level: 6 });
  const entry: FullCacheEntry = {
    rawJson,
    gz,
    scopeHash,
    payrollRevision: snapshot.payrollRevision,
    revision: snapshot.revision,
    expiresAt: Math.min(nowMs + FULL_STATE_CACHE_TTL_MS, nextBeijingMidnightMs(nowMs)),
  };
  setCachedFullState(cacheKey, entry);
  return entry;
}

const RESTRICTED_FALLBACK_COLLECTIONS = new Set<CollectionKey>([
  "students",
  "teachers",
  "orders",
  "lessons",
  "credits",
  "payroll",
  "classInAccounts",
  "slotLocks",
  "payTerms",
  "settlements",
  "trainingCourses",
  "accounts",
  "roles",
]);

function normalizeAdminOrderRow(row: unknown): unknown {
  const order = row as DemoState["orders"] extends (infer U)[] | undefined ? U : never;
  return {
    ...order,
    memberCount: order.studentIds.length,
  };
}

function normalizeAdminTeacherRow(row: unknown): unknown {
  const teacher = row as DemoState["teachers"][number];
  if (!teacher.offboarding) return teacher;
  const notices = teacher.offboarding.studentNotices ?? [];
  return {
    ...teacher,
    offboarding: {
      ...teacher.offboarding,
      totalNoticeCount: notices.length,
      notifiedNoticeCount: notices.filter((n) => n.notified).length,
      studentNotices: notices,
    },
  };
}

function filterDeltaCollectionForAdmin(
  key: StateCollectionKey,
  diff: CollectionDelta,
): CollectionDelta {
  if (key === "orders") {
    return {
      prepended: diff.prepended.map(normalizeAdminOrderRow),
      appended: diff.appended.map(normalizeAdminOrderRow),
      updated: diff.updated.map(normalizeAdminOrderRow),
      removedIds: diff.removedIds,
    };
  }
  if (key === "teachers") {
    return {
      prepended: diff.prepended.map(normalizeAdminTeacherRow),
      appended: diff.appended.map(normalizeAdminTeacherRow),
      updated: diff.updated.map(normalizeAdminTeacherRow),
      removedIds: diff.removedIds,
    };
  }
  return diff;
}

export function tryBuildScopedDelta(
  state: DemoState,
  identity: BusinessIdentity,
  entries: StateChangelogEntry[],
  language: "zh" | "en",
  scopeHash: string,
  payrollRevision: number,
  sinceRevision: number,
): StateDelta | null {
  if (!entries.length) return null;
  if (entries.some((e) => e.scopeAffecting)) return null;

  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId) return null;

  const isAdminFullAccess =
    identity.roleId === "admin" &&
    !identity.teacherId &&
    account.scope === "全部" &&
    canBusiness(state, identity, "student.edit") &&
    canBusiness(state, identity, "payroll.view") &&
    canBusiness(state, identity, "field.pay_amount");

  const mergedSettingsPatch: Record<string, unknown> = {};
  const byKey = new Map<StateCollectionKey, CollectionDelta[]>();

  const isExternal =
    Boolean(identity.teacherId) ||
    isExternalScope(account, state.roles.find((r) => r.id === identity.roleId));

  for (const entry of entries) {
    for (const [k, v] of Object.entries(entry.settingsPatch)) {
      if (isExternal && ["notificationAcks", "adminTodos"].includes(k)) {
        continue;
      }
      if (
        !isAdminFullAccess &&
        [
          "halfMonthPayroll",
          "payRuleChanges",
          "lessonPayBasis",
          "officePayRates",
          "officeRateHistory",
        ].includes(k)
      ) {
        return null;
      }
      mergedSettingsPatch[k] = v;
    }
    for (const [k, diff] of Object.entries(entry.collections)) {
      if (!diff) continue;
      if (k === "events") continue;
      if (diff.reordered) return null;
      const ck = k as CollectionKey;
      if (!isAdminFullAccess && RESTRICTED_FALLBACK_COLLECTIONS.has(ck)) {
        return null;
      }
      let list = byKey.get(ck);
      if (!list) {
        list = [];
        byKey.set(ck, list);
      }
      list.push({
        prepended: diff.prepended,
        appended: diff.appended,
        updated: diff.updated,
        removedIds: diff.removedIds,
      });
    }
  }

  let scopedCollections: Record<string, CollectionDelta> = {};
  if (isAdminFullAccess) {
    for (const [ck, diffs] of byKey.entries()) {
      const merged = mergeCollectionDeltas(ck, diffs);
      if (!merged) continue;
      scopedCollections[ck] = filterDeltaCollectionForAdmin(ck, merged);
    }
  } else {
    const teacherId = identity.teacherId;
    const vis = resolveAccountVisibility(state, account, teacherId);
    const { studentIds, teacherIds } = vis;
    const lessonIds = new Set(
      state.lessons
        .filter(
          (l) =>
            studentIds.has(l.studentId) &&
            (!vis.restrictLessonsByTeacher || teacherIds.has(l.teacherId)),
        )
        .map((l) => l.id),
    );
    const visibleChannelIds = vis.isChannel
      ? new Set(
          state.catalog
            .filter(
              (c) => c.type === "渠道" && vis.allowedChannels.has(c.name),
            )
            .map((c) => c.id),
        )
      : null;
    const visibleChannelProjects = vis.isChannel
      ? new Set(
          state.students
            .filter((s) => studentIds.has(s.id))
            .map((s) => s.project)
            .filter(Boolean),
        )
      : null;
    const canAudit = canBusiness(state, identity, "audit.view");
    const canFeedbackView =
      Boolean(teacherId) || canBusiness(state, identity, "feedback.view");
    const canPayrollView = canBusiness(state, identity, "payroll.view");
    const canPayAmount =
      Boolean(teacherId) || canBusiness(state, identity, "field.pay_amount");
    const canStudentView =
      Boolean(teacherId) || canBusiness(state, identity, "student.view");
    const canLessonView =
      Boolean(teacherId) || canBusiness(state, identity, "lesson.view");
    const canSeePay =
      Boolean(teacherId) || (canPayrollView && canPayAmount);
    const canViewLeaveReason =
      Boolean(teacherId) ||
      canBusiness(state, identity, "teacher.view") ||
      canBusiness(state, identity, "schedule.view") ||
      canBusiness(state, identity, "schedule.teacher.view");
    const canTeacherSlotLocks = !teacherId && !vis.isChannel && !vis.isSoa;
    const canTeacherSlotLockLogs =
      canTeacherSlotLocks &&
      (canBusiness(state, identity, "teacher.view") ||
        canBusiness(state, identity, "schedule.view") ||
        canBusiness(state, identity, "schedule.teacher.view") ||
        canBusiness(state, identity, TEACHER_SLOT_LOCK_PERMISSION));

    const isCollectionHidden = (ck: StateCollectionKey): boolean => {
      switch (ck) {
        case "feedback":
          return !canFeedbackView;
        case "actions":
          return !teacherId && !canFeedbackView && !canPayrollView;
        case "tasks":
        case "referrals":
        case "renewals":
          return Boolean(teacherId) || !canStudentView;
        case "reports":
          return !teacherId && !canStudentView && !canLessonView;
        case "teacherSlotLocks":
          return !canTeacherSlotLocks;
        case "teacherSlotLockLogs":
          return !canTeacherSlotLockLogs;
        default:
          return false;
      }
    };

    const VISIBILITY_MUTABLE_COLLECTIONS = new Set<StateCollectionKey>([
      "feedback",
      "announcements",
      "tasks",
      "referrals",
      "teacherCheckIns",
      "renewals",
      "catalog",
    ]);

    const filterRow = (ck: StateCollectionKey, raw: unknown): unknown | null => {
      const row = raw as Record<string, unknown>;
      switch (ck) {
        case "catalog": {
          const type = String(row.type ?? "");
          const name = String(row.name ?? "");
          if (vis.isSoa) {
            return type !== "SO" || name === vis.targetSo ? raw : null;
          }
          if (vis.isChannel) {
            if (type === "渠道") return vis.allowedChannels.has(name) ? raw : null;
            if (type === "项目") {
              const chIds = Array.isArray(row.channelIds)
                ? (row.channelIds as string[])
                : [];
              return chIds.some((id) => visibleChannelIds!.has(id)) ||
                visibleChannelProjects!.has(name)
                ? raw
                : null;
            }
          }
          return raw;
        }
        case "feedback": {
          if (!canFeedbackView) return null;
          if (
            !studentIds.has(String(row.studentId)) ||
            (teacherId &&
              (Boolean(row.autoArchived) ||
                (row.status !== "已完成" && row.tmResult !== "处理成功"))) ||
            (vis.restrictFeedbackByTeacher &&
              (!row.teacherId || !teacherIds.has(String(row.teacherId))))
          ) {
            return null;
          }
          if (!teacherId) {
            return canSeePay ? raw : { ...row, tmPayRuleVersion: undefined };
          }
          return {
            ...row,
            owner: "",
            processNote: "",
            customerProgress: "",
            customerResult: "",
            jointVerdict: "",
            tmResult: "",
            tmDate: "",
            tmNote: "",
            ...(row.rating === "差评" && row.tmResult === "处理成功"
              ? { payrollRuleComplaint: true }
              : {}),
            screenshots: [],
            followUps: [],
          };
        }
        case "events":
          return (
            teacherId
              ? row.teacherId === teacherId
              : vis.isSoa
                ? Boolean(row.teacherId && teacherIds.has(String(row.teacherId)))
                : row.studentId
                  ? studentIds.has(String(row.studentId))
                  : canAudit
          )
            ? raw
            : null;
        case "reports":
          if (!teacherId && !canStudentView && !canLessonView) return null;
          return lessonIds.has(String(row.lessonId)) ? raw : null;
        case "tasks":
          return !teacherId && canStudentView && studentIds.has(String(row.studentId))
            ? raw
            : null;
        case "referrals":
          return !teacherId &&
            canStudentView &&
            studentIds.has(String(row.studentId)) &&
            studentIds.has(String(row.referrerStudentId))
            ? raw
            : null;
        case "leaves":
          return (teacherId ? row.teacherId === teacherId : teacherIds.has(String(row.teacherId)))
            ? canViewLeaveReason
              ? raw
              : { ...row, reason: "" }
            : null;
        case "actions": {
          if (!teacherId && !canFeedbackView && !canPayrollView) return null;
          const visibleAction = teacherId
            ? row.teacherId === teacherId
            : teacherIds.has(String(row.teacherId));
          if (!visibleAction) return null;
          return !teacherId && !canPayAmount ? { ...row, amount: 0 } : raw;
        }
        case "teacherMessages":
        case "trainingAttempts":
          return (teacherId ? row.teacherId === teacherId : teacherIds.has(String(row.teacherId)))
            ? raw
            : null;
        case "teacherCheckIns": {
          const alerts = Array.isArray(row.alertRecipientIds) ? row.alertRecipientIds : [];
          return (
            teacherId
              ? row.teacherId === teacherId
              : teacherIds.has(String(row.teacherId)) || alerts.includes(identity.accountId)
          )
            ? raw
            : null;
        }
        case "announcements": {
          if (!teacherId) return raw;
          const expiresAt = typeof row.expiresAt === "string" ? row.expiresAt : "";
          const todayBeijing = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
          return row.active && (!expiresAt || expiresAt >= todayBeijing) ? raw : null;
        }
        case "studentFeedbacks":
          return (
            teacherId
              ? row.teacherId === teacherId
              : vis.isSoa
                ? teacherIds.has(String(row.teacherId))
                : studentIds.has(String(row.studentId))
          )
            ? raw
            : null;
        case "renewals": {
          if (teacherId || !canStudentView) {
            return null;
          }
          const rStudentIds = Array.isArray(row.studentIds)
            ? (row.studentIds as string[])
            : [String(row.studentId ?? "")];
          return rStudentIds.some((id) => studentIds.has(id)) ? raw : null;
        }
        case "teacherSlotLocks": {
          if (!canTeacherSlotLocks) {
            return null;
          }
          return teacherIds.has(String(row.teacherId)) ? raw : null;
        }
        case "teacherSlotLockLogs": {
          if (!canTeacherSlotLockLogs) {
            return null;
          }
          return teacherIds.has(String(row.teacherId)) ? raw : null;
        }
        default:
          return raw;
      }
    };

    for (const [ck, diffs] of byKey.entries()) {
      if (isCollectionHidden(ck)) continue;
      const merged = mergeCollectionDeltas(ck, diffs);
      if (!merged) continue;
      if (merged.updated.length > 0 && VISIBILITY_MUTABLE_COLLECTIONS.has(ck)) {
        // Visibility of updated rows (e.g. feedback becoming completed, announcement deactivated,
        // task reassigned, check-in alert recipients changed) can cross the client's visible boundary.
        // Fall back to a fresh scoped full snapshot so newly visible rows are never dropped and
        // newly hidden rows are cleanly removed without leaking invisible IDs.
        return null;
      }
      const prepended = merged.prepended
        .map((r) => filterRow(ck, r))
        .filter((r): r is unknown => r !== null);
      const appended = merged.appended
        .map((r) => filterRow(ck, r))
        .filter((r): r is unknown => r !== null);
      const updated = merged.updated
        .map((r) => filterRow(ck, r))
        .filter((r): r is unknown => r !== null);
      if (prepended.length || appended.length || updated.length || merged.removedIds.length) {
        scopedCollections[ck] = {
          prepended,
          appended,
          updated,
          removedIds: merged.removedIds,
        };
      }
    }
  }

  if (!isExternal) {
    const todoAffectingKeys: StateCollectionKey[] = [
      "tasks",
      "teacherCheckIns",
      "lessons",
      "teachers",
      "students",
      "accounts",
      "leaves",
      "feedback",
      "renewals",
    ];
    if (
      todoAffectingKeys.some((ck) => byKey.has(ck)) ||
      "notificationAcks" in mergedSettingsPatch
    ) {
      mergedSettingsPatch.adminTodos = buildAdminTodos(state, {
        roleId: identity.roleId,
        accountId: identity.accountId,
        can: (permission) => canBusiness(state, identity, permission),
      });
    }
  } else {
    delete mergedSettingsPatch.notificationAcks;
    delete mergedSettingsPatch.adminTodos;
  }

  return {
    mode: "delta",
    baseRevision: sinceRevision,
    revision: state.revision,
    payrollRevision,
    scopeHash,
    language,
    ...(Object.keys(mergedSettingsPatch).length
      ? { settingsPatch: mergedSettingsPatch }
      : {}),
    collections: scopedCollections,
  };
}

export function buildScopedSyncResult(
  snapshot: SnapshotView,
  identity: BusinessIdentity,
  language: "zh" | "en",
  opts: { sinceRevision?: number; scopeHash?: string },
) {
  // Validate active account/role first (same checks as scopeState)
  const account = snapshot.state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId) {
    throw new UnauthorizedException("账号已停用或权限已变化");
  }
  if (
    identity.roleId === "teacher" &&
    (!identity.teacherId ||
      !snapshot.state.teachers.some((item) => item.id === identity.teacherId))
  ) {
    throw new UnauthorizedException("老师登录账号尚未关联档案");
  }

  const scopeHash = computeScopeHash(snapshot.state, identity, language);
  if (
    opts.sinceRevision !== undefined &&
    opts.scopeHash === scopeHash
  ) {
    if (opts.sinceRevision === snapshot.revision) {
      return {
        kind: "not-modified" as const,
        scopeHash,
        payrollRevision: snapshot.payrollRevision,
      };
    }
    const entries = getRevisionDeltasSince(opts.sinceRevision);
    if (entries) {
      const delta = tryBuildScopedDelta(
        snapshot.state,
        identity,
        entries,
        language,
        scopeHash,
        snapshot.payrollRevision,
        opts.sinceRevision,
      );
      if (delta) {
        return { kind: "delta" as const, delta };
      }
    }
  }

  return {
    kind: "full" as const,
    cacheEntry: getOrBuildScopedFullCache(snapshot, identity, language, scopeHash),
  };
}

export function buildSyncPayloadFromSnapshot(
  snapshot: SnapshotView,
  identity: BusinessIdentity,
  language: "zh" | "en",
  opts: { clientRevision?: number; clientScopeHash?: string },
) {
  const scopeHash = computeScopeHash(snapshot.state, identity, language);
  if (
    opts.clientRevision !== undefined &&
    opts.clientScopeHash === scopeHash
  ) {
    const entries = getRevisionDeltasSince(opts.clientRevision);
    if (entries) {
      if (entries.length === 0) {
        const delta: StateDelta = {
          mode: "delta",
          baseRevision: opts.clientRevision,
          revision: snapshot.revision,
          payrollRevision: snapshot.payrollRevision,
          scopeHash,
          language,
          collections: {},
        };
        return delta;
      }
      const delta = tryBuildScopedDelta(
        snapshot.state,
        identity,
        entries,
        language,
        scopeHash,
        snapshot.payrollRevision,
        opts.clientRevision,
      );
      if (delta) return delta;
    }
  }
  const scoped = scopeState(snapshot.state, identity);
  scoped.language = language;
  scoped.events = [];
  return {
    mode: "full" as const,
    scopeHash,
    payrollRevision: snapshot.payrollRevision,
    data: scoped,
  };
}
