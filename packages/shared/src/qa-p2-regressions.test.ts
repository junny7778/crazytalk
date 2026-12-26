import { describe, expect, it } from "vitest";
import { formatFeedbackDateShort } from "./studentFeedback";
import { formatBeijingDateTime } from "./clock";
import { resolveTeacherMessageTopic } from "./teacherMessageLocale";

describe("QA-25: 北京时间跨零点格式化统一（00:00-07:59 不错位一天）", () => {
  it("2026-12-15T17:30:00.000Z (= 北京时间 2026-12-16 01:30) 正确输出 12/16 与 2026-12-16", () => {
    const utcCrossMidnight = "2026-12-15T17:30:00.000Z";
    expect(formatFeedbackDateShort(utcCrossMidnight, "zh")).toBe("12/16");
    expect(formatFeedbackDateShort(utcCrossMidnight, "en")).toBe("Dec 16");
    expect(formatBeijingDateTime(utcCrossMidnight).slice(0, 16)).toBe(
      "2026-12-16 01:30",
    );
    expect(formatBeijingDateTime(utcCrossMidnight).slice(0, 10)).toBe(
      "2026-12-16",
    );
    // 纯日期 YYYY-MM-DD 保持原样不变
    expect(formatFeedbackDateShort("2026-12-16", "zh")).toBe("12/16");
  });
});

describe("QA-26: 紧急加课通知（临近/首节前/无课日）正确归类为 schedule", () => {
  it("三类紧急加课中英文历史与新消息均归类为 schedule", () => {
    const cases = [
      {
        title: "【临近加课】新课程安排",
        titleEn: "[Urgent] New Lesson Scheduled",
      },
      {
        title: "【首节前加课】新课程安排",
        titleEn: "[Earlier Start] New Lesson Scheduled",
      },
      {
        title: "【无课日加课】新课程安排",
        titleEn: "[New Booking] New Lesson Scheduled",
      },
    ];
    for (const c of cases) {
      expect(
        resolveTeacherMessageTopic({
          category: "academic",
          title: c.title,
          titleEn: c.titleEn,
          targetPath: "/schedule",
        }),
      ).toBe("schedule");
      // 仅凭英文标题（历史消息兼容）
      expect(
        resolveTeacherMessageTopic({
          category: "academic",
          title: "custom",
          titleEn: c.titleEn,
          targetPath: "/schedule",
        }),
      ).toBe("schedule");
    }
  });
});
