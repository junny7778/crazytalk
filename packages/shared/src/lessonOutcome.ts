import { z } from "zod";
import { operationsNow } from "./clock";
import { isClassInCreateFailed, type Lesson, type ServiceTask } from "./model";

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

export const LESSON_CANCEL_CATEGORIES = [
  "teacher_leave",
  "teacher_offboard",
  "teacher_schedule_adjust",
  "student_leave",
  "change_teacher",
  "change_time",
  "student_stop",
  "student_refund",
  "student_cancel",
] as const;

export const lessonCancelCategorySchema = z.enum(LESSON_CANCEL_CATEGORIES);
export type LessonCancelCategory = z.infer<typeof lessonCancelCategorySchema>;

export type LessonCancelCategoryMeta = {
  code: LessonCancelCategory;
  label: string;
  initiator: "TM或老师发起" | "CS发起" | "学员取消";
  legacyKind: string;
  responsibility: "老师" | "学员";
};

export const LESSON_CANCEL_CATEGORY_META: Record<
  LessonCancelCategory,
  LessonCancelCategoryMeta
> = {
  teacher_leave: {
    code: "teacher_leave",
    label: "老师请假/取消",
    initiator: "TM或老师发起",
    legacyKind: "老师请假",
    responsibility: "老师",
  },
  teacher_offboard: {
    code: "teacher_offboard",
    label: "老师离职",
    initiator: "TM或老师发起",
    legacyKind: "老师离职",
    responsibility: "老师",
  },
  teacher_schedule_adjust: {
    code: "teacher_schedule_adjust",
    label: "老师课表调整",
    initiator: "TM或老师发起",
    legacyKind: "老师课表调整",
    responsibility: "老师",
  },
  student_leave: {
    code: "student_leave",
    label: "学员请假",
    initiator: "CS发起",
    legacyKind: "学员请假",
    responsibility: "学员",
  },
  change_teacher: {
    code: "change_teacher",
    label: "换老师",
    initiator: "CS发起",
    legacyKind: "换老师",
    responsibility: "学员",
  },
  change_time: {
    code: "change_time",
    label: "换时间",
    initiator: "CS发起",
    legacyKind: "换时间",
    responsibility: "学员",
  },
  student_stop: {
    code: "student_stop",
    label: "停课",
    initiator: "CS发起",
    legacyKind: "停课",
    responsibility: "学员",
  },
  student_refund: {
    code: "student_refund",
    label: "退费",
    initiator: "CS发起",
    legacyKind: "退费",
    responsibility: "学员",
  },
  student_cancel: {
    code: "student_cancel",
    label: "学员取消",
    initiator: "学员取消",
    legacyKind: "学员请假",
    responsibility: "学员",
  },
};

export const TEACHER_CANCEL_CATEGORIES: readonly LessonCancelCategory[] = [
  "teacher_leave",
  "teacher_offboard",
  "teacher_schedule_adjust",
];

export const STUDENT_GT_3H_CANCEL_CATEGORIES: readonly LessonCancelCategory[] = [
  "student_leave",
  "change_teacher",
  "change_time",
  "student_stop",
  "student_refund",
];

export const STUDENT_LT_3H_CANCEL_CATEGORIES: readonly LessonCancelCategory[] = [
  "student_cancel",
];

export const CS_BUSINESS_ADJUST_CATEGORIES: readonly LessonCancelCategory[] = [
  "change_teacher",
  "change_time",
  "student_stop",
  "student_refund",
];

export const CANONICAL_LESSON_OUTCOME_CODES = [
  "completed",
  "completed_teacher_early",
  "completed_teacher_late",
  "completed_student_late",
  "completed_student_early",
  "completed_student_network",
  "pre_teacher_cancel_24h",
  "pre_teacher_cancel_1_5d",
  "pre_teacher_leave_gt_5d",
  "pre_student_cancel_gt_3h",
  "pre_student_cancel_lt_3h",
  "in_teacher_absent",
  "in_teacher_early",
  "in_teacher_network",
  "in_teacher_material",
  "in_student_absent",
  "in_both_absent",
  "post_error_student_notified",
  "post_error_teacher_notified",
] as const;

const canonicalOutcomeCodeEnum = z.enum(CANONICAL_LESSON_OUTCOME_CODES);

export type LessonOutcomeCode = z.infer<typeof canonicalOutcomeCodeEnum>;

export function normalizeLegacyOutcomeCodeAndCategory(
  rawCode: unknown,
  rawCategory?: unknown,
  note?: string,
): { code: unknown; category?: LessonCancelCategory } {
  const validCategory =
    typeof rawCategory === "string" &&
    (LESSON_CANCEL_CATEGORIES as readonly string[]).includes(rawCategory)
      ? (rawCategory as LessonCancelCategory)
      : undefined;
  if (typeof rawCode !== "string") {
    return { code: rawCode, category: validCategory };
  }
  switch (rawCode) {
    case "in_teacher_late":
      return { code: "completed_teacher_late", category: validCategory };
    case "in_student_network":
      return { code: "completed_student_network", category: validCategory };
    case "pre_change_teacher":
      return {
        code: "pre_student_cancel_gt_3h",
        category: validCategory ?? "change_teacher",
      };
    case "pre_change_time":
      return {
        code: "pre_student_cancel_gt_3h",
        category: validCategory ?? "change_time",
      };
    case "pre_student_stop":
      return {
        code: "pre_student_cancel_gt_3h",
        category:
          validCategory ??
          (note && note.includes("退费") ? "student_refund" : "student_stop"),
      };
    case "pre_teacher_offboard":
      return {
        code: "pre_teacher_leave_gt_5d",
        category: validCategory ?? "teacher_offboard",
      };
    case "pre_platform_cancel":
      return {
        code: "pre_student_cancel_gt_3h",
        category: validCategory ?? "student_leave",
      };
    case "post_cs_error_student_notified":
      return { code: "post_error_student_notified", category: validCategory };
    case "post_cs_error_teacher_notified":
      return { code: "post_error_teacher_notified", category: validCategory };
    default:
      return { code: rawCode, category: validCategory };
  }
}

export const lessonOutcomeCodeSchema = z.preprocess(
  (value) => normalizeLegacyOutcomeCodeAndCategory(value).code,
  canonicalOutcomeCodeEnum,
);

const rawLessonOutcomeObjectSchema = z.object({
  code: canonicalOutcomeCodeEnum,
  category: lessonCancelCategorySchema.optional(),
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

export const lessonOutcomeSchema = z.preprocess((value) => {
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const note = typeof record.note === "string" ? record.note : undefined;
  const normalized = normalizeLegacyOutcomeCodeAndCategory(
    record.code,
    record.category,
    note,
  );
  return {
    ...record,
    code: normalized.code,
    ...(normalized.category ? { category: normalized.category } : {}),
  };
}, rawLessonOutcomeObjectSchema);

export type LessonOutcome = z.infer<typeof rawLessonOutcomeObjectSchema>;

export type LessonBadgeTone =
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "neutral";

export type LessonOutcomeMeta = {
  code: LessonOutcomeCode;
  primary: LessonFinalizedPrimary;
  /** Level-2 status label (independent of primary & level-3 category). */
  subLabel: string;
  /** Compact combined label for narrow displays (e.g. calendar / H5 cards). */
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
  /** Whether this outcome belongs to pre-class cancellation (has level-3 category). */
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
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪（NP 100% / OP 照发）",
  },
  completed_teacher_early: {
    code: "completed_teacher_early",
    primary: "完课",
    subLabel: "老师早退",
    uiLabel: "完课-老师早退",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: true,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪；早退 <5 分钟每分钟扣 ₱2（最多扣 ₱10），无全勤奖（PAB）",
  },
  completed_teacher_late: {
    code: "completed_teacher_late",
    primary: "完课",
    subLabel: "老师迟到",
    uiLabel: "完课-老师迟到",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: true,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪；迟到 1~10 分钟每分钟扣 ₱2（最多扣 ₱18/节），无全勤奖（PAB）",
  },
  completed_student_late: {
    code: "completed_student_late",
    primary: "完课",
    subLabel: "学员迟到",
    uiLabel: "完课-学员迟到",
    tone: "success",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪（NP 100% / OP 照发），不影响全勤奖",
  },
  completed_student_early: {
    code: "completed_student_early",
    primary: "完课",
    subLabel: "学员早退",
    uiLabel: "完课-学员早退",
    tone: "success",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪（NP 100% / OP 照发），不影响全勤奖",
  },
  completed_student_network: {
    code: "completed_student_network",
    primary: "完课",
    subLabel: "学员设备网络问题",
    uiLabel: "完课-学员设备网络问题",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "正常扣除本节课时（返还 0）",
    teacherRuleText: "正常计薪（NP 100% / OP 照发），不影响全勤奖",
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
    teacherRuleText: "不计底薪（OP 冲减），扣 ₱100/课时（50分钟扣 ₱200），无全勤奖（PAB）",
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
    teacherRuleText: "不计底薪（OP 冲减），扣 ₱50/课时（50分钟扣 ₱100），无全勤奖（PAB）",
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
    teacherRuleText: "不计底薪（OP 冲减），无违约扣款，无全勤奖（PAB）",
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
    teacherRuleText: "NP 不计薪，OP 照发底薪，无其他影响",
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
    studentRuleText: "仅新购免扣权益（1套餐1次，与学员缺席/双缺席共用）或组长/管理员特批可免扣取消",
    teacherRuleText: "NP 不计薪，OP 照发底薪，无其他影响",
  },
  in_teacher_absent: {
    code: "in_teacher_absent",
    primary: "课中异常",
    subLabel: "老师缺席",
    uiLabel: "课中-老师缺席",
    tone: "danger",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: true,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时，并自动等量补偿课时（25分+1 / 50分+2）",
    teacherRuleText: "不计底薪（OP 冲减），扣 ₱200/课时（50分钟扣 ₱400），无全勤奖（PAB）",
  },
  in_teacher_early: {
    code: "in_teacher_early",
    primary: "课中异常",
    subLabel: "老师早退",
    uiLabel: "课中-老师早退",
    tone: "danger",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: true,
    isPreCancel: false,
    studentRuleText: "早退 ≥5 分钟且未再进：返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP 冲减），无额外违约扣款，无全勤奖（PAB）",
  },
  in_teacher_network: {
    code: "in_teacher_network",
    primary: "课中异常",
    subLabel: "老师网络设备问题",
    uiLabel: "课中-老师网络设备问题",
    tone: "danger",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计底薪（OP 冲减），扣 ₱100/课时（50分钟扣 ₱200），无全勤奖（PAB）",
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
    teacherRuleText: "不计底薪（OP 冲减），无额外违约扣款，无全勤奖（PAB）",
  },
  in_student_absent: {
    code: "in_student_absent",
    primary: "课中异常",
    subLabel: "学员缺席",
    uiLabel: "课中-学员缺席",
    tone: "warning",
    defaultDeduct: true,
    supportsWaiver: true,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "默认扣课；可用套餐免扣权益免扣（1套餐1次，与3h内取消/老师学员缺席共用）",
    teacherRuleText: "NP 固定计薪 ₱50/课时（50分钟 ₱100，SO 不计薪）；OP 无影响",
  },
  in_both_absent: {
    code: "in_both_absent",
    primary: "课中异常",
    subLabel: "老师学员缺席",
    uiLabel: "课中-老师学员缺席",
    tone: "danger",
    defaultDeduct: true,
    supportsWaiver: true,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "默认扣课（不补偿）；可用套餐免扣权益免扣（1套餐1次，与3h内取消/学员缺席共用）",
    teacherRuleText: "不计底薪（OP 冲减），扣 ₱200/课时（50分钟扣 ₱400），无全勤奖（PAB）",
  },
  post_error_student_notified: {
    code: "post_error_student_notified",
    primary: "课后异常",
    subLabel: "操作失误-学员已通知",
    uiLabel: "课后-操作失误-学员已通知",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课，不耗免扣权益）",
    teacherRuleText: "NP 固定计薪 ₱50/课时（50分钟 ₱100，SO 不计薪）；OP 无影响",
  },
  post_error_teacher_notified: {
    code: "post_error_teacher_notified",
    primary: "课后异常",
    subLabel: "操作失误-老师已通知",
    uiLabel: "课后-操作失误-老师已通知",
    tone: "warning",
    defaultDeduct: false,
    supportsWaiver: false,
    autoCompensate: false,
    requiresMinutes: false,
    isPreCancel: false,
    studentRuleText: "返还本节课时（不扣课）",
    teacherRuleText: "不计薪不扣款（OP 冲减），无全勤奖（PAB）",
  },
};

export const LESSON_OUTCOME_CODES_BY_PRIMARY: Record<
  LessonFinalizedPrimary,
  LessonOutcomeCode[]
> = {
  完课: [
    "completed",
    "completed_teacher_early",
    "completed_teacher_late",
    "completed_student_late",
    "completed_student_early",
    "completed_student_network",
  ],
  课前取消: [
    "pre_teacher_cancel_24h",
    "pre_teacher_cancel_1_5d",
    "pre_teacher_leave_gt_5d",
    "pre_student_cancel_gt_3h",
    "pre_student_cancel_lt_3h",
  ],
  课中异常: [
    "in_teacher_absent",
    "in_teacher_early",
    "in_teacher_network",
    "in_teacher_material",
    "in_student_absent",
    "in_both_absent",
  ],
  课后异常: [
    "post_error_student_notified",
    "post_error_teacher_notified",
  ],
};

export function isLessonCancelCategory(
  value: string,
): value is LessonCancelCategory {
  return value in LESSON_CANCEL_CATEGORY_META;
}

export function isPreCancelOutcomeCode(code: LessonOutcomeCode): boolean {
  return LESSON_OUTCOME_META[code].primary === "课前取消";
}

export function isCompletedOutcomeCode(code: LessonOutcomeCode): boolean {
  return LESSON_OUTCOME_META[code].primary === "完课";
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

export function supportsStudentWaiverCode(code: LessonOutcomeCode): boolean {
  return LESSON_OUTCOME_META[code].supportsWaiver;
}

export function validateTeacherTimingMinutes(
  code: LessonOutcomeCode,
  minutes: number | undefined,
  lesson?: Pick<
    Lesson,
    "classInTeacherLateSeconds" | "classInTeacherEarlySeconds"
  >,
  limits?: { lateLimit?: number; earlyLeaveLimit?: number },
): string {
  if (minutes === undefined) return "";
  if (!Number.isInteger(minutes) || minutes < 0) {
    return "请填写非负整数分钟";
  }
  const lateLimit = limits?.lateLimit ?? 10;
  const earlyLimit = limits?.earlyLeaveLimit ?? 5;
  const lateBelowLimitBySeconds =
    lesson?.classInTeacherLateSeconds !== undefined &&
    lesson.classInTeacherLateSeconds < lateLimit * 60;
  const earlyBelowLimitBySeconds =
    lesson?.classInTeacherEarlySeconds !== undefined &&
    lesson.classInTeacherEarlySeconds < earlyLimit * 60;

  if (
    code === "completed_teacher_late" &&
    (minutes > lateLimit || (minutes >= lateLimit && !lateBelowLimitBySeconds))
  ) {
    return `老师迟到满 ${lateLimit} 分钟应归类为「课中异常 - 老师缺席」`;
  }
  if (
    code === "completed_teacher_early" &&
    (minutes > earlyLimit ||
      (minutes >= earlyLimit && !earlyBelowLimitBySeconds))
  ) {
    return `老师早退满 ${earlyLimit} 分钟应归类为「课中异常 - 老师早退」`;
  }
  if (code === "in_teacher_early" && minutes < earlyLimit) {
    return `老师早退不足 ${earlyLimit} 分钟应归类为「完课 - 老师早退」`;
  }
  return "";
}

export function validCancelCategoriesForCode(
  code: LessonOutcomeCode,
): readonly LessonCancelCategory[] {
  if (isTeacherCancelOutcomeCode(code)) return TEACHER_CANCEL_CATEGORIES;
  if (code === "pre_student_cancel_gt_3h") return STUDENT_GT_3H_CANCEL_CATEGORIES;
  if (code === "pre_student_cancel_lt_3h") return STUDENT_LT_3H_CANCEL_CATEGORIES;
  return [];
}

export function defaultCancelCategoryForCode(
  code: LessonOutcomeCode,
): LessonCancelCategory | undefined {
  if (isTeacherCancelOutcomeCode(code)) return "teacher_leave";
  if (code === "pre_student_cancel_gt_3h") return "student_leave";
  if (code === "pre_student_cancel_lt_3h") return "student_cancel";
  return undefined;
}

export function normalizeCancelCategoryForCode(
  code: LessonOutcomeCode,
  category?: LessonCancelCategory,
): LessonCancelCategory | undefined {
  const valid = validCancelCategoriesForCode(code);
  if (!valid.length) return undefined;
  if (category && valid.includes(category)) return category;
  return defaultCancelCategoryForCode(code);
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

export function mapCancelKindToCategory(
  kind?: string,
  responsibility?: string,
  leadMinutes?: number | null,
): LessonCancelCategory {
  const trimmed = (kind ?? "").trim();
  if (trimmed && isLessonCancelCategory(trimmed)) return trimmed;
  if (trimmed === "老师离职") return "teacher_offboard";
  if (trimmed === "老师课表调整" || trimmed === "课表调整") {
    return "teacher_schedule_adjust";
  }
  if (
    trimmed === "老师请假" ||
    trimmed === "老师取消" ||
    trimmed === "老师请假/取消" ||
    trimmed === "老师24小时内取消" ||
    trimmed === "老师1–5天取消" ||
    trimmed === "老师超过5天请假"
  ) {
    return "teacher_leave";
  }
  if (trimmed === "换老师") return "change_teacher";
  if (trimmed === "换时间") return "change_time";
  if (trimmed === "退费" || trimmed === "退款") return "student_refund";
  if (trimmed === "停课" || trimmed === "结课" || trimmed === "学员停课/退费") {
    return "student_stop";
  }
  if (trimmed === "学员取消" || trimmed === "学员3小时内取消") {
    return leadMinutes !== undefined && leadMinutes !== null && leadMinutes >= 180
      ? "student_leave"
      : "student_cancel";
  }
  if (trimmed === "学员请假" || trimmed === "学员提前3小时取消") {
    return leadMinutes !== undefined && leadMinutes !== null && leadMinutes < 180
      ? "student_cancel"
      : "student_leave";
  }
  if (responsibility === "老师") return "teacher_leave";
  if (
    responsibility === "平台" ||
    trimmed === "同步失败清理" ||
    trimmed === "误操作"
  ) {
    return "student_leave";
  }
  if (leadMinutes !== undefined && leadMinutes !== null && leadMinutes < 180) {
    return "student_cancel";
  }
  return "student_leave";
}

function startMsOfLesson(lesson: Pick<Lesson, "date" | "time">): number {
  return Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
}

function halfMonthAttendanceDeadline(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = day <= 15 ? 15 : new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${date.slice(0, 8)}${String(lastDay).padStart(2, "0")}`;
  return Date.parse(`${last}T00:00:00+08:00`) + (date === last ? 86_400_000 : 0);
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
 * Derive canonical LessonOutcomeCode + Level-3 category from pre-class cancellation parameters.
 */
export function deriveCancelOutcome(
  lesson: Pick<Lesson, "date" | "time">,
  params: {
    responsibility: "学员" | "老师" | "平台";
    kind?: string;
    category?: LessonCancelCategory;
    at?: string;
  },
): { code: LessonOutcomeCode; category?: LessonCancelCategory } {
  const kind = (params.kind ?? "").trim();
  if (kind === "教材错误或重复" || kind === "老师教材错误/重复") {
    return { code: "in_teacher_material" };
  }
  if (kind === "老师缺席") return { code: "in_teacher_absent" };
  if (kind === "老师学员缺席") return { code: "in_both_absent" };
  if (/老师.*网络/.test(kind)) return { code: "in_teacher_network" };
  if (/学员.*网络/.test(kind)) return { code: "completed_student_network" };
  if (kind === "已核实网络故障" || /网络/.test(kind)) {
    return {
      code:
        params.responsibility === "学员"
          ? "completed_student_network"
          : "in_teacher_network",
    };
  }

  const lead = computeLeadMinutes(lesson, params.at);
  const category =
    params.category ?? mapCancelKindToCategory(kind, params.responsibility, lead);

  if (
    TEACHER_CANCEL_CATEGORIES.includes(category) ||
    params.responsibility === "老师" ||
    [
      "老师取消",
      "老师请假",
      "老师请假/取消",
      "老师离职",
      "老师课表调整",
      "老师24小时内取消",
      "老师1–5天取消",
      "老师超过5天请假",
    ].includes(kind)
  ) {
    const teacherCategory: LessonCancelCategory = TEACHER_CANCEL_CATEGORIES.includes(
      category,
    )
      ? category
      : "teacher_leave";
    if (kind === "老师24小时内取消") {
      return { code: "pre_teacher_cancel_24h", category: teacherCategory };
    }
    if (kind === "老师1–5天取消") {
      return { code: "pre_teacher_cancel_1_5d", category: teacherCategory };
    }
    if (kind === "老师超过5天请假") {
      return { code: "pre_teacher_leave_gt_5d", category: teacherCategory };
    }
    const code =
      lead !== null
        ? deriveTeacherCancelOutcomeCode(lead)
        : teacherCategory === "teacher_offboard"
          ? "pre_teacher_leave_gt_5d"
          : "pre_teacher_cancel_24h";
    return { code, category: teacherCategory };
  }

  if (params.responsibility === "平台") {
    return {
      code: "pre_student_cancel_gt_3h",
      category: CS_BUSINESS_ADJUST_CATEGORIES.includes(category)
        ? category
        : "student_leave",
    };
  }

  if (CS_BUSINESS_ADJUST_CATEGORIES.includes(category)) {
    return { code: "pre_student_cancel_gt_3h", category };
  }

  if (kind === "学员3小时内取消" || category === "student_cancel") {
    return { code: "pre_student_cancel_lt_3h", category: "student_cancel" };
  }
  if (kind === "学员提前3小时取消") {
    return { code: "pre_student_cancel_gt_3h", category: "student_leave" };
  }
  if (lead !== null) {
    const code = deriveStudentCancelOutcomeCode(lead);
    return {
      code,
      category: code === "pre_student_cancel_lt_3h" ? "student_cancel" : "student_leave",
    };
  }
  return { code: "pre_student_cancel_gt_3h", category: "student_leave" };
}

export function deriveCancelOutcomeCode(
  lesson: Pick<Lesson, "date" | "time">,
  params: {
    responsibility: "学员" | "老师" | "平台";
    kind?: string;
    category?: LessonCancelCategory;
    at?: string;
  },
): LessonOutcomeCode {
  return deriveCancelOutcome(lesson, params).code;
}

/**
 * Map legacy conclusion/incident strings (from older commands or records) into canonical LessonOutcomeCode + optional category.
 */
export function mapLegacyConclusionToOutcome(
  conclusion: string,
  lesson?: Pick<Lesson, "date" | "time">,
  cancelledAt?: string,
  minutes?: number,
): { code: LessonOutcomeCode; category?: LessonCancelCategory } | undefined {
  const raw = conclusion.trim();
  if (!raw) return undefined;

  const normalized = normalizeLegacyOutcomeCodeAndCategory(raw);
  if (typeof normalized.code === "string" && isLessonOutcomeCode(normalized.code)) {
    return {
      code: normalized.code,
      ...(normalized.category ? { category: normalized.category } : {}),
    };
  }

  switch (raw) {
    case "正常":
    case "正常上课":
    case "已完课":
    case "完课":
      return { code: "completed" };
    case "老师迟到":
    case "课中-老师迟到":
    case "完课-老师迟到":
    case "老师迟到（1-10分钟）":
      return { code: "completed_teacher_late" };
    case "完课-老师早退":
      return { code: "completed_teacher_early" };
    case "课中-老师早退":
      return { code: "in_teacher_early" };
    case "老师早退":
    case "老师早退（1-10分钟）":
      return {
        code:
          minutes !== undefined && minutes >= 5
            ? "in_teacher_early"
            : "completed_teacher_early",
      };
    case "学员迟到":
    case "完课-学员迟到":
      return { code: "completed_student_late" };
    case "学员早退":
    case "完课-学员早退":
      return { code: "completed_student_early" };
    case "老师缺席":
    case "课中-老师缺席":
    case "老师缺席（10分钟以上）":
      return { code: "in_teacher_absent" };
    case "老师学员缺席":
    case "课中-老师学员缺席":
    case "师生缺席":
      return { code: "in_both_absent" };
    case "老师网络故障":
    case "老师网络设备问题":
    case "课中-老师网络设备问题":
      return { code: "in_teacher_network" };
    case "教材错误或重复":
    case "老师教材错误":
    case "老师教材错误/重复":
    case "课中-老师教材错误":
      return { code: "in_teacher_material" };
    case "学员缺席":
    case "课中-学员缺席":
    case "学员缺席（10分钟以上）":
      return { code: "in_student_absent" };
    case "学员网络故障":
    case "学员网络设备问题":
    case "学员设备网络问题":
    case "课中-学员设备网络问题":
    case "完课-学员设备网络问题":
      return { code: "completed_student_network" };
    case "操作失误-学员已通知":
    case "课后-操作失误-学员已通知":
    case "CS操作失误-学员已通知":
    case "课后-CS操作失误-学员已通知":
      return { code: "post_error_student_notified" };
    case "操作失误-老师已通知":
    case "课后-操作失误-老师已通知":
    case "CS操作失误-老师已通知":
    case "课后-CS操作失误-老师已通知":
      return { code: "post_error_teacher_notified" };
    case "换老师":
    case "课前-换老师":
    case "课前-学员3h前取消-换老师":
      return { code: "pre_student_cancel_gt_3h", category: "change_teacher" };
    case "换时间":
    case "课前-换时间":
    case "课前-学员3h前取消-换时间":
      return { code: "pre_student_cancel_gt_3h", category: "change_time" };
    case "停课":
    case "结课":
    case "学员停课/退费":
    case "课前-学员停课/退费":
    case "课前-学员3h前取消-停课":
      return { code: "pre_student_cancel_gt_3h", category: "student_stop" };
    case "退费":
    case "课前-学员3h前取消-退费":
      return { code: "pre_student_cancel_gt_3h", category: "student_refund" };
    case "老师离职":
    case "课前-老师离职": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      return {
        code:
          lead !== null
            ? deriveTeacherCancelOutcomeCode(lead)
            : "pre_teacher_leave_gt_5d",
        category: "teacher_offboard",
      };
    }
    case "老师课表调整":
    case "课前-老师课表调整": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      return {
        code:
          lead !== null
            ? deriveTeacherCancelOutcomeCode(lead)
            : "pre_teacher_cancel_24h",
        category: "teacher_schedule_adjust",
      };
    }
    case "误操作":
    case "其他":
    case "其他异常":
    case "平台取消":
    case "课前-平台取消":
      return { code: "pre_student_cancel_gt_3h", category: "student_leave" };
    case "老师取消24h内":
    case "老师24小时内取消":
    case "课前-老师取消24h内":
      return { code: "pre_teacher_cancel_24h", category: "teacher_leave" };
    case "老师取消1-5天":
    case "老师1–5天取消":
    case "课前-老师取消1-5天":
      return { code: "pre_teacher_cancel_1_5d", category: "teacher_leave" };
    case "老师请假>5天":
    case "老师超过5天请假":
    case "课前-老师请假>5天":
      return { code: "pre_teacher_leave_gt_5d", category: "teacher_leave" };
    case "学员3h前取消":
    case "学员提前3小时取消":
    case "课前-学员3h前取消":
    case "课前-学员3h前取消-请假":
      return { code: "pre_student_cancel_gt_3h", category: "student_leave" };
    case "学员3h内取消":
    case "学员3小时内取消":
    case "课前-学员3h内取消":
      return { code: "pre_student_cancel_lt_3h", category: "student_cancel" };
    case "老师取消":
    case "老师请假":
    case "老师请假/取消": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      return {
        code:
          lead !== null
            ? deriveTeacherCancelOutcomeCode(lead)
            : "pre_teacher_cancel_24h",
        category: "teacher_leave",
      };
    }
    case "学员取消":
    case "学员请假": {
      const lead = lesson ? computeLeadMinutes(lesson, cancelledAt) : null;
      const code =
        lead !== null
          ? deriveStudentCancelOutcomeCode(lead)
          : "pre_student_cancel_gt_3h";
      return {
        code,
        category:
          code === "pre_student_cancel_lt_3h" ? "student_cancel" : "student_leave",
      };
    }
    default:
      if (/老师.*网络/.test(raw)) return { code: "in_teacher_network" };
      if (/学员.*网络/.test(raw)) return { code: "completed_student_network" };
      if (/教材/.test(raw)) return { code: "in_teacher_material" };
      if (/老师学员缺席|师生缺席/.test(raw)) return { code: "in_both_absent" };
      if (/老师缺席/.test(raw)) return { code: "in_teacher_absent" };
      if (/学员缺席/.test(raw)) return { code: "in_student_absent" };
      if (/老师迟到/.test(raw)) return { code: "completed_teacher_late" };
      if (/老师早退/.test(raw)) {
        return {
          code:
            minutes !== undefined && minutes >= 5
              ? "in_teacher_early"
              : "completed_teacher_early",
        };
      }
      if (/学员迟到/.test(raw)) return { code: "completed_student_late" };
      if (/学员早退/.test(raw)) return { code: "completed_student_early" };
      return undefined;
  }
}

export function mapLegacyConclusionToOutcomeCode(
  conclusion: string,
  lesson?: Pick<Lesson, "date" | "time">,
  cancelledAt?: string,
  minutes?: number,
): LessonOutcomeCode | undefined {
  return mapLegacyConclusionToOutcome(conclusion, lesson, cancelledAt, minutes)
    ?.code;
}

/**
 * Derive the canonical attendance outcome code from ClassIn / lesson attendance tags & seconds.
 * Priority:
 *  1. Both absent -> in_both_absent
 *  2. Teacher absent (lateSec >= 600 or 缺席 tag) -> in_teacher_absent
 *  3. Student absent (lateSec >= 600 or 缺席 tag) -> in_student_absent
 *  4. Teacher severe early leave (earlySec >= 300 or minutes >= 5) -> in_teacher_early
 *  5. Teacher late (5s < lateSec < 600s, priority > teacher mild early leave) -> completed_teacher_late
 *  6. Teacher mild early leave (5s < earlySec < 300s) -> completed_teacher_early
 *  7. Student late -> completed_student_late
 *  8. Student early leave -> completed_student_early
 *  9. Otherwise -> completed
 */
export function deriveAttendanceOutcomeCode(
  lesson: Pick<
    Lesson,
    | "status"
    | "attendance"
    | "teacherAttendance"
    | "studentAttendance"
    | "classInTeacherLateSeconds"
    | "classInTeacherEarlySeconds"
    | "classInTeacherLateMinutes"
    | "classInTeacherEarlyMinutes"
    | "classInTeacherExceptionMinutes"
  >,
  lateLimitMinutes = 10,
  earlyLeaveLimitMinutes = 5,
): LessonOutcomeCode {
  const teacherTags = lesson.teacherAttendance ?? [];
  const studentTags = lesson.studentAttendance ?? [];

  const teacherLateSec = lesson.classInTeacherLateSeconds;
  const teacherEarlySec = lesson.classInTeacherEarlySeconds;

  const teacherAbsent =
    teacherTags.includes("缺席") ||
    lesson.attendance === "老师缺席" ||
    (teacherLateSec !== undefined && teacherLateSec >= lateLimitMinutes * 60);

  const studentAbsent =
    studentTags.includes("缺席") ||
    lesson.attendance === "学员缺席" ||
    (lesson.status === "缺席" && !teacherAbsent);

  if (teacherAbsent && studentAbsent) return "in_both_absent";
  if (teacherAbsent) return "in_teacher_absent";
  if (studentAbsent) return "in_student_absent";

  const teacherHasLate =
    teacherTags.includes("迟到") ||
    lesson.attendance === "老师迟到" ||
    (teacherLateSec !== undefined && teacherLateSec > 5) ||
    (lesson.classInTeacherLateMinutes !== undefined &&
      lesson.classInTeacherLateMinutes > 0);

  const teacherHasEarly =
    teacherTags.includes("早退") ||
    lesson.attendance === "老师早退" ||
    (teacherEarlySec !== undefined && teacherEarlySec > 5) ||
    (lesson.classInTeacherEarlyMinutes !== undefined &&
      lesson.classInTeacherEarlyMinutes > 0);

  const severeEarlyLeave =
    teacherHasEarly &&
    ((teacherEarlySec !== undefined &&
      teacherEarlySec >= earlyLeaveLimitMinutes * 60) ||
      (teacherEarlySec === undefined &&
        (lesson.classInTeacherEarlyMinutes ??
          lesson.classInTeacherExceptionMinutes ??
          0) >= earlyLeaveLimitMinutes));

  if (severeEarlyLeave) return "in_teacher_early";
  // 迟到判定 > 轻微早退：同时迟到与轻微早退时，只按迟到计
  if (teacherHasLate) return "completed_teacher_late";
  if (teacherHasEarly) return "completed_teacher_early";

  if (studentTags.includes("迟到") || lesson.attendance === "学员迟到") {
    return "completed_student_late";
  }
  if (studentTags.includes("早退") || lesson.attendance === "学员早退") {
    return "completed_student_early";
  }
  return "completed";
}

function hasPendingExternalCancelTask(
  lesson: Pick<Lesson, "id" | "status" | "cancellation" | "outcome" | "note">,
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[],
): boolean {
  if (
    lesson.status !== "已取消" ||
    Boolean(lesson.cancellation) ||
    Boolean(lesson.outcome)
  ) {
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
  /** Level 1: 一级状态 */
  primary: LessonPrimaryStatus;
  /** Canonical Level-2 outcome code */
  code?: LessonOutcomeCode;
  /** Level 2: 二级状态文案（独立字段，不含一级前缀与三级分类） */
  subLabel?: string;
  /** Level 3: 业务分类编码（仅课前取消有值） */
  category?: LessonCancelCategory;
  /** Level 3: 业务分类文案（独立字段，仅课前取消有值） */
  categoryLabel?: string;
  /** Compact display label for narrow views (e.g. calendar / H5 cards) */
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
 * Single source of truth for resolving a lesson's 3-level status
 * (Level 1 primary + Level 2 subLabel + Level 3 categoryLabel)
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
        subLabel: "外部取消待核",
        uiLabel: "待确认",
        pendingSubLabel: "外部取消待核",
        tone: "warning",
        isPending: true,
        isUpcoming: false,
        isFinalized: false,
        isCancelled: true,
      };
    }

    let code: LessonOutcomeCode | undefined;
    let category: LessonCancelCategory | undefined;

    if (lesson.outcome) {
      const normalized = normalizeLegacyOutcomeCodeAndCategory(
        lesson.outcome.code,
        lesson.outcome.category,
        lesson.outcome.note ?? lesson.note,
      );
      if (
        typeof normalized.code === "string" &&
        isLessonOutcomeCode(normalized.code)
      ) {
        code = normalized.code;
        category = normalized.category;
      }
    }
    if (!code && lesson.cancellation) {
      const derived = deriveCancelOutcome(lesson, {
        responsibility:
          lesson.cancellation.responsibility === "老师" ||
          lesson.cancellation.responsibility === "学员"
            ? lesson.cancellation.responsibility
            : "平台",
        kind: lesson.cancellation.kind,
        at: lesson.cancellation.at,
      });
      code = derived.code;
      category = category ?? derived.category;
    }
    if (!code && lesson.incident?.reason) {
      const mapped = mapLegacyConclusionToOutcome(
        lesson.incident.reason,
        lesson,
        lesson.outcome?.cancelledAt,
      );
      if (mapped) {
        code = mapped.code;
        category = category ?? mapped.category;
      }
    }
    if (!code) {
      const note = lesson.note || "";
      if (note.includes("老师离职")) {
        code = "pre_teacher_leave_gt_5d";
        category = "teacher_offboard";
      } else if (note.includes("老师课表调整") || note.includes("课表调整")) {
        code = "pre_teacher_cancel_24h";
        category = "teacher_schedule_adjust";
      } else if (note.includes("换老师")) {
        code = "pre_student_cancel_gt_3h";
        category = "change_teacher";
      } else if (note.includes("换时间")) {
        code = "pre_student_cancel_gt_3h";
        category = "change_time";
      } else if (note.includes("退费")) {
        code = "pre_student_cancel_gt_3h";
        category = "student_refund";
      } else if (/停课|结课/.test(note)) {
        code = "pre_student_cancel_gt_3h";
        category = "student_stop";
      } else if (/^老师(?:请假|取消|原因)/.test(note)) {
        code = "pre_teacher_cancel_24h";
        category = "teacher_leave";
      } else {
        code = "pre_student_cancel_gt_3h";
        category = "student_leave";
      }
    }

    if (!category && lesson.cancellation) {
      category = mapCancelKindToCategory(
        lesson.cancellation.kind,
        lesson.cancellation.responsibility,
        computeLeadMinutes(lesson, lesson.cancellation.at),
      );
    }
    const finalCategory = normalizeCancelCategoryForCode(code, category);
    const meta = LESSON_OUTCOME_META[code];
    const waived = Boolean(lesson.outcome?.waived ?? lesson.cancellation?.waived);
    const waiverType =
      lesson.outcome?.waiverType ?? lesson.cancellation?.waiverType;
    return {
      primary: meta.primary,
      code,
      subLabel: meta.subLabel,
      category: finalCategory,
      categoryLabel: finalCategory
        ? LESSON_CANCEL_CATEGORY_META[finalCategory].label
        : undefined,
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
      let pendingSubLabel = "待核实";
      if (lesson.attendance === "账号待关联") {
        pendingSubLabel = "账号待关联";
      } else if (lesson.classInAttendanceIssue) {
        pendingSubLabel = /缺少|数据缺失/.test(lesson.classInAttendanceIssue)
          ? "数据缺失"
          : "数据异常";
      } else if (lesson.attendance === "无数据") {
        pendingSubLabel = "数据缺失";
      } else if (isClassInCreateFailed(lesson)) {
        pendingSubLabel = "未建课堂";
      } else if (!lesson.classInAttendanceReceived && !lesson.incident) {
        const deadline = halfMonthAttendanceDeadline(lesson.date);
        pendingSubLabel = now < deadline ? "等待回传" : "数据缺失";
      }
      return {
        primary: "待确认",
        subLabel: pendingSubLabel,
        uiLabel: "待确认",
        pendingSubLabel,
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
      pendingSubLabel = /缺少|数据缺失/.test(lesson.classInAttendanceIssue)
        ? "数据缺失"
        : "数据异常";
    } else if (lesson.attendance === "无数据") {
      pendingSubLabel = "数据缺失";
    } else if (isClassInCreateFailed(lesson)) {
      pendingSubLabel = "未建课堂";
    } else if (
      !lesson.classInAttendanceReceived &&
      !lesson.incident &&
      !lesson.teacherAttendance?.length &&
      !lesson.studentAttendance?.length
    ) {
      const deadline = halfMonthAttendanceDeadline(lesson.date);
      pendingSubLabel = now < deadline ? "等待回传" : "数据缺失";
    } else if (lesson.incident?.reason) {
      suggestedCode = mapLegacyConclusionToOutcomeCode(
        lesson.incident.reason,
        lesson,
        undefined,
        lesson.incident.minutes,
      );
      pendingSubLabel = suggestedCode
        ? `${LESSON_OUTCOME_META[suggestedCode].subLabel}待核`
        : "待核实";
    } else {
      const derived = deriveAttendanceOutcomeCode(lesson);
      if (derived !== "completed") {
        suggestedCode = derived;
        pendingSubLabel = `${LESSON_OUTCOME_META[derived].subLabel}待核`;
      } else {
        suggestedCode = "completed";
      }
    }

    return {
      primary: "待确认",
      subLabel: pendingSubLabel,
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
  let code: LessonOutcomeCode | undefined;
  let category: LessonCancelCategory | undefined;
  if (lesson.outcome) {
    const normalized = normalizeLegacyOutcomeCodeAndCategory(
      lesson.outcome.code,
      lesson.outcome.category,
      lesson.outcome.note ?? lesson.note,
    );
    if (
      typeof normalized.code === "string" &&
      isLessonOutcomeCode(normalized.code)
    ) {
      code = normalized.code;
      category = normalized.category;
    }
  }
  if (!code && lesson.incident?.reason) {
    const mapped = mapLegacyConclusionToOutcome(
      lesson.incident.reason,
      lesson,
      undefined,
      lesson.incident.minutes,
    );
    if (mapped) {
      code = mapped.code;
      category = mapped.category;
    }
  }
  if (!code) {
    code = deriveAttendanceOutcomeCode(lesson);
  }

  const finalCategory = normalizeCancelCategoryForCode(code, category);
  const meta = LESSON_OUTCOME_META[code];
  const waived = Boolean(lesson.outcome?.waived);
  const waiverType = lesson.outcome?.waiverType;
  return {
    primary: meta.primary,
    code,
    subLabel: meta.subLabel,
    category: finalCategory,
    categoryLabel: finalCategory
      ? LESSON_CANCEL_CATEGORY_META[finalCategory].label
      : undefined,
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
