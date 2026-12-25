import { DEMO_DATE, DEMO_NOW, isDemoClockEnabled, operationsNow } from "./clock";
import { halfMonthRecord, payRuleValues, type HalfMonthCommand } from "./halfMonthPayrollSchema";
import {
  lessonOutcomeSchema,
  type LessonCancelCategory,
  type LessonOutcomeCode,
} from "./lessonOutcome";
import { matchingSurveyAnswers, studentSurveyPrefillSchema } from "./studentSurvey";
import { classInNetworkSummarySchema } from "./classInNetwork";
import { z } from "zod";
export const scheduleIntentSchema = z
  .object({
    mode: z.enum(["fixed", "flex"]),
    kind: z.enum(["固定课", "临时课"]).optional(),
    materialIds: z.array(z.string()).optional(),
    priority: z.enum(["teacher", "time"]).optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    weeks: z.number().int().positive(),
    unlimited: z.boolean().optional(),
    targetLessons: z.number().int().positive().optional(),
    dailyLimit: z.number().int().min(1).max(12).optional(),
    unitsPerLesson: z.number().min(0.01).finite().optional(),
    planId: z.string().optional(),
    duration: z
      .number()
      .refine(
        (value) => [25, 50, 55, 120].includes(value),
        "请选择可用的上课时长",
      ),
    frequency: z.number().int().min(1).max(12),
    windows: z.array(
      z.object({
        day: z.number().int().min(0).max(6),
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      }),
    ),
  })
  .refine(value => value.unlimited || value.weeks <= 52, {message:"排课周期不能超过52周"})
  .refine(value => !value.dailyLimit || value.dailyLimit <= value.frequency, {message:"每日节数不能超过每周节数"})
  .refine((value) => value.mode === "flex" || value.windows.length > 0, {
    message: "请选择固定上课意向时间",
    path: ["windows"],
  });
export type ScheduleIntent = z.infer<typeof scheduleIntentSchema>;
const legacySurveyAnswers = z.object({age:z.number().int().min(1).max(120),level:z.enum(["L0","L1","L2","L3","L4","待评估"]),personality:z.string(),interests:z.string(),experience:z.string(),material:z.string(),times:z.string(),needs:z.string()});
export const studentSurveyAnswers = z.union([matchingSurveyAnswers, legacySurveyAnswers]);
export const studentVisitSummaryEntrySchema = z.object({
  stars: z.number().int().min(1).max(5),
  classStatusStars: z.number().int().min(1).max(5).optional(),
  tags: z.array(z.string()).optional(),
  date: z.string(),
  eventId: z.string(),
  count: z.number().int().positive().default(1),
  operator: z.string().default(""),
  recordedAt: z.string().optional(),
});
export type StudentVisitSummaryEntry = z.infer<typeof studentVisitSummaryEntrySchema>;
export const studentSchema = z.object({
  roster:z.object({key:z.string(),row:z.number().int().positive(),fields:z.record(z.string())}).optional(),
  visitSummary: z.record(studentVisitSummaryEntrySchema).optional(),
  id: z.string(),
  surveySecret:z.string().optional(), surveyToken:z.string().optional(),surveySubmittedAt:z.string().optional(), surveyPreviousSubmittedAt:z.string().optional(), surveyOriginal:studentSurveyAnswers.optional(), interests:z.string().optional(),
  name: z.string(),
  chineseName: z.string(),
  ageGroup: studentSurveyPrefillSchema.shape.ageGroup.optional(),
  membershipDuration: studentSurveyPrefillSchema.shape.membership.optional(),
  listeningHours: studentSurveyPrefillSchema.shape.listening.optional(),
  preferredLessonTime: studentSurveyPrefillSchema.shape.times.optional(),
  learningNotes: studentSurveyPrefillSchema.shape.needs.optional(),
  englishName: z.string().optional(),
  age: z.number().int().min(0).max(120).nullable().default(null),
  project: z.string(),
  channel: z.string(),
  owner: z.string(),
  ownerAccountId: z.string().optional(),
  scheduleRevision: z.number().int().nonnegative().optional(),
  rebookingLessonIds: z.array(z.string()).optional(),
  classInChange: z.object({phase:z.enum(["canceling", "members"]), uid:z.string(),phone:z.string(),lessonIds:z.array(z.string()),operator:z.string(),sourceUid:z.string(),requestedByAccountId:z.string().optional(),operationId:z.string().optional(),error:z.string().optional()}).optional(),
  phone: z.string(),
  email: z.string().default(""),
  status: z.enum(["待排课", "在读", "停课", "结课", "退费"]),
  level: z.string(),
  material: z.string(),
  materialIds: z.array(z.string()).optional(),
  unit: z.string(),
  teacherId: z.string(),
  balance: z.number().finite().nonnegative(),
  preferences: z.string(),
  scheduleIntent: scheduleIntentSchema.nullable().optional(),
  goal: z.string(),
  createdAt: z.string(),
  lastLesson: z.string(),
  ageText: z.string().default(""),
  historyStartDate: z.string().optional(),
  sourceSequence: z.string().default(""),
  groupName: z.string().default(""),
  orderStatus: z.string().default(""),
  purchaseDate: z.string().default(""),
  teacherName: z.string().default(""),
  scheduleText: z.string().default(""),
  frequencyText: z.string().default(""),
  firstLessonDate: z.string().default(""),
  gender: z.string().default(""),
  personality: z.string().default(""),
  foreignTeacherExperience: z.string().default(""),
  renewalStatus: z.string().default(""),
  legacyComplaints: z.string().default(""),
  legacyCompensations: z.string().default(""),
  legacyMissed: z.string().default(""),
  originalTeacher: z.string().default(""),
  firstChangedTeacher: z.string().default(""),
  secondChangedTeacher: z.string().default(""),
  totalUnits: z.number().nonnegative().nullable().default(null),
  monthlyRecords: z
    .array(
      z.object({
        id: z.string(),
        month: z.string(),
        planned: z.number().nonnegative().nullable(),
        actual: z.number().nonnegative().nullable(),
        note: z.string(),
      }),
    )
    .default([]),
  teacherChanges: z
    .array(
      z.object({
        id: z.string(),
        date: z.string(),
        fromTeacher: z.string(),
        toTeacher: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  serviceStopResults: z
    .array(
      z.object({
        step: z.string(),
        status: z.string(),
        detail: z.string(),
      }),
    )
    .default([]),
});
export const studentProfileSchema = studentSchema
  .omit({
    id: true, surveySecret:true,surveyToken:true,surveySubmittedAt:true,surveyPreviousSubmittedAt:true,surveyOriginal:true,
    scheduleIntent: true, scheduleRevision:true, rebookingLessonIds:true, classInChange:true,
    balance: true,
    createdAt: true,
    lastLesson: true,
    teacherChanges: true,
    serviceStopResults: true,
    visitSummary: true,
  })
  .extend({
    openingBalance: z.number().finite().nonnegative("剩余课时不能为负数").optional(),
    openingGroup: z.string().trim().optional(),
    importStudentId: z.string().optional(),
    name: z.string().trim().min(1, "请填写学员姓名"),
    phone: z
      .string()
      .refine(
        (value) => value === "" || /^1\d{10}$/.test(value),
        "手机号需为 11 位，暂未提供可留空",
      ),
    email: z
      .string()
      .trim()
      .pipe(z.literal("").or(z.string().email("请填写有效的邮箱地址")))
      .optional(),
  });
export const studentEditableSchema = studentProfileSchema.pick({
  name: true, chineseName: true, englishName: true,
  groupName: true,
  phone: true,
  email: true,
  age: true,
  ageText: true,
  ageGroup: true,
  membershipDuration: true,
  listeningHours: true,
  preferredLessonTime: true,
  learningNotes: true,
  gender: true,
  level: true, interests:true,
  project: true,
  channel: true,
  owner: true,
  ownerAccountId: true,
  personality: true,
  foreignTeacherExperience: true,
  preferences: true,
  material: true,
  materialIds: true,
  unit: true,
});
export type StudentEditableInput = z.infer<typeof studentEditableSchema>;
export const studentHistorySchema = studentProfileSchema.pick({
  historyStartDate: true,
  sourceSequence: true,
  purchaseDate: true,
  totalUnits: true,
  renewalStatus: true,
  scheduleText: true,
  frequencyText: true,
  firstLessonDate: true,
  legacyComplaints: true,
  legacyCompensations: true,
  legacyMissed: true,
  originalTeacher: true,
  firstChangedTeacher: true,
  secondChangedTeacher: true,
  monthlyRecords: true,
});
export type StudentHistoryInput = z.infer<typeof studentHistorySchema>;
export type StudentProfileInput = z.infer<typeof studentProfileSchema>;
export function emptyStudentProfile(): StudentProfileInput {
  return {
    name: "",
    chineseName: "",
    englishName: "",
    age: null,
    project: "",
    channel: "",
    owner: "",
    phone: "",
    email: "",
    status: "待排课",
    level: "",
    material: "",
    unit: "",
    teacherId: "",
    preferences: "",
    goal: "",
    ageText: "",
    sourceSequence: "",
    groupName: "",
    orderStatus: "",
    purchaseDate: "",
    teacherName: "",
    scheduleText: "",
    frequencyText: "",
    firstLessonDate: "",
    gender: "",
    personality: "",
    foreignTeacherExperience: "",
    renewalStatus: "",
    legacyComplaints: "",
    legacyCompensations: "",
    legacyMissed: "",
    originalTeacher: "",
    firstChangedTeacher: "",
    secondChangedTeacher: "",
    totalUnits: null,
    monthlyRecords: [],
  };
}
export const availabilitySlotSchema = z.object({
  day: z.number().int().min(0).max(6),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/),
});
export type AvailabilitySlot = z.infer<typeof availabilitySlotSchema>;
const legacyAvailabilitySchema = z.object({
  openDays: z.array(z.number().int().min(0).max(6)),
  openStart: z.number().min(0).max(24),
  openEnd: z.number().min(0).max(24),
});
const clockFromHour = (hour: number) => {
  const total = Math.round(hour * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
export const teacherOffboardingNoticeSchema = z.object({
  studentId: z.string(),
  studentName: z.string(),
  owner: z.string(),
  ownerAccountId: z.string().optional(),
  initialUnstartedLessons: z.number().int().nonnegative(),
  notified: z.boolean(),
  notifiedAt: z.string().optional(),
  notifiedBy: z.string().optional(),
  notifiedByAccountId: z.string().optional(),
});
export type TeacherOffboardingNotice = z.infer<typeof teacherOffboardingNoticeSchema>;
export const teacherOffboardingSchema = z.object({
  status: z.enum(["pending_notice", "scheduled", "completed"]),
  effectiveDate: z.string().date(),
  reason: z.string(),
  requestedAt: z.string(),
  requestedBy: z.string(),
  requestedByAccountId: z.string().optional(),
  effectiveDateMovedEarlierAt: z.string().optional(),
  previousEffectiveDate: z.string().date().optional(),
  confirmedAt: z.string().optional(),
  completedAt: z.string().optional(),
  studentNotices: z.array(teacherOffboardingNoticeSchema).default([]),
  totalNoticeCount: z.number().int().nonnegative().optional(),
  notifiedNoticeCount: z.number().int().nonnegative().optional(),
});
export type TeacherOffboarding = z.infer<typeof teacherOffboardingSchema>;
export const teacherSchema = z.preprocess(
  (value) => {
    const record = z.record(z.unknown()).safeParse(value);
    if (!record.success) return value;
    if (typeof record.data.bio === "string") {
      const previous = record.data.bio.trim();
      const current = record.data.teachingPhilosophy;
      if (previous) record.data.teachingPhilosophy = typeof current === "string" && current.trim()
        ? current.trim() === previous ? current : `${current}\n\n${previous}`
        : previous;
      delete record.data.bio;
    }
    value = record.data;
    if ("availability" in record.data) return value;
    const old = legacyAvailabilitySchema.safeParse(value);
    if (!old.success) return value;
    return {
      ...record.data,
      availability: old.data.openDays.map((day) => ({
        day,
        start: clockFromHour(old.data.openStart),
        end: clockFromHour(old.data.openEnd),
      })),
      availabilitySource: "legacy",
    };
  },
  z.object({
    id: z.string(),
    teacherNumber: z.string().regex(/^[1-9]\d{7}$/).optional(),
    name: z.string(),
    so: z.string(),
    team: z.string().optional(),
    group: z.string().optional(),
    tmAccountId: z.string().optional(),
    classInAccount: z.string().optional(),
    classInUid: z.string().regex(/^[1-9]\d*$/).optional(),
    accent: z.string(),
    level: z.string(),
    categories: z.array(z.string()),
    materialIds: z.array(z.string()).optional(),
    status: z.preprocess(
      value => value === "培训中" || value === "请假中" ? "在职" : value,
      z.enum(["在职", "待离职", "已离职"]),
    ),
    trained: z.boolean(),
    photos:z.array(z.string()).optional(), introVideo:z.string().optional(),
    photo: z.string().optional(),
    startDate: z.string().optional(),
    certificates: z.string().optional(),
    payrollEndDate: z.string().date().optional(),
    offboarding: teacherOffboardingSchema.optional(),
    notes: z.string().optional(),
    quizScore: z.number().min(0).max(100).nullable().optional(),
    newTutorTraining: z
      .enum(["未登记", "未完成", "已完成", "不适用"])
      .optional(),
    rcTraining: z.enum(["未登记", "未完成", "已完成", "不适用"]).optional(),
    titTraining: z.enum(["未登记", "未完成", "已完成", "不适用"]).optional(),
    teacherTraining: z.string().optional(),
    needConfirm: z.boolean(),
    phone: z.string(),
    rate: z.number(),
    officeRate: z.number().nonnegative().optional(),
    payMode: z.enum(["OP", "NP"]).optional(),
    payModeHistory: z.array(z.object({ until: z.string(), mode: z.enum(["OP", "NP"]) })).optional(),
    payRateHistory: z.array(z.object({ until: z.string(), rate: z.number() })).optional(),
    officeRateHistory: z.array(z.object({ until: z.string(), rate: z.number() })).optional(),
    payScheduleHistory: z.array(z.object({ from: z.string(), until: z.string(), slots: z.array(availabilitySlotSchema) })).optional(),
    availability: z.array(availabilitySlotSchema).default([]),
    availabilityFrom: z.string().default(""),
    availabilityNote: z.string().default(""),
    pendingSchedule: z.object({ effectiveDate: z.string(), slots: z.array(availabilitySlotSchema) }).optional(),
    availabilitySource: z
      .enum(["legacy", "entered", "reference"])
      .default("entered"),
    tags: z.array(z.string()),
    educationBackground: z.string().optional(),
    teachingExperience: z.string().optional(),
    teachingPhilosophy: z.string().optional(),
  }),
);
export const lessonSchema = z.object({
  outcome: lessonOutcomeSchema.optional(),
  cancellation: z
    .object({
      kind: z.string(),
      at: z.string(),
      responsibility: z.string(),
      waived: z.boolean(),
      waiverType: z.enum(["entitlement", "leader_override"]).optional(),
      waivedBy: z.string().optional(),
    })
    .optional(),
  requiresScreenshot:z.boolean().optional(),
  classInTeacherExceptionMinutes: z.number().nonnegative().optional(),
  classInTeacherLateMinutes: z.number().nonnegative().optional(),
  classInTeacherEarlyMinutes: z.number().nonnegative().optional(),
  classInTeacherLateSeconds: z.number().nonnegative().optional(),
  classInTeacherEarlySeconds: z.number().nonnegative().optional(),
  classInStudentLateSeconds: z.number().nonnegative().optional(),
  classInStudentAbsentByRule: z.boolean().optional(),
  classInAttendanceReceived: z.boolean().optional(),
  classInAttendanceIssue: z.string().optional(),
  classInSummaryAt: z.number().optional(),
  classInTeacherDevice: z.number().int().optional(),
  classInStudentDevice: z.number().int().optional(),
  classInNetworkSummary: classInNetworkSummarySchema.optional(),
  networkAlertAt: z.string().optional(),
  networkAlertSides: z.array(z.enum(["老师", "学员"])).optional(),
  networkHandled: z
    .object({
      at: z.string(),
      by: z.string(),
      byAccountId: z.string().optional(),
      byRoleId: z.string().optional(),
      note: z.string().optional(),
    })
    .optional(),
  teacherRescheduleDates: z.array(z.string()).optional(),
  incident:z.object({networkOutcome:z.enum(["正常完课","取消"]).optional(),minutes:z.number().nonnegative().optional(),reason:z.string(),note:z.string(),at:z.string(),operator:z.string()}).optional(),
  attendanceMessages: z.object({ 学员: z.string().optional(), 老师: z.string().optional() }).optional(),
  absenceNotifications: z.object({ 学员: z.string().optional(), 老师: z.string().optional() }).optional(),
  attendanceHandled: z.object({
    学员: z.object({ at: z.string(), by: z.string(), byAccountId: z.string().optional(), byRoleId: z.string().optional(), note: z.string().optional() }).optional(),
    老师: z.object({ at: z.string(), by: z.string(), byAccountId: z.string().optional(), byRoleId: z.string().optional(), note: z.string().optional() }).optional(),
  }).optional(),
  attendanceFinal: z.object({ 学员: z.boolean().optional(), 老师: z.boolean().optional() }).optional(),
  attendanceUpdates: z.object({ 学员: z.string().optional(), 老师: z.string().optional() }).optional(),
  absenceNotice:z.enum(["待发送","已送达","发送失败"]).optional(),noticeError:z.string().optional(),
  orderId: z.string().optional(),
  id: z.string(),
  studentId: z.string(),
  teacherId: z.string(),
  schedulePlanId: z.string().optional(),
  scheduleExtra: z.boolean().optional(),
  fixedOrigin: z.object({ date: z.string(), time: z.string() }).optional(),
  date: z.string(),
  time: z.string(),
  duration: z.number(),
  kind: z.enum(["固定课", "临时课"]),
  status: z.enum(["未开始", "待确认", "已完成", "缺席", "已取消"]),
  attendance: z.enum([
    "正常",
    "学员缺席",
    "老师缺席",
    "老师迟到",
    "老师早退",
    "学员迟到",
    "学员早退",
    "无数据",
    "账号待关联",
    "待核实",
  ]),
  deducted: z.boolean(),
  autoSettlementPaused: z.boolean().optional(),
  confirmedUnits: z.number().nonnegative().optional(),
  plannedUnits: z.number().positive().finite().optional(),
  sync: z.enum(["已同步", "处理中", "未同步"]),
  syncReason: z.string(),
  classInPreviousSlot: z.object({date:z.string(),time:z.string(),duration:z.number(),teacherId:z.string()}).optional(),
  classInCreateFailed: z.boolean().optional(),
  syncState: z.enum(["pending", "completed", "failed", "uncertain", "blocked"]).optional(),
  syncRetryable: z.boolean().optional(),
  material: z.string(),
  note: z.string(),
  teacherAttendance: z
    .array(z.enum(["正常", "迟到", "早退", "缺席", "待核实"]))
    .min(1)
    .refine(
      (tags) =>
        new Set(tags).size === tags.length &&
        (tags.length === 1 ||
          tags.every((tag) => tag === "迟到" || tag === "早退")),
      "老师考勤结果不可重复或相互矛盾",
    )
    .optional(),
  studentAttendance: z
    .array(z.enum(["正常", "迟到", "早退", "缺席", "待核实"]))
    .min(1)
    .refine(
      (tags) =>
        new Set(tags).size === tags.length &&
        (tags.length === 1 ||
          tags.every((tag) => tag === "迟到" || tag === "早退")),
      "学员考勤结果不可重复或相互矛盾",
    )
    .optional(),
  teacherIn: z.string(),
  teacherOut: z.string(),
  studentIn: z.string(),
  studentOut: z.string(),
  leaveFlag: z.boolean(),
  conflict: z.boolean(),
  confirmation: z
    .object({ operator: z.string(), at: z.string(), note: z.string() })
    .optional(),
  bookingRuleMeta: z
    .object({
      nearTerm: z.boolean().optional(),
      overrideWithin30m: z.boolean().optional(),
      overridePreFirstLesson: z.boolean().optional(),
      overrideNoLessonAfterCutoff: z.boolean().optional(),
      firstLessonTime: z.string().optional(),
      leadMinutes: z.number().optional(),
      at: z.string(),
      operator: z.string(),
      operatorAccountId: z.string().optional(),
    })
    .optional(),
  slotLockMeta: z
    .object({
      lockIds: z.array(z.string()).default([]),
      assignedToAccountId: z.string(),
      assignedToName: z.string(),
      assignedBy: z.string().optional(),
      assignedAt: z.string().optional(),
      assignNote: z.string().optional(),
    })
    .optional(),
});
export const feedbackScreenshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  dataUrl: z
    .string()
    .regex(
      /^(?:data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}|\/api\/files\/[0-9a-f-]{36})$/,
      "请上传 PNG、JPEG 或 WebP 图片",
    ),
});
export const feedbackScreenshotsSchema = z
  .array(feedbackScreenshotSchema)
  .max(3, "最多上传 3 张截图")
  .refine(
    (items) =>
      items.reduce((size, item) => size + item.dataUrl.length * 0.75, 0) <=
      1024 * 1024,
    "截图总大小不能超过 1 MB",
  );
export type FeedbackScreenshot = z.infer<typeof feedbackScreenshotSchema>;
const visitScreenshotLegacyPattern = /^(?:data:image\/|https?:\/\/|\/api\/files\/)/;
export function visitScreenshots(
  visit?: {
    evidence?: string;
    screenshots?: FeedbackScreenshot[];
    stars?: number;
    stage?: string;
    text?: string;
  },
): FeedbackScreenshot[] {
  if (!visit) return [];
  if (visit.screenshots?.length) return visit.screenshots;
  const evidence = visit.evidence?.trim();
  if (evidence && visitScreenshotLegacyPattern.test(evidence)) {
    return [{ id: "visit-evidence-legacy", name: "回访截图", dataUrl: evidence }];
  }
  return [];
}
export const feedbackFollowUpSchema = z.object({
  id: z.string(),
  date: z.string(),
  operator: z.string(),
  section: z.enum(["反馈资料", "客服处理", "TM跟进", "处理措施"]),
  content: z.string(),
  changes: z
    .array(
      z.object({ field: z.string(), before: z.string(), after: z.string() }),
    )
    .optional(),
});
export const feedbackDetailsInputSchema = z.object({
  studentId: z.string().min(1, "请选择学员"),
  teacherId: z.string().min(1, "请选择老师"),
  lessonId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "请填写反馈日期"),
  owner: z.string(),
  source: z.string(),
  teacherName: z.string(),
  so: z.string(),
  stage: z.string(),
  grade: z.string(),
  categories: z.array(z.string()).max(8, "最多选择 8 个问题分类"),
  rating: z.enum(["好评", "中评", "差评"]),
  content: z.string(),
  screenshots: feedbackScreenshotsSchema,
});
export type FeedbackDetailsInput = z.infer<typeof feedbackDetailsInputSchema>;
export const feedbackSchema = z.object({
  tmPayRuleVersion: z.number().int().nonnegative().optional(),
  id: z.string(),
  studentId: z.string(),
  teacherId: z.string(),
  lessonId: z.string(),
  date: z.string(),
  rating: z.enum(["好评", "中评", "差评"]),
  category: z.string(),
  content: z.string(),
  status: z.enum(["待处理", "处理中", "等待判定", "已完成"]),
  owner: z.string(),
  processNote: z.string(),
  verdict: z.string(),
  measures: z.array(z.string()),
  repeat: z.boolean(),
  source: z.string().default(""),
  teacherName: z.string().default(""),
  so: z.string().default(""),
  stage: z.string().default(""),
  grade: z.string().default(""),
  categories: z.array(z.string()).default([]),
  customerProgress: z.string().default(""),
  customerResult: z.string().default(""),
  jointVerdict: z.string().default(""),
  tmResult: z.string().default(""),
  tmDate: z.string().default(""),
  tmNote: z.string().default(""),
  payrollRuleComplaint: z.boolean().optional(),
  screenshots: feedbackScreenshotsSchema.default([]),
  followUps: z.array(feedbackFollowUpSchema).default([]),
  entrySource: z.enum(["cs", "classin"]).optional(),
  autoArchived: z.boolean().optional(),
  classInScore: z.number().int().min(1).max(5).optional(),
  classInComment: z.string().optional(),
  createdAt: z.string().optional(),
  completedAt: z.string().optional(),
  completedBy: z.string().optional(),
  completedByAccountId: z.string().optional(),
  completedByRoleId: z.string().optional(),
  offsets: z
    .array(
      z.object({
        id: z.string(),
        date: z.string(),
        method: z.enum(["学员好评抵消", "优质上课片段抵消"]),
        referenceId: z.string().optional(),
        note: z.string(),
        operator: z.string(),
        at: z.string(),
      }),
    )
    .optional(),
});
export const recordRelationTypeSchema = z.enum([
  "feedback",
  "credit",
  "referral",
  "task",
  "lesson",
  "student",
]);
export const creditSchema = z.object({
  renewalPayRuleVersion: z.number().int().nonnegative().optional(),
  purchaseId: z.string().optional(),
  purchaseStudentIds: z.array(z.string()).optional(),
  orderId: z.string().optional(),
  id: z.string(),
  studentId: z.string(),
  date: z.string(),
  type: z.string(),
  units: z.number(),
  balance: z.number(),
  note: z.string(),
  operator: z.string(),
  amount: z.number().nonnegative().optional(),
  channel: z.string().optional(),
  project: z.string().optional(),
  feedbackId: z.string().optional(),
  referralId: z.string().optional(),
  lessonId: z.string().optional(),
  recordedAt: z.string().optional(),
  occurredAt: z.string().optional(),
});
export const referralSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  referrerStudentId: z.string(),
  date: z.string(),
  note: z.string(),
  operator: z.string(),
  recordedAt: z.string().optional(),
});
export const serviceTaskSchema = z.object({
  rebooking: z.object({ slots: z.array(z.object({ duration: z.number().positive(), lessonId: z.string().optional() })) }).optional(),
  id: z.string(),
  studentId: z.string(),
  title: z.string(),
  owner: z.string(),
  ownerAccountId: z.string().optional(),
  dueDate: z.string(),
  note: z.string(),
  status: z.enum(["待处理", "已完成"]),
  result: z.string(),
  completedAt: z.string(),
  completedBy: z.string().optional(),
  completedByAccountId: z.string().optional(),
  completedByRoleId: z.string().optional(),
  createdAt: z.string().optional(),
  createdBy: z.string().optional(),
  sourceType: z
    .enum(["manual", "teacher", "feedback", "lesson", "student", "reminder", "risk"])
    .optional(),
  sourceId: z.string().optional(),
  teacherId: z.string().optional(),
  lessonIds: z.array(z.string()).optional(),
});
export const eventSchema = z.object({
  visit: z
    .object({
      stars: z.number().int().min(1).max(5),
      classStatusStars: z.number().int().min(1).max(5).optional(),
      stage: z.string().default("月度回访"),
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
      tags: z.array(z.string()).optional(),
      text: z.string(),
      evidence: z.string().default(""),
      screenshots: feedbackScreenshotsSchema.optional(),
    })
    .optional(),
  serviceStopResults: studentSchema.shape.serviceStopResults.optional(),
  id: z.string(),
  studentId: z.string(),
  teacherId: z.string(),
  date: z.string(),
  type: z.string(),
  content: z.string(),
  operator: z.string(),
  relatedType: recordRelationTypeSchema.optional(),
  relatedId: z.string().optional(),
  recordedAt: z.string().optional(),
});
export const actionSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  feedbackId: z.string(),
  date: z.string(),
  type: z.string(),
  amount: z.number(),
  reason: z.string(),
  status: z.enum(["待确认", "已确认", "已作废"]),
});
const payrollBreakdownSchema = z.object({
  adjustmentNote: z.string(),
  deductionRows: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      reason: z.string(),
      amount: z.number(),
      feedbackId: z.string().optional(),
    }),
  ),

  opening: z.object({
    units: z.number(),
    amount: z.number(),
    source: z.string(),
  }),
  rows: z.array(
    z.object({
      lessonId: z.string(),
      date: z.string(),
      time: z.string(),
      studentId: z.string(),
      duration: z.number(),
      units: z.number(),
      rate: z.number(),
      amount: z.number(),
    }),
  ),
  units: z.number(),
  base: z.number(),
  deductions: z.number(),
  total: z.number(),
  adjustment: z.number(),
  frozen: z.boolean(),
});
export const payrollSchema = z.object({
  opening: payrollBreakdownSchema.shape.opening.optional(),
  breakdownSnapshot: payrollBreakdownSchema.optional(),
  id: z.string(),
  teacherId: z.string(),
  month: z.string(),
  lessons: z.number(),
  adjustment: z.number(),
  adjustmentNote: z.string(),
  status: z.enum(["待确认", "已确认", "已发放"]),
  snapshot: z
    .object({ base: z.number(), deductions: z.number(), total: z.number() })
    .optional(),
});
export const reportSchema = z.object({
  screenshot: z
    .string()
    .regex(
      /^(?:data:image\/(png|jpeg|webp);base64,|\/api\/files\/[0-9a-f-]{36}$|\/textbooks\/[a-z0-9-]+\.(?:jpg|jpeg|png|webp)$)/,
    )
    .optional(),
  id: z.string(),
  lessonId: z.string(),
  studentId: z.string(),
  teacherId: z.string(),
  date: z.string(),
  material: z.string(),
  from: z.string(),
  to: z.string(),
  rating: z.number(),
  comment: z.string(),
  suggestedLevel: z.string(),
  recordedAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export const teacherCheckInSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  date: z.string(),
  firstLessonId: z.string(),
  firstLessonStart: z.string(),
  firstLessonEnd: z.string(),
  status: z.enum(["on_time", "late", "missed"]),
  checkedInAt: z.string().optional(),
  alertSentAt: z.string().optional(),
  alertRecipientIds: z.array(z.string()).default([]),
  resolvedAt: z.string().optional(),
  resolvedBy: z.string().optional(),
  resolvedByAccountId: z.string().optional(),
  resolvedByRoleId: z.string().optional(),
  resolutionNote: z.string().optional(),
});
export const notificationAckSchema = z.object({
  accountId: z.string(),
  name: z.string(),
  at: z.string(),
});
export const renewalRecordSchema = z.object({
  id: z.string(),
  poolKey: z.string(),
  studentId: z.string(),
  studentIds: z.array(z.string()).default([]),
  orderId: z.string().optional(),
  cycleNo: z.number().int().positive().default(1),
  status: z.enum(["待续费", "已续费", "不续费", "已退池"]),
  enteredAt: z.string(),
  enteredDate: z.string(),
  enteredMonth: z.string(),
  enteredBalance: z.number(),
  triggerSource: z.enum([
    "lesson_deduct",
    "credit_deduct",
    "import",
    "create",
    "resume",
    "rules_change",
    "init",
    "early_renewal",
    "early_not_renewing",
  ]),
  triggerLessonId: z.string().optional(),
  reentryAfterBalance: z.number().optional(),
  renewedAt: z.string().optional(),
  renewedDate: z.string().optional(),
  renewedMonth: z.string().optional(),
  creditId: z.string().optional(),
  purchaseId: z.string().optional(),
  renewedUnits: z.number().optional(),
  renewedAmount: z.number().optional(),
  notRenewedAt: z.string().optional(),
  notRenewedDate: z.string().optional(),
  notRenewedMonth: z.string().optional(),
  notRenewedReason: z.string().optional(),
  notRenewedBy: z.string().optional(),
  notRenewedByAccountId: z.string().optional(),
  exitedAt: z.string().optional(),
  exitedDate: z.string().optional(),
  exitedMonth: z.string().optional(),
  exitReason: z.string().optional(),
  owner: z.string().default(""),
  ownerAccountId: z.string().optional(),
  team: z.string().default("待分配"),
  group: z.string().default("待分配"),
  channel: z.string().default(""),
  project: z.string().default(""),
});
export type RenewalRecord = z.infer<typeof renewalRecordSchema>;

export const adminTodoItemSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "offboard_notice",
    "offboard_rebooking",
    "teacher_leave",
    "leave_review",
    "availability_conflict",
    "missed_checkin",
    "teacher_absence",
    "student_absence",
    "in_class_network",
    "student_frequent_cancel",
    "student_frequent_absence",
    "renewal_due",
    "sync_issue",
    "feedback",
    "task_other",
  ]),
  categoryLabel: z.string(),
  urgent: z.boolean().optional(),
  title: z.string(),
  summary: z.string(),
  status: z.enum(["待处理", "已完成"]),
  ownerRole: z.enum(["ops", "tm", "ops_and_tm", "admin"]),
  ownerName: z.string(),
  opsOwnerName: z.string().optional(),
  tmOwnerName: z.string().optional(),
  ownerAccountIds: z.array(z.string()),
  team: z.string().optional(),
  group: z.string().optional(),
  studentId: z.string().optional(),
  studentName: z.string().optional(),
  teacherId: z.string().optional(),
  teacherName: z.string().optional(),
  lessonId: z.string().optional(),
  feedbackId: z.string().optional(),
  taskId: z.string().optional(),
  renewalId: z.string().optional(),
  checkInId: z.string().optional(),
  leaveId: z.string().optional(),
  leaveMode: z.enum(["time_range", "lessons"]).optional(),
  leaveReason: z.string().optional(),
  affectedLessonCount: z.number().int().nonnegative().optional(),
  person: z.enum(["学员", "老师"]).optional(),
  notificationId: z.string().optional(),
  acks: z.array(notificationAckSchema).optional(),
  canDirectNotifyOffboard: z.boolean().optional(),
  canReviewLeave: z.boolean().optional(),
  canVerifyExternalCancel: z.boolean().optional(),
  canNavigateStudent: z.boolean().optional(),
  canNavigateTeacher: z.boolean().optional(),
  createdAt: z.string(),
  completedAt: z.string().optional(),
  completedBy: z.string().optional(),
  completedByAccountId: z.string().optional(),
  completedByRoleId: z.string().optional(),
  isProxyCompletion: z.boolean().optional(),
  result: z.string().optional(),
  actionPath: z.string().optional(),
  actionLabel: z.string().optional(),
  secondaryActionPath: z.string().optional(),
  secondaryActionLabel: z.string().optional(),
  completionMode: z.enum(["auto", "manual", "auto_or_manual"]),
  canAct: z.boolean(),
  canNavigate: z.boolean(),
  mine: z.boolean(),
});
export const announcementSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  publishedAt: z.string(),
  expiresAt: z.string().optional(),
  pinned: z.boolean().default(true),
  active: z.boolean().default(true),
  createdBy: z.string(),
});
export const teacherMessageTopicSchema = z.enum([
  "schedule",
  "attendance",
  "leave",
  "feedback",
  "payroll_training",
  "other",
]);
export const teacherMessageSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  category: z.enum(["system", "academic", "payroll", "feedback", "training"]),
  topic: teacherMessageTopicSchema.optional(),
  title: z.string(),
  titleEn: z.string().optional(),
  body: z.string(),
  bodyEn: z.string().optional(),
  createdAt: z.string(),
  readAt: z.string().optional(),
  targetPath: z.string().optional(),
  relatedId: z.string().optional(),
  createdBy: z.string(),
});
export const trainingMaterialSchema = z.object({
  id: z.string(),
  kind: z.enum(["pdf", "doc", "video", "link"]),
  title: z.string(),
  url: z.string(),
  sizeText: z.string().optional(),
});
export const trainingQuestionSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  options: z.array(z.string()).min(2),
  answerIndices: z.array(z.number().int().nonnegative()).default([]),
  multi: z.boolean().default(false),
});
export const trainingCourseSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  required: z.boolean().default(true),
  materials: z.array(trainingMaterialSchema).default([]),
  questions: z.array(trainingQuestionSchema).default([]),
  passScore: z.number().int().min(0).max(100).default(80),
  updatedAt: z.string(),
  active: z.boolean().default(true),
});
export const trainingAttemptSchema = z.object({
  id: z.string(),
  courseId: z.string(),
  teacherId: z.string(),
  answers: z.record(z.string(), z.array(z.number().int().nonnegative())),
  score: z.number().int().min(0).max(100),
  passed: z.boolean(),
  submittedAt: z.string(),
});
export const studentFeedbackSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  teacherId: z.string(),
  tutorName: z.string(),
  office: z.string(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-[12]$/),
  cutoffLabel: z.string(),
  content: z.string(),
  wordCount: z.number().int().nonnegative(),
  submittedAt: z.string(),
  updatedAt: z.string(),
});
export const roleSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  permissions: z.array(z.string()),
  scope: z.string(),
});
export const DEFAULT_ACCOUNT_AVATARS = [
  "/avatars/avatar-1.webp",
  "/avatars/avatar-2.webp",
  "/avatars/avatar-3.webp",
  "/avatars/avatar-4.webp",
] as const;
export const accountAvatarSchema = z.enum(DEFAULT_ACCOUNT_AVATARS);
export type AccountAvatar = z.infer<typeof accountAvatarSchema>;
export const accountSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string(),
  roleId: z.string(),
  avatar: accountAvatarSchema.optional(),
  teacherId: z.string().optional(),
  group: z.string().optional(),
  team: z.string().optional(),
  channels: z.array(z.string()).optional(),
  so: z.string().optional(),
  scope: z.string(),
  enabled: z.boolean(),
  classInAccount: z.string().optional(),
  classInUid: z.string().optional(),
});
export const catalogSchema = z.object({
  id: z.string(),
  parentId: z.string().optional(),
  channelIds: z.array(z.string()).optional(),
  historicalChannelIds: z.array(z.string()).optional(),
  scopeChannelId: z.string().optional(),
  targetHistory: z.array(z.object({ at: z.string(), lessons: z.number().int().positive(), operator: z.string() })).optional(),
  monthlyLessons: z.number().int().positive().optional(),
  unitPrice: z.number().nonnegative().finite().optional(),
  usedInFeedback: z.boolean().optional(),
  tagCategory: z.string().optional(),
  tagColor: z.enum(["green", "yellow", "red", "purple"]).optional(),
  tagMeaning: z.string().optional(),
  tagExample: z.string().optional(),
  tagAdvice: z.string().optional(),
  type: z.enum(["教材", "反馈分类", "SO", "下拉选项", "项目", "渠道", "队伍", "组别", "老师标签"]),
  name: z.string(),
  detail: z.string(),
  enabled: z.boolean(),
});
export const leaveCancelRecordSchema = z.object({
  cancelAt: z.string(),
  previousEnd: z.string(),
  mode: z.enum(["full", "partial"]),
  reason: z.string(),
  at: z.string(),
  by: z.string(),
  byAccountId: z.string().optional(),
});
export const leaveSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  mode: z.enum(["time_range", "lessons"]).optional(),
  start: z.string(),
  end: z.string(),
  originalEnd: z.string().optional(),
  lessonIds: z.array(z.string()).optional(),
  affectedLessonIds: z.array(z.string()).optional(),
  reason: z.string(),
  status: z.enum(["已登记", "待审批", "已通过", "已驳回", "已撤回", "已取消"]),
  source: z.enum(["teacher", "tm"]).optional(),
  submittedAt: z.string().optional(),
  submittedBy: z.string().optional(),
  submittedByAccountId: z.string().optional(),
  reviewedAt: z.string().optional(),
  reviewedBy: z.string().optional(),
  reviewedByAccountId: z.string().optional(),
  reviewedByRoleId: z.string().optional(),
  reviewNote: z.string().optional(),
  waiveCancelPenalty: z.boolean().optional(),
  withdrawnAt: z.string().optional(),
  cancelEffectiveFrom: z.string().optional(),
  cancelledAt: z.string().optional(),
  cancelledBy: z.string().optional(),
  cancelledByAccountId: z.string().optional(),
  cancelReason: z.string().optional(),
  cancelHistory: z.array(leaveCancelRecordSchema).optional(),
  csResolvedAt: z.string().optional(),
  csResolvedBy: z.string().optional(),
  csResolvedStudentCount: z.number().int().nonnegative().optional(),
  csResolvedLessonCount: z.number().int().nonnegative().optional(),
  csResolvedOperators: z.array(z.string()).optional(),
});
export const teacherSlotLockSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  kind: z.enum(["single", "series"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  day: z.number().int().min(0).max(6).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  effectiveUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):(00|30)$/),
  status: z.enum(["locked", "assigned", "released"]),
  lockedAt: z.string(),
  lockedBy: z.string(),
  lockedByAccountId: z.string().optional(),
  lockNote: z.string().default(""),
  assignedToAccountId: z.string().optional(),
  assignedToName: z.string().optional(),
  assignedAt: z.string().optional(),
  assignedBy: z.string().optional(),
  assignedByAccountId: z.string().optional(),
  assignNote: z.string().default(""),
  updatedAt: z.string(),
});
export type TeacherSlotLock = z.infer<typeof teacherSlotLockSchema>;

export const teacherSlotLockLogSchema = z.object({
  id: z.string(),
  teacherId: z.string(),
  action: z.enum([
    "lock",
    "unlock_assign",
    "reassign",
    "relock",
    "release",
    "availability_cleanup",
  ]),
  applyFollowing: z.boolean().default(false),
  slots: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      time: z.string().regex(/^([01]\d|2[0-3]):(00|30)$/),
    }),
  ),
  fromAccountId: z.string().optional(),
  fromAccountName: z.string().optional(),
  toAccountId: z.string().optional(),
  toAccountName: z.string().optional(),
  note: z.string().default(""),
  operator: z.string(),
  operatorAccountId: z.string().optional(),
  at: z.string(),
});
export type TeacherSlotLockLog = z.infer<typeof teacherSlotLockLogSchema>;

export const payTermsSchema=z.object({
  teacherId:z.string(),month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),so:z.string().min(1),mode:z.enum(["OP","NP"]), hourly:z.number().positive(),soHourly:z.number().nonnegative(), paidMinutes:z.number().positive(),
  praise:z.number().nonnegative().nullable(),complaint:z.number().nonnegative().nullable(),fullAttendance:z.number().nonnegative().nullable(),renewal:z.number().nonnegative().nullable(),
  confirmed:z.array(z.object({date:z.string(),time:z.string(),minutes:z.number().positive()})),
  teacherAdjustment:z.number(),soAdjustment:z.number(),adjustmentNote:z.string()
});
export type PayTerms=z.infer<typeof payTermsSchema>;
const payLine=z.object({source:z.string(),label:z.string(),teacher:z.number().nullable(),office:z.number().nullable()});
export const stateSchema = z.object({
  version: z.literal(1),
  revision: z.number(),
  studentIdAliases: z.record(z.string()).optional(),
  classInAccounts: z.array(z.object({id:z.string(), phone:z.string(), uid:z.string(), studentIds:z.array(z.string())})).optional(),
  packageBalanceVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  orders: z.array(z.object({ id:z.string(), openingGroup:z.string().optional(), classInAccountId:z.string().optional(), purchaseStudentIds:z.array(z.string()).optional(), memberCount:z.number().optional(), hiddenReservations:z.object({ units:z.number(), unknownCount:z.number() }).optional(), studentIds:z.array(z.string()), units:z.number(), balance:z.number().finite().nonnegative(), date:z.string(), kind:z.string(), channel:z.string(), project:z.string() })).optional(),
  slotLocks:z.array(z.object({studentId:z.string(),teacherId:z.string(),date:z.string(),time:z.string(),duration:z.number().positive(),operator:z.string(),expiresAt:z.string()})).optional(),
  teacherSlotLocks: z.array(teacherSlotLockSchema).default([]),
  teacherSlotLockLogs: z.array(teacherSlotLockLogSchema).default([]),
  halfMonthPayroll: z.array(halfMonthRecord).optional(),
  officePayRates: z.record(z.string(), z.number().nonnegative()).optional(),
  payRuleChanges: z.array(z.object({ at: z.string(), values: payRuleValues })).optional(),
  officeRateHistory: z.record(z.string(), z.array(z.object({ until: z.string(), rate: z.number() }))).optional(),
  lessonPayBasis: z.record(z.string(), z.object({
    at: z.string().optional(), so: z.string().optional(), mode: z.enum(["OP", "NP"]).optional(),
    teacherRate: z.number(), officeRate: z.number().optional(), rules: payRuleValues,
  })).optional(),
  payTerms:z.array(payTermsSchema).optional(),
  settlements:z.array(z.object({teacherId:z.string(),month:z.string(),so:z.string(),at:z.string(),lines:z.array(payLine)})).optional(),
  importedBatches: z.array(z.string()).optional(),
  students: z.array(studentSchema),
  teachers: z.array(teacherSchema),
  lessons: z.array(lessonSchema),
  feedback: z.array(feedbackSchema),
  credits: z.array(creditSchema),
  events: z.array(eventSchema),
  actions: z.array(actionSchema),
  payroll: z.array(payrollSchema),
  reports: z.array(reportSchema),
  roles: z.array(roleSchema),
  accounts: z.array(accountSchema),
  catalog: z.array(catalogSchema),
  leaves: z.array(leaveSchema),
  referrals: z.array(referralSchema).default([]),
  tasks: z.array(serviceTaskSchema).default([]),
  teacherCheckIns: z.array(teacherCheckInSchema).default([]),
  announcements: z.array(announcementSchema).default([]),
  teacherMessages: z.array(teacherMessageSchema).default([]),
  trainingCourses: z.array(trainingCourseSchema).default([]),
  trainingAttempts: z.array(trainingAttemptSchema).default([]),
  studentFeedbacks: z.array(studentFeedbackSchema).default([]),
  renewals: z.array(renewalRecordSchema).default([]),
  notificationAcks: z.record(z.string(), z.array(notificationAckSchema)).optional(),
  adminTodos: z.array(adminTodoItemSchema).optional(),
  teacherFirstLessonTimes: z.record(z.string(), z.string()).optional(),
  teacherLeavePenaltyPolicy: z
    .object({
      teacherCancel24hFine: z.number().nonnegative(),
      teacherCancel1To5dFine: z.number().nonnegative(),
      attendanceAward: z.number().nonnegative(),
    })
    .optional(),
  rules: z.object({
    lowBalance: z.number(),
    trainingRequired: z.boolean(),
  }),
  connection: z.enum(["未连接", "正常", "异常"]),
  language: z.enum(["zh", "en"]),
});
export type Student = z.infer<typeof studentSchema>;
export type Teacher = z.infer<typeof teacherSchema>;
export type Lesson = z.infer<typeof lessonSchema>;
const CLASSIN_START_TIME_PAST_RE =
  /ClassIn (?:v2 code|errno) 120\b|开课时间至少一分钟以后/;
export function isClassInStartTimePastError(reason?: string | null): boolean {
  return Boolean(reason && CLASSIN_START_TIME_PAST_RE.test(reason));
}
export function isClassInCreateFailed(
  lesson: Pick<
    Lesson,
    | "status"
    | "syncState"
    | "classInCreateFailed"
    | "classInPreviousSlot"
    | "classInAttendanceReceived"
    | "teacherIn"
    | "studentIn"
  >,
): boolean {
  if (lesson.status === "已取消") return false;
  if (lesson.classInAttendanceReceived || lesson.teacherIn || lesson.studentIn) {
    return false;
  }
  if (lesson.classInCreateFailed) return true;
  return lesson.syncState === "failed" && !lesson.classInPreviousSlot;
}
export function canSubmitLessonReport(lesson: Lesson): boolean {
  return (
    (lesson.date <= DEMO_TODAY && ["待确认", "已完成", "缺席"].includes(lesson.status))
    || (!!lesson.requiresScreenshot && lesson.status==="未开始" && Date.parse(lesson.date+"T"+lesson.time+":00+08:00")+lesson.duration*60000<=operationsNow())
  );
}
export type Feedback = z.infer<typeof feedbackSchema>;
export type CreditEntry = z.infer<typeof creditSchema>;
export type ServiceEvent = z.infer<typeof eventSchema>;
export type TeacherAction = z.infer<typeof actionSchema>;
export type Payroll = z.infer<typeof payrollSchema>;
export type Report = z.infer<typeof reportSchema>;
export type Role = z.infer<typeof roleSchema>;
export type Account = z.infer<typeof accountSchema>;
export type CatalogEntry = z.infer<typeof catalogSchema>;
export type Leave = z.infer<typeof leaveSchema>;
export type DemoState = z.infer<typeof stateSchema>;
export type Referral = z.infer<typeof referralSchema>;
export type ServiceTask = z.infer<typeof serviceTaskSchema>;
export type TeacherCheckIn = z.infer<typeof teacherCheckInSchema>;
export type Announcement = z.infer<typeof announcementSchema>;
export type TeacherMessageTopic = z.infer<typeof teacherMessageTopicSchema>;
export type TeacherMessage = z.infer<typeof teacherMessageSchema>;
export type TrainingMaterial = z.infer<typeof trainingMaterialSchema>;
export type TrainingQuestion = z.infer<typeof trainingQuestionSchema>;
export type TrainingCourse = z.infer<typeof trainingCourseSchema>;
export type TrainingAttempt = z.infer<typeof trainingAttemptSchema>;
export type StudentFeedback = z.infer<typeof studentFeedbackSchema>;
export type NotificationAck = z.infer<typeof notificationAckSchema>;
export type AdminTodoItem = z.infer<typeof adminTodoItemSchema>;
export function studentOrderStatus(status: Student["status"]): string {
  return status === "退费"
    ? "退款"
    : status === "在读" || status === "待排课"
      ? "正常"
      : status;
}
export function serviceStatusForOrder(orderStatus: string): Student["status"] {
  orderStatus = orderStatus.split(/[（(]/, 1)[0].trim();
  if (orderStatus === "退款" || orderStatus === "退费") return "退费";
  if (orderStatus === "已结课") return "结课";
  if (orderStatus === "停课" || orderStatus === "结课") return orderStatus;
  return ["正常", "已开课", "在读"].includes(orderStatus) ? "在读" : "待排课";
}
export type Command = { operator?: string; operatorAccountId?: string } & (
  | {
      type: "referral.add";
      studentId: string;
      referrerStudentId: string;
      date: string;
      note: string;
    }
  | {
      type: "task.add";
      studentId: string;
      title: string;
      owner: string;
      dueDate?: string;
      note?: string;
    }
  | { type: "task.complete"; id: string; result?: string }
  | {
      type: "student.reminder.preview";
      studentId: string;
      kind: "balance" | "attendance";
      threshold: number;
      lookbackDays?: number;
    }
  | {
      type: "student.courseReminder.preview";
      studentId: string;
      lessonId: string;
      kind: "before" | "feedback";
    }
  | {
      type: "student.details.update";
      id: string;
      patch: Partial<StudentEditableInput>;
      expected: Partial<StudentEditableInput>;
    }
  | {
      type: "student.history.update";
      id: string;
      history: StudentHistoryInput;
      reason: string;
    }
  | {
      type: "student.scheduleIntent.update";
      studentId: string;
      intent: ScheduleIntent;
    }
  | {type:"slot.lock";manual?:boolean;studentId:string;slots:{teacherId:string;date:string;time:string}[];duration:number;expiresAt:string;overrideBookingRules?:boolean}
  | {
      type: "teacherSlotLock.lock";
      teacherId: string;
      slots: { date: string; time: string }[];
      applyFollowing?: boolean;
      note?: string;
    }
  | {
      type: "teacherSlotLock.unlockAssign";
      teacherId: string;
      slots: { date: string; time: string }[];
      applyFollowing?: boolean;
      assignedToAccountId: string;
      mode?: "unlock" | "reassign";
      note?: string;
    }
  | {
      type: "teacherSlotLock.relock";
      teacherId: string;
      slots: { date: string; time: string }[];
      applyFollowing?: boolean;
      note?: string;
    }
  | {
      type: "teacherSlotLock.release";
      teacherId: string;
      slots: { date: string; time: string }[];
      applyFollowing?: boolean;
      note?: string;
    }
  | {
      type: "lesson.incident";
      minutes?: number;
      id: string;
      reason: string;
      note: string;
      deduct?: boolean;
      units?: number;
      outcomeCode?: LessonOutcomeCode;
      outcomeCategory?: LessonCancelCategory;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
    }
  | {type:"lesson.attendance";id:string;person:"学员"|"老师";result:"未到堂"|"到堂"|"缺席";at:string;operator?:string}
  | {type:"lesson.notice";id:string;sent:boolean;error:string}
  | HalfMonthCommand
  | {type:"slot.release";studentId:string}
  | {type:"survey.issue";id:string;token?:string;secret?:string}
  | {type:"survey.submit";token:string;revision?:boolean;submittedAt?:string;nameEdited?:boolean;answers:z.input<typeof studentSurveyAnswers>}
  | { type: "order.join"; orderId: string; studentId: string; bindAccountId?: string }
  | { type: "order.buy"; id:string; studentId:string; studentIds:string[]; units:number; date:string; kind:string; note:string; amount?:number; occurredAt?: string }
  | { type: "student.bindClassIn"; id: string; phone: string; uid: string }
  | { type: "student.profile"; id: string; profile: StudentProfileInput }
  | {
      type: "student.import";
      batchId?: string;
      students: StudentProfileInput[];
      mode: "skip" | "update";
    }
  | {
      type: "student.create";
      student: z.input<typeof studentProfileSchema>;
    }
  | {
      type: "student.edit";
      id: string;
      patch: Partial<
        Pick<
          Student,
          | "name"
          | "chineseName"
          | "phone"
          | "owner"
          | "ownerAccountId"
          | "level"
          | "material"
          | "unit"
          | "preferences"
          | "goal"
        >
      >;
    }
  | {
      type: "credit.deduct";
      orderId?: string;
      studentId: string;
      units: number;
      reason: string;
    }
  | {
      type: "credit.add";
      purchaseId?: string;
      orderId?:string;
      studentId: string;
      units: number;
      kind: string;
      note: string;
      date?: string;
      amount?: number;
      feedbackId?: string;
      referralId?: string;
      occurredAt?: string;
    }
  | {
      type: "student.lifecycle";
      studentId: string;
      status: Student["status"];
      reason: string;
      keepSlots?: boolean;
      simulateFailure?: boolean;
    }
  | {
      type: "service.add";
      studentId: string;
      content: string;
      satisfaction?: string;
      stars?: number;
      classStatusStars?: number;
      stage?: string;
      month?: string;
      tags?: string[];
      evidence?: string;
      screenshots?: FeedbackScreenshot[];
      markNotRenewing?: boolean;
      notRenewedReason?: string;
    }
  | {
      type: "renewal.markNotRenewing";
      renewalId: string;
      studentId: string;
      reason: string;
    }
  | {
      type: "renewal.restorePending";
      renewalId: string;
      studentId: string;
    }
  | {
      type: "lesson.schedule";
      schedulePlanId?: string;
      scheduleRevision?: number;
      selectionMode?: "recommended" | "manual";
      schedulingMode?: "flex";
      studentId: string;
      teacherId: string;
      slots: {
        date: string;
        time: string;
        teacherId?: string;
        material?: string;
        confirmedTeacher?: boolean;
        extra?: boolean;
        fixedOrigin?: { date: string; time: string };
      }[];
      duration: number;
      plannedUnits?: number;
      kind: Lesson["kind"];
      material: string;
      confirmedTeacher?: boolean;
      confirmationNote?: string;
      nearTermAcknowledged?: boolean;
      overrideBookingRules?: boolean;
    }
  | { type: "lesson.plannedUnits.update"; id: string; plannedUnits: number }
  | {
      type: "lesson.reschedule";
      id: string;
      date: string;
      time: string;
      teacherId: string;
      reason: string;
      responsibility?: "老师" | "学员" | "平台";
      confirmedTeacher?: boolean;
      confirmationNote?: string;
    }
  | {
      type: "lesson.cancel";
      kind?: string;
      outcomeCategory?: LessonCancelCategory;
      cancelledAt?: string;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
      id: string;
      reason: string;
      responsibility: "学员" | "老师" | "平台";
    }
  | {
      type: "lesson.cancelBatch";
      ids: string[];
      kind: string;
      outcomeCategory?: LessonCancelCategory;
      reason: string;
      responsibility: "学员" | "老师" | "平台";
    }
  | {
      type: "lesson.verifyCancel";
      id: string;
      responsibility: "学员" | "老师" | "平台";
      kind: string;
      outcomeCategory?: LessonCancelCategory;
      reason: string;
      cancelledAt?: string;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
    }
  | {
      type: "lesson.changeTeacher";
      studentId: string;
      originalTeacherId: string;
      reason: string;
      confirmedTeacher?: boolean;
      confirmationNote?: string;
    }
  | {
      type: "lesson.resolve";
      conclusion?: string;
      outcomeCode?: LessonOutcomeCode;
      outcomeCategory?: LessonCancelCategory;
      cancelledAt?: string;
      networkOutcome?: "正常完课" | "取消";
      minutes?: number;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
      ids: string[];
      decision: "扣课" | "不扣" | "缺席";
      reason: string;
      units?: number;
    }
  | {
      type: "lesson.correct";
      id: string;
      deduct: boolean;
      reason: string;
      units?: number;
      attendance?: Lesson["attendance"];
      result?: "已完成" | "缺席" | "已取消";
      outcomeCode?: LessonOutcomeCode;
      outcomeCategory?: LessonCancelCategory;
      minutes?: number;
      cancelledAt?: string;
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
    }
  | { type: "lesson.link"; id: string; studentId: string }
  | { type: "lesson.retry"; id: string }
  | {
      type: "feedback.create";
      feedback:
        | Pick<
            Feedback,
            | "studentId"
            | "teacherId"
            | "lessonId"
            | "rating"
            | "category"
            | "content"
          >
        | FeedbackDetailsInput;
      entrySource?: "cs" | "classin";
      autoArchived?: boolean;
      classInScore?: number;
      classInComment?: string;
      createdAt?: string;
    }
  | { type: "feedback.edit"; id: string; feedback: FeedbackDetailsInput }
  | {
      type: "feedback.customer";
      id: string;
      progress: string;
      result: string;
      note: string;
    }
  | {
      type: "feedback.tm";
      id: string;
      jointVerdict: string;
      result: string;
      date: string;
      note: string;
    }
  | {
      type: "feedback.followUp";
      id: string;
      section: "客服处理" | "TM跟进";
      content: string;
    }
  | {
      type: "feedback.measures";
      id: string;
      measures: string[];
      amount: number;
      separateDeduction: boolean;
      deductionConfirmed: boolean;
      note: string;
    }
  | { type: "feedback.process"; id: string; note: string; complete: boolean }
  | {
      type: "feedback.verdict";
      id: string;
      verdict: string;
      note: string;
      measures: string[];
      amount: number;
      deductionConfirmed: boolean;
      separateDeduction?: boolean;
    }
  | {
      type: "feedback.offset";
      id: string;
      method: "学员好评抵消" | "优质上课片段抵消";
      referenceId?: string;
      note: string;
    }
  | { type: "action.confirm"; id: string; approve: boolean }
  | {
      type: "teacher.save";
      teacher: Teacher;
      scheduleEffectiveDate?: string;
      clearPendingSchedule?: boolean;
    }
  | {
      type: "teacher.leave";
      teacherId: string;
      mode?: "time_range" | "lessons";
      start?: string;
      end?: string;
      lessonIds?: string[];
      reason: string;
      cancelLessons?: boolean;
      waiveCancelPenalty?: boolean;
    }
  | {
      type: "teacher.offboard";
      teacherId: string;
      reason: string;
      effectiveDate?: string;
      payrollEndDate?: string;
    }
  | {
      type: "teacher.offboard.notifyStudent";
      teacherId: string;
      studentId: string;
      notified: boolean;
    }
  | {
      type: "teacher.offboard.update";
      teacherId: string;
      effectiveDate: string;
      reason?: string;
    }
  | {
      type: "teacher.offboard.cancel";
      teacherId: string;
      reason?: string;
    }
  | {
      type: "teacher.account.create";
      teacherId: string;
      login: string;
      initialPassword?: string;
    }
  | {
      type: "teacher.account.status";
      teacherId: string;
      enabled: boolean;
    }
  | { type: "role.save"; role: Role }
  | { type: "role.delete"; id: string }
  | { type: "account.save"; account: Account; handoverTo?: string; initialPassword?: string }
  | { type: "account.avatar.update"; avatar: AccountAvatar }
  | { type: "catalog.save"; entry: CatalogEntry; projectIds?: string[] }
  | { type: "feedback-category.delete"; id: string }
  | { type: "rules.save"; rules: DemoState["rules"] }
  | {
      type: "report.correct";
      id: string;
      material: string;
      from: string;
      to: string;
      reason: string;
    }
  | { type: "report.save"; report: Omit<Report, "id"> }
  | {
      type: "leave.request";
      leave: {
        teacherId: string;
        mode?: "time_range" | "lessons";
        start?: string;
        end?: string;
        lessonIds?: string[];
        reason: string;
      };
    }
  | {
      type: "leave.review";
      id: string;
      approve: boolean;
      note?: string;
      waiveCancelPenalty?: boolean;
    }
  | { type: "leave.withdraw"; id: string }
  | { type: "leave.cancel"; id: string; cancelAt: string; reason: string }
  | { type: "language.set"; language: "zh" | "en" }
  | { type: "checkin.submit"; teacherId: string; date?: string }
  | {
      type: "announcement.save";
      announcement: Omit<Announcement, "id" | "publishedAt"> & {
        id?: string;
        publishedAt?: string;
      };
    }
  | { type: "announcement.delete"; id: string }
  | {
      type: "teacherMessage.send";
      teacherIds: string[];
      category: TeacherMessage["category"];
      title: string;
      body: string;
      targetPath?: string;
    }
  | { type: "teacherMessage.read"; id: string }
  | { type: "teacherMessage.readAll"; teacherId: string }
  | {
      type: "trainingCourse.save";
      course: Omit<TrainingCourse, "id" | "updatedAt"> & {
        id?: string;
        updatedAt?: string;
      };
    }
  | {
      type: "training.attempt.submit";
      courseId: string;
      teacherId: string;
      answers: Record<string, number[]>;
    }
  | {
      type: "studentFeedback.save";
      feedback: {
        studentId: string;
        teacherId: string;
        period: string;
        content: string;
      };
    }
  | { type: "notification.ack"; id: string }
  | { type: "notification.ackAll"; ids: string[] }
  | { type: "checkin.resolve"; id: string; note?: string }
  | {
      type: "lesson.attendanceFollowUp.resolve";
      lessonId: string;
      person: "学员" | "老师";
      note?: string;
    }
  | {
      type: "lesson.networkAlert.resolve";
      lessonId: string;
      note?: string;
    }
);
// Demo keeps its reference date. Business entry points refresh this before reading or writing.
export let DEMO_TODAY = DEMO_DATE;
let businessNow: number | undefined;
let businessClockLive = false;
export function schedulingNow() {
  if (businessClockLive) return Date.now();
  return businessNow ?? (isDemoClockEnabled() ? DEMO_NOW : Date.parse(DEMO_TODAY + "T00:00:00+08:00"));
}
export function configureBusinessClock(now?: number) {
  if (now === undefined) {
    businessClockLive = true;
    businessNow = undefined;
    DEMO_TODAY = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return DEMO_TODAY;
  }
  businessClockLive = false;
  businessNow = now;
  DEMO_TODAY = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return DEMO_TODAY;
}
export function resetBusinessClock() {
  businessClockLive = false;
  businessNow = undefined;
  DEMO_TODAY = DEMO_DATE;
}
export function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00+08:00`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function formatDate(date: string) {
  return date.slice(5).replace("-", "月") + "日";
}
export const permissionGroups = [
  {
    name: "数据看板",
    keys: ["dashboard.overview", "dashboard.utilization", "dashboard.export"],
  },
  {
    name: "学员",
    keys: [
      "student.view",
      "student.create",
      "student.edit",
      "credit.add",
      "credit.compensate",
      "student.reschedule",
      "student.lifecycle",
      "lesson.waive_extra",
      "student.refund",
      "student.import",
      "student.export",
      "field.student_phone",
    ],
  },
  {
    name: "排班管理",
    keys: [
      "schedule.view",
      "schedule.teacher.view",
      "schedule.create",
      "schedule.override_booking_rules",
      "schedule.slot_lock_manage",
      "schedule.export",
    ],
  },
  {
    name: "上课记录",
    keys: [
      "lesson.view",
      "lesson.confirm",
      "lesson.correct",
      "sync.retry",
      "classin_account.link",
    ],
  },
  {
    name: "反馈",
    keys: [
      "feedback.view",
      "feedback.create",
      "feedback.process",
      "feedback.verdict",
      "teacher_action.deduct",
      "teacher_action.confirm",
    ],
  },
  {
    name: "老师",
    keys: [
      "teacher.view",
      "teacher.create",
      "teacher.edit",
      "teacher.leave",
      "teacher.offboard",
      "teacher.account",
      "availability.edit",
      "training.edit",
    ],
  },
  {
    name: "薪资",
    keys: [
      "payroll.view",
      "payroll.export",
      "payroll.adjust",
      "payroll.confirm",
      "payroll.mark_paid",
      "pay_rate.edit",
      "field.pay_amount",
    ],
  },
  {
    name: "设置",
    keys: [
      "account.manage",
      "role.manage",
      "org.manage",
      "basics.manage",
      "rule.manage",
      "classin.view",
      "classin.manage",
      "audit.view",
    ],
  },
];
export function superAdminRole(): Role {
  return {
    id: "admin",
    name: "超级管理员",
    description: "管理全部业务和系统设置",
    permissions: permissionGroups.flatMap((group) => group.keys),
    scope: "全部",
  };
}

export function isOpsRole(roleId: string): boolean {
  return roleId === "ops" || roleId === "ops_lead";
}

export function isChannelScope(
  account?: Pick<Account, "roleId" | "scope"> | null,
  role?: Pick<Role, "scope"> | null,
): boolean {
  return (
    account?.roleId === "channel" ||
    account?.scope === "本渠道" ||
    role?.scope === "本渠道"
  );
}

export function isSoaScope(
  account?: Pick<Account, "roleId" | "scope"> | null,
  role?: Pick<Role, "scope"> | null,
): boolean {
  return (
    account?.roleId === "soa" ||
    account?.scope === "本SO" ||
    role?.scope === "本SO"
  );
}

export function isExternalScope(
  account?: Pick<Account, "roleId" | "scope"> | null,
  role?: Pick<Role, "scope"> | null,
): boolean {
  return isChannelScope(account, role) || isSoaScope(account, role);
}

export function staffRoles(): Role[] {
  const opsPermissions = [
    "dashboard.overview",
    "dashboard.utilization",
    "student.view",
    "student.create",
    "student.edit",
    "student.reschedule",
    "student.lifecycle",
    "credit.add",
    "credit.compensate",
    "schedule.view",
    "schedule.create",
    "lesson.view",
    "lesson.confirm",
    "lesson.correct",
    "sync.retry",
    "classin_account.link",
    "feedback.view",
    "feedback.create",
    "feedback.process",
    "teacher.view",
  ];
  return [
    {
      id: "ops",
      name: "CS",
      description: "学员服务、排班与课后确认",
      permissions: opsPermissions,
      scope: "本队",
    },
    {
      id: "ops_lead",
      name: "CS组长",
      description: "CS 统筹、学员服务与超额免扣特批",
      permissions: [...opsPermissions, "lesson.waive_extra"],
      scope: "本队",
    },
    {
      id: "tm",
      name: "TM",
      description: "老师资料、教学质量与责任判定",
      permissions: [
        "dashboard.overview",
        "teacher.view",
        "teacher.edit",
        "teacher.leave",
        "teacher.offboard",
        "teacher.account",
        "availability.edit",
        "training.edit",
        "feedback.view",
        "feedback.process",
        "feedback.verdict",
        "teacher_action.deduct",
        "teacher_action.confirm",
        "lesson.view",
        "payroll.view",
        "payroll.export",
        "field.pay_amount",
      ],
      scope: "全部",
    },
    {
      id: "channel",
      name: "渠道方",
      description: "查看所属渠道学员与老师信息（只读）",
      permissions: ["student.view", "teacher.view"],
      scope: "本渠道",
    },
    {
      id: "soa",
      name: "SOA",
      description: "查看所属办公室老师、按老师排课、上课记录、反馈与薪资（只读）",
      permissions: [
        "teacher.view",
        "schedule.teacher.view",
        "lesson.view",
        "feedback.view",
        "payroll.view",
        "field.pay_amount",
      ],
      scope: "本SO",
    },
  ];
}

export function isSystemRole(id: string): boolean {
  return (
    id === "admin" ||
    id === "ops" ||
    id === "ops_lead" ||
    id === "tm" ||
    id === "channel" ||
    id === "soa" ||
    id === "teacher"
  );
}

export function isTeacherAccount(
  account: Pick<Account, "roleId" | "teacherId">,
): boolean {
  return account.roleId === "teacher" || Boolean(account.teacherId);
}

export function teacherRole(): Role {
  return {
    id: "teacher",
    name: "老师",
    description: "本人教学业务",
    permissions: [],
    scope: "本人",
  };
}

export const permissionLabels: Record<string, string> = {
  "dashboard.overview": "运营总览",
  "dashboard.utilization": "老师利用率",
  "dashboard.export": "导出看板",
  "student.view": "查看学员",
  "student.create": "新建学员",
  "student.edit": "编辑资料",
  "credit.add": "加课时",
  "credit.compensate": "补偿与赠送",
  "student.reschedule": "取消课程与换老师",
  "student.lifecycle": "停课/复课/结课",
  "lesson.waive_extra": "特批免扣课时",
  "student.refund": "退费",
  "student.import": "导入学员",
  "student.export": "导出学员",
  "schedule.view": "查看排班",
  "schedule.teacher.view": "查看按老师排课",
  "schedule.create": "排课",
  "schedule.override_booking_rules": "突破约课时间限制",
  "schedule.slot_lock_manage": "锁课与解锁管理",
  "schedule.export": "导出课表",
  "lesson.view": "查看上课记录",
  "lesson.confirm": "确认扣课",
  "lesson.correct": "更正结果",
  "sync.retry": "重新更新课程",
  "classin_account.link": "关联账号",
  "feedback.view": "查看反馈",
  "feedback.create": "登记反馈",
  "feedback.process": "处理反馈",
  "feedback.verdict": "责任判定",
  "teacher_action.deduct": "直接扣款",
  "teacher_action.confirm": "确认扣款",
  "teacher.view": "查看老师",
  "teacher.create": "新建老师",
  "teacher.edit": "编辑老师",
  "teacher.leave": "请假",
  "teacher.offboard": "离职",
  "teacher.account": "管理老师端账号",
  "availability.edit": "修改可用时间",
  "training.edit": "登记培训",
  "payroll.view": "查看薪资",
  "payroll.export": "导出薪资明细",
  "payroll.adjust": "薪资调整",
  "payroll.confirm": "确认薪资",
  "payroll.mark_paid": "标记发放",
  "pay_rate.edit": "修改单价",
  "field.pay_amount": "查看薪资金额",
  "field.student_phone": "查看学员手机号",
  "account.manage": "管理账号",
  "role.manage": "配置角色权限",
  "org.manage": "管理项目渠道",
  "basics.manage": "维护基础资料",
  "rule.manage": "修改业务规则",
  "classin.view": "查看课程连接",
  "classin.manage": "修改连接凭证",
  "audit.view": "查看操作日志",
};
