import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Batch 3 L1: 锁定档期操作日志时间格式化", () => {
  it("L1: 锁定档期事件展示北京时间 YYYY-MM-DD HH:mm 而非原始 UTC ISO 字符串", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T08:00:00.000Z"));
    const data = createSeed();
    data.lessons = [];
    data.leaves = [];
    const student = data.students[0];
    const teacher = data.teachers[0];
    teacher.status = "在职";
    teacher.trained = true;
    teacher.availability = [{ day: 1, start: "18:00", end: "22:00" }];
    student.materialIds = teacher.materialIds?.slice(0, 1) ?? ["m1"];

    const res = transition(data, {
      type: "slot.lock",
      studentId: student.id,
      duration: 25,
      slots: [{ teacherId: teacher.id, date: "2026-12-14", time: "19:00" }],
      expiresAt: "2026-12-07T09:17:58.981Z",
    });

    const lockEvent = res.data.events[0];
    expect(lockEvent.type).toBe("锁定档期");
    expect(lockEvent.content).toContain("2026-12-07 17:17");
    expect(lockEvent.content).not.toContain("T09:17");
    expect(lockEvent.content).not.toContain("Z");
  });
});
