import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Batch 1 S2 & S3: 异常扣课闭环与超时未开始课节人工兜底", () => {
  it("S2: 未开始课节登记 lesson.incident 并决定扣课时，自动转为已完成并记录学员/老师考勤与备注", () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-05T20:00:00+08:00"));
    const data = createSeed();
    const lesson = data.lessons.find((l) => l.status === "未开始")!;
    const student = data.students.find((s) => s.id === lesson.studentId)!;
    student.status = "待排课";
    const beforeBalance = student.balance;
    lesson.note = "";
    delete lesson.studentAttendance;

    const result = transition(data, {
      type: "lesson.incident",
      id: lesson.id,
      reason: "老师迟到",
      minutes: 6,
      note: "核实迟到 6 分钟但完整授课",
      deduct: true,
      units: 1,
      operator: "教务A",
    });

    const updated = result.data.lessons.find((l) => l.id === lesson.id)!;
    const updatedStudent = result.data.students.find((s) => s.id === student.id)!;
    expect(result.message).toBe("课程异常已登记并完成扣课处理");
    expect(updated).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1,
      attendance: "老师迟到",
      teacherAttendance: ["迟到"],
      studentAttendance: ["正常"],
      classInTeacherLateMinutes: 6,
      classInTeacherExceptionMinutes: 6,
      note: "老师迟到：核实迟到 6 分钟但完整授课",
    });
    expect(updatedStudent.balance).toBe(beforeBalance - 1);
    expect(updatedStudent.status).toBe("在读");
    expect(updatedStudent.lastLesson).toBe(lesson.date);
  });

  it("S3: 已超过计划结束时间的未开始课节可通过 lesson.resolve 人工核定完课，未超时课节仍被拦截", () => {
    const data = createSeed();
    const lesson = data.lessons.find((l) => l.status === "未开始")!;
    lesson.date = "2026-11-05";
    lesson.time = "19:00";
    lesson.duration = 25;

    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-05T19:10:00+08:00"));
    expect(() =>
      transition(data, {
        type: "lesson.resolve",
        ids: [lesson.id],
        decision: "扣课",
        conclusion: "正常上课",
        reason: "尚在课前尝试完课",
      }),
    ).toThrow("这节课已经处理，请刷新后查看");

    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-05T19:30:00+08:00"));
    const settled = transition(data, {
      type: "lesson.resolve",
      ids: [lesson.id],
      decision: "扣课",
      conclusion: "正常上课",
      reason: "人工确认已正常完课",
      units: 1,
    });

    const updated = settled.data.lessons.find((l) => l.id === lesson.id)!;
    expect(updated.status).toBe("已完成");
    expect(updated.deducted).toBe(true);
    expect(updated.attendance).toBe("正常");
  });
});
