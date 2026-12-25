import { describe, expect, it } from "vitest";
import { configureDemoClock } from "./clock";
import { assertCommandAccess } from "./access";
import {
  addDays,
  createSeed,
  evaluateBatchCancelLessons,
  getScheduleCredits,
  getStudentSummary,
  transition,
  type Lesson,
} from "./index";

function makeBatchFixture() {
  configureDemoClock();
  const data = createSeed();
  data.lessons = [];
  data.leaves = [];
  data.teacherMessages = [];
  data.events = [];
  const student = data.students[0];
  student.status = "在读";
  student.balance = 20;
  data.orders = [];
  const teacher = data.teachers[0];
  teacher.status = "在职";

  const makeLesson = (
    id: string,
    date: string,
    time: string,
    overrides: Partial<Lesson> = {},
  ): Lesson => ({
    id,
    studentId: student.id,
    teacherId: teacher.id,
    date,
    time,
    duration: 25,
    kind: "固定课",
    status: "未开始",
    attendance: "正常",
    deducted: false,
    plannedUnits: 1,
    sync: "已同步",
    syncReason: "",
    material: student.material,
    note: "",
    teacherIn: "",
    teacherOut: "",
    studentIn: "",
    studentOut: "",
    leaveFlag: false,
    conflict: false,
    ...overrides,
  });

  // 2026-11-23 is Monday; 2026-11-25 is Wednesday; 2026-11-27 is Friday
  // 3 weekly fixed slots across 4 weeks = 12 lessons (Mon / Wed / Fri 19:00)
  for (let w = 0; w < 4; w++) {
    data.lessons.push(
      makeLesson(`mon-${w}`, addDays("2026-11-23", w * 7), "19:00"),
      makeLesson(`wed-${w}`, addDays("2026-11-25", w * 7), "19:00"),
      makeLesson(`fri-${w}`, addDays("2026-11-27", w * 7), "19:00"),
    );
  }
  return { data, student, teacher, makeLesson };
}

describe("批量取消课程 (lesson.cancelBatch)", () => {
  it("按固定时段批量取消全部周五 19:00 课次：释放课时占用、更新固定上课时间、仅发 1 条合并老师通知", () => {
    const { data, student, teacher } = makeBatchFixture();
    const beforeCredits = getScheduleCredits(data, student.id, 0, 1);
    expect(beforeCredits.reserved).toBe(12);
    expect(beforeCredits.available).toBe(8);

    const fridayIds = ["fri-0", "fri-1", "fri-2", "fri-3"];
    const evaluation = evaluateBatchCancelLessons(data, fridayIds);
    expect(evaluation.eligible).toHaveLength(4);
    expect(evaluation.blocked).toHaveLength(0);
    expect(evaluation.totalReleasedUnits).toBe(4);
    expect(evaluation.slotGroups).toEqual([
      {
        studentId: student.id,
        teacherId: teacher.id,
        weekday: 5,
        time: "19:00",
        count: 4,
        firstDate: "2026-11-27",
        lastDate: "2026-12-18",
        releasedUnits: 4,
        lessonIds: fridayIds,
      },
    ]);

    const res = transition(data, {
      type: "lesson.cancelBatch",
      ids: fridayIds,
      responsibility: "学员",
      kind: "换时间",
      outcomeCategory: "change_time",
      reason: "学员每周由 3 节改为 2 节，取消周五 19:00",
    });

    expect(res.message).toContain("已批量取消 4 节课程");
    expect(res.message).toContain("已释放 4 课时占用");

    const next = res.data;
    for (const id of fridayIds) {
      const item = next.lessons.find((l) => l.id === id)!;
      expect(item.status).toBe("已取消");
      expect(item.deducted).toBe(false);
      expect(item.outcome?.category).toBe("change_time");
    }
    // 周一、周三共 8 节保持未开始
    expect(next.lessons.filter((l) => l.status === "未开始")).toHaveLength(8);

    // 占用课时释放 4 课时
    const afterCredits = getScheduleCredits(next, student.id, 0, 1);
    expect(afterCredits.reserved).toBe(8);
    expect(afterCredits.available).toBe(12);

    // 学员固定上课时间自动变为周一、三
    const summary = getStudentSummary(next, student.id);
    expect(summary.scheduleText).toBe("每周一、三 19:00");

    // 按「老师 + 学员」合并发送 1 条站内通知，不刷屏 4 条
    expect(next.teacherMessages).toHaveLength(1);
    expect(next.teacherMessages![0]).toMatchObject({
      teacherId: teacher.id,
      title: "批量取消课程通知",
    });
    expect(next.teacherMessages![0].body).toContain("4 节课程");
    expect(next.teacherMessages![0].body).toContain("周五 19:00");
    expect(next.teacherMessages![0].bodyEn).toContain("4 lesson(s) cancelled");
  });

  it("自动识别并跳过不可取消课次（距开课 < 3h、已完课、已取消、停课学员）", () => {
    const { data, student, makeLesson } = makeBatchFixture();
    // DEMO_NOW is 2026-10-31T18:00:00+08:00
    const lt3h = makeLesson("lt-3h", "2026-10-31", "19:30"); // 1.5h away
    const lt20m = makeLesson("lt-20m", "2026-10-31", "18:10"); // 10m away (ClassIn lock)
    const done = makeLesson("done-1", "2026-10-30", "19:00", { status: "已完成" });
    const alreadyCancelled = makeLesson("cancelled-1", "2026-12-25", "19:00", {
      status: "已取消",
    });
    const stoppedStudent = data.students[1];
    stoppedStudent.status = "停课";
    const stoppedLesson = makeLesson("stopped-1", "2026-12-04", "19:00", {
      studentId: stoppedStudent.id,
    });
    data.lessons.push(lt3h, lt20m, done, alreadyCancelled, stoppedLesson);

    const evaluation = evaluateBatchCancelLessons(data, [
      "fri-0",
      "fri-1",
      lt3h.id,
      lt20m.id,
      done.id,
      alreadyCancelled.id,
      stoppedLesson.id,
    ]);

    expect(evaluation.eligible.map((l) => l.id)).toEqual(["fri-0", "fri-1"]);
    expect(evaluation.blocked).toHaveLength(5);
    expect(evaluation.blocked.find((b) => b.lessonId === lt3h.id)?.reason).toContain("不足 3 小时");
    expect(evaluation.blocked.find((b) => b.lessonId === lt20m.id)?.reason).toContain("锁定期");
    expect(evaluation.blocked.find((b) => b.lessonId === done.id)?.reason).toContain("已开始或已结束");
    expect(evaluation.blocked.find((b) => b.lessonId === alreadyCancelled.id)?.reason).toContain("已取消");
    expect(evaluation.blocked.find((b) => b.lessonId === stoppedLesson.id)?.reason).toContain("停课");

    const res = transition(data, {
      type: "lesson.cancelBatch",
      ids: ["fri-0", "fri-1", lt3h.id, done.id],
      responsibility: "学员",
      kind: "换时间",
      reason: "调整固定时段",
    });
    expect(res.message).toContain("已批量取消 2 节课程");
    expect(res.message).toContain("已自动跳过 2 节不可取消课程");
    expect(res.data.lessons.find((l) => l.id === "fri-0")?.status).toBe("已取消");
    expect(res.data.lessons.find((l) => l.id === lt3h.id)?.status).toBe("未开始");
    expect(res.data.lessons.find((l) => l.id === done.id)?.status).toBe("已完成");
    expect(student.status).toBe("在读");
  });

  it("权限与数据范围校验拦截无取消权限或越权学员", () => {
    const { data } = makeBatchFixture();
    const readonlyRole = {
      ...data.roles[0],
      id: "readonly-test",
      permissions: ["lesson.view"],
    };
    data.roles.push(readonlyRole);
    const readonlyAccount = {
      ...data.accounts[0],
      id: "u-readonly",
      roleId: readonlyRole.id,
      scope: "全部" as const,
      enabled: true,
    };
    data.accounts.push(readonlyAccount);

    expect(() =>
      assertCommandAccess(
        data,
        { accountId: readonlyAccount.id, roleId: readonlyRole.id, name: readonlyAccount.name },
        {
          type: "lesson.cancelBatch",
          ids: ["fri-0"],
          responsibility: "学员",
          kind: "换时间",
          reason: "测试越权",
        },
      ),
    ).toThrow(/权限/);
  });
});
