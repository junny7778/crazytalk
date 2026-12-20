import { z } from "zod";
import { operationsNow } from "./clock";
import type { Lesson, ServiceTask } from "./model";

export const LESSON_PRIMARY_STATUSES = [
  "待上课",
  "待确认",
  "完课",
  "课前取消",
  "课中异常",
  "课后异常",
] as const;

export type LessonPrimaryStatus = (typeof LESSON_PRIMARY_STATUSES)[number];

export const LESSON_FINALIZED_PRIMARIES = [
  "完课",
  "课前取消",
  "课中异常",
  "课后异常",
] as const;

export type LessonFinalizedPrimary = (typeof LESSON_FINALIZED_PRIMARIES)[number];

export const lessonOutcomeCodeSchema = z.enum([
  "completed",
  "pre_teacher_cancel_24h",
  "pre_teacher_cancel_1_5d",
  "pre_teacher_leave_gt_5d",
  "pre_student_cancel_gt_3h",
  "pre_student_cancel_lt_3h",
  "pre_change_teacher",
  "pre_change_time",
  "pre_student_stop",
  "pre_teacher_offboard",
  "pre_platform_cancel",
  "in_teacher_late",
  "in_teacher_early",
  "in_teacher_absent",
  "in_teacher_network",
  "in_teacher_material",
  "in_student_absent",
  "in_student_network",
  "post_cs_error_student_notified",
  "post_cs_error_teacher_notified",
]);

export type LessonOutcomeCode = z.infer<typeof lessonOutcomeCodeSchema>;

export const lessonOutcomeSchema = z.object({
  code: lessonOutcomeCodeSchema,
  source: z.enum(["system", "manual"]).default("manual"),
  minutes: z.number().nonnegative().optional(),
  cancelledAt: z.string().optional(),
  waived: z.boolean().optional(),
  waiverType: z.enum(["entitlement", "leader_override"]).optional(),
  waivedBy: z.string().optional(),
  compensatedCreditId: z.string().optional(),
  compensatedUnits: z.number().positive().optional(),
  note: z.string().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});

export type LessonOutcome = z.infer<typeof lessonOutcomeSchema>;

export type LessonBadgeTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "neutral";

export type LessonOutcomeMeta = {
  code: LessonOutcomeCode;
  primary: LessonFinalizedPrimary;
  subLabel: string;
  uiLabel: string;
  tone: LessonBadgeTone;
  /** Whether student credits are deducted by default (false = refund/release 1, true = deduct). */
  defaultDeduct: boolean;
  /** Whether the 1-per-package shared waiver entitlement applies. */
  supportsWaiver: boolean;
  /** Whether teacher absence auto-compensation applies (+1 lesson units). */
  autoCompensate: boolean;
  /** Whether exception minutes input is required/supported. */
  requiresMinutes: boolean;
  /** Whether cancellation timestamp is used to determine tier/record. */
  isPreCancel: boolean;
  /** Student credit rule summary shown in UI previews. */
  studentRuleText: string;
  /** Teacher payroll rule summary shown in UI previews. */
  teacherRuleText: string;
};

export const LESSON_OUTCOME_META: Record<LessonOutcomeCode, LessonOutcomeMeta> = {
  completed: {
    code: "completed",
    primary: "完课",
    subLabel: "已完课",
    uiLabel: "已完课",
    tone: "success",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时",
    teacherRuleText: "正常计薪（NP 100% / OP 照发）",
  },
  pre_teacher_cancel_24h: {
    code: "pre_teacher_cancel_24h",
    primary: "课前取消",
    subLabel: "老师取消24h内",
    uiLabel: "课前-老师取消24h内",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP冲减），另扣 2 节课违约金",
  },
  pre_teacher_cancel_1_5d: {
    code: "pre_teacher_cancel_1_5d",
    primary: "课前取消",
    subLabel: "老师取消1-5天",
    uiLabel: "课前-老师取消1-5天",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP冲减），另扣 0.5 节课违约金",
  },
  pre_teacher_leave_gt_5d: {
    code: "pre_teacher_leave_gt_5d",
    primary: "课前取消",
    subLabel: "老师请假>5天",
    uiLabel: "课前-老师请假>5天",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP冲减），无违约扣款",
  },
  pre_student_cancel_gt_3h: {
    code: "pre_student_cancel_gt_3h",
    primary: "课前取消",
    subLabel: "学员3h前取消",
    uiLabel: "课前-学员3h前取消",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课，不耗免扣权益）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无扣款",
  },
  pre_student_cancel_lt_3h: {
    code: "pre_student_cancel_lt_3h",
    primary: "课前取消",
    subLabel: "学员3h内取消",
    uiLabel: "课前-学员3h内取消",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: true,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "默认扣课；可用套餐免扣权益免扣（1套餐1次，与学员缺席共用）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无其他影响",
  },
  pre_change_teacher: {
    code: "pre_change_teacher",
    primary: "课前取消",
    subLabel: "换老师",
    uiLabel: "课前-换老师",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无扣款",
  },
  pre_change_time: {
    code: "pre_change_time",
    primary: "课前取消",
    subLabel: "换时间",
    uiLabel: "课前-换时间",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无扣款",
  },
  pre_student_stop: {
    code: "pre_student_stop",
    primary: "课前取消",
    subLabel: "学员停课/退费",
    uiLabel: "课前-学员停课/退费",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无扣款",
  },
  pre_teacher_offboard: {
    code: "pre_teacher_offboard",
    primary: "课前取消",
    subLabel: "老师离职",
    uiLabel: "课前-老师离职",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计薪，无扣款",
  },
  pre_platform_cancel: {
    code: "pre_platform_cancel",
    primary: "课前取消",
    subLabel: "平台取消",
    uiLabel: "课前-平台取消",
    tone: "neutral",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: true,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无扣款",
  },
  in_teacher_late: {
    code: "in_teacher_late",
    primary: "课中异常",
    subLabel: "老师迟到（1-10分钟）",
    uiLabel: "课中-老师迟到",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: true,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计底薪；每分钟扣 2p，单节上限 18p（超 10 分钟按缺席）",
  },
  in_teacher_early: {
    code: "in_teacher_early",
    primary: "课中异常",
    subLabel: "老师早退（1-10分钟）",
    uiLabel: "课中-老师早退",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: true,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计底薪；每分钟扣 2p，单节上限 18p（超 10 分钟按缺席）",
  },
  in_teacher_absent: {
    code: "in_teacher_absent",
    primary: "课中异常",
    subLabel: "老师缺席（10分钟以上）",
    uiLabel: "课中-老师缺席",
    tone: "danger",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: true,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时，并自动等量补偿课时（25分+1 / 50分+2）",
    teacherRuleText: "不计底薪（OP冲减），另扣 3 节课违约金",
  },
  in_teacher_network: {
    code: "in_teacher_network",
    primary: "课中异常",
    subLabel: "老师网络设备问题",
    uiLabel: "课中-老师网络设备问题",
    tone: "danger",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "默认不返还课时（特殊情况由教务人工处理）",
    teacherRuleText: "不计底薪（OP冲减），另扣 2 节课违约金",
  },
  in_teacher_material: {
    code: "in_teacher_material",
    primary: "课中异常",
    subLabel: "老师教材错误/重复",
    uiLabel: "课中-老师教材错误",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP冲减），无额外违约扣款",
  },
  in_student_absent: {
    code: "in_student_absent",
    primary: "课中异常",
    subLabel: "学员缺席（10分钟以上）",
    uiLabel: "课中-学员缺席",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: true,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "默认扣课；可用套餐免扣权益免扣（1套餐1次，与3h内取消共用）",
    teacherRuleText: "NP 计薪 0.5 节课，OP 无影响",
  },
  in_student_network: {
    code: "in_student_network",
    primary: "课中异常",
    subLabel: "学员设备网络问题",
    uiLabel: "课中-学员设备网络问题",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪（NP 100% / OP 照发），无扣款",
  },
  post_cs_error_student_notified: {
    code: "post_cs_error_student_notified",
    primary: "课后异常",
    subLabel: "CS操作失误-学员已通知",
    uiLabel: "课后-CS操作失误-学员已通知",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课，不耗免扣权益）",
    teacherRuleText: "老师进堂空等无过错：NP 计薪 100%，OP 照发底薪，无扣款",
  },
  post_cs_error_teacher_notified: {
    code: "post_cs_error_teacher_notified",
    primary: "课后异常",
    subLabel: "CS操作失误-老师已通知",
    uiLabel: "课后-CS操作失误-老师已通知",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP冲减），无违约扣款（若需扣老师请假违约金请改选课前-老师取消）",
  },
};

export const LESSON_OUTCOME_CODES_BY_PRIMARY: Record<
  LessonFinalizedPrimary,
  LessonOutcomeCode[]
> = {
  完课: ["completed"],
  课前取消: [
    "pre_teacher_cancel_24h",
    "pre_teacher_cancel_1_5d",
    "pre_teacher_leave_gt_5d",
    "pre_student_cancel_gt_3h",
    "pre_student_cancel_lt_3h",
    "pre_change_teacher",
    "pre_change_time",
    "pre_student_stop",
    "pre_teacher_offboard",
    "pre_platform_cancel",
  ],
  课中异常: [
    "in_teacher_late",
    "in_teacher_early",
    "in_teacher_absent",
    "in_teacher_network",
    "in_teacher_material",
    "in_student_absent",
    "in_student_network",
  ],
  课后异常: [
    "post_cs_error_student_notified",
    "post_cs_error_teacher_notified",
  ],
};

export function isPreCancelOutcomeCode(code: LessonOutcomeCode): boolean {
  return LESSON_OUTCOME_META[code].primary === "课前取消";
}

export function isTeacherCancelOutcomeCode(code: LessonOutcomeCode): boolean {
  return (
    code === "pre_teacher_cancel_24h" ||
    code === "pre_teacher_cancel_1_5d" ||
    code === "pre_teacher_leave_gt_5d"
  );
}

export function isStudentCancelOutcomeCode(code: LessonOutcomeCode): boolean {
  return (
    code === "pre_student_cancel_gt_3h" || code === "pre_student_cancel_lt_3h"
  );
}

export function isLessonOutcomeCode(value: string): value is LessonOutcomeCode {
  return value in LESSON_OUTCOME_META;
}

export function deriveTeacherCancelOutcomeCode(
  leadMinutes: number,
): "pre_teacher_cancel_24h" | "pre_teacher_cancel_1_5d" | "pre_teacher_leave_gt_5d" {
  if (leadMinutes <= 1440) return "pre_teacher_cancel_24h";
  if (leadMinutes <= 7200) return "pre_teacher_cancel_1_5d";
  return "pre_teacher_leave_gt_5d";
}

export function deriveStudentCancelOutcomeCode(
  leadMinutes: number,
): "pre_student_cancel_lt_3h" | "pre_student_cancel_gt_3h" {
  return leadMinutes < 180
    ? "pre_student_cancel_lt_3h"
    : "pre_student_cancel_gt_3h";
}

function startMsOfLesson(lesson: Pick<Lesson, "date" | "time">): number {
  return Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
}

export function computeLeadMinutes(
  lesson: Pick<Lesson, "date" | "time">,
  at?: string,
): number | null {
  if (!at) return null;
  const start = startMsOfLesson(lesson);
  const cancelMs = Date.parse(at);
  if (!Number.isFinite(start) || !Number.isFinite(cancelMs)) return null;
  return (start - cancelMs) / 60_000;
}

/**
 * Derive canonical LessonOutcomeCode from pre-class cancellation parameters.
 */
export function deriveCancelOutcomeCode(
  lesson: Pick<Lesson, "date" | "time">,
  params: {
    responsibility: "学员" | "老师" | "平台";
    kind?: string;
    at?: string;
  },
): LessonOutcomeCode {
  const kind = (params.kind ?? "").trim();
  if (kind === "老师离职") return "pre_teacher_offboard";
  if (kind === "换老师") return "pre_change_teacher";
  if (kind === "换时间") return "pre_change_time";
  if (["停课", "退费", "结课", "学员停课/退费"].includes(kind)) {
    return "pre_student_stop";
  }
  if (kind === "教材错误或重复" || kind === "老师教材错误/重复") {
    return "in_teacher_material";
  }
  if (kind === "老师缺席") return "in_teacher_absent";
  if (/老师.*网络/.test(kind)) return "in_teacher_network";
  if (/学员.*网络/.test(kind)) return "in_student_network";
  if (kind === "已核实网络故障" || /网络/.test(kind)) {
    return params.responsibility === "学员"
      ? "in_student_network"
      : "in_teacher_network";
  }

  const lead = computeLeadMinutes(lesson, params.at);
  if (
    params.responsibility === "老师" ||
    ["老师取消", "老师请假", "老师24小时内取消", "老师1–5天取消", "老师超过5天请假"].includes(kind)
  ) {
    if (kind === "老师24小时内取消") return "pre_teacher_cancel_24h";
    if (kind === "老师1–5天取消") return "pre_teacher_cancel_1_5d";
    if (kind === "老师超过5天请假") return "pre_teacher_leave_gt_5d";
    return lead !== null
      ? deriveTeacherCancelOutcomeCode(lead)
      : "pre_teacher_cancel_24h";
  }
  if (
    params.responsibility === "学员" ||
    ["学员请假", "学员取消", "学员提前3小时取消", "学员3小时内取消"].includes(kind)
  ) {
    if (kind === "学员3小时内取消") return "pre_student_cancel_lt_3h";
    if (kind === "学员提前3小时取消") return "pre_student_cancel_gt_3h";
    return lead !== null
      ? deriveStudentCancelOutcomeCode(lead)
      : "pre_student_cancel_gt_3h";
  }
  return "pre_platform_cancel";
}

/**
 * Map legacy conclusion/incident strings (from older commands or records) into canonical LessonOutcomeCode.
 */
export function mapLegacyConclusionToOutcomeCode(
  conclusion: string,
  lesson?: Pick<Lesson, "date" | "time">,
  cancelledAt?: string,
): LessonOutcomeCode | undefined {
  const raw = conclusion.trim();
  if (!raw) return undefined;
  if (isLessonOutcomeCode(raw)) return raw;
  switch (raw) {
    case "正常":
    case "正常上课":
    case "已完课":
      return "completed";
    case "老师迟到":
    case "课中-老师迟到":
    case "老师迟到（1-10分钟）":
      return "in_teacher_late";
    case "老师早退":
    case "课中-老师早退":
    case "老师早退（1-10分钟）":
      return "in_teacher_early";
    case "老师缺席":
    case "课中-老师缺席":
    case "老师缺席（10分钟以上）":
      return "in_teacher_absent";
    case "老师网络故障":
    case "老师网络设备问题":
    case "课中-老师网络设备问题":
      return "in_teacher_network";
    case "教材错误或重复":
    case "老师教材错误":
    case "老师教材错误/重复":
    case "课中-老师教材错误":
      return "in_teacher_material";
    case "学员缺席":
    case "课中-学员缺席":
    case "学员缺席（10分钟以上）":
      return "in_student_absent";
    case "学员网络故障":
    case "学员网络设备问题":
    case "学员设备网络问题":
    case "课中-学员设备网络问题":
      return "in_student_network";
    case "CS操作失误-学员已通知":
    case "课后-CS操作失误-学员已通知":
      return "post_cs_error_student_notified";
    case "CS操作失误-老师已通知":
    case "课后-CS操作失误-老师已通知":
      return "post_cs_error_teacher_notified";
    case "换老师":
    case "课前-换老师":
      return "pre_change_teacher";
    case "换时间":
    case "课前-换时间":
      return "pre_change_time";
    case "停课":
    case "退费":
    case "学员停课/退费":
    case "课前-学员停课/退费":
      return "pre_student_stop";
    case "老师离职":
    case "课前-老师离职":
      return "pre_teacher_offboard";
    case "误操作":
    case "其他":
    case "其他异常":
    case "平台取消":
    case "课前-平台取消":
      return "pre_platform_cancel";
    case "老师取消24h内":
    case "老师24小时内取消":
    case "课前-老师取消24h内":
      return "pre_teacher_cancel_24h";
    case "老师取消1-5天":
    case "老师1–5天取消":
    case "课前-老师取消1-5天":
      return "pre_teacher_cancel_1_5d";
    case "老师请假>5天":
    case "老师超过5天请假":
    case "课前-老师请假>5天":
      return "pre_teacher_leave_gt_5d";
    case "学员3h前取消":
    case "学员提前3小时取消":
    case "课前-学员3h前取消":
      return "pre_student_cancel_gt_3h";
    case "学员3h内取消":
    case "学员3小时内取消":
    case "课前-学员3h内取消":
      return "pre_student_cancel_lt_3h";
    case "老师取消":
    case "老师请假": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      return lead !== null
        ? deriveTeacherCancelOutcomeCode(lead)
        : "pre_teacher_cancel_24h";
    }
    case "学员取消":
    case "学员请假": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      return lead !== null
        ? deriveStudentCancelOutcomeCode(lead)
        : "pre_student_cancel_gt_3h";
    }
    default:
      if (/老师.*网络/.test(raw)) return "in_teacher_network";
      if (/学员.*网络/.test(raw)) return "in_student_network";
      if (/教材/.test(raw)) return "in_teacher_material";
      if (/老师缺席/.test(raw)) return "in_teacher_absent";
      if (/学员缺席/.test(raw)) return "in_student_absent";
      if (/老师迟到/.test(raw)) return "in_teacher_late";
      if (/老师早退/.test(raw)) return "in_teacher_early";
      return undefined;
  }
}

function hasPendingExternalCancelTask(
  lesson: Pick<Lesson, "id" | "status" | "cancellation" | "outcome" | "note">,
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
): boolean {
  if (lesson.status !== "已取消" || Boolean(lesson.cancellation) || Boolean(lesson.outcome)) {
    return false;
  }
  if (lesson.note.includes("ClassIn 外部取消")) return true;
  return Boolean(
    tasks?.some(
      (task) =>
        task.sourceType === "lesson" &&
        task.status === "待处理" &&
        (task.sourceId === lesson.id || task.lessonIds?.includes(lesson.id)),
    ),
  );
}

export type ResolvedLessonOutcome = {
  primary: LessonPrimaryStatus;
  code?: LessonOutcomeCode;
  subLabel?: string;
  uiLabel: string;
  pendingSubLabel?: string;
  suggestedCode?: LessonOutcomeCode;
  tone: LessonBadgeTone;
  isPending: boolean;
  isUpcoming: boolean;
  isFinalized: boolean;
  isCancelled: boolean;
  waived?: boolean;
  waiverType?: "entitlement" | "leader_override";
  compensatedUnits?: number;
};

/**
 * Single source of truth for resolving a lesson's 2-level status (primary + secondary)
 * across all pages, filters, payroll calculations, and legacy records.
 */
export function resolveLessonOutcome(
  lesson: Lesson,
  now = operationsNow(),
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
): ResolvedLessonOutcome {
  const start = startMsOfLesson(lesson);
  const end = start + lesson.duration * 60_000;

  // 1. Pre-class cancelled records
  if (lesson.status === "已取消") {
    if (hasPendingExternalCancelTask(lesson, tasks)) {
      return {
        primary: "待确认",
        uiLabel: "待确认",
        pendingSubLabel: "外部取消待核",
        tone: "warning",
        isPending: true,
        isUpcoming: false,
        isFinalized: false,
        isCancelled: true,
      };
    }

    let code: LessonOutcomeCode | undefined = lesson.outcome?.code;
    if (!code && lesson.cancellation) {
      code = deriveCancelOutcomeCode(lesson, {
        responsibility:
          lesson.cancellation.responsibility === "老师" ||
          lesson.cancellation.responsibility === "学员"
            ? lesson.cancellation.responsibility
            : "平台",
        kind: lesson.cancellation.kind,
        at: lesson.cancellation.at,
      });
    }
    if (!code && lesson.incident?.reason) {
      code = mapLegacyConclusionToOutcomeCode(lesson.incident.reason, lesson);
    }
    if (!code) {
      const note = lesson.note || "";
      if (note.includes("老师离职")) code = "pre_teacher_offboard";
      else if (note.includes("换老师")) code = "pre_change_teacher";
      else if (note.includes("换时间")) code = "pre_change_time";
      else if (/停课|退费|结课/.test(note)) code = "pre_student_stop";
      else if (/^老师(?:请假|取消|原因)/.test(note)) code = "pre_teacher_cancel_24h";
      else if (/^学员(?:请假|取消|原因)/.test(note)) code = "pre_student_cancel_gt_3h";
      else code = "pre_platform_cancel";
    }

    const meta = LESSON_OUTCOME_META[code];
    const waived = Boolean(lesson.outcome?.waived ?? lesson.cancellation?.waived);
    const waiverType = lesson.outcome?.waiverType ?? lesson.cancellation?.waiverType;
    return {
      primary: meta.primary,
      code,
      subLabel: meta.subLabel,
      uiLabel: meta.uiLabel,
      tone: meta.tone,
      isPending: false,
      isUpcoming: false,
      isFinalized: true,
      isCancelled: true,
      waived: waived || undefined,
      waiverType,
      compensatedUnits: lesson.outcome?.compensatedUnits,
    };
  }

  // 2. Unstarted lessons (upcoming vs overdue pending)
  if (lesson.status === "未开始") {
    if (Number.isFinite(end) && end <= now) {
      return {
        primary: "待确认",
        uiLabel: "待确认",
        pendingSubLabel: "待核实",
        tone: "warning",
        isPending: true,
        isUpcoming: false,
        isFinalized: false,
        isCancelled: false,
      };
    }
    return {
      primary: "待上课",
      uiLabel: "待上课",
      tone: "info",
      isPending: false,
      isUpcoming: true,
      isFinalized: false,
      isCancelled: false,
    };
  }

  // 3. Pending confirmation lessons
  if (lesson.status === "待确认") {
    let pendingSubLabel = "待核实";
    let suggestedCode: LessonOutcomeCode | undefined;

    if (lesson.attendance === "账号待关联") {
      pendingSubLabel = "账号待关联";
    } else if (lesson.classInAttendanceIssue) {
      pendingSubLabel = "数据异常";
    } else if (lesson.attendance === "无数据") {
      pendingSubLabel = "数据缺失";
    } else if (
      !lesson.classInAttendanceReceived &&
      !lesson.teacherIn &&
      !lesson.studentIn &&
      !lesson.incident
    ) {
      pendingSubLabel = "等待回传";
    } else if (
      lesson.teacherAttendance?.includes("缺席") ||
      lesson.attendance === "老师缺席"
    ) {
      pendingSubLabel = "老师缺席待核";
      suggestedCode = "in_teacher_absent";
    } else if (
      lesson.studentAttendance?.includes("缺席") ||
      lesson.attendance === "学员缺席"
    ) {
      pendingSubLabel = "学员缺席待核";
      suggestedCode = "in_student_absent";
    } else if (
      lesson.teacherAttendance?.includes("迟到") ||
      lesson.attendance === "老师迟到"
    ) {
      pendingSubLabel = "老师迟到待确认";
      suggestedCode = "in_teacher_late";
    } else if (
      lesson.teacherAttendance?.includes("早退") ||
      lesson.attendance === "老师早退"
    ) {
      pendingSubLabel = "老师早退待确认";
      suggestedCode = "in_teacher_early";
    } else if (lesson.incident?.reason) {
      suggestedCode = mapLegacyConclusionToOutcomeCode(lesson.incident.reason, lesson);
    }

    return {
      primary: "待确认",
      uiLabel: "待确认",
      pendingSubLabel,
      suggestedCode,
      tone: "warning",
      isPending: true,
      isUpcoming: false,
      isFinalized: false,
      isCancelled: false,
    };
  }

  // 4. Finalized lessons ("已完成" / legacy "缺席")
  let code: LessonOutcomeCode | undefined = lesson.outcome?.code;
  if (!code && lesson.incident?.reason) {
    code = mapLegacyConclusionToOutcomeCode(lesson.incident.reason, lesson);
  }
  if (!code) {
    if (
      lesson.attendance === "老师缺席" ||
      lesson.teacherAttendance?.includes("缺席")
    ) {
      code = "in_teacher_absent";
    } else if (
      lesson.status === "缺席" ||
      lesson.attendance === "学员缺席" ||
      lesson.studentAttendance?.includes("缺席")
    ) {
      code = "in_student_absent";
    } else if (
      lesson.attendance === "老师迟到" ||
      lesson.teacherAttendance?.includes("迟到")
    ) {
      code = "in_teacher_late";
    } else if (
      lesson.attendance === "老师早退" ||
      lesson.teacherAttendance?.includes("早退")
    ) {
      code = "in_teacher_early";
    } else {
      code = "completed";
    }
  }

  const meta = LESSON_OUTCOME_META[code];
  const waived = Boolean(lesson.outcome?.waived);
  const waiverType = lesson.outcome?.waiverType;
  return {
    primary: meta.primary,
    code,
    subLabel: meta.subLabel,
    uiLabel: meta.uiLabel,
    tone: meta.tone,
    isPending: false,
    isUpcoming: false,
    isFinalized: true,
    isCancelled: meta.primary === "课前取消",
    waived: waived || undefined,
    waiverType,
    compensatedUnits: lesson.outcome?.compensatedUnits,
  };
}
