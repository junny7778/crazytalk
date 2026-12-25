import { z } from "zod";

export const payPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-[12]$/);
export const payRuleValues = z.object({
  attendanceUnits: z.number().positive(),
  attendanceAward: z.number().nonnegative(),
  praise: z.number().nonnegative(),
  renewal: z.number().nonnegative(),
  studentAbsentNpPay: z.number().nonnegative().default(50),
  teacherAbsentFine: z.number().nonnegative().default(200),
  teacherCancel24hFine: z.number().nonnegative().default(100),
  teacherCancel1To5dFine: z.number().nonnegative().default(50),
  teacherNetworkFine: z.number().nonnegative().default(100),
  latePerMinute: z.number().nonnegative().default(2),
  lateCap: z.number().nonnegative().default(18),
  lateLimit: z.number().nonnegative().default(10),
  earlyLeavePerMinute: z.number().nonnegative().default(2),
  earlyLeaveCap: z.number().nonnegative().default(10),
  earlyLeaveLimit: z.number().nonnegative().default(5),
  complaintRatio: z.number().min(0).max(1),
  // Legacy optional fields kept for backward compatibility with older snapshots/changes
  absentRatio: z.number().min(0).max(1).optional(),
  studentCancelMinutes: z.number().nonnegative().optional(),
  absenceMultiple: z.number().nonnegative().optional(),
  shortCancelMultiple: z.number().nonnegative().optional(),
  earlyCancelMultiple: z.number().nonnegative().optional(),
  teacherNetworkMultiple: z.number().nonnegative().optional(),
});
export const defaultPayRules: z.infer<typeof payRuleValues> = {
  attendanceUnits: 70,
  attendanceAward: 500,
  praise: 50,
  renewal: 1000,
  studentAbsentNpPay: 50,
  teacherAbsentFine: 200,
  teacherCancel24hFine: 100,
  teacherCancel1To5dFine: 50,
  teacherNetworkFine: 100,
  latePerMinute: 2,
  lateCap: 18,
  lateLimit: 10,
  earlyLeavePerMinute: 2,
  earlyLeaveCap: 10,
  earlyLeaveLimit: 5,
  complaintRatio: 1,
};
const payEntry = z.object({
  key: z.string(),
  date: z.string(),
  category: z.enum(["底薪", "奖金", "扣款", "人工调整", "等待", "待核"]),
  title: z.string(),
  detail: z.string(),
  source: z.string(),
  studentId: z.string().optional(),
  lessonId: z.string().optional(),
  dependsOn: z.array(z.string()).optional(),
  nextChangeAt: z.number().optional(),
  teacher: z.number(),
  office: z.number(),
  quantity: z.number().optional(),
  quantityUnit: z.enum(["课时", "分钟", "次"]).optional(),
  teacherUnitPrice: z.number().optional(),
  officeUnitPrice: z.number().optional(),
  payRatio: z.number().optional(),
  pendingRates: z.array(z.enum(["teacher", "office"])).optional(),
});
const adjustment = z.object({
  key: z.string(),
  side: z.enum(["teacher", "office"]),
  amount: z.number().finite(),
  note: z.string().trim().min(1),
  at: z.string(),
  operator: z.string(),
});
const networkAmounts = z.object({
  teacher: z.number().finite().nonnegative(),
  office: z.number().finite().nonnegative(),
});
export const halfMonthRecord = z.object({
  teacherId: z.string(),
  period: payPeriod,
  adjustments: z.array(adjustment),
  verifiedRates: z.record(z.string(), z.number().positive()).optional(),
  networkPay: z.record(z.string(), networkAmounts).optional(),
  decisions: z.record(z.string(), z.string()).optional(),
  seriousComplaints: z.array(z.string()).optional(),
  status: z.enum(["待确认", "已确认", "已发放"]),
  snapshot: z
    .object({
      rows: z.array(payEntry),
      name: z.string(),
      so: z.string(),
      mode: z.enum(["OP", "NP"]).optional(),
      teacherRate: z.number(),
      officeRate: z.number().optional(),
      rules: payRuleValues,
    })
    .optional(),
});
export type HalfMonthRecord = z.infer<typeof halfMonthRecord>;
export type PayEntry = z.infer<typeof payEntry>;
export const halfMonthCommand = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("halfPay.rules"),
    period: payPeriod.optional(),
    values: payRuleValues.partial(),
  }),
  z.object({
    type: z.literal("halfPay.teacherRate"),
    teacherId: z.string(),
    rate: z.number().positive().optional(),
    officeRate: z.number().nonnegative().optional(),
  }),
  z.object({
    type: z.literal("halfPay.officeRate"),
    so: z.string().trim().min(1),
    rate: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("halfPay.adjust"),
    teacherId: z.string(),
    period: payPeriod,
    side: adjustment.shape.side,
    amount: adjustment.shape.amount.refine((n) => n !== 0),
    note: adjustment.shape.note,
  }),
  z.object({
    type: z.literal("halfPay.serious"),
    teacherId: z.string(),
    period: payPeriod,
    feedbackId: z.string(),
  }),
  z.object({
    type: z.literal("halfPay.review"),
    teacherId: z.string(),
    period: payPeriod,
    key: z.string().min(1),
    networkPay: networkAmounts.optional(),
    historicalRate: z.number().positive().finite().optional(),
    note: adjustment.shape.note,
  }),
  z.object({
    type: z.literal("halfPay.status"),
    teacherId: z.string(),
    period: payPeriod,
    status: z.enum(["已确认", "已发放"]),
  }),
]);
export type HalfMonthCommand = z.infer<typeof halfMonthCommand>;
