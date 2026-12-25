import { initializeTeacherNumbers } from "./teacherNumbers";
import { initializeTeacherTags } from "./teacherTags";
import {
  assignSampleTeams,
  migrateProjectChannels,
  migrateRolesAndScopesV1,
  migrateStudentLifecyclePermission,
  migrateStudentOwners,
  migrateTeamCatalog,
} from "./organization";
import { migrateFeedbackCatalog } from "./feedbackCatalog";
import { migrateStudentVisitSummaries } from "./studentVisits";
import { emptyStudentProfile } from "./model";
import {
  type DemoState,
  type Student,
  type Teacher,
  type Lesson,
  type AvailabilitySlot,
  superAdminRole,
  staffRoles,
  addDays,
  DEMO_TODAY,
} from "./model";
const hours = (
  days: number[],
  ranges: [string, string][],
): AvailabilitySlot[] =>
  days.flatMap((day) => ranges.map(([start, end]) => ({ day, start, end })));
const teacherAvailability: AvailabilitySlot[][] = [
  [
    ...hours([1, 2, 3, 4, 5, 6], [["10:00", "18:00"], ["18:00", "21:00"]]),
    ...hours([0], [["18:00", "21:00"]]),
  ],
  [
    ...hours([3, 4, 5], [["18:00", "22:00"]]),
    ...hours([6, 0], [["10:00", "22:00"]]),
  ],
  hours([1, 2, 4, 5, 6, 0], [["17:00", "22:00"]]),
  [
    ...hours([2, 3, 4, 5], [["18:00", "22:00"]]),
    ...hours([6, 0], [["14:00", "20:00"]]),
  ],
  [
    ...hours(
      [1, 2, 3, 4],
      [
        ["16:00", "18:00"],
        ["19:00", "22:00"],
      ],
    ),
    ...hours(
      [6, 0],
      [
        ["10:00", "12:00"],
        ["13:00", "18:00"],
        ["19:00", "22:00"],
      ],
    ),
  ],
  [
    ...hours([2, 3, 4, 5], [["16:00", "21:30"]]),
    ...hours([6, 0], [["15:00", "21:30"]]),
  ],
  [],
  [],
];
export function createSeed(): DemoState {
  const teacherNames = [
    "Carol",
    "Destiny",
    "Rhea",
    "Kathy",
    "Micha",
    "Glyzel",
    "Jasshiel",
    "Erika",
  ];
  const teachers: Teacher[] = teacherNames.map((name, i) => ({
    id: `t${i + 1}`,
    name: `T. ${name}`,
    so: [
      "BigBrains",
      "BigBrains",
      "CleverOaks",
      "WeTalk",
      "Mellany",
      "CleverOaks",
      "BigBrains",
      "Mellany",
    ][i],
    ...(i === 7
      ? {}
      : i % 3 === 0
        ? { team: "B队" }
        : { team: "A队" }),
    accent: ["B+", "A", "B+", "B", "A", "B+", "B", "A"][i],
    level: i % 3 ? "B" : "A",
    categories: i === 6 ? ["成人", "商务"] : ["少儿", "成人", "雅思"],
    status: "在职",
    trained: i !== 7,
    needConfirm: i === 1,
    phone: `1390000120${i}`,
    teachingPhilosophy: "耐心、有亲和力，善于通过互动引导学员表达。拥有三年以上线上教学经验。",
    rate: 180 + i * 10,
    availability: teacherAvailability[i],
    availabilityFrom: "",
    availabilityNote:
      i === 6
        ? "原表：周一至周四、周日18:00–22:00，20号开始，具体日期待核实"
        : "",
    availabilitySource: i === 7 ? "entered" : "reference",
    tags: i % 2 ? ["tt-32", "tt-27"] : ["tt-34", "tt-18"],
  }));
  const names = [
    "Jayden",
    "Molly",
    "Miya",
    "Lucy",
    "Leo",
    "Anna",
    "Kimi",
    "Nancy",
    "Lily",
    "Angela",
    "Eric",
    "Ken",
    "Lucas",
    "Emily",
    "Oliver",
    "Chloe",
    "Sophia",
    "Oscar",
    "Eva",
    "Zoe",
    "Alex",
    "Emma",
    "Ethan",
    "Ella",
  ];
  const chineseNames = ["王子轩", "李沐晴", "陈米娅", "林可欣", "张乐乐", "周安娜"];
  const students: Student[] = names.map((name, i) => ({
    ...emptyStudentProfile(),
    teacherChanges: [],
    serviceStopResults: [],
    id: `s${i + 1}`,
    englishName: name,
    name: chineseNames[i % chineseNames.length],
    chineseName: chineseNames[i % chineseNames.length],
    age: i % 7 === 6 ? 18 : 7 + (i % 8),
    project: ["K12", "14", "乐说"][i % 3],
    channel: ["许老师", "ToC", "黄子妈妈", "艺动"][i % 4],
    owner: i % 3 ? "Rita" : "Roma",
    phone: `1380000${String(1234 + i)}`,
    email: "",
    status:
      i === 3 || i === 13 || i === 20
        ? "待排课"
        : i === 5
          ? "退费"
          : i === 9 || i === 17
            ? "停课"
            : "在读",
    level: ["L1", "L2", "L3"][i % 3],
    material: ["Power Up 3", "Power Up 1", "Power Up Starter", "Think 1"][
      i % 4
    ],
    unit: "",
    teacherId: i === 3 || i === 13 || i === 20 ? "" : `t${(i % 7) + 1}`,
    balance: [18, 3, 24, 12, 1, 0, 8, 0, 32, 16, 4, 48][i % 12],
    preferences: i % 2 ? "喜欢活泼、互动多的老师" : "希望老师耐心，语速适中",
    goal: "培养开口表达的信心，提升自然拼读与阅读能力。",
    createdAt: "2026-09-01",
    lastLesson: i === 17 ? "2026-10-10" : "2026-10-30",
  }));
  Object.assign(students[0], {
    sourceSequence: "1",
    groupName: "Crazy Talk 学习群",
    orderStatus: "正常",
    purchaseDate: "2026-09-01",
    totalUnits: 48,
    teacherName:
      teachers.find((item) => item.id === students[0].teacherId)?.name || "",
    scheduleText: "周二、周四 19:00",
    frequencyText: "2*25mins",
    firstLessonDate: "2026-09-03",
    gender: "男",
    personality: "喜欢表达",
    foreignTeacherExperience: "有",
    renewalStatus: "",
    legacyComplaints: "0",
    legacyCompensations: "",
    legacyMissed: "",
    originalTeacher: "",
    firstChangedTeacher: "",
    secondChangedTeacher: "",
    monthlyRecords: [],
  });
  const lessons: Lesson[] = [];
  const makeLesson = (
    student: Student,
    date: string,
    time: string,
    status: Lesson["status"],
    index: number,
  ): Lesson => ({
    id: `l${index}`,
    studentId: student.id,
    teacherId: student.teacherId || "t1",
    date,
    time,
    duration: index % 6 === 0 ? 50 : 25,
    kind: index % 4 === 0 ? "临时课" : "固定课",
    status,
    attendance: "正常",
    deducted: status === "已完成",
    confirmedUnits: index % 6 === 0 ? 2 : 1,
    sync: "已同步",
    syncReason: "",
    material: student.material,
    note: "",
    teacherIn: status === "已完成" ? time : "",
    teacherOut: status === "已完成" ? endTime(time, index % 6 === 0 ? 50 : 25) : "",
    studentIn: status === "已完成" ? time : "",
    studentOut: status === "已完成" ? endTime(time, index % 6 === 0 ? 50 : 25) : "",
    leaveFlag: false,
    conflict: false,
  });
  let n = 1;
  for (let d = -5; d < 15; d++) {
    students
      .slice(0, 18)
      .filter((s) => s.status === "在读")
      .forEach((s, i) => {
        if ((i + d + 20) % 3 !== 0) return;
        const time = `${18 + Math.floor(i / 4)}:${i % 2 ? "30" : "00"}`;
        lessons.push(
          makeLesson(
            s,
            addDays(DEMO_TODAY, d),
            time,
            d < 0 ? "已完成" : "未开始",
            n++,
          ),
        );
      });
  }
  students
    .filter((s) => s.status === "在读")
    .slice(0, 9)
    .forEach((s, i) => {
      const l = makeLesson(
        s,
        "2026-10-30",
        `${18 + Math.floor(i / 2)}:${i % 2 ? "30" : "00"}`,
        "待确认",
        n++,
      );
      s.balance = Math.max(s.balance, l.duration / 25);
      l.attendance =
        i < 4
          ? "正常"
          : i === 4
            ? "学员缺席"
            : i === 5
              ? "老师缺席"
              : i === 6
                ? "老师迟到"
                : i === 7
                  ? "无数据"
                  : "账号待关联";
      if (l.attendance === "学员缺席") {
        l.studentIn = "";
        l.studentOut = "";
      }
      if (l.attendance === "老师缺席") {
        l.teacherIn = "";
        l.teacherOut = "";
      }
      if (l.attendance === "老师迟到") l.teacherIn = endTime(l.time, 8);
      if (l.attendance === "无数据") {
        l.teacherIn = "";
        l.teacherOut = "";
        l.studentIn = "";
        l.studentOut = "";
      }
      lessons.push(l);
    });
  const available = new Map(students.map(s => [s.id, s.balance]));
  for (const lesson of lessons.filter(l => l.status === "待确认")) {
    available.set(lesson.studentId, available.get(lesson.studentId)! - lesson.duration / 25);
  }
  const fundedLessons = lessons.filter(lesson => {
    if (lesson.status !== "未开始") return true;
    const units = lesson.duration / 25;
    const remaining = available.get(lesson.studentId)!;
    if (remaining < units) return false;
    available.set(lesson.studentId, remaining - units);
    return true;
  });
  if (lessons[6]) {
    lessons[6].sync = "未同步";
    lessons[6].syncReason = "课程时间还未更新到 ClassIn，请重新更新。";
  }
  const seed: DemoState = {
    version: 1,
    revision: 0,
    students,
    teachers,
    lessons: fundedLessons,
    referrals: [],
    tasks: [
      {
        id: "task-demo-1",
        studentId: students[0].id,
        title: "回访学习情况",
        owner: students[0].owner,
        dueDate: DEMO_TODAY,
        note: "请回访学习情况，并在学员档案记录处理结果。",
        status: "待处理",
        result: "",
        completedAt: "",
      },
    ],
    feedback: [
      {
        source: "",
        teacherName: "",
        so: "",
        stage: "课中问题",
        grade: "",
        categories: [],
        customerProgress: "",
        customerResult: "",
        jointVerdict: "",
        tmResult: "",
        tmDate: "",
        tmNote: "",
        screenshots: [],
        followUps: [],
        id: "FB20261030-0001",
        studentId: "s7",
        teacherId: "t4",
        lessonId: "",
        date: "2026-10-30",
        rating: "差评",
        category: "老师相关 / 设备网络 / 音频问题超过 3 分钟",
        content:
          "老师麦克风声音很小，孩子有几次听不清楚。希望下次课前检查一下设备。",
        status: "待处理",
        owner: "Roma",
        processNote: "",
        verdict: "",
        measures: [],
        repeat: true,
      },
      {
        source: "",
        teacherName: "",
        so: "",
        stage: "课中问题",
        grade: "",
        categories: [],
        customerProgress: "",
        customerResult: "",
        jointVerdict: "",
        tmResult: "",
        tmDate: "",
        tmNote: "",
        screenshots: [],
        followUps: [],
        id: "FB20261029-0002",
        studentId: "s1",
        teacherId: "t1",
        lessonId: "",
        date: "2026-10-29",
        rating: "差评",
        category: "老师相关 / 教学问题 / 缺乏互动",
        content: "今天老师讲得比较多，Jayden 开口的机会不够。",
        status: "等待判定",
        owner: "Rita",
        processNote: "已与老师核实，建议增加引导式提问。",
        verdict: "",
        measures: [],
        repeat: false,
      },
      {
        source: "",
        teacherName: "",
        so: "",
        stage: "课中问题",
        grade: "",
        categories: [],
        customerProgress: "",
        customerResult: "",
        jointVerdict: "",
        tmResult: "",
        tmDate: "",
        tmNote: "",
        screenshots: [],
        followUps: [],
        id: "FB20261028-0003",
        studentId: "s2",
        teacherId: "t1",
        lessonId: "",
        date: "2026-10-28",
        rating: "好评",
        category: "教学表扬",
        content: "孩子很喜欢老师的小游戏，愿意主动表达了。",
        status: "已完成",
        owner: "Rita",
        processNote: "已转达老师，感谢老师的用心。",
        verdict: "老师无责",
        measures: ["提醒"],
        repeat: false,
      },
      {
        source: "",
        teacherName: "",
        so: "",
        stage: "课中问题",
        grade: "",
        categories: [],
        customerProgress: "",
        customerResult: "",
        jointVerdict: "",
        tmResult: "",
        tmDate: "",
        tmNote: "",
        screenshots: [],
        followUps: [],
        id: "FB20261027-0004",
        studentId: "s9",
        teacherId: "t3",
        lessonId: "",
        date: "2026-10-27",
        rating: "差评",
        category: "老师相关 / 职业素养 / 迟到",
        content: "老师迟到 8 分钟，学员希望得到说明。",
        status: "处理中",
        owner: "Roma",
        processNote: "正在核对上课时间。",
        verdict: "",
        measures: [],
        repeat: false,
      },
    ],
    credits: students.map((s, i) => ({
      id: `c${i}`,
      studentId: s.id,
      date: "2026-10-01",
      type: "期初课时",
      units: s.balance,
      balance: s.balance,
      note: "期初课时",
      operator: "Rita",
    })),
    events: [
      {
        id: "ev1",
        studentId: "s1",
        teacherId: "t1",
        date: "2026-10-29",
        type: "回访",
        content: "月度跟进 · 4 星 · 学员反馈最近更愿意开口，继续观察阅读进度。",
        operator: "Rita",
        visit: {
          stage: "月度跟进",
          stars: 4,
          text: "学员反馈最近更愿意开口，继续观察阅读进度。",
          evidence: "",
        },
      },
    ],
    actions: [
      {
        id: "a1",
        teacherId: "t4",
        feedbackId: "",
        date: "2026-10-29",
        type: "扣款",
        amount: 100,
        reason: "音频问题，待 TM 确认",
        status: "待确认",
      },
      {
        id: "a2",
        teacherId: "t1",
        feedbackId: "",
        date: "2026-10-14",
        type: "扣款",
        amount: 50,
        reason: "迟到 8 分钟",
        status: "已确认",
      },
    ],
    payroll: [
      {
        id: "p-sep-t1",
        teacherId: "t1",
        month: "2026-09",
        lessons: 72,
        adjustment: 0,
        adjustmentNote: "",
        status: "已确认" as const,
      },
      ...teachers.map((t, i) => ({
        id: `p${i + 1}`,
        teacherId: t.id,
        month: "2026-10",
        lessons: 68 + i * 7,
        adjustment: i === 2 ? 100 : 0,
        adjustmentNote: i === 2 ? "代课奖励" : "",
        status:
          i === 2
            ? ("已确认" as const)
            : i === 5
              ? ("已发放" as const)
              : ("待确认" as const),
      })),
    ],
    reports: [],
    roles: [
      superAdminRole(),
      ...staffRoles(),
      {
        id: "finance",
        name: "财务",
        description: "课酬核对与薪资发放",
        permissions: [
          "payroll.view",
          "payroll.export",
          "payroll.adjust",
          "payroll.confirm",
          "payroll.mark_paid",
          "field.pay_amount",
          "pay_rate.edit",
          "teacher.view",
        ],
        scope: "本组",
      },
    ],
    accounts: [
      {
        id: "u1",
        name: "管理员",
        phone: "13800000000",
        roleId: "admin",
        scope: "全部",
        enabled: true,
      },
      {
        id: "u2",
        name: "Rita",
        phone: "13800001234",
        roleId: "ops",
        scope: "本队",
        enabled: true,
      },
      {
        id: "u3",
        name: "Roma",
        phone: "13900005678",
        roleId: "ops",
        scope: "本队",
        enabled: true,
      },
      {
        id: "u4",
        name: "Tina",
        phone: "13700009012",
        roleId: "tm",
        scope: "全部",
        enabled: true,
      },
      {
        id: "u5",
        name: "Grace",
        phone: "13600003456",
        roleId: "ops_lead",
        team: "A队",
        group: "二组",
        scope: "本队",
        enabled: true,
      },
    ],
    catalog: [
      ...["Power Up Starter", "Power Up 1", "Power Up 3", "Think 1"].map(
        (name, i) => ({
          id: `m${i}`,
          type: "教材" as const,
          name,
          detail: "9 个单元",
          enabled: true,
        }),
      ),
      ...["BigBrains", "CleverOaks", "Mellany", "WeTalk"].map((name, i) => ({
        id: `so${i}`,
        type: "SO" as const,
        name,
        detail: i === 0 ? "别名 BigBrain" : "",
        enabled: true,
      })),
      ...["K12", "14", "乐说"].map((name, i) => ({
        id: `pr${i}`,
        type: "项目" as const,
        name,
        detail: "启用项目",
        enabled: true,
      })),
      ...["许老师", "ToC", "黄子妈妈", "艺动"].map((name, i) => ({
        id: `ch${i}`,
        type: "渠道" as const,
        name,
        detail: [
          "K12 · 前缀 X",
          "14 · 前缀 R",
          "K12 · 前缀 EP",
          "乐说 · 前缀 YD",
        ][i],
        enabled: true,
      })),
      ...[
        "老师相关 / 设备网络 / 音频问题超过 3 分钟",
        "老师相关 / 教学问题 / 缺乏互动",
        "老师相关 / 教学问题 / 用错教材",
      ].map((name, i) => ({
        id: `fc${i}`,
        type: "反馈分类" as const,
        name,
        detail: "已启用",
        enabled: true,
      })),
      ...["取消原因", "补偿原因", "学员性格", "老师标签"].map((name, i) => ({
        id: `op${i}`,
        type: "下拉选项" as const,
        name,
        detail: "可维护选项",
        enabled: true,
      })),
    ],
    leaves: [],
    teacherCheckIns: [
      {
        id: "chk-seed-1",
        teacherId: "t1",
        date: addDays(DEMO_TODAY, -2),
        firstLessonId: fundedLessons.find((l) => l.teacherId === "t1" && l.date === addDays(DEMO_TODAY, -2))?.id ?? "seed-l-1",
        firstLessonStart: "18:00",
        firstLessonEnd: "18:25",
        status: "on_time",
        checkedInAt: `${addDays(DEMO_TODAY, -2)}T17:15:00+08:00`,
        alertRecipientIds: [],
      },
      {
        id: "chk-seed-2",
        teacherId: "t1",
        date: addDays(DEMO_TODAY, -1),
        firstLessonId: fundedLessons.find((l) => l.teacherId === "t1" && l.date === addDays(DEMO_TODAY, -1))?.id ?? "seed-l-2",
        firstLessonStart: "18:00",
        firstLessonEnd: "18:25",
        status: "late",
        checkedInAt: `${addDays(DEMO_TODAY, -1)}T17:42:00+08:00`,
        alertSentAt: `${addDays(DEMO_TODAY, -1)}T17:30:00+08:00`,
        alertRecipientIds: ["u2", "u4"],
        resolvedAt: `${addDays(DEMO_TODAY, -1)}T17:42:00+08:00`,
      },
      {
        id: "chk-seed-alert-t2",
        teacherId: "t2",
        date: DEMO_TODAY,
        firstLessonId: fundedLessons.find((l) => l.teacherId === "t2" && l.date === DEMO_TODAY)?.id ?? "seed-l-t2",
        firstLessonStart: "18:00",
        firstLessonEnd: "18:25",
        status: "missed",
        alertSentAt: `${DEMO_TODAY}T17:32:00+08:00`,
        alertRecipientIds: ["u2", "u4"],
      },
    ],
    announcements: [
      {
        id: "ann-1",
        title: "课后请务必拍摄并上传教材进度图片",
        body: "为方便学员及时了解学习进度，请于每节实际授课结束后尽快上传教材进度图片与课堂评语（最晚可在当期半月薪资确认前补传）。",
        publishedAt: `${addDays(DEMO_TODAY, -3)}T09:00:00+08:00`,
        pinned: true,
        active: true,
        createdBy: "教务团队",
      },
      {
        id: "ann-2",
        title: "上班打卡窗口提醒",
        body: "请于每天首节课开课前 60 分钟至首节课结束前完成上班打卡，未及时打卡系统将在课前 30 分钟同步提醒教务与 TM。",
        publishedAt: `${addDays(DEMO_TODAY, -1)}T10:00:00+08:00`,
        pinned: true,
        active: true,
        createdBy: "教学管理",
      },
    ],
    teacherMessages: [
      {
        id: "msg-seed-1",
        teacherId: "t1",
        category: "academic",
        topic: "schedule",
        title: "今日课程提醒",
        titleEn: "Upcoming Lessons",
        body: "请提前 1 小时内完成今日首节课前上班打卡，课后记得上传教材进度图片。",
        bodyEn: "Please clock in within 1 hour before your first lesson today, and remember to upload textbook progress photos after class.",
        createdAt: `${DEMO_TODAY}T08:30:00+08:00`,
        targetPath: "/",
        createdBy: "教务系统",
      },
      {
        id: "msg-seed-2",
        teacherId: "t1",
        category: "payroll",
        topic: "payroll_training",
        title: "半月薪资确认通知",
        titleEn: "Bi-monthly Payroll Notice",
        body: "前期已确认半月薪资可在「我的薪资」页面查看明细与核算状态。",
        bodyEn: "Your confirmed bi-monthly payroll breakdown and settlement status are ready in My Pay.",
        createdAt: `${addDays(DEMO_TODAY, -1)}T14:20:00+08:00`,
        targetPath: "/me/pay",
        createdBy: "财务结算",
      },
      {
        id: "msg-seed-3",
        teacherId: "t1",
        category: "feedback",
        topic: "feedback",
        title: "学员反馈与教学鼓励",
        titleEn: "Student Feedback & Praise",
        body: "学员对课堂互动表现给出五星好评，请前往教学反馈查看详情。",
        bodyEn: "A student gave your class interaction a 5-star review. View details in Feedback.",
        createdAt: `${addDays(DEMO_TODAY, -2)}T16:00:00+08:00`,
        readAt: `${addDays(DEMO_TODAY, -2)}T19:00:00+08:00`,
        targetPath: "/me/feedback",
        createdBy: "TM团队",
      },
      {
        id: "msg-seed-4",
        teacherId: "t1",
        category: "training",
        topic: "payroll_training",
        title: "Training Kit 必修课程更新",
        titleEn: "Required Training Kit Update",
        body: "《少儿自然拼读课堂互动技巧》已上线，请完成学习并通过在线测验。",
        bodyEn: "A new required Training Kit course is now available. Please review the materials and pass the quiz.",
        createdAt: `${addDays(DEMO_TODAY, -3)}T11:00:00+08:00`,
        targetPath: "/me/training/tk-2",
        createdBy: "TM团队",
      },
    ],
    trainingCourses: [
      {
        id: "tk-1",
        title: "教学 SOP 与课堂打卡规范",
        summary: "了解 Crazy Talk 老师端课前上班打卡、课堂互动标准以及课后教材进度拍照上传流程。",
        required: true,
        materials: [
          {
            id: "mat-1",
            kind: "pdf",
            title: "Crazy Talk 教学标准手册 (V2.0).pdf",
            url: "#manual-sop",
            sizeText: "1.8 MB",
          },
          {
            id: "mat-2",
            kind: "video",
            title: "课后教材拍照与评语示范视频",
            url: "#video-sop",
            sizeText: "04:30",
          },
        ],
        questions: [
          {
            id: "q-1-1",
            prompt: "老师每日上班打卡最早可在首节课前多久开始？",
            options: ["开课前 15 分钟", "开课前 30 分钟", "开课前 60 分钟", "前一天晚上"],
            answerIndices: [2],
            multi: false,
          },
          {
            id: "q-1-2",
            prompt: "关于课后教材进度上传，以下哪项描述正确？",
            options: [
              "正常授课结束后需上传教材进度图片",
              "取消或未授课的课程无需上传图片",
              "本期半月薪资确认前均支持补传",
              "以上全部正确",
            ],
            answerIndices: [3],
            multi: false,
          },
        ],
        passScore: 80,
        updatedAt: `${addDays(DEMO_TODAY, -5)}T10:00:00+08:00`,
        active: true,
      },
      {
        id: "tk-2",
        title: "少儿自然拼读课堂互动技巧",
        summary: "提升 25 分钟少儿口语课堂的开口率、正向激励与分层教学技巧。",
        required: true,
        materials: [
          {
            id: "mat-3",
            kind: "pdf",
            title: "Phonics 课堂破冰与游戏卡片库.pdf",
            url: "#manual-phonics",
            sizeText: "2.4 MB",
          },
          {
            id: "mat-4",
            kind: "doc",
            title: "低龄学员课堂话术速查表",
            url: "#doc-phonics",
            sizeText: "420 KB",
          },
        ],
        questions: [
          {
            id: "q-2-1",
            prompt: "面对初次上课容易害羞的低龄学员，哪种破冰方式最推荐？",
            options: [
              "直接开始严格朗读课文",
              "结合表情与简短日常问候并配合奖励贴纸引导开口",
              "全程只播放视频不提问",
            ],
            answerIndices: [1],
            multi: false,
          },
          {
            id: "q-2-2",
            prompt: "25 分钟课程结束后，课堂评语最应该包含什么内容？",
            options: [
              "本节掌握亮点与具体发音/句型改进建议",
              "仅写一个 OK",
              "无关课堂的私人信息",
            ],
            answerIndices: [0],
            multi: false,
          },
        ],
        passScore: 80,
        updatedAt: `${addDays(DEMO_TODAY, -3)}T10:00:00+08:00`,
        active: true,
      },
      {
        id: "tk-3",
        title: "常见设备与网络应急预案（选修）",
        summary: "遇到音频波动或教材翻页异常时的快速排查步骤与沟通话术。",
        required: false,
        materials: [
          {
            id: "mat-5",
            kind: "doc",
            title: "上课网络与麦克风自检清单",
            url: "#doc-network",
            sizeText: "310 KB",
          },
        ],
        questions: [
          {
            id: "q-3-1",
            prompt: "发现学生端听不到老师声音时，第一步建议做什么？",
            options: [
              "立即退出课堂不再上线",
              "检查麦克风输入源与静音状态并在聊天区安抚学员",
            ],
            answerIndices: [1],
            multi: false,
          },
        ],
        passScore: 80,
        updatedAt: `${addDays(DEMO_TODAY, -7)}T10:00:00+08:00`,
        active: true,
      },
    ],
    trainingAttempts: [
      {
        id: "att-seed-1",
        courseId: "tk-1",
        teacherId: "t1",
        answers: { "q-1-1": [2], "q-1-2": [3] },
        score: 100,
        passed: true,
        submittedAt: `${addDays(DEMO_TODAY, -4)}T15:30:00+08:00`,
      },
    ],
    studentFeedbacks: [
      {
        id: "sf-seed-1",
        studentId: "s8",
        teacherId: "t1",
        tutorName: teachers[0]?.name || "T. Carol",
        office: teachers[0]?.so || "BigBrains",
        period: "2026-10-2",
        cutoffLabel: "Oct 2026 (End)",
        content:
          "1. Overall Performance: Li Muqing has shown consistent enthusiasm and steady concentration throughout this bi-monthly cycle.\n\n2. Strengths and Progress: Her listening comprehension and classroom interaction improved noticeably. For example, during yesterday's Think 1 role-play, she answered spontaneously in full sentences: \"I visited my grandparents last Sunday and we cooked noodles together!\"\n\n3. Areas for Improvement: She occasionally drops past-tense endings when telling longer stories, such as saying \"walk\" instead of \"walked\" before self-correcting.\n\n4. Suggestions: Keep encouraging her to retell short picture stories aloud with her own words during our warm-up chats at the start of class.",
        wordCount: 104,
        submittedAt: `${DEMO_TODAY}T14:20:00+08:00`,
        updatedAt: `${DEMO_TODAY}T14:20:00+08:00`,
      },
      {
        id: "sf-seed-2",
        studentId: "s1",
        teacherId: "t1",
        tutorName: teachers[0]?.name || "T. Carol",
        office: teachers[0]?.so || "BigBrains",
        period: "2026-10-1",
        cutoffLabel: "Oct 2026 (15th)",
        content:
          "1. Overall Performance: Jayden stayed engaged and participated eagerly throughout every Power Up 3 lesson in early October.\n\n2. Strengths and Progress: His listening comprehension and speaking fluency grew noticeably. For example, during our travel map role-play, he asked naturally: \"How can we get to the science museum from the train station?\"\n\n3. Areas for Improvement: He occasionally mixes up past-tense verb forms when telling longer stories before quickly correcting himself.\n\n4. Suggestions: Keep encouraging him to share two or three full sentences about his favorite school activities during warm-up.",
        wordCount: 90,
        submittedAt: "2026-10-15T16:10:00+08:00",
        updatedAt: "2026-10-15T16:10:00+08:00",
      },
    ],
    renewals: [],
    teacherSlotLocks: [],
    teacherSlotLockLogs: [],
    rules: {
      lowBalance: 10,
      trainingRequired: true,
    },
    connection: "正常",
    language: "en",
  };
  for (const record of seed.feedback) {
    const learner = students.find((item) => item.id === record.studentId);
    const tutor = teachers.find((item) => item.id === record.teacherId);
    record.source = learner?.project || "";
    record.teacherName = tutor?.name || "";
    record.so = tutor?.so || "";
    record.categories = record.category ? [record.category] : [];
    record.grade = record.rating === "好评" ? "五星" : "二星";
    record.customerProgress =
      record.status === "待处理"
        ? "未处理"
        : record.status === "等待判定"
          ? "待TM判定"
          : record.status === "已完成"
            ? "已完成"
            : "处理中";
    if (record.status === "已完成") {
      record.customerResult = "处理成功";
      record.tmResult = "处理成功";
      record.tmDate = record.date;
      record.tmNote = "已将好评同步老师，鼓励老师继续保持。";
    }
    if (record.processNote)
      record.followUps.push({
        id: `follow-${record.id}`,
        date: `${record.date}T08:00:00.000Z`,
        operator: record.owner,
        section: "客服处理",
        content: record.processNote,
      });
  }
  for (const p of seed.payroll) {
    if (p.status === "待确认") continue;
    const base =
      p.lessons * (seed.teachers.find((t) => t.id === p.teacherId)?.rate || 0);
    const deductions = seed.actions
      .filter(
        (a) =>
          a.teacherId === p.teacherId &&
          a.date.startsWith(p.month) &&
          a.status === "已确认",
      )
      .reduce((sum, a) => sum + a.amount, 0);
    p.snapshot = { base, deductions, total: base - deductions + p.adjustment };
  }
  for (const record of seed.students) {
    if (!record.orderStatus)
      record.orderStatus =
        record.status === "退费"
          ? "退款"
          : record.status === "在读" || record.status === "待排课"
            ? "正常"
            : record.status;
    if (!record.groupName) record.groupName = `${record.name}专属学习群`;
    if (!record.teacherName && record.teacherId)
      record.teacherName =
        seed.teachers.find((teacher) => teacher.id === record.teacherId)
          ?.name || "";
  }
  seed.catalog = migrateFeedbackCatalog(seed.catalog);
  for (const payroll of seed.payroll) {
    if (payroll.status === "待确认" && payroll.opening) {
      payroll.opening.source = "按汇总金额扣除可追溯课酬后计入期初。";
    }
  }
  initializeTeacherTags(seed);
  assignSampleTeams(seed);
  migrateRolesAndScopesV1(seed);
  migrateStudentLifecyclePermission(seed);
  migrateTeamCatalog(seed);
  migrateProjectChannels(seed);
  migrateStudentOwners(seed);
  for (const teacher of seed.teachers) teacher.materialIds = seed.catalog.filter(c => c.type === "教材").map(c => c.id);
  initializeTeacherNumbers(seed);
  migrateStudentVisitSummaries(seed);
  return seed;
}

export function endTime(time: string, duration: number) {
  const [h, m] = time.split(":").map(Number);
  const value = h * 60 + m + duration;
  return (
    String(Math.floor(value / 60)).padStart(2, "0") +
    ":" +
    String(value % 60).padStart(2, "0")
  );
}
