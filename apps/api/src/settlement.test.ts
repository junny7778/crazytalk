import { describe, expect, it } from "vitest";
import { createSeed } from "../../../packages/shared/src/seed";
import {
  computeSettlementTransition,
  findInClassAlertCandidateIds,
  IN_CLASS_NO_SHOW_DELAY_MS,
  type InClassMapping,
} from "./settlement";

function setupLiveLessonState() {
  const state = createSeed();
  const base = state.lessons[0]!;
  state.lessons = [
    {
      ...base,
      id: "l-live-1",
      date: "2026-11-01",
      time: "18:00",
      duration: 25,
      status: "未开始",
      sync: "已同步",
      attendance: "正常",
      teacherIn: "",
      studentIn: "",
      classInAttendanceReceived: false,
      attendanceMessages: undefined,
    },
  ];
  state.teacherCheckIns = [];
  state.feedback = [];
  const start = Date.parse("2026-11-01T18:00:00+08:00");
  const mappings = new Map<string, InClassMapping>([
    [
      "l-live-1",
      {
        lessonId: "l-live-1",
        classId: "cls-1",
        teacherUid: "t-uid-1",
        studentUid: "s-uid-1",
      },
    ],
  ]);
  return { state, start, mappings };
}

describe("课中开课满 1 分钟未进教室定时扫描", () => {
  it("常量口径为 1 分钟，开课不足 1 分钟时不触发", () => {
    expect(IN_CLASS_NO_SHOW_DELAY_MS).toBe(60_000);
    const { state, start, mappings } = setupLiveLessonState();
    const at59s = start + 59_000;
    expect(findInClassAlertCandidateIds(state, at59s)).toEqual([]);
    const after59s = computeSettlementTransition(state, at59s, mappings);
    expect(after59s.lessons[0]?.attendanceMessages).toBeUndefined();
  });

  it("已同步且绑定 ClassIn UID 的课节开课满 1 分钟无人进教室时触发双方待办", () => {
    const { state, start, mappings } = setupLiveLessonState();
    const at60s = start + 60_000;
    expect(findInClassAlertCandidateIds(state, at60s)).toEqual(["l-live-1"]);
    const after60s = computeSettlementTransition(state, at60s, mappings);
    expect(after60s.lessons[0]?.attendanceMessages?.老师).toBe(
      new Date(at60s).toISOString(),
    );
    expect(after60s.lessons[0]?.attendanceMessages?.学员).toBe(
      new Date(at60s).toISOString(),
    );
  });

  it("仅未进教室的一方触发提醒，已实时进入教室的一方不误报", () => {
    const { state, start, mappings } = setupLiveLessonState();
    state.lessons[0]!.teacherIn = "17:59";
    const at90s = start + 90_000;
    const after90s = computeSettlementTransition(state, at90s, mappings);
    expect(after90s.lessons[0]?.attendanceMessages?.老师).toBeUndefined();
    expect(after90s.lessons[0]?.attendanceMessages?.学员).toBe(
      new Date(at90s).toISOString(),
    );
  });

  it("未同步、缺少映射或已下课的课节不触发课中未到堂提醒", () => {
    const { state, start, mappings } = setupLiveLessonState();
    const at60s = start + 60_000;

    const unsynced = structuredClone(state);
    unsynced.lessons[0]!.sync = "未同步";
    expect(findInClassAlertCandidateIds(unsynced, at60s)).toEqual([]);

    const missingUidMap = new Map<string, InClassMapping>([
      [
        "l-live-1",
        {
          lessonId: "l-live-1",
          classId: "cls-1",
          teacherUid: null,
          studentUid: "s-uid-1",
        },
      ],
    ]);
    const onlyStudent = computeSettlementTransition(state, at60s, missingUidMap);
    expect(onlyStudent.lessons[0]?.attendanceMessages?.老师).toBeUndefined();
    expect(onlyStudent.lessons[0]?.attendanceMessages?.学员).toBeTruthy();

    const afterEnd = start + 25 * 60_000;
    expect(findInClassAlertCandidateIds(state, afterEnd)).toEqual([]);
    const ended = computeSettlementTransition(state, afterEnd, mappings);
    expect(ended.lessons[0]?.attendanceMessages).toBeUndefined();
  });
});
