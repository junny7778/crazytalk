import { describe, expect, it } from "vitest";
import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { configureDemoClock } from "./clock";
import { isAvailable, transition } from "./domain";
import { getFixedSchedulePlans } from "./fixedPlans";
import { addDays, DEMO_TODAY, type ScheduleIntent, type Teacher } from "./model";
import { createSeed } from "./seed";
import { compareTeacherFit, studentMatchProfile, teacherFit } from "./teacherMatch";

function baseFixture() {
  configureDemoClock();
  const data = bindSchedulingStaff(createSeed());
  data.lessons = [];
  data.leaves = [];
  data.slotLocks = [];
  data.rules.trainingRequired = true;
  data.classInAccounts = data.students.map((s, i) => ({
    id: `ci-${s.id}`,
    phone: s.phone,
    uid: String(990000 + i),
    studentIds: [s.id],
  }));

  const student = data.students[0];
  student.status = "待排课";
  student.teacherId = "";
  student.age = 7;
  student.level = "L1";
  student.personality = "内向";
  student.interests = "画画";
  student.materialIds = ["m2"];
  student.material = "Power Up 3";
  student.ownerAccountId = "u2";
  student.owner = "Rita"; // A队 / 二组

  // Ensure all teachers belong to A队 / 二组 initially or isolate subset
  const t1: Teacher = {
    ...data.teachers[0],
    id: "m-t1",
    name: "T. MatchOne",
    team: "A队",
    group: "二组",
    status: "在职",
    offboarding: undefined,
    trained: true,
    needConfirm: false,
    classInUid: "880001",
    materialIds: ["m2"],
    categories: ["少儿"],
    tags: [],
    availabilityFrom: "",
    availability: [{ day: 1, start: "19:00", end: "21:00" }],
  };
  const t2: Teacher = {
    ...t1,
    id: "m-t2",
    name: "T. MatchTwo",
    classInUid: "880002",
  };
  const t3: Teacher = {
    ...t1,
    id: "m-t3",
    name: "T. MatchThree",
    classInUid: "880003",
  };
  data.teachers = [t1, t2, t3];

  const intent: ScheduleIntent = {
    mode: "fixed",
    materialIds: ["m2"],
    startDate: "2026-11-23", // Monday
    weeks: 2,
    frequency: 1,
    dailyLimit: 1,
    duration: 25,
    windows: [{ day: 1, start: "19:00", end: "20:00" }],
    priority: "teacher",
  };

  return { data, student, intent, teachers: [t1, t2, t3] };
}

describe("一键排课 6 阶段完整规则实测", () => {
  it("阶段1（前置准入）：拦截停课/结课/退费、账号未就绪、教务未分队组、未绑教材，并支持不限周期换算", () => {
    for (const status of ["停课", "退费", "结课"] as const) {
      const { data, student, intent } = baseFixture();
      student.status = status;
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      data.classInAccounts = [];
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      student.classInChange = {
        phase: "canceling",
        uid: "999",
        phone: "13900000000",
        lessonIds: [],
        operator: "Rita",
        sourceUid: "990000",
        requestedByAccountId: "u2",
      };
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      student.rebookingLessonIds = ["l-pending"];
      data.lessons.push({
        ...createSeed().lessons[0],
        id: "l-pending",
        studentId: student.id,
        status: "已取消",
        syncState: "pending",
      });
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      data.accounts.find((a) => a.id === "u2")!.classInUid = undefined;
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      const owner = data.accounts.find((a) => a.id === "u2")!;
      owner.team = "";
      owner.group = "";
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      student.materialIds = [];
      expect(getFixedSchedulePlans(data, student.id, intent)).toEqual([]);
    }

    {
      const { data, student, intent } = baseFixture();
      data.orders = [];
      student.balance = 5;
      const saved = transition(data, {
        type: "student.scheduleIntent.update",
        studentId: student.id,
        intent: { ...intent, unlimited: true, frequency: 2, dailyLimit: 1 },
      }).data;
      expect(saved.students.find((s) => s.id === student.id)!.scheduleIntent).toMatchObject({
        targetLessons: 5,
        weeks: 3,
      });
    }
  });

  it("阶段2（候选老师硬性过滤）：同队不限组(且不限渠道)、在职、ClassIn、教材、培训、风险标签过滤，且已移除年龄/少儿限制", () => {
    const { data, student, intent, teachers } = baseFixture();
    const [okTeacher, adultOnlyTeacher, extraTeacher] = teachers;

    // 1. 不含「少儿」类别、仅含「成人/商务」的老师，对 7 岁低龄学员也可参与一键匹配并完成推荐排课与改课
    adultOnlyTeacher.categories = ["成人", "商务"];
    student.age = 7;

    // 2. 构造各种应被过滤掉的老师
    const diffChannelSameOrg: Teacher = { ...okTeacher, id: "t-channel", so: "WeTalk", classInUid: "880010" };
    const diffGroup: Teacher = { ...okTeacher, id: "t-diff-group", team: "A队", group: "一组", classInUid: "880011" };
    const diffTeam: Teacher = { ...okTeacher, id: "t-diff-team", team: "B队", group: "二组", classInUid: "880012" };
    const noTeam: Teacher = { ...okTeacher, id: "t-no-team", team: undefined, group: undefined, classInUid: "880013" };
    const resigned: Teacher = { ...okTeacher, id: "t-resigned", status: "已离职", classInUid: "880014" };
    const offboardingFlag: Teacher = {
      ...okTeacher,
      id: "t-offboarding",
      offboarding: {
        status: "pending_notice",
        effectiveDate: "2026-12-15",
        reason: "个人原因",
        requestedAt: new Date().toISOString(),
        requestedBy: "Tina",
        studentNotices: [],
      },
      classInUid: "880015",
    };
    const pendingLeaveStatus: Teacher = { ...okTeacher, id: "t-wait-leave", status: "待离职", classInUid: "880016" };
    const noClassIn: Teacher = { ...okTeacher, id: "t-no-ci", classInUid: undefined };
    const wrongMaterial: Teacher = { ...okTeacher, id: "t-wrong-mat", materialIds: ["m1"], classInUid: "880017" };
    const untrained: Teacher = { ...okTeacher, id: "t-untrained", trained: false, classInUid: "880018" };
    const riskAbsent: Teacher = { ...okTeacher, id: "t-tt61", tags: ["tt-61"], classInUid: "880019" };
    const riskPaused: Teacher = { ...okTeacher, id: "t-tt64", tags: ["tt-64"], classInUid: "880020" };
    const riskNet: Teacher = { ...okTeacher, id: "t-tt65", tags: ["tt-65"], classInUid: "880021" };
    const riskDevice: Teacher = { ...okTeacher, id: "t-tt66", tags: ["tt-66"], classInUid: "880022" };
    const riskNoNew: Teacher = { ...okTeacher, id: "t-tt63", tags: ["tt-63"], classInUid: "880023" };
    const riskLeavingTag: Teacher = { ...okTeacher, id: "t-tt62", tags: ["tt-62"], classInUid: "880024" };
    const riskNotL1: Teacher = { ...okTeacher, id: "t-tt42", tags: ["tt-42"], classInUid: "880025" };
    const warnOnly: Teacher = {
      ...okTeacher,
      id: "t-warn",
      tags: ["tt-67", "tt-53", "tt-54", "tt-55", "tt-59", "tt-20", "tt-57"],
      classInUid: "880026",
    };

    data.teachers = [
      okTeacher,
      adultOnlyTeacher,
      extraTeacher,
      diffChannelSameOrg,
      diffGroup,
      diffTeam,
      noTeam,
      resigned,
      offboardingFlag,
      pendingLeaveStatus,
      noClassIn,
      wrongMaterial,
      untrained,
      riskAbsent,
      riskPaused,
      riskNet,
      riskDevice,
      riskNoNew,
      riskLeavingTag,
      riskNotL1,
      warnOnly,
    ];

    const plans = getFixedSchedulePlans(data, student.id, intent);
    const recommendedIds = plans.map((p) => p.primaryTeacherId);

    // 应保留的老师（含同队不同组）
    expect(recommendedIds).toContain(okTeacher.id);
    expect(recommendedIds).toContain(adultOnlyTeacher.id);
    expect(recommendedIds).toContain(diffChannelSameOrg.id);
    expect(recommendedIds).toContain(diffGroup.id);
    expect(recommendedIds).toContain(warnOnly.id);

    // 应排除的老师
    for (const blockedId of [
      diffTeam.id,
      noTeam.id,
      resigned.id,
      offboardingFlag.id,
      pendingLeaveStatus.id,
      noClassIn.id,
      wrongMaterial.id,
      untrained.id,
      riskAbsent.id,
      riskPaused.id,
      riskNet.id,
      riskDevice.id,
      riskNoNew.id,
      riskLeavingTag.id,
      riskNotL1.id,
    ]) {
      expect(recommendedIds).not.toContain(blockedId);
    }

    // 仅预警标签不拦截但输出 warnings
    expect(teacherFit(data, student, warnOnly).warnings).toHaveLength(7);
    expect(teacherFit(data, student, warnOnly).blocked).toEqual([]);

    // L2 学员不被 tt-42（不适合教0基础）拦截
    student.level = "L2";
    expect(getFixedSchedulePlans(data, student.id, intent).map((p) => p.primaryTeacherId)).toContain(riskNotL1.id);

    // 已有授课关系的学员不被 tt-63 拦截，tt-62 放行但标预警
    student.teacherId = riskNoNew.id;
    expect(teacherFit(data, student, riskNoNew).blocked).toEqual([]);
    student.teacherId = riskLeavingTag.id;
    expect(teacherFit(data, student, riskLeavingTag).blocked).toEqual([]);
    expect(teacherFit(data, student, riskLeavingTag).warnings).toContain("待离职：请尽快更换老师");

    // trainingRequired = false 时允许未完成培训老师
    data.rules.trainingRequired = false;
    expect(getFixedSchedulePlans(data, student.id, intent).map((p) => p.primaryTeacherId)).toContain(untrained.id);

    // 实际使用不含「少儿」类别的老师执行 recommended 排课与改课均成功
    const scheduled = transition(data, {
      type: "lesson.schedule",
      studentId: student.id,
      teacherId: adultOnlyTeacher.id,
      slots: [{ date: "2026-11-23", time: "19:00" }],
      duration: 25,
      kind: "固定课",
      material: "Power Up 3",
      selectionMode: "recommended",
    }).data;
    const lesson = scheduled.lessons[0];
    expect(lesson.teacherId).toBe(adultOnlyTeacher.id);
    expect(() =>
      transition(scheduled, {
        type: "lesson.reschedule",
        id: lesson.id,
        date: "2026-11-23",
        time: "19:30",
        teacherId: adultOnlyTeacher.id,
        reason: "测试改期",
      }),
    ).toThrow("系统已取消单节调课功能");
  });

  it("阶段3（学员画像 -> 老师标签映射）：验证9组年龄基础、性格、全量兴趣正则及边界行为", () => {
    const { student } = baseFixture();

    const matrix: Array<[number, "L1" | "L2" | "L3", string[], string[]]> = [
      [4, "L1", ["tt-38", "tt-41"], ["tt-31", "tt-47"]],
      [4, "L2", ["tt-38", "tt-l2"], []],
      [4, "L3", ["tt-38", "tt-l3"], []],
      [7, "L1", ["tt-39", "tt-41"], ["tt-27", "tt-28"]],
      [7, "L2", ["tt-39", "tt-l2"], ["tt-28"]],
      [7, "L3", ["tt-39", "tt-l3"], ["tt-25"]],
      [11, "L1", ["tt-40", "tt-41"], ["tt-36", "tt-27"]],
      [11, "L2", ["tt-40", "tt-l2"], ["tt-25"]],
      [11, "L3", ["tt-40", "tt-l3"], ["tt-25", "tt-26"]],
    ];
    for (const [age, level, expectedPrimary, expectedSecondary] of matrix) {
      const p = studentMatchProfile({ ...student, age, level, personality: "", interests: "" });
      expect(p.primary).toEqual(expectedPrimary);
      expect(p.secondary).toEqual(expectedSecondary);
    }

    // 性格
    const introverted = studentMatchProfile({ ...student, age: null, ageGroup: undefined, ageText: "", level: "", personality: "慢热", interests: "" });
    expect(introverted.primary).toEqual(["tt-34", "tt-35"]);
    expect(introverted.secondary).toEqual(["tt-29"]);

    const outgoing = studentMatchProfile({ ...student, age: null, ageGroup: undefined, ageText: "", level: "", personality: "活泼", interests: "" });
    expect(outgoing.primary).toEqual(["tt-32"]);
    expect(outgoing.secondary).toEqual(["tt-46"]);

    // 兴趣全部正则规则
    const interestCases: Array<[string, string[]]> = [
      ["奥特曼", ["tt-43"]],
      ["迪士尼", ["tt-44"]],
      ["唱歌", ["tt-48"]],
      ["画画", ["tt-45"]],
      ["乐高", ["tt-46"]],
      ["公仔", ["tt-47"]],
      ["汽车", ["tt-45", "tt-46"]],
      ["手工", ["tt-45"]],
      ["拼图", ["tt-49"]],
      ["游泳", ["tt-51"]],
    ];
    for (const [interests, expected] of interestCases) {
      const p = studentMatchProfile({ ...student, age: null, ageGroup: undefined, ageText: "", level: "", personality: "", interests });
      expect(p.primary).toEqual(expected);
    }

    // 已修复边界 2 & 3（1 和 4 保持原逻辑）：
    // 2) ageGroup 为 "" 时兜底读取 ageText
    const fallbackAgeText = studentMatchProfile({ ...student, age: null, ageGroup: "", ageText: "少儿(6-9岁)", level: "L1", personality: "", interests: "" });
    expect(fallbackAgeText.primary).toEqual(["tt-39", "tt-41"]);
    expect(fallbackAgeText.secondary).toEqual(["tt-27", "tt-28"]);

    // 3a) 年龄与基础拆开：只填年龄（或等级为非 L1-L3/留空）时仍匹配年龄分组标签
    for (const badOrEmptyLevel of ["", "A2"]) {
      const ageOnly = studentMatchProfile({ ...student, age: 7, level: badOrEmptyLevel, personality: "", interests: "" });
      expect(ageOnly.primary).toEqual(["tt-39"]);
      expect(ageOnly.secondary).toEqual([]);
      expect(ageOnly.missingInfo).toContain("L1–L3基础");
      expect(ageOnly.missingInfo).not.toContain("年龄分组");
      expect(ageOnly.sources.map((s) => s.label)).toContain("年龄分组：少儿");
    }

    // 3b) 年龄与基础拆开：只填 L1 基础（无年龄）时仍匹配擅长0基础，且触发 tt-42 拦截
    const levelOnly = studentMatchProfile({ ...student, age: null, ageGroup: "", ageText: "", level: "L1", personality: "", interests: "" });
    expect(levelOnly.primary).toEqual(["tt-41"]);
    expect(levelOnly.secondary).toEqual([]);
    expect(levelOnly.missingInfo).toContain("年龄分组");
    expect(levelOnly.missingInfo).not.toContain("L1–L3基础");
    expect(levelOnly.sources.map((s) => s.label)).toContain("口语基础：L1");

    // 2b) 问卷与画像的年龄段（ageGroup）优先于具体数字年龄（age）
    const ageGroupOverride = studentMatchProfile({ ...student, age: 7, ageGroup: "大童 (10-12岁+)", ageText: "", level: "L2", personality: "", interests: "" });
    expect(ageGroupOverride.primary).toEqual(["tt-40", "tt-l2"]);
    expect(ageGroupOverride.secondary).toEqual(["tt-25"]);
    expect(ageGroupOverride.primary).not.toContain("tt-39");

    // 4) 问卷选项「昆虫」仍无对应兴趣标签规则
    const insect = studentMatchProfile({ ...student, age: null, ageGroup: undefined, ageText: "", level: "", personality: "", interests: "昆虫" });
    expect(insect.primary).toEqual([]);
  });

  it("阶段4（单节时间可用性）：网格、合并可用时段、请假、未过期锁位、已有课及待生效课表", () => {
    const { data, student, teachers } = baseFixture();
    const [t1] = teachers;
    // 相邻两段拼接覆盖 50 分钟课：19:00-19:30 + 19:30-20:00
    t1.availability = [
      { day: 1, start: "19:00", end: "19:30" },
      { day: 1, start: "19:30", end: "20:00" },
    ];
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 50, student.id)).toEqual([]);
    // 非整点半点被拒绝
    expect(isAvailable(data, t1.id, "2026-11-23", "19:15", 25, student.id)).toContain("上课开始时间须为整点或半点");

    // 待生效课表在生效日期后切换
    t1.pendingSchedule = {
      effectiveDate: "2026-11-30",
      slots: [{ day: 1, start: "20:00", end: "21:00" }],
    };
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 25, student.id)).toEqual([]);
    expect(isAvailable(data, t1.id, "2026-11-30", "19:00", 25, student.id)).toContain("不在老师的可上课时间内");
    expect(isAvailable(data, t1.id, "2026-11-30", "20:00", 25, student.id)).toEqual([]);
    t1.pendingSchedule = undefined;

    // 老师请假拦截
    data.leaves.push({
      id: "leave-1",
      teacherId: t1.id,
      start: "2026-11-23",
      end: "2026-11-23",
      reason: "事假",
      status: "已登记",
    });
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 25, student.id)).toContain("老师这段时间请假");
    data.leaves = [];

    // 有效锁位拦截，过期锁位放行
    data.slotLocks = [
      {
        studentId: "other-student",
        teacherId: t1.id,
        date: "2026-11-23",
        time: "19:00",
        duration: 25,
        operator: "Rita",
        expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      },
      {
        studentId: "other-student",
        teacherId: t1.id,
        date: "2026-11-30",
        time: "19:00",
        duration: 25,
        operator: "Rita",
        expiresAt: new Date(Date.parse(DEMO_TODAY + "T00:00:00+08:00") - 60_000).toISOString(),
      },
    ];
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 25, student.id)).toContain("时段已锁定");
    expect(isAvailable(data, t1.id, "2026-11-30", "19:00", 25, student.id)).toEqual([]);
    data.slotLocks = [];

    // 老师已有课、学员已有课及 ClassIn 未同步完成占位冲突
    data.lessons.push({
      ...createSeed().lessons[0],
      id: "occupied-teacher",
      studentId: "other-s",
      teacherId: t1.id,
      date: "2026-11-23",
      time: "19:00",
      duration: 25,
      status: "未开始",
    });
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 25, student.id)).toContain("老师这个时间已经有课");

    data.lessons[0] = {
      ...data.lessons[0],
      studentId: student.id,
      teacherId: "other-t",
      status: "已取消",
      syncState: "pending",
    };
    expect(isAvailable(data, t1.id, "2026-11-23", "19:00", 25, student.id)).toContain("学员这个时间已经有课");
  });

  it("阶段5与阶段6（单老师DP选位与排序优先级）：可排节数>0整体排在0节可排前，同组按当前任课与匹配度排序", () => {
    const { data, student, intent, teachers } = baseFixture();
    const [tCurrent, tHighTagZeroSlot, tMorePrimary] = teachers;
    const tSecondaryOnly: Teacher = { ...tCurrent, id: "m-t4", name: "T. SecOnly", classInUid: "880004" };
    const tLate: Teacher = { ...tCurrent, id: "m-t5", name: "T. Late", classInUid: "880005" };
    const tNoTag: Teacher = { ...tCurrent, id: "m-t6", name: "T. NoTag", classInUid: "880006" };

    // student: age 7 (少儿), level L1 -> primary: tt-39, tt-41, tt-34, tt-35, tt-45; secondary: tt-27, tt-28, tt-29
    student.teacherId = tCurrent.id;
    tCurrent.tags = []; // 即使没命中标签，只要有可排时间，当前任课老师应排第1
    tHighTagZeroSlot.tags = ["tt-39", "tt-41", "tt-34", "tt-35", "tt-45"]; // 命中5主标签，但0可用时间
    tHighTagZeroSlot.availability = [];
    tMorePrimary.tags = ["tt-39", "tt-41"]; // 命中2主标签，有时间
    tSecondaryOnly.tags = ["tt-39", "tt-27", "tt-28"]; // 命中1主+2次标签，有时间
    tLate.tags = ["tt-39", "tt-41", "tt-34", "tt-35", "tt-45", "tt-60"]; // 含爱迟到，虽命中5主标签仍降权
    tNoTag.tags = []; // 无标签，但可排

    data.teachers = [tLate, tNoTag, tSecondaryOnly, tMorePrimary, tHighTagZeroSlot, tCurrent];

    const plans = getFixedSchedulePlans(data, student.id, intent);
    expect(plans.map((p) => p.primaryTeacherId)).toEqual([
      tCurrent.id,         // 1. 有可排时间 + 当前任课老师最优先
      tMorePrimary.id,     // 2. 有可排时间 + 无爱迟到，命中2个主标签
      tSecondaryOnly.id,   // 3. 有可排时间 + 无爱迟到，命中1个主标签 + 2次标签
      tNoTag.id,           // 4. 有可排时间 + 无爱迟到，0标签
      tLate.id,            // 5. 有可排时间 + 含 tt-60 爱迟到自动降权
      tHighTagZeroSlot.id, // 6. 0节可排整体排在可排节数>0的老师之后
    ]);
    expect(plans.find((p) => p.primaryTeacherId === tHighTagZeroSlot.id)).toMatchObject({
      primaryCount: 0,
      coveredCount: 0,
      teacherCount: 0,
      matchedWeeklySlots: 0,
      requiredWeeklySlots: 1,
      slots: [],
    });

    // 验证当无任课老师且标签相同时：按可排节数 primaryCount 从高到低排，不自动由其他老师补齐
    student.teacherId = "";
    const [a, b, c] = [tCurrent, tMorePrimary, tSecondaryOnly];
    a.tags = [];
    b.tags = [];
    c.tags = [];
    data.teachers = [a, b, c];
    // 周一两周：2026-11-23, 2026-11-30
    a.availability = [{ day: 1, start: "19:00", end: "19:30" }];
    b.availability = [{ day: 1, start: "19:00", end: "19:30" }];
    c.availability = []; // c 无可用时间
    // 让 b 在 2026-11-30 有课，所以 a 自己上满2节，b 仅上1节且保留1节空缺，c 0节
    data.lessons.push({
      ...createSeed().lessons[0],
      id: "busy-b",
      studentId: "other",
      teacherId: b.id,
      date: addDays(intent.startDate, 7),
      time: "19:00",
      duration: 25,
      status: "未开始",
    });
    const tiedPlans = getFixedSchedulePlans(data, student.id, intent);
    expect(tiedPlans.map((p) => p.primaryTeacherId)).toEqual([a.id, b.id, c.id]);
    expect(tiedPlans[0]).toMatchObject({ coveredCount: 2, primaryCount: 2, teacherCount: 1, matchedWeeklySlots: 1 });
    expect(tiedPlans[1]).toMatchObject({ coveredCount: 1, primaryCount: 1, teacherCount: 1, matchedWeeklySlots: 1 });
    expect(tiedPlans[2]).toMatchObject({ coveredCount: 0, primaryCount: 0, teacherCount: 0, matchedWeeklySlots: 0 });

    // 验证匹配度比较函数本身仍对含爱迟到标签降权
    expect(compareTeacherFit(data, student, tMorePrimary, tLate)).toBeLessThan(0);
  });
});
