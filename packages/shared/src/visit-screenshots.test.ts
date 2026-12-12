import { describe, it, expect } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { commandSchema } from "./commandSchema";
import { stateSchema, visitScreenshots, type FeedbackScreenshot } from "./model";

const sampleShot = (id: string, name = "截图.png"): FeedbackScreenshot => ({
  id,
  name,
  dataUrl: "data:image/jpeg;base64,/9j/2Q==",
});

describe("回访星级与多图截图校验", () => {
  it("1、2、5 星回访缺少截图时拒绝保存", () => {
    const seed = createSeed();
    const studentId = seed.students[0].id;
    for (const stars of [1, 2, 5]) {
      expect(() =>
        transition(seed, {
          type: "service.add",
          studentId,
          stage: "首三节",
          stars,
          content: "沟通家长反馈",
        }),
      ).toThrow("1、2、5 星回访请至少上传 1 张反馈截图");
    }
  });

  it("3、4 星回访无截图可正常保存", () => {
    const seed = createSeed();
    const studentId = seed.students[0].id;
    for (const stars of [3, 4]) {
      const result = transition(seed, {
        type: "service.add",
        studentId,
        stage: "月度跟进",
        stars,
        content: `${stars}星回访内容`,
      });
      expect(result.data.events[0].visit).toMatchObject({
        stars,
        stage: "月度跟进",
        text: `${stars}星回访内容`,
        evidence: "",
      });
      expect(visitScreenshots(result.data.events[0].visit)).toEqual([]);
    }
  });

  it("5 星回访携带最多 3 张截图时可正常保存并通过 stateSchema 校验", () => {
    const seed = createSeed();
    const studentId = seed.students[0].id;
    const screenshots = [
      sampleShot("s1", "图1.png"),
      sampleShot("s2", "图2.png"),
      sampleShot("s3", "图3.png"),
    ];
    const parsedCmd = commandSchema.parse({
      type: "service.add",
      studentId,
      stage: "首三节",
      stars: 5,
      content: "家长非常满意",
      screenshots,
    });
    const result = transition(seed, parsedCmd);
    const savedVisit = result.data.events[0].visit;
    expect(savedVisit?.screenshots).toHaveLength(3);
    expect(savedVisit?.evidence).toBe(screenshots[0].dataUrl);
    const reparsed = stateSchema.parse(JSON.parse(JSON.stringify(result.data)));
    expect(visitScreenshots(reparsed.events[0].visit)).toHaveLength(3);
  });

  it("commandSchema 拒绝超过 3 张回访截图", () => {
    const seed = createSeed();
    const parsed = commandSchema.safeParse({
      type: "service.add",
      studentId: seed.students[0].id,
      stars: 5,
      content: "超过上限",
      screenshots: [
        sampleShot("1"),
        sampleShot("2"),
        sampleShot("3"),
        sampleShot("4"),
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it("visitScreenshots 兼容新 screenshots 数组与旧单图 evidence", () => {
    expect(
      visitScreenshots({
        stars: 5,
        stage: "首三节",
        text: "旧数据",
        evidence: "data:image/png;base64,AAAA",
      }),
    ).toEqual([
      {
        id: "visit-evidence-legacy",
        name: "回访截图",
        dataUrl: "data:image/png;base64,AAAA",
      },
    ]);
    expect(
      visitScreenshots({
        stars: 5,
        stage: "首三节",
        text: "新数据",
        evidence: "data:image/png;base64,OLD",
        screenshots: [sampleShot("new-1", "新图.png")],
      }),
    ).toEqual([sampleShot("new-1", "新图.png")]);
  });
});
