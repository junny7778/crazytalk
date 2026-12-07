import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { scopeState } from "./access";
import { formatBeijingClock, formatBeijingDateTime } from "./clock";
import { maskLoginIdentifier } from "./accountPassword";

describe("DEF-003..011 共享域与格式化修复验证", () => {
  it("formatBeijingClock / formatBeijingDateTime 正确将 UTC Z 与偏置时间换算为北京时间 (DEF-003 / DEF-006)", () => {
    expect(formatBeijingClock("2026-12-05T15:15:50.340Z")).toBe("23:15");
    expect(formatBeijingClock("2026-12-05T16:30:00Z")).toBe("00:30");
    expect(formatBeijingClock("2026-12-05T23:15:50+08:00")).toBe("23:15");
    expect(formatBeijingClock("2026-12-05 23:15")).toBe("23:15");
    expect(formatBeijingClock("23:15")).toBe("23:15");

    expect(formatBeijingDateTime("2026-12-05T15:57:35.123Z")).toBe(
      "2026-12-05 23:57:35",
    );
    expect(formatBeijingDateTime("2099-01-01 18:00")).toBe("2099-01-01 18:00");
  });

  it("maskLoginIdentifier 区分手机号、邮箱与用户名脱敏 (DEF-007)", () => {
    expect(maskLoginIdentifier("13812345678")).toBe("138****5678");
    expect(maskLoginIdentifier("Rita668@qq.com")).toBe("Rit***@qq.com");
    expect(maskLoginIdentifier("WangLong778@qq.com")).toBe("Wan***@qq.com");
    expect(maskLoginIdentifier("ab@qq.com")).toBe("a***@qq.com");
    expect(maskLoginIdentifier("stage-admin")).toBe("sta***in");
    expect(maskLoginIdentifier("admin")).toBe("ad***");
    expect(maskLoginIdentifier("")).toBe("—");
  });

  it("差评在「等待判定」状态经 TM 终审后自动流转为「已完成」并对老师端可见，未送审差评保持原状态 (DEF-004)", () => {
    const base = createSeed();
    const t1 = base.teachers.find((t) => t.id === "t1")!;
    base.accounts.push({
      id: "acc-t1-fb",
      name: t1.name,
      phone: "13900001111",
      roleId: "teacher",
      teacherId: t1.id,
      scope: "本人",
      enabled: true,
    });

    // 1. 待TM判定 -> 等待判定 -> TM 终审后变为 已完成，且 teacherId scopeState 可见
    for (const verdictResult of ["处理成功", "处理失败", "无需处理"]) {
      let state = createSeed();
      state.accounts = [...base.accounts];
      const target = state.feedback.find(
        (f) => f.teacherId === t1.id && f.rating === "差评",
      )!;
      target.tmResult = "";
      target.status = "待处理";
      target.customerProgress = "未处理";

      state = transition(state, {
        type: "feedback.customer",
        id: target.id,
        progress: "待TM判定",
        result: "",
        note: "转交 TM 判定",
      }).data;
      expect(
        state.feedback.find((f) => f.id === target.id)?.status,
      ).toBe("等待判定");

      state = transition(state, {
        type: "feedback.tm",
        id: target.id,
        jointVerdict: "二星",
        result: verdictResult,
        date: "2026-10-31",
        note: `TM 结论：${verdictResult}`,
      }).data;

      const updated = state.feedback.find((f) => f.id === target.id)!;
      expect(updated.status).toBe("已完成");
      expect(updated.customerProgress).toBe("已完成");

      const teacherVisible = scopeState(state, {
        accountId: "acc-t1-fb",
        roleId: "teacher",
        teacherId: t1.id,
        name: t1.name,
      });
      expect(teacherVisible.feedback.some((f) => f.id === target.id)).toBe(true);
    }

    // 2. 待补充信息为非终审结果，保持 等待判定
    let holdState = createSeed();
    const holdTarget = holdState.feedback.find(
      (f) => f.teacherId === t1.id && f.rating === "差评",
    )!;
    holdTarget.status = "等待判定";
    holdTarget.customerProgress = "待TM判定";
    holdState = transition(holdState, {
      type: "feedback.tm",
      id: holdTarget.id,
      jointVerdict: "",
      result: "待补充信息",
      date: "",
      note: "请补充视频细节",
    }).data;
    expect(
      holdState.feedback.find((f) => f.id === holdTarget.id)?.status,
    ).toBe("等待判定");
  });
});
