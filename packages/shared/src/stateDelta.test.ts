import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { applyStateDelta, mergeCollectionDeltas, type StateDelta } from "./stateDelta";

describe("stateDelta", () => {
  it("applies prepend, append, update, delete, and settings patch while preserving untouched refs", () => {
    const base = { ...createSeed(), revision: 10 };
    const firstLesson = base.lessons[0]!;
    const secondLesson = base.lessons[1]!;
    const addedLesson = { ...firstLesson, id: "lesson-new-1", time: "21:30" };
    const prependedTask = { ...base.tasks[0], id: "task-prepended-1", title: "置顶任务" };
    const editedLesson = { ...secondLesson, note: "delta updated" };

    const delta: StateDelta = {
      mode: "delta",
      baseRevision: 10,
      revision: 11,
      payrollRevision: 3,
      scopeHash: "abc123",
      language: "en",
      settingsPatch: { connection: "已连接" },
      collections: {
        lessons: {
          prepended: [],
          appended: [addedLesson],
          updated: [editedLesson],
          removedIds: [firstLesson.id],
        },
        tasks: {
          prepended: [prependedTask],
          appended: [],
          updated: [],
          removedIds: [],
        },
      },
    };

    const next = applyStateDelta(base, delta);
    expect(next.revision).toBe(11);
    expect(next.language).toBe("en");
    expect(next.connection).toBe("已连接");
    // Untouched collections MUST keep exact reference equality
    expect(next.students).toBe(base.students);
    expect(next.teachers).toBe(base.teachers);
    expect(next.orders).toBe(base.orders);
    // Touched collections match exact ordering & content
    expect(next.lessons.some((l) => l.id === firstLesson.id)).toBe(false);
    expect(next.lessons.find((l) => l.id === secondLesson.id)?.note).toBe("delta updated");
    expect(next.lessons.at(-1)?.id).toBe("lesson-new-1");
    expect(next.tasks[0]?.id).toBe("task-prepended-1");
    expect(next.tasks.length).toBe(base.tasks.length + 1);
  });

  it("throws on revision mismatch so client falls back to full sync", () => {
    const base = { ...createSeed(), revision: 5 };
    expect(() =>
      applyStateDelta(base, {
        mode: "delta",
        baseRevision: 4,
        revision: 6,
        payrollRevision: 1,
        scopeHash: "s",
        collections: {},
      }),
    ).toThrow(/mismatch/);
  });

  it("merges multi-revision deltas cleanly including create->update->delete transitions", () => {
    const base = { ...createSeed(), revision: 1 };
    const l0 = base.lessons[0]!;
    const createdA = { ...l0, id: "l-a", note: "v1" };
    const createdB = { ...l0, id: "l-b", note: "b1" };
    const merged = mergeCollectionDeltas("lessons", [
      { prepended: [createdA], appended: [createdB], updated: [], removedIds: [] },
      { prepended: [], appended: [], updated: [{ ...createdA, note: "v2" }], removedIds: ["l-b"] },
    ]);
    expect(merged).not.toBeNull();
    const after = applyStateDelta(base, {
      mode: "delta",
      baseRevision: 1,
      revision: 3,
      payrollRevision: 1,
      scopeHash: "s",
      collections: { lessons: merged! },
    });
    expect(after.lessons[0]?.id).toBe("l-a");
    expect(after.lessons[0]?.note).toBe("v2");
    expect(after.lessons.some((l) => l.id === "l-b")).toBe(false);
  });
});
