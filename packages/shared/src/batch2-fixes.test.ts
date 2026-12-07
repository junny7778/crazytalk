import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { getStudentSummary } from "./studentSummary";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Batch 2 G1: 学员摘要当前教材与档案绑定同步", () => {
  it("历史学员仅设置 materialIds 而 material 为空时，摘要可回填目录教材名", () => {
    const data = createSeed();
    const student = data.students[0];
    data.reports = data.reports.filter((r) => r.studentId !== student.id);
    student.material = "";
    student.materialIds = ["m1"];

    const bookName = data.catalog.find((c) => c.id === "m1" && c.type === "教材")!.name;
    expect(getStudentSummary(data, student.id).progress.material).toBe(bookName);
  });

  it("更新学员教材 materialIds 时同步 student.material，且在切换后覆盖旧课后报告教材", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T10:00:00+08:00"));
    const data = createSeed();
    const student = data.students[0];
    const m1 = data.catalog.find((c) => c.id === "m1" && c.type === "教材")!.name;
    const m2 = data.catalog.find((c) => c.id === "m2" && c.type === "教材")!.name;
    student.material = m1;
    student.materialIds = ["m1"];
    data.reports = [
      {
        id: "old-rep-g1",
        studentId: student.id,
        teacherId: student.teacherId,
        lessonId: data.lessons.find((l) => l.studentId === student.id)!.id,
        date: "2026-11-01",
        material: m1,
        from: "p1",
        to: "p5",
        rating: 0,
        comment: "",
        suggestedLevel: "",
      },
    ];

    const updated = transition(data, {
      type: "student.details.update",
      id: student.id,
      patch: { materialIds: ["m2"] },
      expected: { materialIds: ["m1"] },
    }).data;

    expect(updated.students.find((s) => s.id === student.id)!.material).toBe(m2);
    expect(getStudentSummary(updated, student.id).progress.material).toBe(m2);
  });
});
