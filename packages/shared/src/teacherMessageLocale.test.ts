import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import { scanMissingCheckInAlerts } from "./checkIn";
import {
  resolveTeacherMessageText,
  resolveTeacherMessageTopic,
  translateFeedbackVerdictToEn,
  translateSystemReasonToEn,
} from "./teacherMessageLocale";

describe("老师端系统通知中英文适配", () => {
  it("新生成的系统通知同时写入纯中文与英文文案，不再拼接双语标题", () => {
    const base = createSeed();
    const t1 = base.teachers.find((t) => t.id === "t1")!;
    const s1 = base.students.find((s) => s.id === "s1")!;
    t1.classInUid = "20001";
    const owner = base.accounts.find((a) => a.id === s1.ownerAccountId) ?? base.accounts.find((a) => a.roleId === "ops")!;
    s1.ownerAccountId = owner.id;
    owner.classInUid = "30001";
    base.classInAccounts = [
      ...(base.classInAccounts ?? []),
      { id: "ci-test-1", phone: "13800000001", uid: "10001", studentIds: [s1.id] },
    ];
    base.teacherMessages = [];

    // 1. 排课
    const booked = transition(base, {
      type: "lesson.schedule",
      studentId: s1.id,
      teacherId: t1.id,
      kind: "临时课",
      material: s1.material || "Power Up 1",
      duration: 25,
      slots: [{ date: "2026-11-10", time: "19:00" }],
      confirmedTeacher: true,
    }).data;
    const bookMsg = booked.teacherMessages[0]!;
    expect(bookMsg.topic).toBe("schedule");
    expect(bookMsg.title).toBe("新课程安排");
    expect(bookMsg.titleEn).toBe("New Lesson Scheduled");
    expect(bookMsg.bodyEn).toContain("1 new lesson scheduled");
    expect(bookMsg.bodyEn).toContain("2026-11-10 19:00");
    expect(resolveTeacherMessageText(bookMsg, "zh").title).toBe("新课程安排");
    expect(resolveTeacherMessageText(bookMsg, "en").title).toBe(
      "New Lesson Scheduled",
    );

    // 2. 取消课
    const newLesson = booked.lessons.find(
      (l) => l.studentId === s1.id && l.date === "2026-11-10" && l.time === "19:00",
    )!;
    const cancelled = transition(booked, {
      type: "lesson.cancel",
      id: newLesson.id,
      responsibility: "学员",
      reason: "学员请假",
    }).data;
    const cancelMsg = cancelled.teacherMessages[0]!;
    expect(cancelMsg.topic).toBe("schedule");
    expect(cancelMsg.title).toBe("课程已取消");
    expect(cancelMsg.titleEn).toBe("Lesson Cancelled");
    expect(cancelMsg.bodyEn).toContain("Lesson on 2026-11-10 19:00 was cancelled");
    expect(cancelMsg.bodyEn).toContain("Student leave");
  });

  it("上班打卡提醒生成中英文双语文案", () => {
    const state = createSeed();
    state.teacherMessages = [];
    state.teacherCheckIns = [];
    const t1 = state.teachers.find((t) => t.id === "t1")!;
    const firstLesson = state.lessons
      .filter((l) => l.teacherId === t1.id && l.date === "2026-10-31" && l.status !== "已取消")
      .sort((a, b) => a.time.localeCompare(b.time))[0]!;
    const startMs = Date.parse(`2026-10-31T${firstLesson.time}:00+08:00`);
    const alerted = scanMissingCheckInAlerts(state, startMs - 15 * 60_000);
    const msg = alerted.teacherMessages.find((m) =>
      m.relatedId?.startsWith(`checkin-alert:${t1.id}:`),
    )!;
    expect(msg.topic).toBe("attendance");
    expect(msg.title).toBe("上班打卡提醒");
    expect(msg.titleEn).toBe("Clock-in Reminder");
    expect(msg.bodyEn).toContain("is starting soon and no clock-in has been detected");
  });

  it("兼容历史未带 titleEn/bodyEn 的系统消息，中英文都能干净展示", () => {
    const legacyCases = [
      {
        input: {
          title: "上班打卡提醒 / Clock-in Reminder",
          body: "今日首节课 17:00-17:25 即将开始，尚未检测到上班打卡，请尽快完成打卡。",
        },
        zhTitle: "上班打卡提醒",
        enTitle: "Clock-in Reminder",
        enBodyPart: "Today's first lesson (17:00-17:25) is starting soon",
      },
      {
        input: {
          title: "上班打卡提醒 / Clock-in Reminder",
          body: "今日首节课 17:00-17:25 已开课，尚未检测到上班打卡，请尽快完成打卡。",
        },
        zhTitle: "上班打卡提醒",
        enTitle: "Clock-in Reminder",
        enBodyPart: "has started without a clock-in record",
      },
      {
        input: {
          title: "上班打卡提醒 / Clock-in Reminder",
          body: "今日首节课 17:00-17:25 已结束，尚未检测到上班打卡，请联系教务或 TM 说明情况。",
        },
        zhTitle: "上班打卡提醒",
        enTitle: "Clock-in Reminder",
        enBodyPart: "has ended without a clock-in record",
      },
      {
        input: {
          title: "新课程安排 / New Lesson Scheduled",
          body: "王子寻A · 已安排 4 节新课（首节 2026-12-22 17:00）",
        },
        zhTitle: "新课程安排",
        enTitle: "New Lesson Scheduled",
        enBodyPart: "王子寻A · 4 new lessons scheduled (first: 2026-12-22 17:00).",
      },
      {
        input: {
          title: "排课关系变更 / Student Reassigned",
          body: "王子寻A 已更换老师，取消 0 节未开始课程（老师离职）",
        },
        zhTitle: "排课关系变更",
        enTitle: "Student Reassigned",
        enBodyPart:
          "王子寻A was reassigned to another teacher. 0 upcoming lessons cancelled (Teacher offboarding).",
      },
      {
        input: {
          title: "课程已取消 / Lesson Cancelled",
          body: "王子寻A · 2026-12-19 10:30 课程已取消（老师，良希今天在学校受伤，今晚的课请假）",
        },
        zhTitle: "课程已取消",
        enTitle: "Lesson Cancelled",
        enBodyPart:
          "王子寻A · Lesson on 2026-12-19 10:30 was cancelled (老师，良希今天在学校受伤，今晚的课请假).",
      },
      {
        input: {
          title: "课程时间调整 / Lesson Rescheduled",
          body: "王子寻A · 2026-12-19 10:30 调至 2026-12-20 11:00，学员请假",
        },
        zhTitle: "课程时间调整",
        enTitle: "Lesson Rescheduled",
        enBodyPart:
          "王子寻A · Rescheduled from 2026-12-19 10:30 to 2026-12-20 11:00 (Student leave).",
      },
      {
        input: {
          title: "请假审批通过 / Leave Approved",
          body: "2026-11-02 18:00 至 2026-11-02 19:00 的请假申请已通过（同意）",
        },
        zhTitle: "请假审批通过",
        enTitle: "Leave Approved",
        enBodyPart:
          "Your leave request (2026-11-02 18:00 to 2026-11-02 19:00) was approved (同意).",
      },
      {
        input: {
          title: "请假已取消 / Leave Cancelled",
          body: "原定 2026-11-02 18:00 至 2026-11-02 19:00 的请假已取消（行程改期），对应时段已恢复排课。",
        },
        zhTitle: "请假已取消",
        enTitle: "Leave Cancelled",
        enBodyPart:
          "Your leave (2026-11-02 18:00 to 2026-11-02 19:00) was cancelled (行程改期).",
      },
      {
        input: {
          title: "课后传图提醒 / Post-Class Photo Reminder",
          body: "2026-12-20 19:00-19:25 王子寻A 尚未上传教材进度图片，请尽快补传。",
        },
        zhTitle: "课后传图提醒",
        enTitle: "Post-Class Photo Reminder",
        enBodyPart:
          "Textbook progress photo is still missing for 王子寻A's lesson on 2026-12-20 19:00-19:25.",
      },
      {
        input: {
          title: "离职申请已确认生效 / Offboarding Scheduled",
          body: "您的离职前置手续已完成，离职生效及薪资结算截止时间为 2026-11-20（含当天）。2026-11-20 之后的课程已取消，2026-11-20 及之前的既有课程照常进行，到期后将正式离职。",
        },
        zhTitle: "离职申请已确认生效",
        enTitle: "Offboarding Scheduled",
        enBodyPart: "Offboarding prerequisites are complete.",
      },
    ];

    for (const tc of legacyCases) {
      const zh = resolveTeacherMessageText(tc.input, "zh");
      const en = resolveTeacherMessageText(tc.input, "en");
      expect(zh.title).toBe(tc.zhTitle);
      expect(zh.body).toBe(tc.input.body);
      expect(en.title).toBe(tc.enTitle);
      expect(en.body).toContain(tc.enBodyPart);
    }
  });

  it("人工发送的站内消息原样保留，不做错误拆改", () => {
    const manual = {
      title: "5/1 Holiday Schedule / Update",
      body: "Please check your holiday availability before Friday.",
    };
    expect(resolveTeacherMessageText(manual, "zh")).toEqual(manual);
    expect(resolveTeacherMessageText(manual, "en")).toEqual(manual);
  });

  it("resolveTeacherMessageTopic 准确归类新旧各类通知（含历史无 topic 字段消息）", () => {
    expect(
      resolveTeacherMessageTopic({
        category: "academic",
        title: "新课程安排 / New Lesson Scheduled",
        targetPath: "/schedule",
      }),
    ).toBe("schedule");
    expect(
      resolveTeacherMessageTopic({
        category: "academic",
        title: "批量取消课程通知",
        targetPath: "/lessons/l1",
      }),
    ).toBe("schedule");
    expect(
      resolveTeacherMessageTopic({
        category: "system",
        title: "上班打卡提醒 / Clock-in Reminder",
        targetPath: "/",
      }),
    ).toBe("attendance");
    expect(
      resolveTeacherMessageTopic({
        category: "academic",
        title: "课后传图提醒 / Post-Class Photo Reminder",
        targetPath: "/lessons/l2/close",
        relatedId: "missing-photo:l2",
      }),
    ).toBe("attendance");
    expect(
      resolveTeacherMessageTopic({
        category: "academic",
        title: "请假审批通过 / Leave Approved",
        targetPath: "/me/attendance?tab=leave",
      }),
    ).toBe("leave");
    expect(
      resolveTeacherMessageTopic({
        category: "feedback",
        title: "教学反馈判定通知",
        targetPath: "/me/feedback",
      }),
    ).toBe("feedback");
    expect(
      resolveTeacherMessageTopic({
        category: "payroll",
        title: "半月薪资确认通知",
        targetPath: "/me/pay",
      }),
    ).toBe("payroll_training");
    expect(
      resolveTeacherMessageTopic({
        category: "training",
        title: "Training Kit 必修课程更新",
        targetPath: "/me/training/tk-2",
      }),
    ).toBe("payroll_training");
    expect(
      resolveTeacherMessageTopic({
        category: "system",
        title: "离职申请已提交 / Offboarding Requested",
        relatedId: "offboard-request:t1:2026-10-31",
      }),
    ).toBe("other");
    expect(
      resolveTeacherMessageTopic({
        category: "academic",
        title: "教研例会通知",
        targetPath: "/",
      }),
    ).toBe("other");
  });

  it("历史未带 titleEn/bodyEn 的系统与预置通知在英文模式下完整回退为英文", () => {
    const cases = [
      {
        title: "今日课程提醒 · Upcoming Lessons",
        body: "请提前 1 小时内完成今日首节课前上班打卡，课后记得上传教材进度图片。",
        expectedTitle: "Upcoming Lessons",
        expectedBodyPattern: /clock in within 1 hour/i,
      },
      {
        title: "半月薪资确认通知",
        body: "前期已确认半月薪资可在「我的薪资」页面查看明细与核算状态。",
        expectedTitle: "Bi-monthly Payroll Notice",
        expectedBodyPattern: /bi-monthly payroll breakdown/i,
      },
      {
        title: "家长反馈与教学鼓励",
        body: "学员对课堂互动表现给出五星好评，请前往教学反馈查看详情。",
        expectedTitle: "Student Feedback & Praise",
        expectedBodyPattern: /5-star review/i,
      },
      {
        title: "家长反馈与教学鼓励",
        body: "家长对课堂互动表现给出五星好评，请前往教学反馈查看详情。",
        expectedTitle: "Student Feedback & Praise",
        expectedBodyPattern: /5-star review/i,
      },
      {
        title: "Training Kit 必修课程更新",
        body: "《少儿自然拼读课堂互动技巧》已上线，请完成学习并通过在线测验。",
        expectedTitle: "Required Training Kit Update",
        expectedBodyPattern: /Young Learner Phonics & Classroom Interaction/i,
      },
    ];
    for (const c of cases) {
      const en = resolveTeacherMessageText(
        { title: c.title, body: c.body },
        "en",
      );
      expect(en.title).toBe(c.expectedTitle);
      expect(en.body).toMatch(c.expectedBodyPattern);
      expect(en.body).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it("translateSystemReasonToEn 与 translateFeedbackVerdictToEn 覆盖建课失败清理、换时间/换老师与实际反馈责任枚举", () => {
    expect(
      translateSystemReasonToEn("ClassIn 建课失败，取消并清理无效课节"),
    ).toBe("ClassIn classroom creation failed; lesson cleaned up");
    expect(translateSystemReasonToEn("同步失败清理")).toBe("Sync failure cleanup");
    expect(translateSystemReasonToEn("换时间")).toBe("Schedule change");
    expect(translateSystemReasonToEn("换老师")).toBe("Teacher change");
    expect(translateFeedbackVerdictToEn("老师有责")).toBe("Teacher responsible");
    expect(translateFeedbackVerdictToEn("老师无责")).toBe("No teacher fault");
    expect(translateFeedbackVerdictToEn("双方有责")).toBe("Shared responsibility");
    expect(translateFeedbackVerdictToEn("核实确认")).toBe("Verified");

    const enCancel = resolveTeacherMessageText(
      {
        title: "课程已取消",
        body: "Leo · 2026-10-31 10:30 课程已取消（ClassIn 建课失败，取消并清理无效课节）",
      },
      "en",
    );
    expect(enCancel.body).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
