import { z } from "zod";
import { stateSchema, type DemoState } from "./model";

export const STATE_COLLECTION_KEYS = [
  "students",
  "teachers",
  "orders",
  "lessons",
  "credits",
  "reports",
  "feedback",
  "events",
  "actions",
  "payroll",
  "roles",
  "accounts",
  "catalog",
  "leaves",
  "referrals",
  "tasks",
  "classInAccounts",
  "slotLocks",
  "teacherSlotLocks",
  "teacherSlotLockLogs",
  "payTerms",
  "settlements",
  "teacherCheckIns",
  "announcements",
  "teacherMessages",
  "trainingCourses",
  "trainingAttempts",
  "studentFeedbacks",
  "renewals",
] as const;

export type StateCollectionKey = (typeof STATE_COLLECTION_KEYS)[number];

export const collectionDeltaSchema = z.object({
  prepended: z.array(z.unknown()),
  appended: z.array(z.unknown()),
  updated: z.array(z.unknown()),
  removedIds: z.array(z.string()),
});

export type CollectionDelta = z.infer<typeof collectionDeltaSchema>;

export const stateDeltaSchema = z.object({
  mode: z.literal("delta"),
  baseRevision: z.number().int(),
  revision: z.number().int(),
  payrollRevision: z.number().int(),
  scopeHash: z.string(),
  language: z.enum(["zh", "en"]).optional(),
  settingsPatch: z.record(z.unknown()).optional(),
  collections: z.record(collectionDeltaSchema),
});

export type StateDelta = z.infer<typeof stateDeltaSchema>;

export const fullStateEnvelopeSchema = z.object({
  mode: z.literal("full"),
  scopeHash: z.string(),
  payrollRevision: z.number().int(),
  data: stateSchema,
});

export const stateSyncEnvelopeSchema = z.union([
  fullStateEnvelopeSchema,
  stateDeltaSchema,
]);

export type StateSyncEnvelope = z.infer<typeof stateSyncEnvelopeSchema>;

export function deltaRowId(key: string, value: unknown): string {
  const row = value as Record<string, unknown>;
  if (typeof row.id === "string") return row.id;
  return key === "slotLocks"
    ? [row.studentId, row.teacherId, row.date, row.time].join("|")
    : [row.teacherId, row.month].join("|");
}

function applyCollectionDelta(
  key: StateCollectionKey,
  currentRows: unknown[] | undefined,
  diff: CollectionDelta,
): unknown[] {
  const prev = currentRows ?? [];
  const removed = new Set(diff.removedIds);
  const updatedById = new Map<string, unknown>();
  for (const row of diff.updated) {
    updatedById.set(deltaRowId(key, row), row);
  }
  const prependedIds = new Set(diff.prepended.map((r) => deltaRowId(key, r)));
  const appendedIds = new Set(diff.appended.map((r) => deltaRowId(key, r)));

  const middle: unknown[] = [];
  for (const item of prev) {
    const id = deltaRowId(key, item);
    if (removed.has(id) || prependedIds.has(id) || appendedIds.has(id)) continue;
    middle.push(updatedById.get(id) ?? item);
  }
  return [...diff.prepended, ...middle, ...diff.appended];
}

/**
 * Applies an incremental server StateDelta onto a client DemoState while preserving
 * object reference identity (structural sharing) for all untouched collections.
 */
export function applyStateDelta(current: DemoState, delta: StateDelta): DemoState {
  if (delta.baseRevision !== current.revision) {
    throw new Error(
      `Delta base revision mismatch: expected ${current.revision}, got ${delta.baseRevision}`,
    );
  }
  const next: Record<string, unknown> = {
    ...current,
    revision: delta.revision,
    ...(delta.language ? { language: delta.language } : {}),
  };

  if (delta.settingsPatch) {
    for (const [key, value] of Object.entries(delta.settingsPatch)) {
      if (key === "revision" || key in current === false && value === null) {
        if (value === null) {
          delete next[key];
          continue;
        }
      }
      if (value === null) {
        delete next[key];
      } else {
        next[key] = value;
      }
    }
  }

  for (const [key, diff] of Object.entries(delta.collections)) {
    if (!diff) continue;
    const collectionKey = key as StateCollectionKey;
    if (
      !diff.prepended.length &&
      !diff.appended.length &&
      !diff.updated.length &&
      !diff.removedIds.length
    ) {
      continue;
    }
    next[collectionKey] = applyCollectionDelta(
      collectionKey,
      current[collectionKey] as unknown[] | undefined,
      diff,
    );
  }

  return next as DemoState;
}

/**
 * Merges a contiguous sequence of CollectionDelta entries `[oldest .. newest]` into one net CollectionDelta.
 */
export function mergeCollectionDeltas(
  key: StateCollectionKey,
  deltas: CollectionDelta[],
): CollectionDelta | null {
  if (!deltas.length) return null;
  if (deltas.length === 1) return deltas[0];

  const prepended: unknown[] = [];
  const appended: unknown[] = [];
  const updatedById = new Map<string, unknown>();
  const removedIds = new Set<string>();

  const replaceInList = (list: unknown[], id: string, nextRow: unknown): boolean => {
    const idx = list.findIndex((item) => deltaRowId(key, item) === id);
    if (idx < 0) return false;
    list[idx] = nextRow;
    return true;
  };
  const removeFromList = (list: unknown[], id: string): boolean => {
    const idx = list.findIndex((item) => deltaRowId(key, item) === id);
    if (idx < 0) return false;
    list.splice(idx, 1);
    return true;
  };

  for (const delta of deltas) {
    for (const id of delta.removedIds) {
      const wasPrepended = removeFromList(prepended, id);
      const wasAppended = removeFromList(appended, id);
      updatedById.delete(id);
      if (!wasPrepended && !wasAppended) {
        removedIds.add(id);
      }
    }
    for (let i = delta.prepended.length - 1; i >= 0; i--) {
      const row = delta.prepended[i];
      const id = deltaRowId(key, row);
      removedIds.delete(id);
      updatedById.delete(id);
      removeFromList(prepended, id);
      removeFromList(appended, id);
      prepended.unshift(row);
    }
    for (const row of delta.appended) {
      const id = deltaRowId(key, row);
      removedIds.delete(id);
      updatedById.delete(id);
      removeFromList(prepended, id);
      removeFromList(appended, id);
      appended.push(row);
    }
    for (const row of delta.updated) {
      const id = deltaRowId(key, row);
      if (replaceInList(prepended, id, row)) continue;
      if (replaceInList(appended, id, row)) continue;
      updatedById.set(id, row);
    }
  }

  return {
    prepended,
    appended,
    updated: [...updatedById.values()],
    removedIds: [...removedIds],
  };
}
