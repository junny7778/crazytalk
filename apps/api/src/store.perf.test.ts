import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { allocateSparsePositions, invalidateStateSnapshot, readState, writeState } from "./store";
import { createSeed } from "../../../packages/shared/src/seed";
import type { DemoState } from "../../../packages/shared/src/model";

function loadApiEnvDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.resolve(process.cwd(), "apps/api/.env");
  const localEnvPath = path.resolve(process.cwd(), ".env");
  for (const candidate of [envPath, localEnvPath]) {
    if (!existsSync(candidate)) continue;
    const text = readFileSync(candidate, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^DATABASE_URL=(?:"([^"]*)"|'([^']*)'|(.*))$/);
      if (match) {
        return (match[1] ?? match[2] ?? match[3] ?? "").trim();
      }
    }
  }
  return undefined;
}

describe("allocateSparsePositions", () => {
  it("preserves existing row positions on prepend (unshift)", () => {
    const oldPos = new Map([
      ["e1", 100],
      ["e2", 200],
      ["e3", 300],
    ]);
    const rows = [{ id: "e0" }, { id: "e1" }, { id: "e2" }, { id: "e3" }];
    const res = allocateSparsePositions("events", rows, oldPos);
    expect(res.rebalanced).toBe(false);
    expect(res.positions).toEqual([99, 100, 200, 300]);
  });

  it("preserves existing row positions on append (push)", () => {
    const oldPos = new Map([
      ["e1", 10],
      ["e2", 20],
    ]);
    const rows = [{ id: "e1" }, { id: "e2" }, { id: "e3" }, { id: "e4" }];
    const res = allocateSparsePositions("events", rows, oldPos);
    expect(res.rebalanced).toBe(false);
    expect(res.positions).toEqual([10, 20, 21, 22]);
  });

  it("keeps surviving row positions untouched when rows are deleted", () => {
    const oldPos = new Map([
      ["a", 0],
      ["b", 1024],
      ["c", 2048],
    ]);
    const res = allocateSparsePositions("students", [{ id: "a" }, { id: "c" }], oldPos);
    expect(res.rebalanced).toBe(false);
    expect(res.positions).toEqual([0, 2048]);
  });

  it("inserts into sparse gap without moving neighbors", () => {
    const oldPos = new Map([
      ["a", 0],
      ["c", 1024],
    ]);
    const res = allocateSparsePositions(
      "lessons",
      [{ id: "a" }, { id: "b" }, { id: "c" }],
      oldPos,
    );
    expect(res.rebalanced).toBe(false);
    expect(res.positions[0]).toBe(0);
    expect(res.positions[2]).toBe(1024);
    expect(res.positions[1]).toBe(512);
  });

  it("rebalances cleanly when tight gap, reorder, or int32 bound is hit", () => {
    // Tight gap (span === 1 for 1 inserted item)
    const tight = allocateSparsePositions(
      "lessons",
      [{ id: "a" }, { id: "b" }, { id: "c" }],
      new Map([
        ["a", 10],
        ["c", 11],
      ]),
    );
    expect(tight.rebalanced).toBe(true);
    expect(tight.positions).toEqual([0, 1024, 2048]);

    // Reorder
    const reordered = allocateSparsePositions(
      "lessons",
      [{ id: "b" }, { id: "a" }],
      new Map([
        ["a", 0],
        ["b", 1024],
      ]),
    );
    expect(reordered.rebalanced).toBe(true);
    expect(reordered.positions).toEqual([0, 1024]);

    // Duplicate IDs
    const dup = allocateSparsePositions(
      "lessons",
      [{ id: "a" }, { id: "a" }],
      new Map([["a", 0]]),
    );
    expect(dup.rebalanced).toBe(true);
    expect(dup.positions).toEqual([0, 1024]);

    // Near INT32 min on prepend
    const nearMin = allocateSparsePositions(
      "events",
      [{ id: "new" }, { id: "old" }],
      new Map([["old", -2_000_000_000]]),
    );
    expect(nearMin.rebalanced).toBe(true);
    expect(nearMin.positions).toEqual([0, 1024]);
  });
});

const rawBaseDbUrl = loadApiEnvDatabaseUrl();

describe.skipIf(!rawBaseDbUrl)("store Postgres sparse write round-trip", () => {
  let isolatedSchema = "";
  let isolatedUrl = "";
  let prevDbUrl: string | undefined;

  beforeAll(() => {
    const url = new URL(rawBaseDbUrl!);
    isolatedSchema = "perf_test_" + randomUUID().replaceAll("-", "").slice(0, 12);
    url.searchParams.set("schema", isolatedSchema);
    isolatedUrl = url.href;
    prevDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = isolatedUrl;
    const apiDir = path.resolve(process.cwd(), "apps/api");
    execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
      cwd: apiDir,
      env: { ...process.env, DATABASE_URL: isolatedUrl },
      stdio: "pipe",
    });
  }, 60_000);

  afterAll(async () => {
    if (isolatedSchema) {
      const { PrismaClient } = await import("@prisma/client");
      const cleanupClient = new PrismaClient({ datasourceUrl: rawBaseDbUrl });
      try {
        await cleanupClient.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
      } finally {
        await cleanupClient.$disconnect();
      }
    }
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it("prepends 1 event while preserving old positions and exact order on DB reload", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: isolatedUrl });
    try {
      invalidateStateSnapshot();
      const seed = createSeed();
      await prisma.$transaction(async (tx) => {
        const before = await readState(tx);
        const seedWithEvents: DemoState = {
          ...before,
          teachers: seed.teachers,
          students: seed.students,
          events: seed.events.slice(0, 5),
        };
        await writeState(tx, seedWithEvents, before);
      });

      const beforeReload = await prisma.$transaction((tx) => readState(tx));
      const basePositions = await prisma.$queryRawUnsafe<{ id: string; position: number }[]>(
        'SELECT id, position FROM "Event" ORDER BY position ASC',
      );
      expect(basePositions.map((r) => r.id)).toEqual(seed.events.slice(0, 5).map((e) => e.id));

      const prependedEvent = {
        ...beforeReload.events[0],
        id: "ev_prepended_1",
        content: "Prepended sparse row",
      };
      const nextState: DemoState = {
        ...beforeReload,
        events: [prependedEvent, ...beforeReload.events],
      };

      const writeRes = await prisma.$transaction((tx) =>
        writeState(tx, nextState, beforeReload),
      );
      expect(writeRes.changed).toBe(true);

      const afterPositions = await prisma.$queryRawUnsafe<{ id: string; position: number }[]>(
        'SELECT id, position FROM "Event" ORDER BY position ASC',
      );
      expect(afterPositions.map((r) => r.id)).toEqual(nextState.events.map((e) => e.id));
      // Surviving rows must keep their exact original DB position!
      expect(afterPositions.slice(1).map((r) => r.position)).toEqual(
        basePositions.map((r) => r.position),
      );

      invalidateStateSnapshot();
      const finalReload = await prisma.$transaction((tx) => readState(tx));
      expect(finalReload.events.map((e) => e.id)).toEqual(nextState.events.map((e) => e.id));
    } finally {
      invalidateStateSnapshot();
      await prisma.$disconnect();
    }
  });
});
