import { initializeTeacherNumbers } from "../../../packages/shared/src/teacherNumbers";
import { initializeTeacherTags } from "../../../packages/shared/src/teacherTags";
import { migrateStudentLevels } from "../../../packages/shared/src/studentSurvey";
import { migrateStudentVisitSummaries } from "../../../packages/shared/src/studentVisits";
import { migrateRenewalPool } from "../../../packages/shared/src/renewals";
import {
  migrateStudentOwners,
  migrateTeamCatalog,
  migrateProjectChannels,
  migrateTmTeacherAccountPermission,
  migratePayrollExportPermissions,
  migrateRolesAndScopesV1,
  migrateStudentLifecyclePermission,
  syncSuperAdminRolePermissions,
} from "../../../packages/shared/src/organization";
import {
  cleanupStaleLessonConflicts,
  markValidatedImmutableRecords,
} from "../../../packages/shared/src/domain";
import { isDeepStrictEqual } from "node:util";
import { Prisma, PrismaClient } from "@prisma/client";
import { enqueueFeishuNotificationsForTransition } from "./integrations/feishu-events";
import { kickFeishuDispatcher } from "./integrations/feishu-dispatcher";
import {
  stateSchema,
  staffRoles,
  type DemoState,
} from "../../../packages/shared/src/model";

export const database = new PrismaClient();
export type Transaction = Prisma.TransactionClient;

export const collections = {
  students: "Student",
  teachers: "Teacher",
  orders: "Order",
  lessons: "Lesson",
  credits: "Credit",
  reports: "Report",
  feedback: "Feedback",
  events: "Event",
  actions: "TeacherAction",
  payroll: "Payroll",
  roles: "Role",
  accounts: "TeamAccount",
  catalog: "Catalog",
  leaves: "Leave",
  referrals: "Referral",
  tasks: "Task",
  classInAccounts: "ClassInAccount",
  slotLocks: "SlotLock",
  teacherSlotLocks: "TeacherSlotLock",
  teacherSlotLockLogs: "TeacherSlotLockLog",
  payTerms: "PayTerms",
  settlements: "Settlement",
  teacherCheckIns: "TeacherCheckIn",
  announcements: "Announcement",
  teacherMessages: "TeacherMessage",
  trainingCourses: "TrainingCourse",
  trainingAttempts: "TrainingAttempt",
  studentFeedbacks: "StudentFeedback",
  renewals: "RenewalRecord",
} as const;

export type CollectionKey = keyof typeof collections;

const columns: Partial<Record<CollectionKey, string[]>> = {
  students: ["owner", "project", "channel"],
  lessons: ["studentId", "teacherId", "orderId", "date", "time", "status"],
  credits: ["studentId", "orderId", "lessonId"],
  reports: ["lessonId"],
};

const PAYROLL_COLLECTIONS = new Set<CollectionKey>([
  "lessons",
  "teachers",
  "feedback",
  "credits",
  "payroll",
  "payTerms",
  "settlements",
  "actions",
  "leaves",
]);

const PAYROLL_SETTINGS_KEYS = new Set([
  "halfMonthPayroll",
  "payRuleChanges",
  "lessonPayBasis",
  "officePayRates",
  "officeRateHistory",
  "rules",
]);

const SCOPE_COLLECTIONS = new Set<CollectionKey>(["roles", "accounts", "catalog"]);

export type PositionIndex = Record<CollectionKey, Map<string, number>>;

export type CollectionChangelog = {
  prepended: unknown[];
  appended: unknown[];
  updated: unknown[];
  removedIds: string[];
  reordered?: boolean;
};

export type StateChangelogEntry = {
  revision: number;
  baseRevision: number;
  payrollRevision: number;
  scopeAffecting: boolean;
  settingsPatch: Record<string, unknown>;
  collections: Partial<Record<CollectionKey, CollectionChangelog>>;
};

export type SnapshotView = {
  revision: number;
  payrollRevision: number;
  fingerprint: string;
  state: DemoState;
  positions: PositionIndex;
  at: number;
  eventsByStudentId?: Map<string, DemoState["events"]>;
  studentBySurveyToken?: Map<string, DemoState["students"][number]>;
};

type PendingCommit = {
  state: DemoState;
  positions: PositionIndex;
  changelogs: StateChangelogEntry[];
  fingerprint?: string;
  feishuEnqueued?: boolean;
};

const MAX_CHANGELOG_ENTRIES = 500;
const BATCH_CHUNK_SIZE = 4000;
const INT32_SAFE_MIN = -2_000_000_000;
const INT32_SAFE_MAX = 2_000_000_000;

let cachedSnapshot: SnapshotView | null = null;
let inflightSnapshot: Promise<SnapshotView> | null = null;
let globalPayrollRevision = 0;
const changelogBuffer: StateChangelogEntry[] = [];
const pendingCommits = new WeakMap<object, PendingCommit>();
const managedTransactions = new WeakSet<object>();

export function invalidateStateSnapshot() {
  cachedSnapshot = null;
  changelogBuffer.length = 0;
}

export function getSnapshotEventsByStudent(snapshot: SnapshotView, studentId: string) {
  if (!snapshot.eventsByStudentId) {
    const map = new Map<string, DemoState["events"]>();
    for (const ev of snapshot.state.events) {
      if (!ev.studentId) continue;
      let list = map.get(ev.studentId);
      if (!list) {
        list = [];
        map.set(ev.studentId, list);
      }
      list.push(ev);
    }
    snapshot.eventsByStudentId = map;
  }
  return snapshot.eventsByStudentId.get(studentId) ?? [];
}

export function findStudentBySurveyToken(snapshot: SnapshotView, token: string) {
  if (!snapshot.studentBySurveyToken) {
    const map = new Map<string, DemoState["students"][number]>();
    for (const s of snapshot.state.students) {
      if (s.surveyToken) map.set(s.surveyToken, s);
    }
    snapshot.studentBySurveyToken = map;
  }
  return snapshot.studentBySurveyToken.get(token);
}

export function getRevisionDeltasSince(sinceRevision: number): StateChangelogEntry[] | null {
  if (!cachedSnapshot) return null;
  if (sinceRevision === cachedSnapshot.revision) return [];
  if (sinceRevision > cachedSnapshot.revision) return null;
  if (!changelogBuffer.length) return null;
  const oldest = changelogBuffer[0];
  if (sinceRevision < oldest.baseRevision) return null;
  const startIdx = changelogBuffer.findIndex((entry) => entry.baseRevision === sinceRevision);
  if (startIdx < 0) return null;
  const slice = changelogBuffer.slice(startIdx);
  let expected = sinceRevision;
  for (const entry of slice) {
    if (entry.baseRevision !== expected) return null;
    expected = entry.revision;
  }
  if (expected !== cachedSnapshot.revision) return null;
  return slice;
}

function emptyPositionIndex(): PositionIndex {
  const index = {} as PositionIndex;
  for (const key of Object.keys(collections) as CollectionKey[]) {
    index[key] = new Map<string, number>();
  }
  return index;
}

export function rowId(key: string, value: unknown): string {
  const row = value as Record<string, unknown>;
  if (typeof row.id === "string") return row.id;
  return key === "slotLocks"
    ? [row.studentId, row.teacherId, row.date, row.time].join("|")
    : [row.teacherId, row.month].join("|");
}

/**
 * Computes sparse ascending int32 `position` values preserving relative order of
 * existing rows so prepend (`unshift`) and append (`push`) never rewrite old rows.
 */
export function allocateSparsePositions(
  key: CollectionKey,
  rows: unknown[],
  oldPosMap: Map<string, number> | undefined,
): { ids: string[]; positions: number[]; nextPosMap: Map<string, number>; rebalanced: boolean } {
  const ids = rows.map((row) => rowId(key, row));
  const nextPosMap = new Map<string, number>();
  const existing = oldPosMap ?? new Map<string, number>();

  if (!ids.length) {
    return { ids, positions: [], nextPosMap, rebalanced: false };
  }

  let prevOldPos = -Infinity;
  let orderPreserved = true;
  const surviving: { idx: number; pos: number }[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (seenIds.has(id)) {
      orderPreserved = false;
      break;
    }
    seenIds.add(id);
    const oldPos = existing.get(id);
    if (oldPos !== undefined) {
      if (oldPos <= prevOldPos) {
        orderPreserved = false;
        break;
      }
      prevOldPos = oldPos;
      surviving.push({ idx: i, pos: oldPos });
    }
  }

  const fallbackRebalance = (rebalanced = true) => {
    const positions = ids.map((id, i) => {
      const pos = i * 1024;
      nextPosMap.set(id, pos);
      return pos;
    });
    return { ids, positions, nextPosMap, rebalanced };
  };

  if (!surviving.length || !orderPreserved) {
    return fallbackRebalance(existing.size > 0 || !orderPreserved);
  }

  const positions = new Array<number>(ids.length);
  for (const entry of surviving) {
    positions[entry.idx] = entry.pos;
  }

  const firstIdx = surviving[0].idx;
  const firstPos = surviving[0].pos;
  if (firstIdx > 0) {
    if (firstPos - firstIdx < INT32_SAFE_MIN) return fallbackRebalance();
    for (let i = 0; i < firstIdx; i++) {
      positions[i] = firstPos - (firstIdx - i);
    }
  }

  const lastEntry = surviving[surviving.length - 1];
  const tailCount = ids.length - 1 - lastEntry.idx;
  if (tailCount > 0) {
    if (lastEntry.pos + tailCount > INT32_SAFE_MAX) return fallbackRebalance();
    for (let i = lastEntry.idx + 1; i < ids.length; i++) {
      positions[i] = lastEntry.pos + (i - lastEntry.idx);
    }
  }

  for (let k = 0; k < surviving.length - 1; k++) {
    const left = surviving[k];
    const right = surviving[k + 1];
    const gapCount = right.idx - left.idx - 1;
    if (gapCount <= 0) continue;
    const span = right.pos - left.pos;
    if (span <= gapCount) {
      return fallbackRebalance();
    }
    const step = Math.floor(span / (gapCount + 1));
    for (let j = 1; j <= gapCount; j++) {
      positions[left.idx + j] = left.pos + j * step;
    }
  }

  for (let i = 0; i < ids.length; i++) {
    nextPosMap.set(ids[i], positions[i]);
  }
  return { ids, positions, nextPosMap, rebalanced: false };
}

async function readDbFingerprint(txOrDb: Transaction | typeof database): Promise<string> {
  const rows = await txOrDb.$queryRawUnsafe<
    { sch: string; rev: number | null; ta_cnt: number; ta_max: string | null; tm_cnt: number; st_cnt: number; ls_cnt: number }[]
  >(
    `SELECT
       current_schema() AS sch,
       (SELECT (data->>'revision')::int FROM "BusinessSettings" WHERE id = 1) AS rev,
       (SELECT COUNT(*)::int FROM "Account" WHERE "teacherId" IS NOT NULL) AS ta_cnt,
       (SELECT MAX("updatedAt")::text FROM "Account" WHERE "teacherId" IS NOT NULL) AS ta_max,
       (SELECT COUNT(*)::int FROM "TeamAccount") AS tm_cnt,
       (SELECT COUNT(*)::int FROM "Student") AS st_cnt,
       (SELECT COUNT(*)::int FROM "Lesson") AS ls_cnt`,
  );
  const r = rows[0];
  return `${r?.sch ?? ""}:${r?.rev ?? -1}:${r?.ta_cnt ?? 0}:${r?.ta_max ?? ""}:${r?.tm_cnt ?? 0}:${r?.st_cnt ?? 0}:${r?.ls_cnt ?? 0}`;
}

async function readRawStateFromTx(
  tx: Transaction,
): Promise<{ state: DemoState; positions: PositionIndex }> {
  const entries = Object.entries(collections) as [CollectionKey, string][];
  const [settings, ...tableResults] = await Promise.all([
    tx.businessSettings.findUnique({ where: { id: 1 } }),
    ...entries.map(([, table]) =>
      tx.$queryRawUnsafe<{ id: string; position: number; data: unknown }[]>(
        'SELECT id, position, data FROM "' + table + '" ORDER BY position ASC',
      ),
    ),
  ]);
  const result: Record<string, unknown> = {
    version: 1,
    revision: 0,
    packageBalanceVersion: 2,
    importedBatches: [],
    rules: { lowBalance: 10, trainingRequired: false },
    connection: "未连接",
    language: "zh",
    ...(settings?.data as Record<string, unknown>),
  };
  const positions = emptyPositionIndex();
  for (let i = 0; i < entries.length; i++) {
    const [key] = entries[i];
    const rows = tableResults[i];
    result[key] = rows.map((row) => row.data);
    const posMap = positions[key];
    for (const row of rows) {
      posMap.set(row.id, row.position);
    }
  }
  const parsed = stateSchema.parse(result);
  return { state: parsed, positions };
}

function syncTeacherDbAccountsInMemory(
  state: DemoState,
  teacherDbAccounts: {
    id: string;
    name: string;
    login: string;
    teacherId: string | null;
    enabled: boolean;
  }[],
): boolean {
  let changed = false;
  for (const dbAcc of teacherDbAccounts) {
    if (!dbAcc.teacherId) continue;
    const match = state.accounts.find(
      (item) => item.id === dbAcc.id || item.teacherId === dbAcc.teacherId,
    );
    if (match) {
      if (
        match.teacherId !== dbAcc.teacherId ||
        match.roleId !== "teacher" ||
        match.scope !== "本人" ||
        match.phone !== dbAcc.login ||
        match.enabled !== dbAcc.enabled
      ) {
        match.teacherId = dbAcc.teacherId;
        match.roleId = "teacher";
        match.scope = "本人";
        match.phone = dbAcc.login;
        match.enabled = dbAcc.enabled;
        changed = true;
      }
    } else {
      state.accounts.push({
        id: dbAcc.id,
        name: dbAcc.name,
        phone: dbAcc.login,
        roleId: "teacher",
        teacherId: dbAcc.teacherId,
        scope: "本人",
        enabled: dbAcc.enabled,
      });
      changed = true;
    }
  }
  return changed;
}

export async function readStateRevision(): Promise<number> {
  const settings = await database.businessSettings.findUnique({ where: { id: 1 } });
  const rev = (settings?.data as Record<string, unknown> | undefined)?.revision;
  return typeof rev === "number" ? rev : 0;
}

function buildSnapshotView(
  state: DemoState,
  positions: PositionIndex,
  fingerprint: string,
  payrollRevision: number,
): SnapshotView {
  markValidatedImmutableRecords(state);
  return {
    revision: state.revision,
    payrollRevision,
    fingerprint,
    state,
    positions,
    at: Date.now(),
  };
}

export async function readAuthoritativeSnapshot(): Promise<SnapshotView> {
  const fp = await readDbFingerprint(database);
  if (cachedSnapshot && cachedSnapshot.fingerprint === fp) {
    return cachedSnapshot;
  }
  if (!inflightSnapshot) {
    inflightSnapshot = (async () => {
      let needsMigration = false;
      const candidate = await database.$transaction(
        async (tx) => {
          const fpInTx = await readDbFingerprint(tx);
          if (cachedSnapshot && cachedSnapshot.fingerprint === fpInTx) {
            return cachedSnapshot;
          }
          const { state, positions } = await readRawStateFromTx(tx);
          const teacherDbAccounts = await tx.account.findMany({
            where: { teacherId: { not: null } },
          });
          if (
            initializeTeacherNumbers(state) ||
            initializeTeacherTags(state) ||
            migrateTeamCatalog(state) ||
            migrateProjectChannels(state) ||
            migrateStudentOwners(state) ||
            migrateTmTeacherAccountPermission(state) ||
            migratePayrollExportPermissions(state) ||
            migrateRolesAndScopesV1(state) ||
            migrateStudentLifecyclePermission(state) ||
            syncSuperAdminRolePermissions(state) ||
            migrateStudentLevels(state) ||
            migrateStudentVisitSummaries(state) ||
            migrateRenewalPool(state) ||
            cleanupStaleLessonConflicts(state) ||
            syncTeacherDbAccountsInMemory(state, teacherDbAccounts)
          ) {
            needsMigration = true;
            return null;
          }
          const snap = buildSnapshotView(
            state,
            positions,
            fpInTx,
            globalPayrollRevision,
          );
          cachedSnapshot = snap;
          return snap;
        },
        { isolationLevel: "RepeatableRead" },
      );
      if (needsMigration || !candidate) {
        await readState();
        if (cachedSnapshot) return cachedSnapshot;
        const fpAfter = await readDbFingerprint(database);
        const { state, positions } = await readRawStateFromTx(database);
        cachedSnapshot = buildSnapshotView(
          state,
          positions,
          fpAfter,
          globalPayrollRevision,
        );
        return cachedSnapshot;
      }
      return candidate;
    })().finally(() => {
      inflightSnapshot = null;
    });
  }
  return inflightSnapshot;
}

/**
 * Lock-free read-only state loader backed by DB-fingerprint-validated snapshot cache.
 * Safe for concurrent read endpoints without acquiring pg_advisory_xact_lock.
 */
export async function readStateReadOnly(): Promise<DemoState> {
  const snapshot = await readAuthoritativeSnapshot();
  return snapshot.state;
}

export async function readState(
  tx: Transaction = database,
): Promise<DemoState> {
  if (tx === database) {
    return database.$transaction((transaction) => readState(transaction));
  }
  await lockBusiness(tx);
  const pendingInTx = pendingCommits.get(tx);
  if (pendingInTx) return pendingInTx.state;
  const fp = await readDbFingerprint(tx);
  if (cachedSnapshot && cachedSnapshot.fingerprint === fp) {
    return cachedSnapshot.state;
  }
  const { state, positions } = await readRawStateFromTx(tx);
  const before = structuredClone(state);
  const numbersChanged = initializeTeacherNumbers(state);
  const tagsChanged = initializeTeacherTags(state);
  const teamsChanged = migrateTeamCatalog(state);
  const projectsChanged = migrateProjectChannels(state);
  const ownersChanged = migrateStudentOwners(state);
  const tmPermChanged = migrateTmTeacherAccountPermission(state);
  const payrollExportPermChanged = migratePayrollExportPermissions(state);
  const rolesScopesChanged = migrateRolesAndScopesV1(state);
  const studentLifecyclePermChanged = migrateStudentLifecyclePermission(state);
  const superAdminPermChanged = syncSuperAdminRolePermissions(state);
  const levelsChanged = migrateStudentLevels(state);
  const visitSummariesChanged = migrateStudentVisitSummaries(state);
  const renewalsChanged = migrateRenewalPool(state);
  const staleConflictsCleaned = cleanupStaleLessonConflicts(state);
  const teacherDbAccounts = await tx.account.findMany({
    where: { teacherId: { not: null } },
  });
  const teacherAccountsSynced = syncTeacherDbAccountsInMemory(
    state,
    teacherDbAccounts,
  );
  if (
    numbersChanged ||
    teamsChanged ||
    projectsChanged ||
    tagsChanged ||
    ownersChanged ||
    tmPermChanged ||
    payrollExportPermChanged ||
    rolesScopesChanged ||
    studentLifecyclePermChanged ||
    superAdminPermChanged ||
    levelsChanged ||
    visitSummariesChanged ||
    renewalsChanged ||
    staleConflictsCleaned ||
    teacherAccountsSynced
  ) {
    await writeState(tx, state, before, positions);
    return state;
  }
  const snap = buildSnapshotView(state, positions, fp, globalPayrollRevision);
  if (managedTransactions.has(tx)) {
    const prevPending = pendingCommits.get(tx);
    pendingCommits.set(tx, {
      state,
      positions,
      changelogs: prevPending?.changelogs ?? [],
      fingerprint: fp,
    });
  } else {
    cachedSnapshot = snap;
  }
  return state;
}

export async function runBusinessTransaction<T>(
  fn: (tx: Transaction) => Promise<T>,
  options?: { timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
): Promise<T> {
  let txRef: Transaction | undefined;
  const result = await database.$transaction(async (tx) => {
    txRef = tx;
    managedTransactions.add(tx);
    return fn(tx);
  }, options);

  if (txRef) {
    const pending = pendingCommits.get(txRef);
    pendingCommits.delete(txRef);
    if (pending) {
      const fp =
        pending.fingerprint ??
        (await readDbFingerprint(database).catch(() => ""));
      if (pending.changelogs.length) {
        for (const entry of pending.changelogs) {
          if (entry.payrollRevision > globalPayrollRevision) {
            globalPayrollRevision = entry.payrollRevision;
          }
          changelogBuffer.push(entry);
        }
        while (changelogBuffer.length > MAX_CHANGELOG_ENTRIES) {
          changelogBuffer.shift();
        }
      }
      cachedSnapshot = buildSnapshotView(
        pending.state,
        pending.positions,
        fp,
        globalPayrollRevision,
      );
      if (pending.feishuEnqueued) {
        kickFeishuDispatcher();
      }
    }
  }
  return result;
}

export async function writeState(
  tx: Transaction,
  state: DemoState,
  before?: DemoState,
  knownPositions?: PositionIndex,
): Promise<{ changed: boolean; revision: number; changelog: StateChangelogEntry | null }> {
  let previous: DemoState;
  let prevPositions: PositionIndex | undefined = knownPositions;
  if (before) {
    previous = before;
    if (!prevPositions) {
      const pending = pendingCommits.get(tx);
      if (
        pending &&
        (pending.state === previous || pending.state.revision === previous.revision)
      ) {
        prevPositions = pending.positions;
      } else if (
        cachedSnapshot &&
        (cachedSnapshot.state === previous ||
          cachedSnapshot.revision === previous.revision)
      ) {
        prevPositions = cachedSnapshot.positions;
      }
    }
  } else {
    const raw = await readRawStateFromTx(tx);
    previous = raw.state;
    if (!prevPositions) prevPositions = raw.positions;
  }

  const nextPositions = emptyPositionIndex();
  const collectionDiffs: Partial<Record<CollectionKey, CollectionChangelog>> = {};
  const upsertsByTable: {
    key: CollectionKey;
    table: string;
    rows: { id: string; position: number; row: Record<string, unknown>; value: unknown }[];
    changedOrderIds: string[];
  }[] = [];
  const deletesByTable: { key: CollectionKey; table: string; removedIds: string[] }[] = [];

  let anyDataChanged = false;
  let payrollChanged = false;
  let scopeAffecting = false;

  for (const [key, table] of Object.entries(collections) as [CollectionKey, string][]) {
    const rows = (state[key] as unknown[] | undefined) || [];
    const oldRows = (previous[key] as unknown[] | undefined) || [];

    if (rows === oldRows) {
      if (prevPositions?.[key]) {
        nextPositions[key] = prevPositions[key];
      } else {
        for (let i = 0; i < rows.length; i++) {
          nextPositions[key].set(rowId(key, rows[i]), i);
        }
      }
      continue;
    }

    const oldPosMap = new Map<string, number>();
    const oldById = new Map<string, { row: Record<string, unknown>; pos: number }>();
    for (let index = 0; index < oldRows.length; index++) {
      const oldRow = oldRows[index] as Record<string, unknown>;
      const id = rowId(key, oldRow);
      const pos = prevPositions?.[key]?.get(id) ?? index;
      oldPosMap.set(id, pos);
      oldById.set(id, { row: oldRow, pos });
    }

    const { ids, positions, nextPosMap, rebalanced } = allocateSparsePositions(
      key,
      rows,
      oldPosMap,
    );
    nextPositions[key] = nextPosMap;

    const toUpsert: { id: string; position: number; row: Record<string, unknown>; value: unknown }[] = [];
    const changedOrderIds: string[] = [];
    const prepended: unknown[] = [];
    const appended: unknown[] = [];
    const updated: unknown[] = [];

    const firstSurvivingIdx = ids.findIndex((id) => oldById.has(id));
    let lastSurvivingIdx = -1;
    let middleInserted = false;
    for (let i = ids.length - 1; i >= 0; i--) {
      if (oldById.has(ids[i])) {
        lastSurvivingIdx = i;
        break;
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const value = rows[i];
      const row = value as Record<string, unknown>;
      const id = ids[i];
      const position = positions[i];
      const old = oldById.get(id);

      if (old) {
        if (old.row === row && old.pos === position) continue;
        if (old.pos === position && isDeepStrictEqual(old.row, row)) continue;
        toUpsert.push({ id, position, row, value });
        if (old.row !== row && !isDeepStrictEqual(old.row, row)) {
          updated.push(value);
          if (key === "students") {
            if (
              old.row.owner !== row.owner ||
              old.row.ownerAccountId !== row.ownerAccountId ||
              old.row.teacherId !== row.teacherId ||
              old.row.project !== row.project ||
              old.row.channel !== row.channel
            ) {
              scopeAffecting = true;
            }
          } else if (
            key === "teachers" &&
            (old.row.tmAccountId !== row.tmAccountId ||
              old.row.team !== row.team ||
              old.row.so !== row.so)
          ) {
            scopeAffecting = true;
          } else if (
            key === "lessons" &&
            (old.row.studentId !== row.studentId ||
              old.row.teacherId !== row.teacherId ||
              old.row.status !== row.status)
          ) {
            scopeAffecting = true;
          } else if (
            key === "feedback" &&
            (old.row.studentId !== row.studentId ||
              old.row.teacherId !== row.teacherId)
          ) {
            scopeAffecting = true;
          }
        }
        if (key === "orders") changedOrderIds.push(id);
      } else {
        toUpsert.push({ id, position, row, value });
        if (firstSurvivingIdx !== -1 && i < firstSurvivingIdx) {
          prepended.push(value);
        } else if (lastSurvivingIdx === -1 || i > lastSurvivingIdx) {
          appended.push(value);
        } else {
          middleInserted = true;
          updated.push(value);
        }
        if (key === "orders") changedOrderIds.push(id);
      }
    }

    const nextIds = new Set(ids);
    const removedIds: string[] = [];
    for (const oldId of oldById.keys()) {
      if (!nextIds.has(oldId)) removedIds.push(oldId);
    }

    if (toUpsert.length || removedIds.length) {
      anyDataChanged = true;
      if (PAYROLL_COLLECTIONS.has(key)) payrollChanged = true;
      if (SCOPE_COLLECTIONS.has(key)) scopeAffecting = true;
      if (key === "students" && (prepended.length || appended.length || removedIds.length)) {
        scopeAffecting = true;
      }
      if (key === "teachers" && (prepended.length || appended.length || removedIds.length)) {
        scopeAffecting = true;
      }
      if (key === "lessons" && (prepended.length || appended.length || removedIds.length)) {
        scopeAffecting = true;
      }
      if (key === "feedback" && (prepended.length || appended.length || removedIds.length)) {
        scopeAffecting = true;
      }
      collectionDiffs[key] = {
        prepended,
        appended,
        updated,
        removedIds,
        ...(rebalanced || middleInserted ? { reordered: true } : {}),
      };
    }

    if (toUpsert.length) {
      upsertsByTable.push({ key, table, rows: toUpsert, changedOrderIds });
    }
    if (removedIds.length) {
      deletesByTable.push({ key, table, removedIds });
    }
  }

  const settings: Record<string, unknown> = {};
  const previousSettings: Record<string, unknown> = {};
  const settingsPatch: Record<string, unknown> = {};
  let settingsChanged = false;
  for (const key of new Set([...Object.keys(state), ...Object.keys(previous)]) as Set<keyof DemoState>) {
    if (key in collections || key === "adminTodos") continue;
    const nextVal = state[key];
    const prevVal = previous[key];
    if (nextVal !== undefined) settings[key] = nextVal;
    if (prevVal !== undefined) previousSettings[key] = prevVal;
    if (key === "revision") continue;
    if (nextVal !== prevVal && !isDeepStrictEqual(nextVal, prevVal)) {
      settingsChanged = true;
      settingsPatch[key] = nextVal === undefined ? null : nextVal;
      if (PAYROLL_SETTINGS_KEYS.has(key)) payrollChanged = true;
    }
  }

  if (!anyDataChanged && !settingsChanged) {
    return { changed: false, revision: previous.revision, changelog: null };
  }

  if (state.revision <= previous.revision) {
    state.revision = previous.revision + 1;
  }
  settings.revision = state.revision;

  if (!isDeepStrictEqual(settings, previousSettings) || settings.revision !== previousSettings.revision) {
    await tx.businessSettings.upsert({
      where: { id: 1 },
      create: { id: 1, data: JSON.parse(JSON.stringify(settings)) },
      update: { data: JSON.parse(JSON.stringify(settings)) },
    });
  }

  for (const { key, table, rows, changedOrderIds } of upsertsByTable) {
    const dedupMap = new Map<string, (typeof rows)[number]>();
    for (const item of rows) dedupMap.set(item.id, item);
    const deduped = [...dedupMap.values()];

    const extraCols = columns[key] || [];
    const colNames = ["id", "position", "data", ...extraCols];
    const colListSql = colNames.map((n) => '"' + n + '"').join(",");
    const selectColsSql = colNames.map((n) => 'x."' + n + '"').join(",");
    const recordDefSql = colNames
      .map((n) => {
        const pgType = n === "position" ? "int4" : n === "data" ? "jsonb" : "text";
        return '"' + n + '" ' + pgType;
      })
      .join(",");
    const updatesSql = colNames
      .slice(1)
      .map((n) => '"' + n + '" = EXCLUDED."' + n + '"')
      .join(",");

    for (let offset = 0; offset < deduped.length; offset += BATCH_CHUNK_SIZE) {
      const slice = deduped.slice(offset, offset + BATCH_CHUNK_SIZE);
      const records = slice.map((item) => {
        const record: Record<string, unknown> = {
          id: item.id,
          position: item.position,
          data: item.value,
        };
        for (const colName of extraCols) {
          record[colName] =
            ["orderId", "lessonId"].includes(colName) && !item.row[colName]
              ? null
              : (item.row[colName] ?? null);
        }
        return record;
      });
      await tx.$executeRawUnsafe(
        'INSERT INTO "' +
          table +
          '" (' +
          colListSql +
          ") SELECT " +
          selectColsSql +
          " FROM jsonb_to_recordset($1::text::jsonb) AS x(" +
          recordDefSql +
          ") ON CONFLICT (id) DO UPDATE SET " +
          updatesSql,
        JSON.stringify(records),
      );
    }

    if (key === "orders" && changedOrderIds.length) {
      await tx.orderMember.deleteMany({
        where: { orderId: { in: changedOrderIds } },
      });
      const memberRows = deduped.flatMap((item) =>
        ((item.row.studentIds as string[]) || []).map((studentId) => ({
          orderId: item.id,
          studentId,
        })),
      );
      if (memberRows.length) {
        await tx.orderMember.createMany({ data: memberRows });
      }
    }
  }

  for (const { table, removedIds } of deletesByTable.reverse()) {
    await tx.$executeRawUnsafe(
      'DELETE FROM "' + table + '" WHERE id IN (SELECT jsonb_array_elements_text($1::text::jsonb))',
      JSON.stringify(removedIds),
    );
  }

  const nextPayrollRevision = payrollChanged
    ? globalPayrollRevision + 1
    : globalPayrollRevision;

  const changelog: StateChangelogEntry = {
    revision: state.revision,
    baseRevision: previous.revision,
    payrollRevision: nextPayrollRevision,
    scopeAffecting,
    settingsPatch,
    collections: collectionDiffs,
  };

  const feishuEnqueued = before
    ? (await enqueueFeishuNotificationsForTransition(tx, previous, state)) > 0
    : false;

  if (managedTransactions.has(tx)) {
    const prevPending = pendingCommits.get(tx);
    pendingCommits.set(tx, {
      state,
      positions: nextPositions,
      changelogs: prevPending ? [...prevPending.changelogs, changelog] : [changelog],
      feishuEnqueued: Boolean(prevPending?.feishuEnqueued || feishuEnqueued),
    });
  } else {
    if (payrollChanged) globalPayrollRevision = nextPayrollRevision;
    invalidateStateSnapshot();
    if (feishuEnqueued) {
      queueMicrotask(() => kickFeishuDispatcher());
    }
  }

  return { changed: true, revision: state.revision, changelog };
}

export async function lockBusiness(tx: Transaction) {
  await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(183018)");
}

export async function ensureStaffRoles() {
  return database.$transaction(async (tx) => {
    await lockBusiness(tx);
    const defaults = staffRoles();
    const existing = await tx.role.findMany({
      where: { id: { in: defaults.map((role) => role.id) } },
      select: { id: true },
    });
    const missing = defaults.filter(
      (role) => !existing.some((item) => item.id === role.id),
    );
    if (!missing.length) return;
    const { _max } = await tx.role.aggregate({ _max: { position: true } });
    await tx.role.createMany({
      data: missing.map((role, index) => ({
        id: role.id,
        position: (_max.position ?? -1) + index + 1,
        data: role,
      })),
    });
  });
}
