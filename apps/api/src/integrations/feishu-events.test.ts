import { describe, expect, it } from "vitest";
import { createSeed } from "../../../../packages/shared/src/seed";
import { buildFeishuInteractiveCard } from "./feishu-client";
import {
  loadFeishuConfiguration,
  resolveEventRoute,
  type FeishuConfiguration,
} from "./feishu-config";
import { detectFeishuNotificationEvents } from "./feishu-events";

function baseConfig(overrides: Partial<FeishuConfiguration> = {}): FeishuConfiguration {
  return {
    enabled: true,
    appId: "cli_test",
    appSecret: "secret_test",
    oauthRedirectUri: "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
    adminBaseUrl: "http://127.0.0.1:5175",
    apiBaseUrl: "https://open.feishu.cn",
    authBaseUrl: "https://accounts.feishu.cn",
    groups: {
      ops: "oc_ops",
      tm: "oc_tm",
      tech: "oc_tech",
      all: "oc_all",
    },
    routes: {},
    ...overrides,
  };
}

describe("feishu-config 路由与群槽位解析", () => {
  it("按默认群槽位映射路由，并支持 sync_issue 降级 ops / all 及同群去重", () => {
    const full = baseConfig();
    expect(resolveEventRoute(full, "missed_checkin").chatIds).toEqual(["oc_tm", "oc_ops"]);
    expect(resolveEventRoute(full, "leave_review").chatIds).toEqual(["oc_tm"]);
    expect(resolveEventRoute(full, "near_term_booking").chatIds).toEqual(["oc_tm"]);
    expect(resolveEventRoute(full, "cancel_verify").chatIds).toEqual(["oc_ops"]);
    expect(resolveEventRoute(full, "refund_stop").chatIds).toEqual(["oc_ops"]);
    expect(resolveEventRoute(full, "sync_issue").chatIds).toEqual(["oc_tech"]);

    // 同一个测试群同时配到 tm 和 ops 时自动去重，不重复推送两条
    const sharedGroup = baseConfig({
      groups: { ops: "oc_same", tm: "oc_same", tech: "", all: "" },
    });
    expect(resolveEventRoute(sharedGroup, "missed_checkin").chatIds).toEqual(["oc_same"]);
    // sync_issue 当 tech 为空时回退 ops
    expect(resolveEventRoute(sharedGroup, "sync_issue").chatIds).toEqual(["oc_same"]);

    // 仅配 all 兜底群时，任意槽位自动回落到 all
    const allOnly = baseConfig({
      groups: { ops: "", tm: "", tech: "", all: "oc_global" },
    });
    expect(resolveEventRoute(allOnly, "leave_review").chatIds).toEqual(["oc_global"]);
  });

  it("仅从环境变量加载飞书配置，过滤占位凭证，且平铺 FEISHU_GROUP_* 优先于 FEISHU_GROUPS_JSON", async () => {
    const keys = [
      "FEISHU_ENABLED",
      "FEISHU_APP_ID",
      "FEISHU_APP_SECRET",
      "FEISHU_ADMIN_BASE_URL",
      "FEISHU_OAUTH_REDIRECT_URI",
      "FEISHU_GROUP_OPS",
      "FEISHU_GROUP_TM",
      "FEISHU_GROUP_TECH",
      "FEISHU_GROUP_ALL",
      "FEISHU_GROUPS_JSON",
      "FEISHU_EVENT_ROUTES_JSON",
    ] as const;
    const saved = new Map<string, string | undefined>();
    for (const k of keys) {
      saved.set(k, process.env[k]);
      delete process.env[k];
    }

    try {
      expect(await loadFeishuConfiguration()).toBeNull();

      process.env.FEISHU_APP_ID = "cli_replace_with_your_app_id";
      process.env.FEISHU_APP_SECRET = "replace_with_your_app_secret";
      expect(await loadFeishuConfiguration()).toBeNull();

      process.env.FEISHU_APP_ID = "cli_real_env";
      process.env.FEISHU_APP_SECRET = "sec_real_env";
      process.env.FEISHU_GROUPS_JSON = JSON.stringify({
        ops: "oc_json_ops",
        tm: "oc_json_tm",
        tech: "oc_json_tech",
      });
      process.env.FEISHU_GROUP_OPS = "oc_flat_ops";
      process.env.FEISHU_GROUP_ALL = "oc_flat_all";

      const loaded = await loadFeishuConfiguration();
      expect(loaded).not.toBeNull();
      expect(loaded!.enabled).toBe(true);
      expect(loaded!.appId).toBe("cli_real_env");
      expect(loaded!.appSecret).toBe("sec_real_env");
      expect(loaded!.groups).toEqual({
        ops: "oc_flat_ops",
        tm: "oc_json_tm",
        tech: "oc_json_tech",
        all: "oc_flat_all",
      });
      expect(loaded!.oauthRedirectUri).toBe(
        "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
      );
    } finally {
      for (const k of keys) {
        const prev = saved.get(k);
        if (prev === undefined) delete process.env[k];
        else process.env[k] = prev;
      }
    }
  });

  it("buildFeishuInteractiveCard 生成不含 @ 的 Schema 2.0 卡片", () => {
    const card = buildFeishuInteractiveCard({
      title: "老师请假待审批：T. Alice",
      categoryLabel: "请假审批",
      severity: "warning",
      summary: "11-02 全天 · 个人原因",
      teacherName: "T. Alice",
      ownerLabel: "Tina",
      actionUrl: "http://127.0.0.1:5175/todos?kind=leave_review",
      occurredAt: "2026-11-01T10:00:00.000Z",
    });

    const json = JSON.stringify(card);
    expect(card.schema).toBe("2.0");
    expect(json).not.toContain("<at");
    expect(json).not.toContain("@");
    expect(json).toContain("前往管理端处理");
  });
});

describe("detectFeishuNotificationEvents 全量 1~8 + 9-A + 9-B 事件识别", () => {
  it("识别 1~8 类及 9-A/9-B 新增待办/状态变化并精准锁定接收人", () => {
    const before = createSeed();
    const after = structuredClone(before);

    const teacher = after.teachers[0]!;
    teacher.tmAccountId = "u4";
    const student = after.students[0]!;
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const lesson = after.lessons.find(
      (l) => l.teacherId === teacher.id && l.studentId === student.id && l.status === "未开始",
    ) ?? after.lessons[0]!;
    lesson.teacherId = teacher.id;
    lesson.studentId = student.id;

    // 1. missed_checkin
    after.teacherCheckIns = [
      ...(after.teacherCheckIns ?? []),
      {
        id: "chk-miss-1",
        teacherId: teacher.id,
        date: "2026-11-01",
        firstLessonId: lesson.id,
        firstLessonStart: lesson.time,
        firstLessonEnd: lesson.time,
        status: "missed",
        alertSentAt: "2026-11-01T08:31:00+08:00",
        alertRecipientIds: ["u4", "u2"],
      },
    ];

    // 2 & 3. teacher_absence & student_absence
    lesson.attendanceMessages = {
      老师: "2026-11-01T10:05:00+08:00",
      学员: "2026-11-01T10:05:00+08:00",
    };

    // 4. leave_review
    after.leaves.push({
      id: "lv-pending-1",
      teacherId: teacher.id,
      mode: "time_range",
      start: "2026-11-02T00:00:00",
      end: "2026-11-02T23:59:59",
      reason: "家中有事",
      status: "待审批",
      source: "teacher",
      submittedAt: "2026-11-01T09:00:00+08:00",
      affectedLessonIds: [lesson.id],
    });

    // 5~8 + 9-A tasks
    after.tasks.unshift(
      {
        id: "t-leave",
        studentId: student.id,
        teacherId: teacher.id,
        title: "通知学员老师请假",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "老师请假需协调调课",
        status: "待处理",
        result: "",
        completedAt: "",
        sourceType: "teacher",
        sourceId: "leave:lv-approved",
        lessonIds: [lesson.id],
      },
      {
        id: "t-avail",
        studentId: student.id,
        teacherId: teacher.id,
        title: "处理可上课时间冲突",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "老师缩减开放时段",
        status: "待处理",
        result: "",
        completedAt: "",
        sourceType: "teacher",
        sourceId: "availability:t1",
        lessonIds: [lesson.id],
      },
      {
        id: "t-off-notice",
        studentId: student.id,
        teacherId: teacher.id,
        title: "通知学员老师离职",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "老师提交离职",
        status: "待处理",
        result: "",
        completedAt: "",
        sourceType: "teacher",
        sourceId: `offboard-notice:${teacher.id}`,
        lessonIds: [lesson.id],
      },
      {
        id: "t-off-rebook",
        studentId: student.id,
        teacherId: teacher.id,
        title: "离职重排课",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "重新安排后续固定课",
        status: "待处理",
        result: "",
        completedAt: "",
        sourceType: "teacher",
        sourceId: `offboard:${teacher.id}`,
        rebooking: { slots: [{ duration: 25, lessonId: lesson.id }] },
      },
      {
        id: "t-cancel-verify",
        studentId: student.id,
        title: "核实取消课程课时",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "取消课程原因待核实是否扣课",
        status: "待处理",
        result: "",
        completedAt: "",
        sourceType: "lesson",
        sourceId: lesson.id,
        lessonIds: [lesson.id],
      },
    );

    // 9. sync_issue
    const syncLesson = after.lessons.find((l) => l.id !== lesson.id)!;
    syncLesson.sync = "未同步";
    syncLesson.syncReason = "ClassIn 教室创建失败";

    // 11 (9-B). refund_stop
    student.status = "退费";
    student.serviceStopResults = [
      { step: "未来课程", status: "待处理", detail: "1 节未来课未完成 ClassIn 取消" },
    ];
    after.events.unshift({
      id: "ev-refund-1",
      type: "退费",
      content: "家长申请退费",
      studentId: student.id,
      teacherId: "",
      date: "2026-11-01",
      operator: "管理员",
      recordedAt: "2026-11-01T11:00:00+08:00",
    });

    const detected = detectFeishuNotificationEvents(before, after, Date.parse("2026-11-01T12:00:00+08:00"));
    const types = new Set(detected.map((e) => e.eventType));
    expect(types).toEqual(
      new Set([
        "missed_checkin",
        "teacher_absence",
        "student_absence",
        "leave_review",
        "teacher_leave",
        "offboard_notice",
        "offboard_rebooking",
        "sync_issue",
        "cancel_verify",
        "refund_stop",
      ]),
    );
    expect(Array.from<string>(types)).not.toContain("availability_conflict");

    const syncEvent = detected.find((e) => e.eventType === "sync_issue")!;
    expect(syncEvent.recipientAccountIds).toEqual([]);

    // 验证 leave_review 卡片文案已使用精简时长与原因保留
    const leaveReviewEvent = detected.find((e) => e.eventType === "leave_review")!;
    expect(leaveReviewEvent.summary).toContain("请假 1 天（11-02）");
    expect(leaveReviewEvent.summary).toContain("原因：家中有事");

    // 验证隐私字段不会进入摘要或标题
    student.phone = "13800138999";
    student.balance = 999;
    const allText = detected.map((e) => `${e.title} ${e.summary} ${e.ownerLabel}`).join("\n");
    expect(allText).not.toContain("13800138999");

    // 再次用相同 before/after 或无新增变更触发时，不会重复产生任何事件
    expect(detectFeishuNotificationEvents(after, after)).toEqual([]);
  });

  it("已退费学员后续 ClassIn 取消异步失败转待处理时追加 refund_stop 提醒", () => {
    const before = createSeed();
    const s = before.students[0]!;
    s.ownerAccountId = "u2";
    s.status = "退费";
    s.serviceStopResults = [{ step: "未来课程", status: "待同步", detail: "等待取消" }];

    const after = structuredClone(before);
    after.students[0]!.serviceStopResults = [
      { step: "未来课程", status: "待处理", detail: "部分未来课程取消失败" },
    ];

    const detected = detectFeishuNotificationEvents(before, after);
    expect(detected).toHaveLength(1);
    expect(detected[0]!.eventType).toBe("refund_stop");
    expect(detected[0]!.sourceKey).toContain("refund-sync-fail:");
    expect(detected[0]!.recipientAccountIds).toContain("u2");
    expect(detected[0]!.recipientAccountIds).not.toContain("u1");
  });

  it("管理员账号 (roleId === admin) 不接收任何系统业务飞书私聊", () => {
    const before = createSeed();
    const after = structuredClone(before);
    const adminAcc = after.accounts.find((a) => a.id === "u1" && a.roleId === "admin")!;
    const student = after.students[0]!;
    student.ownerAccountId = adminAcc.id;
    student.owner = adminAcc.name;
    const teacher = after.teachers[0]!;
    teacher.tmAccountId = adminAcc.id;
    const lesson = after.lessons[0]!;
    lesson.studentId = student.id;
    lesson.teacherId = teacher.id;
    lesson.sync = "未同步";
    lesson.attendanceMessages = { ...lesson.attendanceMessages, 老师: "2026-11-01T19:05:00+08:00" };

    after.teacherCheckIns.push({
      id: `chk:${teacher.id}:2026-11-01`,
      teacherId: teacher.id,
      date: "2026-11-01",
      firstLessonId: lesson.id,
      firstLessonStart: lesson.time,
      firstLessonEnd: "19:25",
      status: "missed",
      alertSentAt: "2026-11-01T18:30:00+08:00",
      alertRecipientIds: [adminAcc.id, "u2"],
    });
    after.leaves.push({
      id: "lv-admin-guard",
      teacherId: teacher.id,
      start: "2026-11-02T00:00",
      end: "2026-11-02T23:59",
      reason: "测试不推管理员",
      status: "待审批",
      submittedAt: "2026-11-01T12:00:00+08:00",
      mode: "time_range",
      affectedLessonIds: [],
    });
    student.status = "退费";
    student.serviceStopResults = [{ step: "未来课程", status: "待处理", detail: "测试异常" }];

    const detected = detectFeishuNotificationEvents(before, after, Date.parse("2026-11-01T19:10:00+08:00"));
    expect(detected.length).toBeGreaterThanOrEqual(4);
    for (const evt of detected) {
      expect(evt.recipientAccountIds).not.toContain(adminAcc.id);
    }
  });

  it("识别 24h 内/外老师请假等级、课中网络异常（含 TM/仅学员）、以及学员频繁取消/缺席预警飞书路由", () => {
    const cfg = baseConfig();
    expect(resolveEventRoute(cfg, "in_class_network").chatIds).toEqual(["oc_ops"]);
    expect(resolveEventRoute(cfg, "student_frequent_cancel").chatIds).toEqual(["oc_ops"]);
    expect(resolveEventRoute(cfg, "student_frequent_absence").chatIds).toEqual(["oc_ops"]);

    const before = createSeed();
    const after = structuredClone(before);
    const teacher = after.teachers[0]!;
    teacher.tmAccountId = "u4";
    const student = after.students[0]!;
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    const lessonTeacherSide = after.lessons[0]!;
    lessonTeacherSide.studentId = student.id;
    lessonTeacherSide.teacherId = teacher.id;
    lessonTeacherSide.date = "2026-11-01";
    lessonTeacherSide.time = "20:00";
    lessonTeacherSide.status = "未开始";
    lessonTeacherSide.networkAlertAt = "2026-11-01T11:30:00+08:00";
    lessonTeacherSide.networkAlertSides = ["老师", "学员"];

    const lessonStudentSide = after.lessons[1]!;
    lessonStudentSide.studentId = student.id;
    lessonStudentSide.teacherId = teacher.id;
    lessonStudentSide.date = "2026-11-01";
    lessonStudentSide.time = "21:00";
    lessonStudentSide.status = "未开始";
    lessonStudentSide.networkAlertAt = "2026-11-01T11:40:00+08:00";
    lessonStudentSide.networkAlertSides = ["学员"];

    const lessonAdvance = after.lessons[2]!;
    lessonAdvance.studentId = student.id;
    lessonAdvance.teacherId = teacher.id;
    lessonAdvance.date = "2026-11-05";
    lessonAdvance.time = "20:00";
    lessonAdvance.status = "未开始";

    after.leaves.push(
      {
        id: "lv-urgent-1",
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: [lessonTeacherSide.id],
        start: "2026-11-01T20:00:00",
        end: "2026-11-01T20:25:00",
        reason: "突发情况",
        status: "已通过",
        source: "teacher",
        submittedAt: "2026-11-01T10:00:00+08:00",
      },
      {
        id: "lv-advance-1",
        teacherId: teacher.id,
        mode: "lessons",
        lessonIds: [lessonAdvance.id],
        start: "2026-11-05T20:00:00",
        end: "2026-11-05T20:25:00",
        reason: "提前请假",
        status: "已通过",
        source: "teacher",
        submittedAt: "2026-11-01T10:00:00+08:00",
      },
    );

    after.tasks.unshift(
      {
        id: "t-leave-urgent",
        studentId: student.id,
        teacherId: teacher.id,
        title: "通知学员老师临时请假",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-01",
        note: "老师 24h 内请假",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-11-01T10:15:00+08:00",
        sourceType: "teacher",
        sourceId: "leave:lv-urgent-1",
        lessonIds: [lessonTeacherSide.id],
      },
      {
        id: "t-leave-advance",
        studentId: student.id,
        teacherId: teacher.id,
        title: "通知学员老师请假",
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "2026-11-05",
        note: "老师提前请假",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-11-01T10:15:00+08:00",
        sourceType: "teacher",
        sourceId: "leave:lv-advance-1",
        lessonIds: [lessonAdvance.id],
      },
      {
        id: "t-risk-cancel",
        studentId: student.id,
        title: `学员请假频繁预警：${student.name}`,
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "",
        note: "近 14 天学员原因取消 4 次",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-11-01T11:00:00+08:00",
        sourceType: "risk",
        sourceId: `student-risk:cancel:${student.id}:x1`,
        lessonIds: [lessonAdvance.id],
      },
      {
        id: "t-risk-absence",
        studentId: student.id,
        title: `学员缺席频繁高危：${student.name}`,
        owner: "Rita",
        ownerAccountId: "u2",
        dueDate: "",
        note: "近 14 天学员缺席 3 次",
        status: "待处理",
        result: "",
        completedAt: "",
        createdAt: "2026-11-01T11:05:00+08:00",
        sourceType: "risk",
        sourceId: `student-risk:absence:${student.id}:x2`,
        lessonIds: [lessonAdvance.id],
      },
    );

    const detected = detectFeishuNotificationEvents(before, after, Date.parse("2026-11-01T12:00:00+08:00"));

    const urgentLeave = detected.find((e) => e.sourceKey === "t-leave-urgent")!;
    expect(urgentLeave.eventType).toBe("teacher_leave");
    expect(urgentLeave.severity).toBe("danger");
    expect(urgentLeave.categoryLabel).toBe("24h内临时请假");
    expect(urgentLeave.actionPath).toBe("/todos?kind=teacher_leave_urgent");

    const advanceLeave = detected.find((e) => e.sourceKey === "t-leave-advance")!;
    expect(advanceLeave.eventType).toBe("teacher_leave");
    expect(advanceLeave.severity).toBe("info");
    expect(advanceLeave.categoryLabel).toBe("老师请假");
    expect(advanceLeave.actionPath).toBe("/todos?kind=teacher_leave_advance");

    const netBoth = detected.find((e) => e.eventType === "in_class_network" && e.sourceKey === lessonTeacherSide.id)!;
    expect(netBoth.severity).toBe("danger");
    expect(netBoth.actionPath).toBe(`/lessons?lesson=${encodeURIComponent(lessonTeacherSide.id)}&detailTab=network`);
    expect(netBoth.recipientAccountIds).toEqual(expect.arrayContaining(["u2", "u4"]));

    const netStudent = detected.find((e) => e.eventType === "in_class_network" && e.sourceKey === lessonStudentSide.id)!;
    expect(netStudent.recipientAccountIds).toContain("u2");
    expect(netStudent.recipientAccountIds).not.toContain("u4");

    const riskCancel = detected.find((e) => e.eventType === "student_frequent_cancel")!;
    expect(riskCancel.severity).toBe("warning");
    expect(riskCancel.categoryLabel).toBe("请假频繁");
    expect(riskCancel.recipientAccountIds).toContain("u2");

    const riskAbsence = detected.find((e) => e.eventType === "student_frequent_absence")!;
    expect(riskAbsence.severity).toBe("danger");
    expect(riskAbsence.categoryLabel).toBe("缺席频繁");
    expect(riskAbsence.recipientAccountIds).toContain("u2");
  });

  it("学员新进入待续费池时仅触发飞书私信负责教务（不发群），存量初始化(init)不发飞书", () => {
    const cfg = baseConfig();
    const route = resolveEventRoute(cfg, "renewal_due");
    expect(route.enabled).toBe(true);
    expect(route.personal).toBe(true);
    expect(route.chatIds).toEqual([]);

    const before = createSeed();
    const after = structuredClone(before);
    const student = after.students[0]!;
    student.ownerAccountId = "u2";
    student.owner = "Rita";

    after.renewals = [
      {
        id: "ren-new-1",
        poolKey: `student:${student.id}`,
        studentId: student.id,
        studentIds: [student.id],
        cycleNo: 1,
        status: "待续费",
        enteredAt: "2026-11-01T10:00:00+08:00",
        enteredDate: "2026-11-01",
        enteredMonth: "2026-11",
        enteredBalance: 8,
        triggerSource: "lesson_deduct",
        owner: "Rita",
        ownerAccountId: "u2",
        team: "A队",
        group: "二组",
        channel: student.channel,
        project: student.project,
      },
      {
        id: "ren-init-1",
        poolKey: "student:init-skip",
        studentId: student.id,
        studentIds: [student.id],
        cycleNo: 1,
        status: "待续费",
        enteredAt: "2026-11-01T10:00:00+08:00",
        enteredDate: "2026-11-01",
        enteredMonth: "2026-11",
        enteredBalance: 5,
        triggerSource: "init",
        owner: "Rita",
        ownerAccountId: "u2",
        team: "A队",
        group: "二组",
        channel: student.channel,
        project: student.project,
      },
    ];

    const detected = detectFeishuNotificationEvents(before, after, Date.parse("2026-11-01T12:00:00+08:00"));
    const renewalEvents = detected.filter((e) => e.eventType === "renewal_due");
    expect(renewalEvents).toHaveLength(1);
    expect(renewalEvents[0].sourceKey).toBe("ren-new-1");
    expect(renewalEvents[0].recipientAccountIds).toEqual(["u2"]);
    expect(renewalEvents[0].actionPath).toContain(`openRenewal=${encodeURIComponent(student.id)}`);

    // Restoring a record from 不续费 back to 待续费 keeps the same record ID -> must NOT re-emit Feishu notification
    const restoredBefore = structuredClone(before);
    restoredBefore.renewals = [
      {
        ...after.renewals[0]!,
        status: "不续费",
        notRenewedDate: "2026-11-01",
        notRenewedMonth: "2026-11",
        notRenewedReason: "误标",
      },
    ];
    const restoredAfter = structuredClone(restoredBefore);
    restoredAfter.renewals[0]!.status = "待续费";
    delete restoredAfter.renewals[0]!.notRenewedReason;
    const restoredEvents = detectFeishuNotificationEvents(
      restoredBefore,
      restoredAfter,
      Date.parse("2026-11-01T12:30:00+08:00"),
    ).filter((e) => e.eventType === "renewal_due");
    expect(restoredEvents).toHaveLength(0);
  });

  it("teacher_leave_resolved 仅在全部请假待办完成时向直属 TM 个人私信推送 1 条汇总（不发群且不重复触发）", () => {
    const cfg = baseConfig({
      groups: { ops: "oc_ops", tm: "oc_tm", tech: "oc_tech", all: "oc_all" },
    });
    const route = resolveEventRoute(cfg, "teacher_leave_resolved");
    expect(route.enabled).toBe(true);
    expect(route.personal).toBe(true);
    expect(route.chatIds).toEqual([]);

    const before = createSeed();
    const teacher = before.teachers[0]!;
    teacher.tmAccountId = "u4";
    before.leaves = [
      {
        id: "lv-feishu-1",
        teacherId: teacher.id,
        mode: "time_range",
        start: "2026-11-02T18:00",
        end: "2026-11-02T20:00",
        affectedLessonIds: ["l-1", "l-2", "l-3"],
        reason: "医院复诊",
        status: "已通过",
        submittedAt: "2026-11-01T09:00:00+08:00",
      },
    ];

    // Partial completion -> csResolvedAt still unset -> 0 events
    const afterPartial = structuredClone(before);
    expect(
      detectFeishuNotificationEvents(before, afterPartial, Date.parse("2026-11-01T10:00:00+08:00"))
        .filter((e) => e.eventType === "teacher_leave_resolved"),
    ).toHaveLength(0);

    // Final completion -> emits 1 event targeted only to direct TM ("u4")
    const afterDone = structuredClone(before);
    afterDone.leaves[0]!.csResolvedAt = "2026-11-01T11:30:00.000Z";
    afterDone.leaves[0]!.csResolvedBy = "Rita";
    afterDone.leaves[0]!.csResolvedStudentCount = 2;
    afterDone.leaves[0]!.csResolvedLessonCount = 3;
    afterDone.leaves[0]!.csResolvedOperators = ["Rita", "Roma"];

    const events = detectFeishuNotificationEvents(
      before,
      afterDone,
      Date.parse("2026-11-01T11:30:00.000Z"),
    ).filter((e) => e.eventType === "teacher_leave_resolved");
    expect(events).toHaveLength(1);
    expect(events[0]!.sourceKey).toBe("lv-feishu-1");
    expect(events[0]!.severity).toBe("success");
    expect(events[0]!.recipientAccountIds).toEqual(["u4"]);
    expect(events[0]!.summary).toContain("2 位学员（3 节课）");
    expect(events[0]!.summary).toContain("Rita、Roma");
    expect(events[0]!.actionPath).toBe(
      `/todos?status=done&kind=teacher_leave&q=${encodeURIComponent(teacher.name)}`,
    );

    // Subsequent transitions do not re-emit
    expect(
      detectFeishuNotificationEvents(afterDone, structuredClone(afterDone))
        .filter((e) => e.eventType === "teacher_leave_resolved"),
    ).toHaveLength(0);
  });

  it("临近开课（30分钟–2小时）与管理员特批约课：自动向负责 TM 推送飞书提醒，常规约课不误推", () => {
    const before = createSeed();
    const student = before.students[0]!;
    const teacher = before.teachers[0]!;
    teacher.tmAccountId = "u4";
    const after = structuredClone(before);

    // 1) 规则 2：临近开课（30m-2h）
    after.lessons.push({
      id: "lesson-near-term-1",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-12-24",
      time: "22:00",
      duration: 25,
      kind: "临时课",
      status: "未开始",
      attendance: "正常",
      deducted: false,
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
      bookingRuleMeta: {
        nearTerm: true,
        leadMinutes: 75,
        at: "2026-12-24T12:45:00.000Z",
        operator: "Rita",
        operatorAccountId: "u2",
      },
    });

    // 2) 规则 1：管理员特批（≤30m）
    after.lessons.push({
      id: "lesson-override-30m-1",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-12-24",
      time: "23:00",
      duration: 25,
      kind: "临时课",
      status: "未开始",
      attendance: "正常",
      deducted: false,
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
      bookingRuleMeta: {
        overrideWithin30m: true,
        leadMinutes: 20,
        at: "2026-12-24T14:40:00.000Z",
        operator: "管理员",
        operatorAccountId: "u1",
      },
    });

    // 3) 规则 3：管理员特批（次日首节前，距开课 > 2h）
    after.lessons.push({
      id: "lesson-override-prefirst-1",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-12-25",
      time: "09:00",
      duration: 25,
      kind: "临时课",
      status: "未开始",
      attendance: "正常",
      deducted: false,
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
      bookingRuleMeta: {
        overridePreFirstLesson: true,
        firstLessonTime: "11:00",
        leadMinutes: 780,
        at: "2026-12-24T12:00:00.000Z",
        operator: "管理员",
        operatorAccountId: "u1",
      },
    });

    // 3b) 规则 3b：管理员特批（前一日 18:00 后次日无课全天禁约）
    after.lessons.push({
      id: "lesson-override-nolesson-1",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-12-25",
      time: "14:00",
      duration: 25,
      kind: "临时课",
      status: "未开始",
      attendance: "正常",
      deducted: false,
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
      bookingRuleMeta: {
        overrideNoLessonAfterCutoff: true,
        leadMinutes: 1080,
        at: "2026-12-24T12:00:00.000Z",
        operator: "管理员",
        operatorAccountId: "u1",
      },
    });

    // 4) 常规约课（无 bookingRuleMeta）不应产生通知
    after.lessons.push({
      id: "lesson-normal-1",
      studentId: student.id,
      teacherId: teacher.id,
      date: "2026-12-28",
      time: "19:00",
      duration: 25,
      kind: "固定课",
      status: "未开始",
      attendance: "正常",
      deducted: false,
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
    });

    const detected = detectFeishuNotificationEvents(
      before,
      after,
      Date.parse("2026-12-24T22:40:00+08:00"),
    ).filter((e) => e.eventType === "near_term_booking");

    expect(detected).toHaveLength(4);

    const nearTermEv = detected.find((e) => e.sourceKey === "lesson-near-term-1")!;
    expect(nearTermEv.severity).toBe("warning");
    expect(nearTermEv.recipientAccountIds).toEqual(["u4"]);
    expect(nearTermEv.title).toContain("临近约课提醒");
    expect(nearTermEv.summary).toContain("1 小时 15 分钟");
    expect(nearTermEv.actionPath).toBe("/lessons?lesson=lesson-near-term-1");

    const urgentEv = detected.find((e) => e.sourceKey === "lesson-override-30m-1")!;
    expect(urgentEv.severity).toBe("danger");
    expect(urgentEv.recipientAccountIds).toEqual(["u4"]);
    expect(urgentEv.title).toContain("紧急约课提醒");
    expect(urgentEv.summary).toContain("特批约课");

    const preFirstEv = detected.find(
      (e) => e.sourceKey === "lesson-override-prefirst-1",
    )!;
    expect(preFirstEv.severity).toBe("warning");
    expect(preFirstEv.recipientAccountIds).toEqual(["u4"]);
    expect(preFirstEv.title).toContain("首节前特批约课提醒");
    expect(preFirstEv.summary).toContain("11:00");

    const noLessonEv = detected.find(
      (e) => e.sourceKey === "lesson-override-nolesson-1",
    )!;
    expect(noLessonEv.severity).toBe("warning");
    expect(noLessonEv.recipientAccountIds).toEqual(["u4"]);
    expect(noLessonEv.title).toContain("无课日特批约课提醒");
    expect(noLessonEv.summary).toContain("全天禁约");

    // 幂等校验：再次 diff 不重复触发
    expect(
      detectFeishuNotificationEvents(after, structuredClone(after)).filter(
        (e) => e.eventType === "near_term_booking",
      ),
    ).toHaveLength(0);
  });
});
