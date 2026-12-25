import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { scopeState } from "./access";
import { emptyStudentProfile } from "./model";
import {
  formatVisitStarsText,
  matchesVisitFilter,
  migrateStudentVisitSummaries,
  monthCycleKey,
  normalizeVisitTags,
  resolveStudentCycleVisit,
  visitEventTags,
} from "./studentVisits";

describe("月度回访与标签汇总筛选", () => {
  it("createSeed 自动回填历史回访事件到月度 visitSummary", () => {
    const seed = createSeed();
    expect(seed.students[0].visitSummary?.["month:2026-10"]).toMatchObject({
      stars: 4,
      date: "2026-10-29",
      eventId: "ev1",
      count: 1,
    });
  });

  it("service.add 按月度第一层级双写星级与手动标签，并保持不可变性", () => {
    const base = createSeed();
    const s2 = base.students[1];
    const snapshotBefore = structuredClone(s2);

    // 1. 2026-10 勾选「首周」综合 3 星、上课状态 5 星（上课状态为 5 星但不触发截图必填）
    const r1 = transition(base, {
      type: "service.add",
      studentId: s2.id,
      month: "2026-10",
      tags: ["首周"],
      stars: 3,
      classStatusStars: 5,
      content: "首周沟通正常",
      operator: "Rita",
    }).data;

    expect(base.students[1]).toEqual(snapshotBefore);
    expect(r1.events[0].visit).toMatchObject({
      stars: 3,
      classStatusStars: 5,
    });
    expect(r1.students[1].visitSummary?.["month:2026-10"]).toMatchObject({
      stars: 3,
      classStatusStars: 5,
      tags: ["首周"],
      count: 1,
      operator: "Rita",
    });
    expect(resolveStudentCycleVisit(r1.students[1], "month:2026-10")).toMatchObject({
      kind: "system",
      stars: 3,
      classStatusStars: 5,
    });

    // 2. 同月再次回访并多选标签（续费跟进、首月 -> 按标准顺序保序为 首月、续费跟进）
    const r2 = transition(r1, {
      type: "service.add",
      studentId: s2.id,
      month: "2026-10",
      tags: ["续费跟进", "首月"],
      stars: 4,
      content: "再次回访确认满意",
      operator: "Wendy",
    }).data;
    expect(r2.students[1].visitSummary?.["month:2026-10"]).toMatchObject({
      stars: 4,
      tags: ["首月", "续费跟进"],
      count: 2,
      operator: "Wendy",
    });
    expect(formatVisitStarsText(1, ["首周"])).toBe("1星（首周）");
    expect(formatVisitStarsText(4, ["续费跟进", "首月"])).toBe("4星（首月、续费跟进）");
    expect(formatVisitStarsText(4)).toBe("4星");

    // 3. 补录 2026-09 不选标签
    const r3 = transition(r2, {
      type: "service.add",
      studentId: s2.id,
      month: "2026-09",
      stars: 4,
      content: "补录9月月度回访",
    }).data;
    expect(r3.events[0].visit?.month).toBe("2026-09");
    expect(r3.students[1].visitSummary?.["month:2026-09"]).toMatchObject({
      stars: 4,
      count: 1,
    });
    expect(r3.students[1].visitSummary?.["month:2026-09"]?.tags).toBeUndefined();

    // 4. 无效标签拒绝保存
    expect(() =>
      transition(r3, {
        type: "service.add",
        studentId: s2.id,
        month: "2026-10",
        tags: ["不存在的标签"],
        stars: 3,
        content: "非法标签",
      }),
    ).toThrow("包含无效的回访标签");
  });

  it("migrateStudentVisitSummaries 清理旧固定节点 key 并统一归入月度与标签，保持幂等", () => {
    const seed = createSeed();
    const targetId = seed.students[0].id;
    seed.events.unshift({
      id: "ev-legacy-stage",
      studentId: targetId,
      teacherId: "t1",
      date: "2026-09-12",
      type: "回访",
      content: "首三节 · 4 星 · 旧节点数据",
      operator: "Rita",
      visit: {
        stage: "首三节",
        stars: 4,
        text: "旧节点数据",
        evidence: "",
      },
    });
    seed.students[0].visitSummary = {
      首三节: { stars: 4, date: "2026-09-12", eventId: "ev-legacy-stage", count: 1, operator: "Rita" },
    };
    expect(migrateStudentVisitSummaries(seed)).toBe(true);
    const updatedSummary = seed.students.find((s) => s.id === targetId)?.visitSummary;
    expect(updatedSummary?.["首三节"]).toBeUndefined();
    expect(updatedSummary?.["month:2026-09"]).toMatchObject({
      stars: 4,
      tags: ["首周"],
      eventId: "ev-legacy-stage",
    });
    expect(updatedSummary?.["month:2026-10"]?.stars).toBe(4);
    expect(migrateStudentVisitSummaries(seed)).toBe(false);
  });

  it("resolveStudentCycleVisit 与 matchesVisitFilter 支持系统/重导入带标签星级及星级+标签组合筛选", () => {
    const learner = {
      ...createSeed().students[0],
      visitSummary: {
        "month:2026-10": {
          stars: 1,
          tags: ["首周"],
          date: "2026-10-30",
          eventId: "ev-new",
          count: 1,
          operator: "Rita",
        },
      },
      roster: {
        key: "k1",
        row: 3,
        fields: {
          "8月": "2星（换老师后首周）",
          "9月": "未回复",
          "10月": "3星",
        },
      },
    };
    expect(resolveStudentCycleVisit(learner, "month:2026-10")).toMatchObject({
      kind: "system",
      stars: 1,
      tags: ["首周"],
    });
    expect(resolveStudentCycleVisit(learner, monthCycleKey("2026-08"))).toEqual({
      kind: "legacy_star",
      stars: 2,
      tags: ["换老师后首周"],
      raw: "2星（换老师后首周）",
    });
    expect(resolveStudentCycleVisit(learner, monthCycleKey("2026-09"))).toEqual({
      kind: "legacy_text",
      raw: "未回复",
    });

    expect(matchesVisitFilter(learner, monthCycleKey("2026-10"), ["1"], ["首周"])).toBe(true);
    expect(matchesVisitFilter(learner, monthCycleKey("2026-10"), ["1"], ["首月"])).toBe(false);
    expect(matchesVisitFilter(learner, monthCycleKey("2026-10"), [], ["首周"])).toBe(true);
    expect(matchesVisitFilter(learner, monthCycleKey("2026-08"), ["2"], ["换老师后首周"])).toBe(true);
    expect(matchesVisitFilter(learner, monthCycleKey("2026-09"), ["unvisited"])).toBe(true);
    expect(matchesVisitFilter(learner, monthCycleKey("2026-09"), [], ["首周"])).toBe(false);
  });

  it("scopeState 对教师及无学员查看权限角色隐藏 visitSummary", () => {
    const seed = createSeed();
    seed.accounts.push({
      id: "acc-teacher-1",
      name: seed.teachers[0].name,
      phone: "",
      roleId: "teacher",
      teacherId: seed.teachers[0].id,
      scope: "全部",
      enabled: true,
    });
    const teacherScoped = scopeState(seed, {
      accountId: "acc-teacher-1",
      roleId: "teacher",
      teacherId: seed.teachers[0].id,
      name: seed.teachers[0].name,
    });
    expect(teacherScoped.students.every((s) => s.visitSummary === undefined)).toBe(true);

    const limitedRoleId = "limited-no-student-view";
    seed.roles.push({
      id: limitedRoleId,
      name: "受限角色",
      description: "",
      scope: "全部",
      permissions: ["feedback.view"],
    });
    seed.accounts.push({
      id: "acc-limited",
      name: "受限账号",
      phone: "",
      roleId: limitedRoleId,
      scope: "全部",
      enabled: true,
    });
    const noViewScoped = scopeState(seed, {
      accountId: "acc-limited",
      roleId: limitedRoleId,
      name: "受限账号",
    });
    expect(noViewScoped.students.every((s) => s.visitSummary === undefined)).toBe(true);
  });

  it("student.import update 模式保留现有 visitSummary", () => {
    const seed = createSeed();
    const target = seed.students[0];
    expect(target.visitSummary?.["month:2026-10"]?.stars).toBe(4);
    const updated = transition(seed, {
      type: "student.import",
      mode: "update",
      students: [
        {
          ...emptyStudentProfile(),
          importStudentId: target.id,
          name: target.name,
          chineseName: target.chineseName,
          englishName: target.englishName,
          owner: target.owner,
          teacherId: target.teacherId,
          teacherName: target.teacherName,
          orderStatus: target.orderStatus,
          status: target.status,
          roster: { key: "k", row: 2, fields: { 学生: target.name, "10月": "2星" } },
        },
      ],
    }).data;
    expect(updated.students[0].visitSummary?.["month:2026-10"]?.stars).toBe(4);
  });

  it("支持「每月」标签规范化与格式化，且不回填历史未打标「月度回访」", () => {
    expect(normalizeVisitTags(["每月", "首周"])).toEqual(["首周", "每月"]);
    expect(formatVisitStarsText(5, ["每月"])).toBe("5星（每月）");
    expect(visitEventTags({ visit: { stage: "月度回访" } })).toEqual([]);
  });
});
