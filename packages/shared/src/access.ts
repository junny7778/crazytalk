import {
  type Command,
  type DemoState,
  type Student,
  isChannelScope,
  isClassInCreateFailed,
  isExternalScope,
  isOpsRole,
  isSoaScope,
  permissionGroups,
  schedulingNow,
  superAdminRole,
} from "./model";
import { operationsNow } from "./clock";
import { beijingDateString } from "./checkIn";
import { defaultPayRules, type HalfMonthRecord, type PayEntry } from "./halfMonthPayrollSchema";
import { studentImportMatches } from "./domain";
import { resolveAccountVisibility, studentInScope } from "./organization";
import { getStudentCancelEntitlement, sharedBalanceGroup } from "./packageBalances";
import {
  mapCancelKindToCategory,
  mapLegacyConclusionToOutcomeCode,
  supportsStudentWaiverCode,
} from "./lessonOutcome";
import { withScopedReservations } from "./scheduleCredits";
import { canNotifyOffboardStudent } from "./teacherOffboard";
import { buildAdminTodos } from "./adminWork";
import {
  BOOKING_OVERRIDE_PERMISSION,
  evaluateBookingTimeRulesForSlots,
} from "./bookingRules";
import {
  TEACHER_SLOT_LOCK_PERMISSION,
  evaluateTeacherSlotLocksForSlots,
} from "./teacherSlotLocks";

const SLOT_LOCK_EVENT_TYPES = new Set([
  "锁课",
  "解锁分配",
  "改派锁课",
  "收回锁课",
  "释放锁课",
]);

export type BusinessIdentity = {
  accountId: string;
  roleId: string;
  teacherId?: string;
  name: string;
};

export class CommandAccessError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = "CommandAccessError";
  }
}

export function canBusiness(
  state: DemoState,
  identity: BusinessIdentity,
  permission: string,
) {
  return (
    identity.roleId === "admin" ||
    !!state.roles
      .find((role) => role.id === identity.roleId)
      ?.permissions.includes(permission)
  );
}

const commandPermissions: Partial<Record<Command["type"], string>> = {
  "report.correct": "lesson.correct",
  "student.create": "student.create",
  "student.edit": "student.edit",
  "student.bindClassIn": "classin_account.link",
  "student.profile": "student.edit",
  "student.details.update": "student.edit",
  "student.history.update": "student.edit",
  "student.import": "student.import",
  "lesson.attendance": "classin.manage",
  "lesson.incident": "lesson.correct",
  "lesson.notice": "lesson.confirm",
  "slot.lock": "schedule.create",
  "slot.release": "schedule.create",
  "teacherSlotLock.lock": TEACHER_SLOT_LOCK_PERMISSION,
  "teacherSlotLock.unlockAssign": TEACHER_SLOT_LOCK_PERMISSION,
  "teacherSlotLock.relock": TEACHER_SLOT_LOCK_PERMISSION,
  "teacherSlotLock.release": TEACHER_SLOT_LOCK_PERMISSION,
  "halfPay.rules": "pay_rate.edit",
  "halfPay.officeRate": "pay_rate.edit",
  "halfPay.teacherRate": "pay_rate.edit",
  "halfPay.adjust": "payroll.adjust",
  "halfPay.review": "payroll.adjust",
  "halfPay.serious": "payroll.adjust",
  "halfPay.status": "payroll.confirm",
  "survey.issue": "student.edit",
  "order.join": "credit.add",
  "order.buy": "credit.add",
  "credit.add": "credit.add",
  "credit.deduct": "credit.add",
  "student.lifecycle": "student.lifecycle",
  "service.add": "student.edit",
  "renewal.markNotRenewing": "student.edit",
  "renewal.restorePending": "student.edit",
  "referral.add": "student.edit",
  "task.add": "student.edit",
  "task.complete": "student.edit",
  "student.reminder.preview": "student.edit",
  "student.courseReminder.preview": "student.edit",
  "lesson.schedule": "schedule.create",
  "lesson.plannedUnits.update": "schedule.create",
  "student.scheduleIntent.update": "schedule.create",
  "lesson.reschedule": "student.reschedule",
  "lesson.cancel": "student.reschedule",
  "lesson.cancelBatch": "student.reschedule",
  "lesson.verifyCancel": "student.edit",
  "lesson.changeTeacher": "student.reschedule",
  "lesson.resolve": "lesson.confirm",
  "lesson.correct": "lesson.correct",
  "lesson.link": "classin_account.link",
  "lesson.retry": "sync.retry",
  "feedback.create": "feedback.create",
  "feedback.edit": "feedback.create",
  "feedback.customer": "feedback.process",
  "feedback.tm": "feedback.verdict",
  "feedback.measures": "feedback.verdict",
  "feedback.offset": "feedback.verdict",
  "feedback.process": "feedback.process",
  "feedback.verdict": "feedback.verdict",
  "action.confirm": "teacher_action.confirm",
  "teacher.save": "teacher.edit",
  "teacher.leave": "teacher.leave",
  "teacher.offboard": "teacher.offboard",
  "teacher.offboard.update": "teacher.offboard",
  "teacher.offboard.cancel": "teacher.offboard",
  "teacher.account.create": "teacher.account",
  "teacher.account.status": "teacher.account",
  "role.save": "role.manage",
  "role.delete": "role.manage",
  "account.save": "account.manage",
  "catalog.save": "basics.manage",
  "feedback-category.delete": "basics.manage",
  "rules.save": "rule.manage",
  "announcement.save": "teacher.edit",
  "announcement.delete": "teacher.edit",
  "teacherMessage.send": "teacher.edit",
  "trainingCourse.save": "training.edit",
  "studentFeedback.save": "student.edit",
};
export function assertCommandAccess(
  state: DemoState,
  identity: BusinessIdentity,
  command: Command,
  options?: { skipBookingTimeRules?: boolean; isSyncRetry?: boolean },
) {
  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId)
    throw new CommandAccessError("账号已停用或权限已变化");
  if (
    identity.roleId === "teacher" &&
    (!identity.teacherId ||
      !state.teachers.some((item) => item.id === identity.teacherId))
  )
    throw new CommandAccessError("老师登录账号尚未关联档案");
  const can = (permission: string) => canBusiness(state, identity, permission);
  if (command.type === "role.save") {
    const known = new Set(permissionGroups.flatMap((group) => group.keys));
    if (command.role.permissions.some((permission) => !known.has(permission)))
      throw new Error("角色包含无效权限");
  }
  if (identity.teacherId) {
    switch (command.type) {
      case "report.save": {
        const lesson = state.lessons.find(
          (item) => item.id === command.report.lessonId,
        );
        if (
          lesson?.teacherId !== identity.teacherId ||
          command.report.teacherId !== identity.teacherId ||
          command.report.studentId !== lesson.studentId
        )
          throw new CommandAccessError("只能为本人课程提交报告");
        return;
      }
      case "checkin.submit":
        if (command.teacherId !== identity.teacherId)
          throw new CommandAccessError("只能提交本人上班打卡");
        return;
      case "teacherMessage.read": {
        const msg = state.teacherMessages?.find((item) => item.id === command.id);
        if (!msg || msg.teacherId !== identity.teacherId)
          throw new CommandAccessError("只能标记本人消息为已读");
        return;
      }
      case "teacherMessage.readAll":
        if (command.teacherId !== identity.teacherId)
          throw new CommandAccessError("只能操作本人收件箱");
        return;
      case "training.attempt.submit":
        if (command.teacherId !== identity.teacherId)
          throw new CommandAccessError("只能提交本人培训测验");
        return;
      case "studentFeedback.save": {
        if (command.feedback.teacherId !== identity.teacherId)
          throw new CommandAccessError("只能以本人身份提交学员反馈");
        const s = state.students.find((item) => item.id === command.feedback.studentId);
        const teachesStudent =
          s?.teacherId === identity.teacherId ||
          state.lessons.some(
            (l) =>
              l.teacherId === identity.teacherId &&
              l.studentId === command.feedback.studentId,
          );
        if (!s || !teachesStudent)
          throw new CommandAccessError("只能为本人名下或授课学员提交反馈");
        return;
      }
      case "leave.request": {
        if (command.leave.teacherId !== identity.teacherId) {
          throw new CommandAccessError("只能为本人提交请假或取消课申请");
        }
        const selfTeacher = state.teachers.find(
          (item) => item.id === identity.teacherId,
        );
        if (!selfTeacher || selfTeacher.status === "已离职") {
          throw new CommandAccessError("当前老师账号不可提交请假申请");
        }
        if ((command.leave.mode ?? "time_range") === "lessons") {
          const ids = command.leave.lessonIds ?? [];
          if (!ids.length) {
            throw new Error("请至少选择一节需要取消的课程");
          }
          const invalidLesson = ids.some((lid) => {
            const target = state.lessons.find((item) => item.id === lid);
            return !target || target.teacherId !== identity.teacherId;
          });
          if (invalidLesson) {
            throw new CommandAccessError("只能选择本人名下的课程");
          }
        }
        return;
      }
      case "leave.withdraw": {
        const targetLeave = state.leaves.find((item) => item.id === command.id);
        if (!targetLeave || targetLeave.teacherId !== identity.teacherId) {
          throw new CommandAccessError("只能撤回本人的请假申请");
        }
        return;
      }
      case "teacher.save":
        throw new CommandAccessError("可上课时间由教务维护，如需修改请联系 TM");
      case "language.set":
        return;
      default:
        throw new CommandAccessError("老师账号没有执行此操作的权限");
    }
  }
  if (command.type.startsWith("halfPay.") && (!can("payroll.view") || !can("field.pay_amount")))
    throw new CommandAccessError("没有操作薪资金额的权限");
  if (command.type === "survey.submit")
    throw new Error("请通过专属问卷链接提交");
  if (
    command.type === "notification.ack" ||
    command.type === "notification.ackAll" ||
    command.type === "account.avatar.update"
  ) {
    return;
  }
  if (command.type === "checkin.resolve") {
    const record = state.teacherCheckIns?.find((item) => item.id === command.id);
    if (!record) throw new Error("找不到这条打卡提醒");
    const allowed =
      identity.roleId === "admin" ||
      identity.roleId === "tm" ||
      isOpsRole(identity.roleId) ||
      record.alertRecipientIds.includes(account.id);
    if (!allowed) throw new CommandAccessError("你没有处理这条未打卡提醒的权限");
    return;
  }
  if (command.type === "lesson.attendanceFollowUp.resolve") {
    const lesson = state.lessons.find((item) => item.id === command.lessonId);
    if (!lesson) throw new Error("找不到这节课程");
    if (command.person === "老师") {
      const student = state.students.find((item) => item.id === lesson.studentId);
      const allowed =
        identity.roleId === "admin" ||
        identity.roleId === "tm" ||
        (Boolean(student) && isOpsRole(identity.roleId));
      if (!allowed) throw new CommandAccessError("仅 TM、CS 或管理员可处理老师未到堂提醒");
    } else {
      const student = state.students.find((item) => item.id === lesson.studentId);
      const allowed =
        identity.roleId === "admin" ||
        (Boolean(student) && isOpsRole(identity.roleId));
      if (!allowed) throw new CommandAccessError("你没有处理该学员未到堂提醒的权限");
    }
    return;
  }
  if (command.type === "lesson.networkAlert.resolve") {
    const lesson = state.lessons.find((item) => item.id === command.lessonId);
    if (!lesson) throw new Error("找不到这节课程");
    const student = state.students.find((item) => item.id === lesson.studentId);
    const includesTeacher = lesson.networkAlertSides?.includes("老师") ?? false;
    const allowed =
      identity.roleId === "admin" ||
      (Boolean(student) && isOpsRole(identity.roleId)) ||
      (includesTeacher && identity.roleId === "tm");
    if (!allowed) throw new CommandAccessError("你没有处理这条课中网络异常提醒的权限");
    return;
  }
  let permission = commandPermissions[command.type];
  if (command.type === "student.lifecycle" && command.status === "退费")
    permission = "student.refund";
  if (command.type === "feedback.followUp")
    permission =
      command.section === "TM跟进" ? "feedback.verdict" : "feedback.process";
  if (
    command.type === "catalog.save" &&
    ["项目", "渠道"].includes(command.entry.type)
  )
    permission = "org.manage";
  if (command.type === "report.save") permission = "lesson.confirm";
  if (command.type === "halfPay.status" && command.status === "已发放")
    permission = "payroll.mark_paid";
  if (
    command.type === "teacher.save" &&
    !state.teachers.some((item) => item.id === command.teacher.id)
  )
    permission = "teacher.create";
  if (
    command.type === "leave.request" ||
    command.type === "leave.review" ||
    command.type === "leave.withdraw" ||
    command.type === "leave.cancel"
  )
    permission = "teacher.leave";
  if (command.type === "teacher.offboard.notifyStudent") {
    const targetStudent = state.students.find((item) => item.id === command.studentId);
    if (!targetStudent) throw new Error("找不到这位学员");
    if (!canNotifyOffboardStudent(state, account, targetStudent)) {
      throw new CommandAccessError("只有负责教务、教务组长或管理员可勾选老师离职通知");
    }
    return;
  }
  if (
    command.type !== "language.set" &&
    (!permission || !can(permission))
  )
    throw new CommandAccessError("你没有执行这个操作的权限");
  if (
    (command.type === "feedback.measures" ||
      command.type === "feedback.verdict") &&
    command.measures.includes("扣款")
  ) {
    if (
      command.deductionConfirmed
        ? !can("teacher_action.deduct")
        : !can("teacher_action.create") && !can("teacher_action.deduct")
    )
      throw new CommandAccessError("你没有执行此扣款操作的权限");
  }
  if (
    command.type === "credit.add" &&
    ["补偿", "赠送"].includes(command.kind) &&
    !can("credit.compensate")
  )
    throw new CommandAccessError("你没有补偿或赠送课时的权限");
  if (
    command.type === "order.join" &&
    command.bindAccountId &&
    !can("classin_account.link")
  )
    throw new CommandAccessError("你没有关联 ClassIn 账号的权限");
  const inScope = (student: Student) =>
    studentInScope(state, student, account.scope, account);
  const checkStudent = (studentId: string | undefined) => {
    const student = state.students.find((item) => item.id === studentId);
    if (!student || !inScope(student))
      throw new CommandAccessError("学员不在当前数据范围内");
  };
  if ("studentId" in command) checkStudent(command.studentId);
  if ("id" in command && command.type.startsWith("student."))
    checkStudent(command.id);
  if (command.type === "survey.issue") checkStudent(command.id);
  if (
    "id" in command &&
    command.type.startsWith("lesson.") &&
    !(
      command.type === "lesson.verifyCancel" &&
      (identity.roleId === "admin" || isOpsRole(identity.roleId))
    )
  )
    checkStudent(
      state.lessons.find((item) => item.id === command.id)?.studentId,
    );
  const enforceStudentWaiverAccess = (
    targetLesson: DemoState["lessons"][number] | undefined,
    params: {
      waived?: boolean;
      waiverMode?: "none" | "entitlement" | "leader_override";
      decision?: string;
      deduct?: boolean;
      requiresWaiverIfNoDeduct?: boolean;
      preserveExistingWaiver?: boolean;
    },
    batchUsage?: Map<string, number>,
  ) => {
    if (!targetLesson) return;
    const requestsNoDeduct =
      Boolean(params.requiresWaiverIfNoDeduct) &&
      (params.decision === "不扣" || params.deduct === false) &&
      !params.preserveExistingWaiver;
    if (requestsNoDeduct && params.waiverMode === "none") {
      throw new CommandAccessError(
        "该课程结果默认扣课，不扣课必须使用新购免扣权益或教务组长特批",
      );
    }
    const wantsWaiver =
      params.waiverMode === "entitlement" ||
      params.waiverMode === "leader_override" ||
      (params.waiverMode === undefined && Boolean(params.waived)) ||
      requestsNoDeduct;
    if (!wantsWaiver) return;
    const entitlement = getStudentCancelEntitlement(
      state,
      targetLesson.studentId,
      targetLesson.id,
    );
    const groupKey = [...sharedBalanceGroup(state, targetLesson.studentId).members]
      .sort()
      .join(",");
    const usedInBatch = batchUsage?.get(groupKey) ?? 0;
    const effectiveRemaining = Math.max(0, entitlement.remaining - usedInBatch);
    if (params.waiverMode === "leader_override") {
      if (!can("lesson.waive_extra"))
        throw new CommandAccessError("二次及以上免扣课时仅教务组长或管理员可特批");
    } else if (effectiveRemaining <= 0) {
      if (params.waiverMode === "entitlement")
        throw new Error("当前学员没有可用的新购免扣权益");
      if (!can("lesson.waive_extra"))
        throw new CommandAccessError(
          "当前学员新购免扣权益已用完，二次及以上免扣需教务组长特批",
        );
      throw new CommandAccessError(
        "当前学员新购免扣权益已用完，二次及以上免扣需显式选择教务组长特批",
      );
    } else if (batchUsage) {
      batchUsage.set(groupKey, usedInBatch + 1);
    }
  };
  if (
    !options?.skipBookingTimeRules &&
    !options?.isSyncRetry &&
    (command.type === "lesson.schedule" || command.type === "slot.lock")
  ) {
    const canOverride = can(BOOKING_OVERRIDE_PERMISSION);
    if (command.overrideBookingRules && !canOverride) {
      throw new CommandAccessError("你没有突破约课时间限制的权限");
    }
    const targetSlots =
      command.type === "lesson.schedule"
        ? command.slots.map((slot) => ({
            teacherId: slot.teacherId ?? command.teacherId,
            date: slot.date,
            time: slot.time,
          }))
        : command.slots;
    const summary = evaluateBookingTimeRulesForSlots(state, targetSlots, {
      nowMs: schedulingNow(),
      canOverride,
    });
    const restrictedBlocked = summary.blockedItems.find(
      (item) => !item.evaluation.pastBlocked,
    );
    if (restrictedBlocked) {
      throw new CommandAccessError(
        `${restrictedBlocked.date} ${restrictedBlocked.time}：${restrictedBlocked.evaluation.blockReason}`,
      );
    }
  }
  if (
    !options?.isSyncRetry &&
    (command.type === "lesson.schedule" || command.type === "slot.lock")
  ) {
    const targetSlots =
      command.type === "lesson.schedule"
        ? command.slots.map((slot) => ({
            teacherId: slot.teacherId ?? command.teacherId,
            date: slot.date,
            time: slot.time,
          }))
        : command.slots;
    const slotLockSummary = evaluateTeacherSlotLocksForSlots(state, targetSlots, {
      duration: command.duration,
      actorAccountId: identity.accountId,
    });
    if (slotLockSummary.blockedItems.length > 0) {
      const firstBlocked = slotLockSummary.blockedItems[0]!;
      throw new CommandAccessError(
        `${firstBlocked.date} ${firstBlocked.time}：${firstBlocked.evaluation.blockReason}`,
      );
    }
  }
  if (
    !options?.isSyncRetry &&
    (command.type === "lesson.cancel" || command.type === "lesson.verifyCancel")
  ) {
    const targetLesson = state.lessons.find((item) => item.id === command.id);
    if (targetLesson) {
      const cancelAt =
        command.cancelledAt || new Date(schedulingNow()).toISOString();
      const leadMinutes =
        (Date.parse(targetLesson.date + "T" + targetLesson.time + ":00+08:00") -
          Date.parse(cancelAt)) /
        60000;
      const resolvedCategory =
        command.outcomeCategory ??
        mapCancelKindToCategory(
          command.kind,
          command.responsibility,
          Number.isFinite(leadMinutes) ? leadMinutes : 9999,
        );
      const isStudentLeave =
        command.responsibility === "学员" &&
        (resolvedCategory === "student_leave" ||
          resolvedCategory === "student_cancel");
      if (isStudentLeave && Number.isFinite(leadMinutes) && leadMinutes < 180) {
        if (command.type === "lesson.cancel") {
          const entitlement = getStudentCancelEntitlement(
            state,
            targetLesson.studentId,
            targetLesson.id,
          );
          if (command.waiverMode === "leader_override") {
            if (!can("lesson.waive_extra")) {
              throw new CommandAccessError("二次及以上免扣课时仅教务组长或管理员可特批");
            }
          } else if (entitlement.remaining <= 0) {
            if (command.waiverMode === "entitlement") {
              throw new Error("当前学员没有可用的新购免扣权益");
            }
            if (!can("lesson.waive_extra")) {
              throw new CommandAccessError(
                "距离开课不足 3 小时且学员无可用免扣权益，不可取消（仅教务组长或管理员可特批免扣取消）",
              );
            }
            throw new CommandAccessError(
              "距离开课不足 3 小时且学员无可用免扣权益，请显式使用教务组长特批免扣",
            );
          }
        } else {
          enforceStudentWaiverAccess(targetLesson, command);
        }
      }
    }
  }
  if (!options?.isSyncRetry && command.type === "lesson.resolve") {
    const batchUsage = new Map<string, number>();
    for (const lid of command.ids) {
      const targetLesson = state.lessons.find((item) => item.id === lid);
      const resolvedCode =
        command.outcomeCode ??
        (command.conclusion
          ? mapLegacyConclusionToOutcomeCode(
              command.conclusion,
              targetLesson,
              command.cancelledAt,
            )
          : targetLesson?.studentAttendance?.includes("缺席") ||
              targetLesson?.attendance === "学员缺席"
            ? targetLesson?.teacherAttendance?.includes("缺席") ||
              targetLesson?.attendance === "老师缺席"
              ? "in_both_absent"
              : "in_student_absent"
            : undefined);
      if (resolvedCode && supportsStudentWaiverCode(resolvedCode)) {
        enforceStudentWaiverAccess(
          targetLesson,
          { ...command, requiresWaiverIfNoDeduct: true },
          batchUsage,
        );
      }
    }
  }
  if (
    !options?.isSyncRetry &&
    (command.type === "lesson.incident" || command.type === "lesson.correct")
  ) {
    const targetLesson = state.lessons.find((item) => item.id === command.id);
    const resolvedCode =
      command.outcomeCode ??
      (command.type === "lesson.incident"
        ? mapLegacyConclusionToOutcomeCode(command.reason, targetLesson)
        : command.attendance === "学员缺席"
          ? "in_student_absent"
          : command.attendance === undefined
            ? targetLesson?.outcome?.code
            : mapLegacyConclusionToOutcomeCode(command.attendance, targetLesson));
    if (resolvedCode && supportsStudentWaiverCode(resolvedCode)) {
      const preserveExistingWaiver =
        command.type === "lesson.correct" &&
        command.outcomeCode === undefined &&
        command.attendance === undefined &&
        command.waiverMode === undefined &&
        command.waived === undefined &&
        Boolean(targetLesson?.outcome?.waived);
      enforceStudentWaiverAccess(targetLesson, {
        ...command,
        requiresWaiverIfNoDeduct: true,
        preserveExistingWaiver,
      });
    }
  }
  if (command.type === "lesson.resolve" || command.type === "lesson.cancelBatch")
    command.ids.forEach((id) =>
      checkStudent(state.lessons.find((item) => item.id === id)?.studentId),
    );
  if ("id" in command && command.type.startsWith("feedback."))
    checkStudent(
      state.feedback.find((item) => item.id === command.id)?.studentId,
    );
  if (command.type === "studentFeedback.save") {
    checkStudent(command.feedback.studentId);
  }
  if (command.type === "feedback.create" || command.type === "feedback.edit") {
    checkStudent(command.feedback.studentId);
    if (command.feedback.lessonId) {
      const lesson = state.lessons.find(
        (item) => item.id === command.feedback.lessonId,
      );
      if (lesson?.studentId !== command.feedback.studentId)
        throw new Error("反馈课程与学员不一致");
    }
  }
  if (command.type === "task.complete") {
    const targetTask = state.tasks.find((item) => item.id === command.id);
    if (!targetTask) throw new Error("找不到这条待办");
    if (identity.roleId !== "admin" && !isOpsRole(identity.roleId)) {
      checkStudent(targetTask.studentId);
    }
  }
  if (command.type === "report.correct")
    checkStudent(
      state.reports.find((item) => item.id === command.id)?.studentId,
    );
  if (command.type === "report.save") {
    checkStudent(command.report.studentId);
    const lesson = state.lessons.find(
      (item) => item.id === command.report.lessonId,
    );
    if (
      lesson?.studentId !== command.report.studentId ||
      lesson.teacherId !== command.report.teacherId
    )
      throw new Error("课堂报告与课程身份不一致");
  }
  if (command.type === "referral.add") checkStudent(command.referrerStudentId);
  if (command.type === "order.buy") command.studentIds.forEach(checkStudent);
  if (command.type === "order.join")
    sharedBalanceGroup(
      state,
      command.studentId,
      command.orderId,
    ).members.forEach(checkStudent);
  if (command.type === "student.bindClassIn") {
    sharedBalanceGroup(state, command.id).members.forEach(checkStudent);
    state.classInAccounts?.find(account => account.uid === command.uid.trim())?.studentIds.forEach(checkStudent);
  }
  if (command.type === "account.save" && command.handoverTo) {
    const successor = state.accounts.find(a => a.id === command.handoverTo);
    for (const student of state.students.filter(s => s.ownerAccountId === command.account.id)) {
      checkStudent(student.id);
      if (successor && !inScope({...student,ownerAccountId:successor.id,owner:successor.name})) throw new CommandAccessError("接手教务超出当前数据范围");
    }
  }
  if (command.type === "credit.add" || command.type === "credit.deduct") {
    if (command.orderId) {
      const order = state.orders?.find((item) => item.id === command.orderId);
      if (!order?.studentIds.includes(command.studentId))
        throw new Error("课时账户不属于当前学员");
    }
  }
  if (command.type === "student.courseReminder.preview") {
    if (
      state.lessons.find((item) => item.id === command.lessonId)?.studentId !==
      command.studentId
    )
      throw new Error("课程与学员不一致");
  }
  // Scope must hold after reassignment too, including imports and newly created records.
  const checkProfile = (profile: {
    owner: string;
    ownerAccountId?: string;
    project: string;
    channel: string;
  }, existing?: Student) => {
    const ownerAccountId = existing && profile.owner !== existing.owner && profile.ownerAccountId === existing.ownerAccountId ? undefined : profile.ownerAccountId;
    if (!studentInScope(state, {...profile,ownerAccountId}, account.scope, account))
      throw new CommandAccessError("资料归属超出当前数据范围");
  };
  if (command.type === "student.create") checkProfile(command.student);
  if (command.type === "student.profile") checkProfile(command.profile,state.students.find(s=>s.id===command.id));
  if (
    command.type === "student.details.update" ||
    command.type === "student.edit"
  ) {
    const existing = state.students.find((item) => item.id === command.id)!;
    checkProfile({ ...existing, ...command.patch },existing);
  }
  if (command.type === "student.import") {
    for (const profile of command.students) {
      if (profile.importStudentId) checkStudent(profile.importStudentId);
      if (profile.openingGroup && !studentImportMatches(state.students, profile).length) state.orders?.find(o => o.openingGroup === profile.openingGroup)?.studentIds.forEach(checkStudent);
      checkProfile(profile);
    }
  }
  if (command.type === "teacher.save" && !can("pay_rate.edit")) {
    const original = state.teachers.find(
      (item) => item.id === command.teacher.id,
    );
    const canSeeOfficeRate =
      !identity.teacherId && can("payroll.view") && can("field.pay_amount");
    if (
      original &&
      command.teacher.rate !== original.rate &&
      !(!can("field.pay_amount") && command.teacher.rate === 0)
    )
      throw new CommandAccessError("你没有修改老师单价的权限");
    if (
      (!original && command.teacher.officeRate !== undefined) ||
      (original &&
        command.teacher.officeRate !== original.officeRate &&
        !(!canSeeOfficeRate && command.teacher.officeRate === undefined))
    )
      throw new CommandAccessError("你没有修改 SO 单价的权限");
  }
  if (!can("field.student_phone")) {
    const changedPhone =
      command.type === "student.details.update" ||
      command.type === "student.edit"
        ? command.patch.phone
        : command.type === "student.profile"
          ? command.profile.phone
          : undefined;
    if (
      changedPhone !== undefined &&
      "id" in command &&
      changedPhone !==
        state.students.find((item) => item.id === command.id)?.phone
    )
      throw new CommandAccessError("你没有修改学员手机号的权限");
    const changedEmail =
      command.type === "student.details.update"
        ? command.patch.email
        : command.type === "student.profile"
          ? command.profile.email
          : undefined;
    if (
      changedEmail !== undefined &&
      "id" in command &&
      changedEmail !== state.students.find((item) => item.id === command.id)?.email
    )
      throw new CommandAccessError("你没有修改学员邮箱的权限");
  }
  if (command.type === "teacher.save" && !can("availability.edit")) {
    const existing = state.teachers.find(
      (item) => item.id === command.teacher.id,
    );
    const selected = (teacher: typeof command.teacher) => [
      teacher.availability,
      teacher.availabilityFrom,
      can("teacher.view") || can("schedule.view") || can("schedule.teacher.view")
        ? teacher.availabilityNote
        : "",
      teacher.availabilitySource,
    ];
    if (
      existing
        ? JSON.stringify(selected(existing)) !==
          JSON.stringify(selected(command.teacher))
        : command.teacher.availability.length > 0
    )
      throw new CommandAccessError("你没有修改老师可用时间的权限");
  }
  const role = state.roles.find((item) => item.id === account.roleId);
  const resolveCommandTeacherId = (): string | undefined => {
    if ("teacherId" in command && command.teacherId) return command.teacherId;
    if (command.type === "teacher.save") return command.teacher.id;
    if (command.type === "action.confirm")
      return state.actions.find((item) => item.id === command.id)?.teacherId;
    if (command.type === "report.correct")
      return state.reports.find((item) => item.id === command.id)?.teacherId;
    if (command.type === "report.save") return command.report.teacherId;
    if ("id" in command && command.type.startsWith("lesson."))
      return state.lessons.find((item) => item.id === command.id)?.teacherId;
    if ("id" in command && command.type.startsWith("feedback."))
      return state.feedback.find((item) => item.id === command.id)?.teacherId;
    if (command.type === "feedback.create" || command.type === "feedback.edit")
      return command.feedback.teacherId;
    if (command.type === "studentFeedback.save")
      return command.feedback.teacherId;
    if (command.type === "leave.request") return command.leave.teacherId;
    if (
      command.type === "leave.review" ||
      command.type === "leave.withdraw" ||
      command.type === "leave.cancel"
    )
      return state.leaves.find((item) => item.id === command.id)?.teacherId;
    return undefined;
  };
  if (isSoaScope(account, role)) {
    const targetSo = (account.so ?? "").trim();
    if (command.type === "halfPay.officeRate" && command.so !== targetSo)
      throw new CommandAccessError("只能操作所属 SO 的单价");
    const targetTeacherId = resolveCommandTeacherId();
    if (
      targetTeacherId &&
      (!targetSo ||
        state.teachers.find((item) => item.id === targetTeacherId)?.so !==
          targetSo)
    )
      throw new CommandAccessError("只能操作所属 SO 的老师");
    if (command.type === "teacher.save" && command.teacher.so !== targetSo)
      throw new CommandAccessError("只能保存所属 SO 的老师");
    if (command.type === "lesson.resolve" || command.type === "lesson.cancelBatch") {
      for (const id of command.ids) {
        const lesson = state.lessons.find((item) => item.id === id);
        if (
          !targetSo ||
          state.teachers.find((item) => item.id === lesson?.teacherId)?.so !==
            targetSo
        )
          throw new CommandAccessError("只能操作所属 SO 的老师");
      }
    }
  } else if (isChannelScope(account, role)) {
    const teacherDirectCommand =
      command.type === "teacher.save" ||
      command.type === "teacher.leave" ||
      command.type.startsWith("teacher.offboard") ||
      command.type.startsWith("teacher.account.") ||
      command.type.startsWith("teacherSlotLock.") ||
      command.type === "action.confirm" ||
      command.type === "leave.request" ||
      command.type === "leave.review" ||
      command.type === "leave.withdraw" ||
      command.type === "leave.cancel" ||
      command.type.startsWith("halfPay.");
    if (teacherDirectCommand) {
      const targetTeacherId = resolveCommandTeacherId();
      const vis = resolveAccountVisibility(state, account);
      if (targetTeacherId && !vis.teacherIds.has(targetTeacherId))
        throw new CommandAccessError("老师不在当前渠道数据范围内");
    }
  } else if (
    identity.roleId !== "admin" &&
    identity.roleId !== "tm" &&
    (account.scope === "本队" || account.scope === "本组")
  ) {
    const teamTeacherCommand =
      command.type === "teacher.save" ||
      command.type === "teacher.leave" ||
      command.type === "teacher.offboard" ||
      command.type === "teacher.offboard.update" ||
      command.type === "teacher.offboard.cancel" ||
      command.type === "teacher.account.create" ||
      command.type === "teacher.account.status" ||
      command.type.startsWith("teacherSlotLock.") ||
      command.type === "leave.request" ||
      command.type === "leave.review" ||
      command.type === "leave.withdraw" ||
      command.type === "leave.cancel" ||
      (command.type.startsWith("halfPay.") && command.type !== "halfPay.officeRate");
    if (teamTeacherCommand) {
      const targetTeacherId = resolveCommandTeacherId();
      const existingTeacher = targetTeacherId
        ? state.teachers.find((item) => item.id === targetTeacherId)
        : undefined;
      if (
        existingTeacher &&
        (!account.team || existingTeacher.team !== account.team)
      )
        throw new CommandAccessError("只能操作同队老师");
      if (
        command.type === "teacher.save" &&
        account.team &&
        command.teacher.team !== account.team
      )
        throw new CommandAccessError("只能保存同队老师");
    }
  }
}

function sanitizePayEntryDetailForTeacher(
  row: PayEntry,
  adjustments: HalfMonthRecord["adjustments"],
): string {
  const unit = row.quantityUnit ?? "课时";
  let detail = row.detail;

  if (row.category === "底薪") {
    if (
      row.quantity !== undefined &&
      row.teacherUnitPrice !== undefined &&
      /SO\s|老师\s|\//.test(detail)
    ) {
      if (row.payRatio === -1) {
        detail = `扣回 ${row.quantity} ${unit} × ₱${row.teacherUnitPrice}`;
      } else if (row.payRatio !== undefined && row.payRatio !== 1) {
        detail = `${row.quantity} ${unit} × ₱${row.teacherUnitPrice} × ${Math.round(row.payRatio * 100)}%`;
      } else {
        detail = `${row.quantity} ${unit} × ₱${row.teacherUnitPrice}`;
      }
    } else {
      detail = detail
        .replace(/\s*\/\s*SO\s*[^×]*/gi, "")
        .replace(/老师\s*/g, "");
    }
  } else if (row.category === "奖金") {
    if (row.key.startsWith("renewal:")) {
      detail = "学员续费前最后一节完课";
    } else if (row.key.startsWith("praise:")) {
      detail = detail.replace(/\s*TM\s*确认好评/g, "确认好评");
    }
  } else if (row.category === "人工调整") {
    const matched = adjustments.find((adj) => adj.key === row.key);
    if (matched) {
      detail = matched.note;
    } else if (row.key.startsWith("adjustment:")) {
      detail = detail.replace(/\s*·\s*[^·]+$/, "");
    }
  }

  return detail.replace(/\s*\/\s*SO\s*[^×]*/gi, "").trim();
}

export function redactHalfMonthForTeacher(
  record: HalfMonthRecord,
): HalfMonthRecord {
  const teacherAdjustments = record.adjustments
    .filter((adj) => adj.side === "teacher")
    .map((adj) => ({ ...adj, operator: "" }));
  return {
    teacherId: record.teacherId,
    period: record.period,
    status: record.status,
    adjustments: teacherAdjustments,
    verifiedRates: undefined,
    networkPay: undefined,
    decisions: undefined,
    seriousComplaints: undefined,
    snapshot: record.snapshot && {
      ...record.snapshot,
      officeRate: undefined,
      rows: record.snapshot.rows
        .filter(
          (row) =>
            !(row.category === "人工调整" && row.teacher === 0) &&
            row.category !== "等待" &&
            row.category !== "待核",
        )
        .map((row) => ({
          ...row,
          detail: sanitizePayEntryDetailForTeacher(row, teacherAdjustments),
          office: 0,
          officeUnitPrice: undefined,
          pendingRates: row.pendingRates?.filter((side) => side !== "office"),
        })),
    },
  };
}

export function scopeState(
  state: DemoState,
  identity: BusinessIdentity,
): DemoState {
  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId)
    throw new CommandAccessError("账号已停用或权限已变化");
  if (
    identity.roleId === "teacher" &&
    (!identity.teacherId ||
      !state.teachers.some((item) => item.id === identity.teacherId))
  )
    throw new CommandAccessError("老师登录账号尚未关联档案");
  const can = (permission: string) => canBusiness(state, identity, permission);
  const teacherId = identity.teacherId;
  const vis = resolveAccountVisibility(state, account, teacherId);
  const { studentIds, teacherIds } = vis;
  const hideBookingRuleMeta =
    Boolean(teacherId) || vis.isChannel || vis.isSoa;
  const lessons = state.lessons
    .filter(
      (lesson) =>
        studentIds.has(lesson.studentId) &&
        (!vis.restrictLessonsByTeacher || teacherIds.has(lesson.teacherId)),
    )
    .map((lesson) =>
      hideBookingRuleMeta && (lesson.bookingRuleMeta || lesson.slotLockMeta)
        ? { ...lesson, bookingRuleMeta: undefined, slotLockMeta: undefined }
        : lesson,
    );
  const lessonIds = new Set(lessons.map((lesson) => lesson.id));
  const canSeePay = !teacherId && can("payroll.view") && can("field.pay_amount");
  const role = state.roles.find((item) => item.id === account.roleId);
  const hideExternalTodos =
    Boolean(teacherId) || isExternalScope(account, role);
  const visibleTeachers = state.teachers.filter((teacher) =>
    teacherIds.has(teacher.id),
  );
  const visibleStudents = state.students.filter((student) =>
    studentIds.has(student.id),
  );
  const catalog = (() => {
    if (vis.isSoa) {
      return state.catalog.filter(
        (item) => item.type !== "SO" || item.name === vis.targetSo,
      );
    }
    if (vis.isChannel) {
      const visibleChannelIds = new Set(
        state.catalog
          .filter(
            (item) =>
              item.type === "渠道" && vis.allowedChannels.has(item.name),
          )
          .map((item) => item.id),
      );
      const visibleProjects = new Set(
        visibleStudents.map((item) => item.project).filter(Boolean),
      );
      return state.catalog.filter((item) => {
        if (item.type === "渠道") return vis.allowedChannels.has(item.name);
        if (item.type === "项目") {
          return (
            item.channelIds?.some((id) => visibleChannelIds.has(id)) ||
            visibleProjects.has(item.name)
          );
        }
        return true;
      });
    }
    return state.catalog;
  })();
  const accounts = (() => {
    if (teacherId) return [account];
    if (vis.isChannel || vis.isSoa) {
      const referencedIds = new Set<string>([account.id]);
      for (const s of visibleStudents) {
        if (s.ownerAccountId) referencedIds.add(s.ownerAccountId);
      }
      for (const t of visibleTeachers) {
        if (t.tmAccountId) referencedIds.add(t.tmAccountId);
      }
      return state.accounts
        .filter((item) => referencedIds.has(item.id))
        .map((item) =>
          item.id === account.id
            ? item
            : {
                ...item,
                phone: "",
                classInAccount: undefined,
                classInUid: undefined,
              },
        );
    }
    return state.accounts;
  })();
  const todayBeijing = beijingDateString(schedulingNow());
  const teacherFirstLessonTimes =
    !hideExternalTodos && identity.roleId !== "admin"
      ? (() => {
          const map: Record<string, string> = {};
          for (const lesson of state.lessons) {
            if (
              lesson.status === "已取消" ||
              isClassInCreateFailed(lesson) ||
              lesson.date < todayBeijing ||
              !teacherIds.has(lesson.teacherId)
            ) {
              continue;
            }
            const key = `${lesson.teacherId}|${lesson.date}`;
            if (!map[key] || lesson.time < map[key]) {
              map[key] = lesson.time;
            }
          }
          return map;
        })()
      : undefined;
  const activePayRules = {
    ...defaultPayRules,
    ...(state.payRuleChanges?.at(-1)?.values ?? {}),
  };
  const visible: DemoState = {
    ...state,
    catalog,
    students: visibleStudents
      .map((student) => {
        if (can("student.edit") && !teacherId) return student;
        const { surveySecret, surveyToken, ...profile } = student;
        if (teacherId)
          return {
            ...profile,
            phone: "",
            email: "",
            roster: undefined,
            visitSummary: undefined,
            balance: 0,
            totalUnits: null,
            purchaseDate: "",
            renewalStatus: "",
            monthlyRecords: [],
            legacyComplaints: "",
            legacyCompensations: "",
            legacyMissed: "",
            serviceStopResults: [],
          };
        return profile;
      }),
    teachers: visibleTeachers
      .map((teacher) => {
        const baseTeacher = !canSeePay
          ? {
              ...teacher,
              officeRate: undefined,
              officeRateHistory: undefined,
            }
          : teacher;
        if (!baseTeacher.offboarding) return baseTeacher;
        const notices = baseTeacher.offboarding.studentNotices ?? [];
        const totalNoticeCount = notices.length;
        const notifiedNoticeCount = notices.filter((n) => n.notified).length;
        return {
          ...baseTeacher,
          offboarding: {
            ...baseTeacher.offboarding,
            totalNoticeCount,
            notifiedNoticeCount,
            studentNotices: teacherId
              ? []
              : notices.map((notice) =>
                  identity.roleId === "admin" || studentIds.has(notice.studentId)
                    ? notice
                    : {
                        ...notice,
                        studentName: "其他组学员",
                      },
                ),
          },
        };
      }),
    lessons,
    orders: teacherId
      ? []
      : state.orders
          ?.filter((order) => order.studentIds.some((id) => studentIds.has(id)))
          .map((order) => ({
            ...order,
            memberCount: order.studentIds.length,
            studentIds: order.studentIds.filter((id) => studentIds.has(id)),
          })),
    classInAccounts: teacherId
      ? []
      : state.classInAccounts
          ?.filter((item) => item.studentIds.some((id) => studentIds.has(id)))
          .map((item) => ({
            ...item,
            studentIds: item.studentIds.filter((id) => studentIds.has(id)),
          })),
    feedback: state.feedback
      .filter(
        (item) =>
          studentIds.has(item.studentId) &&
          (!teacherId ||
            (!item.autoArchived &&
              (item.status === "已完成" || item.tmResult === "处理成功"))) &&
          (!vis.restrictFeedbackByTeacher ||
            (Boolean(item.teacherId) && teacherIds.has(item.teacherId))),
      )
      .map((item) =>
        teacherId
          ? {
              ...item,
              owner: "",
              processNote: "",
              customerProgress: "",
              customerResult: "",
              jointVerdict: "",
              tmResult: "",
              tmDate: "",
              tmNote: "",
              ...(item.rating === "差评" && item.tmResult === "处理成功"
                ? { payrollRuleComplaint: true }
                : {}),
              screenshots: [],
              followUps: [],
            }
          : item,
      ),
    credits: teacherId
      ? []
      : state.credits.filter((item) => studentIds.has(item.studentId)),
    events: state.events.filter((item) => {
      if ((teacherId || vis.isSoa || vis.isChannel) && SLOT_LOCK_EVENT_TYPES.has(item.type)) {
        return false;
      }
      return teacherId
        ? item.teacherId === teacherId
        : vis.isSoa
          ? Boolean(item.teacherId && teacherIds.has(item.teacherId))
          : item.studentId
            ? studentIds.has(item.studentId)
            : can("audit.view");
    }),
    reports: state.reports.filter((item) => lessonIds.has(item.lessonId)),
    tasks: teacherId
      ? []
      : state.tasks.filter((item) => studentIds.has(item.studentId)),
    referrals: teacherId
      ? []
      : state.referrals.filter(
          (item) =>
            studentIds.has(item.studentId) &&
            studentIds.has(item.referrerStudentId),
        ),
    payroll: state.payroll.filter((item) =>
      teacherId
        ? item.teacherId === teacherId && item.status !== "待确认"
        : can("payroll.view") && teacherIds.has(item.teacherId),
    ),
    halfMonthPayroll: teacherId
      ? (state.halfMonthPayroll
          ?.filter(
            (item) => item.teacherId === teacherId && item.status !== "待确认",
          )
          .map(redactHalfMonthForTeacher) ?? [])
      : can("payroll.view") && can("field.pay_amount")
        ? (state.halfMonthPayroll?.filter((item) =>
            teacherIds.has(item.teacherId),
          ) ?? [])
        : [],
    payRuleChanges: canSeePay ? state.payRuleChanges : undefined,
    lessonPayBasis: canSeePay ? Object.fromEntries(Object.entries(state.lessonPayBasis ?? {}).filter(([id]) => lessonIds.has(id))) : undefined,
    officeRateHistory: canSeePay ? Object.fromEntries(Object.entries(state.officeRateHistory ?? {}).filter(([so]) => state.teachers.some(t => t.so === so && teacherIds.has(t.id)))) : undefined,
    officePayRates: can("payroll.view") && can("field.pay_amount") && !teacherId
      ? Object.fromEntries(Object.entries(state.officePayRates ?? {}).filter(([so]) => state.teachers.some(t => t.so === so && teacherIds.has(t.id)))) : undefined,
    payTerms:
      teacherId || !can("payroll.view")
        ? []
        : state.payTerms?.filter((item) => teacherIds.has(item.teacherId)),
    settlements: state.settlements
      ?.filter(
        (item) =>
          teacherIds.has(item.teacherId) &&
          (!!teacherId || can("payroll.view")),
      )
      .map((item) =>
        teacherId
          ? {
              ...item,
              lines: item.lines.map((line) => ({ ...line, office: null })),
            }
          : item,
      ),
    actions: state.actions.filter((item) => teacherIds.has(item.teacherId)),
    leaves: state.leaves.filter((item) => teacherIds.has(item.teacherId)),
    teacherCheckIns: (state.teacherCheckIns ?? []).filter((item) =>
      teacherId
        ? item.teacherId === teacherId
        : identity.roleId === "admin" ||
          teacherIds.has(item.teacherId) ||
          item.alertRecipientIds.includes(identity.accountId),
    ),
    announcements: (state.announcements ?? []).filter((item) =>
      teacherId
        ? item.active && (!item.expiresAt || item.expiresAt >= todayBeijing)
        : true,
    ),
    teacherMessages: (state.teacherMessages ?? []).filter((item) =>
      teacherId ? item.teacherId === teacherId : teacherIds.has(item.teacherId),
    ),
    trainingCourses: teacherId
      ? (state.trainingCourses ?? [])
          .filter((course) => course.active)
          .map((course) => ({
            ...course,
            questions: course.questions.map((question) => ({
              ...question,
              answerIndices: [],
            })),
          }))
      : (state.trainingCourses ?? []),
    trainingAttempts: (state.trainingAttempts ?? []).filter((item) =>
      teacherId ? item.teacherId === teacherId : teacherIds.has(item.teacherId),
    ),
    studentFeedbacks: (state.studentFeedbacks ?? []).filter((item) =>
      teacherId
        ? item.teacherId === teacherId
        : vis.isSoa
          ? teacherIds.has(item.teacherId)
          : studentIds.has(item.studentId),
    ),
    renewals:
      teacherId || !can("student.view")
        ? []
        : (state.renewals ?? []).filter((item) =>
            item.studentIds.some((id) => studentIds.has(id)),
          ),
    roles: identity.roleId === "admin"
      ? [superAdminRole(), ...state.roles.filter((role) => role.id !== "admin")]
      : state.roles.filter(
          (role) => can("role.manage") || role.id === identity.roleId,
        ),
    accounts,
    importedBatches: [],
    slotLocks: state.slotLocks?.filter(
      (item) =>
        studentIds.has(item.studentId) &&
        (!vis.restrictLessonsByTeacher || teacherIds.has(item.teacherId)),
    ),
    teacherSlotLocks:
      teacherId || vis.isChannel || vis.isSoa
        ? []
        : (state.teacherSlotLocks ?? []).filter((item) =>
            teacherIds.has(item.teacherId),
          ),
    teacherSlotLockLogs:
      teacherId ||
      vis.isChannel ||
      vis.isSoa ||
      !(
        can("teacher.view") ||
        can("schedule.view") ||
        can("schedule.teacher.view") ||
        can(TEACHER_SLOT_LOCK_PERMISSION)
      )
        ? []
        : (state.teacherSlotLockLogs ?? []).filter((item) =>
            teacherIds.has(item.teacherId),
          ),
    notificationAcks: hideExternalTodos ? undefined : state.notificationAcks,
    teacherFirstLessonTimes,
    adminTodos: hideExternalTodos
      ? undefined
      : buildAdminTodos(state, {
          roleId: identity.roleId,
          accountId: identity.accountId,
          can,
        }),
    teacherLeavePenaltyPolicy: teacherId
      ? {
          teacherCancel24hFine: activePayRules.teacherCancel24hFine,
          teacherCancel1To5dFine: activePayRules.teacherCancel1To5dFine,
          attendanceAward: activePayRules.attendanceAward,
        }
      : undefined,
  };
  if (!canSeePay) {
    visible.credits = visible.credits.map(entry => ({ ...entry, renewalPayRuleVersion: undefined }));
    visible.feedback = visible.feedback.map(item => ({ ...item, tmPayRuleVersion: undefined }));
  }
  if (!teacherId && !can("field.student_phone")) {
    const mask = (phone: string) => (phone ? "****" + phone.slice(-4) : "");
    visible.students = visible.students.map((student) => ({
      ...student,
      phone: mask(student.phone),
      email: "",
      roster: student.roster && {
        ...student.roster,
        fields: Object.fromEntries(
          Object.entries(student.roster.fields).map(([key, value]) => [
            key,
            /手机|电话|phone/i.test(key) ? mask(value) : value,
          ]),
        ),
      },
    }));
    visible.classInAccounts = visible.classInAccounts?.map((account) => ({
      ...account,
      phone: mask(account.phone),
    }));
  }
  if (!teacherId && !can("feedback.view")) {
    visible.feedback = [];
    visible.students = visible.students.map((student) => ({
      ...student,
      legacyComplaints: "",
      roster: student.roster && {
        ...student.roster,
        fields: Object.fromEntries(
          Object.entries(student.roster.fields).filter(
            ([key]) => !/投诉|反馈/.test(key),
          ),
        ),
      },
    }));
    visible.events = visible.events.filter(
      (event) =>
        event.relatedType !== "feedback" && !/反馈|投诉/.test(event.type),
    );
    if (!can("payroll.view")) visible.actions = [];
  }
  if (!teacherId && !can("field.pay_amount")) {
    visible.teachers = visible.teachers.map((teacher) => ({
      ...teacher,
      rate: 0,
      payRateHistory: undefined,
      officeRate: undefined,
      officeRateHistory: undefined,
    }));
    visible.actions = visible.actions.map((action) => ({
      ...action,
      amount: 0,
    }));
    visible.payTerms = [];
    visible.settlements = visible.settlements?.map((settlement) => ({
      ...settlement,
      lines: settlement.lines.map((line) => ({
        ...line,
        teacher: null,
        office: null,
      })),
    }));
    visible.payroll = visible.payroll.map((payroll) => ({
      ...payroll,
      adjustment: 0,
      adjustmentNote: "",
      opening: payroll.opening && { ...payroll.opening, amount: 0 },
      snapshot: payroll.snapshot && { base: 0, deductions: 0, total: 0 },
      breakdownSnapshot: undefined,
    }));
  }
  if (!teacherId && !can("student.view")) {
    visible.students = visible.students.map((student) => ({
      ...student,
      phone: "",
      email: "",
      roster: undefined,
      visitSummary: undefined,
      surveyOriginal: undefined,
      ageGroup: undefined,
      membershipDuration: undefined,
      listeningHours: undefined,
      preferredLessonTime: undefined,
      learningNotes: undefined,
      surveyToken: undefined,
      surveySecret: undefined,
      preferences: "",
      personality: "",
      interests: "",
      goal: "",
      foreignTeacherExperience: "",
      monthlyRecords: [],
      teacherChanges: [],
      serviceStopResults: [],
      legacyComplaints: "",
      legacyCompensations: "",
      legacyMissed: "",
    }));
    visible.classInAccounts = visible.classInAccounts?.map((account) => ({
      ...account,
      phone: "",
    }));
    visible.tasks = [];
    visible.referrals = [];
    if (!can("audit.view")) visible.events = [];
    if (!can("lesson.view")) visible.reports = [];
  }
  if (!teacherId && !can("teacher.view") && !can("schedule.view") && !can("schedule.teacher.view")) {
    visible.leaves = visible.leaves.map((leave) => ({ ...leave, reason: "" }));
    visible.teachers = visible.teachers.map((teacher) => ({
      ...teacher,
      phone: "",
      notes: "",
      teachingPhilosophy: "",
      educationBackground: "",
      classInAccount: "",
      photo: "",
      photos: [],
      introVideo: "",
      certificates: "",
      teacherTraining: "",
      quizScore: null,
      availabilityNote: "",
      tags: [],
    }));
  }
  return withScopedReservations(state, visible);
}
