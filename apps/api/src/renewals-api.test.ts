import { describe, expect, it } from "vitest";
import { createSeed } from "../../../packages/shared/src/seed";
import { migratePackageBalances } from "../../../packages/shared/src/packageBalances";
import { transition } from "../../../packages/shared/src/domain";
import type { DemoState } from "../../../packages/shared/src/model";
import { computeSettlementTransition } from "./settlement";
import { computeScopeHash, tryBuildScopedDelta } from "./state-response";
import type { StateChangelogEntry } from "./store";

function makeCleanState(): DemoState {
  const seed = createSeed();
  migratePackageBalances(seed);
  seed.lessons = [];
  for (const student of seed.students) student.balance = 25;
  for (const order of seed.orders ?? []) order.balance = 25;
  seed.accounts.push({
    id: "teacher-acc-1",
    name: "T. Carol",
    phone: "13900008888",
    roleId: "teacher",
    scope: "本人",
    teacherId: "t1",
    enabled: true,
  });
  seed.renewals = [];
  seed.importedBatches = [...(seed.importedBatches ?? []), "renewal-pool-v1"];
  return seed;
}

describe("API 待续费池增量同步与课后结算联动", () => {
  it("tryBuildScopedDelta 按角色作用域隔离 renewals 并刷新 adminTodos", () => {
    const before = makeCleanState();
    const sRita = before.students.find((s) => s.owner === "Rita")!;
    const ordRita = before.orders!.find((o) => o.studentIds.includes(sRita.id))!;
    ordRita.balance = 11;
    sRita.balance = 11;

    const after = transition(before, {
      type: "credit.deduct",
      studentId: sRita.id,
      units: 1,
      reason: "API 增量测试扣课入池",
    }).data;
    const added = after.renewals.find((r) => r.studentId === sRita.id)!;
    expect(added).toBeTruthy();

    const changelog: StateChangelogEntry[] = [
      {
        revision: after.revision,
        baseRevision: before.revision,
        payrollRevision: 1,
        scopeAffecting: false,
        settingsPatch: {},
        collections: {
          renewals: {
            prepended: [added],
            appended: [],
            updated: [],
            removedIds: [],
          },
        },
      },
    ];

    const admin = after.accounts.find((a) => a.id === "u1")!;
    const adminIdentity = { accountId: admin.id, roleId: admin.roleId, name: admin.name };
    const adminDelta = tryBuildScopedDelta(
      after,
      adminIdentity,
      changelog,
      "zh",
      computeScopeHash(after, adminIdentity, "zh"),
      1,
      before.revision,
    )!;
    expect(adminDelta.collections.renewals?.prepended).toHaveLength(1);
    const adminTodos = (adminDelta.settingsPatch?.adminTodos ?? []) as Array<{ id: string }>;
    expect(adminTodos.some((t) => t.id === `todo:renewal:${added.id}`)).toBe(true);

    const rita = after.accounts.find((a) => a.id === "u2")!;
    const ritaIdentity = { accountId: rita.id, roleId: rita.roleId, name: rita.name };
    const ritaDelta = tryBuildScopedDelta(
      after,
      ritaIdentity,
      changelog,
      "zh",
      computeScopeHash(after, ritaIdentity, "zh"),
      1,
      before.revision,
    )!;
    expect(ritaDelta.collections.renewals?.prepended).toHaveLength(1);
    const ritaTodos = (ritaDelta.settingsPatch?.adminTodos ?? []) as Array<{ id: string }>;
    expect(ritaTodos.some((t) => t.id === `todo:renewal:${added.id}`)).toBe(true);

    const roma = after.accounts.find((a) => a.id === "u3")!;
    const romaIdentity = { accountId: roma.id, roleId: roma.roleId, name: roma.name };
    const romaDelta = tryBuildScopedDelta(
      after,
      romaIdentity,
      changelog,
      "zh",
      computeScopeHash(after, romaIdentity, "zh"),
      1,
      before.revision,
    )!;
    expect(romaDelta.collections.renewals).toBeUndefined();

    const teacherIdentity = {
      accountId: "teacher-acc-1",
      roleId: "teacher",
      name: "T. Carol",
      teacherId: "t1",
    };
    const teacherDelta = tryBuildScopedDelta(
      after,
      teacherIdentity,
      changelog,
      "zh",
      computeScopeHash(after, teacherIdentity, "zh"),
      1,
      before.revision,
    )!;
    expect(teacherDelta.collections.renewals).toBeUndefined();
  });

  it("computeSettlementTransition 课后自动扣课至 ≤10 课时时自动纳入待续费池", () => {
    const raw = createSeed();
    migratePackageBalances(raw);
    const target = raw.students.find((s) => s.owner === "Rita")!;
    const ord = raw.orders!.find((o) => o.studentIds.includes(target.id))!;
    for (const s of raw.students) s.balance = 25;
    for (const o of raw.orders ?? []) o.balance = 25;
    target.balance = 11;
    ord.balance = 11;
    raw.renewals = [];
    raw.importedBatches = [...(raw.importedBatches ?? []), "renewal-pool-v1"];

    const baseLesson = raw.lessons[0]!;
    raw.lessons = [
      {
        ...baseLesson,
        id: "l-settle-ren-1",
        studentId: target.id,
        orderId: ord.id,
        date: "2026-10-31",
        time: "10:00",
        duration: 25,
        status: "待确认",
        attendance: "正常",
        plannedUnits: 1,
        confirmedUnits: 1,
        requiresScreenshot: false,
        classInAttendanceReceived: true,
        autoSettlementPaused: false,
        deducted: false,
        teacherIn: "2026-10-31T09:59:00+08:00",
        studentIn: "2026-10-31T10:00:00+08:00",
      },
    ];

    const now = Date.parse("2026-10-31T11:00:00+08:00");
    const next = computeSettlementTransition(raw, now);
    expect(next.orders?.find((o) => o.id === ord.id)?.balance).toBe(10);
    const entered = next.renewals.find((r) => r.studentId === target.id);
    expect(entered?.status).toBe("待续费");
    expect(entered?.enteredBalance).toBe(10);
  });
});
