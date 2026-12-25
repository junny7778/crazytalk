import { operationsNow } from "./clock";
import { cancelForRebooking, isUnstartedBooking } from "./classInChanges";
import {
  computeLeadMinutes,
  deriveTeacherCancelOutcomeCode,
} from "./lessonOutcome";
import { rememberLessonPay } from "./halfMonthPayroll";
import {
  addDays,
  schedulingNow,
  type Account,
  type DemoState,
  type Lesson,
  type ScheduleIntent,
  type Student,
  type Teacher,
  type TeacherMessage,
} from "./model";

export type ScheduleProgressLookup = (
  data: DemoState,
  studentId: string,
  intent: ScheduleIntent,
) => { requiredCount: number; scheduledCount: number };

export function teacherOffboardImpactDetails(
  data: DemoState,
  teacherId: string,
  nowMs = schedulingNow(),
) {
  const lessons = data.lessons.filter(
    (l) => l.teacherId === teacherId && isUnstartedBooking(l, nowMs),
  );
  const noticeStudents = data.students.filter((s) =>
    lessons.some((l) => l.studentId === s.id),
  );
  const students = data.students.filter(
    (s) =>
      lessons.some((l) => l.studentId === s.id) ||
      (!["停课", "结课", "退费"].includes(s.status) &&
        (s.teacherId === teacherId ||
          data.slotLocks?.some(
            (l) => l.teacherId === teacherId && l.studentId === s.id,
          ))),
  );
  const boundOnlyStudents = students.filter(
    (s) => !lessons.some((l) => l.studentId === s.id),
  );
  return { lessons, students, noticeStudents, boundOnlyStudents };
}

export function teacherOffboardImpact(data: DemoState, teacherId: string) {
  const { lessons, students } = teacherOffboardImpactDetails(data, teacherId);
  return { lessons, students };
}

export function teacherOffboardPreview(data: DemoState, teacherId: string) {
  const { lessons, students, noticeStudents, boundOnlyStudents } =
    teacherOffboardImpactDetails(data, teacherId);
  return {
    unstartedLessonCount: lessons.length,
    noticeStudentCount: noticeStudents.length,
    boundOnlyStudentCount: boundOnlyStudents.length,
    totalStudentCount: students.length,
    ownerCount: new Set(
      noticeStudents.map((s) => s.ownerAccountId || s.owner || "待分配"),
    ).size,
  };
}

export function canTeacherBeScheduled(
  teacher: Pick<Teacher, "status" | "offboarding">,
) {
  return teacher.status === "在职" && !teacher.offboarding;
}

export function canNotifyOffboardStudent(
  _state: DemoState,
  account:
    | Pick<Account, "id" | "name" | "roleId" | "scope" | "team" | "group">
    | undefined,
  _student: Pick<
    Student,
    "owner" | "ownerAccountId" | "project" | "channel" | "roster"
  >,
) {
  if (!account) return false;
  return (
    account.roleId === "admin" ||
    account.roleId === "ops" ||
    account.roleId === "ops_lead"
  );
}

export function pushOffboardTeacherMessage(
  data: DemoState,
  input: {
    teacherId: string;
    category?: TeacherMessage["category"];
    title: string;
    titleEn?: string;
    body: string;
    bodyEn?: string;
    recordedAt: string;
    operator: string;
    targetPath?: string;
    relatedId?: string;
  },
) {
  data.teacherMessages ??= [];
  if (
    input.relatedId &&
    data.teacherMessages.some((m) => m.relatedId === input.relatedId)
  ) {
    return;
  }
  data.teacherMessages.unshift({
    id: crypto.randomUUID(),
    teacherId: input.teacherId,
    category: input.category ?? "system",
    topic: "other",
    title: input.title,
    ...(input.titleEn ? { titleEn: input.titleEn } : {}),
    body: input.body,
    ...(input.bodyEn ? { bodyEn: input.bodyEn } : {}),
    createdAt: input.recordedAt,
    targetPath: input.targetPath ?? "/messages",
    relatedId: input.relatedId,
    createdBy: input.operator,
  });
}

function pushOffboardEvent(
  data: DemoState,
  input: {
    type: string;
    content: string;
    teacherId: string;
    today: string;
    recordedAt: string;
    operator: string;
  },
) {
  data.events.unshift({
    id: crypto.randomUUID(),
    type: input.type,
    content: input.content,
    studentId: "",
    teacherId: input.teacherId,
    date: input.today,
    operator: input.operator,
    recordedAt: input.recordedAt,
  });
}

function upsertOffboardRebookingTask(
  data: DemoState,
  input: {
    teacher: Teacher;
    student: Student;
    courseIds: string[];
    durations: number[];
    recordedAt: string;
    operator: string;
  },
) {
  const sourceId = `offboard:${input.teacher.id}`;
  const existing = data.tasks.find(
    (task) =>
      task.studentId === input.student.id &&
      task.sourceType === "teacher" &&
      task.sourceId === sourceId,
  );
  if (existing) {
    const existingIds = new Set(existing.lessonIds ?? []);
    const newIds = input.courseIds.filter((id) => !existingIds.has(id));
    if (!newIds.length) return existing;
    existing.lessonIds = [...existingIds, ...newIds];
    const existingSlots = existing.rebooking?.slots ?? [];
    const appendedSlots = input.durations
      .slice(0, newIds.length)
      .map((duration) => ({ duration }));
    existing.rebooking = {
      slots: [...existingSlots, ...appendedSlots],
    };
    existing.note = `需要重新安排 ${existing.rebooking.slots.length} 节课，请通知相关学员。`;
    existing.status = "待处理";
    existing.result = "";
    existing.completedAt = "";
    return existing;
  }
  const task = {
    id: crypto.randomUUID(),
    studentId: input.student.id,
    title: `原老师 ${input.teacher.name} 已离职，需要重新安排老师`,
    owner: input.student.owner?.trim() || "待分配",
    ownerAccountId: input.student.ownerAccountId,
    dueDate: "",
    note: `需要重新安排 ${input.durations.length} 节课，请通知相关学员。`,
    status: "待处理" as const,
    result: "",
    completedAt: "",
    createdAt: input.recordedAt,
    createdBy: input.operator,
    sourceType: "teacher" as const,
    sourceId,
    teacherId: input.teacher.id,
    lessonIds: input.courseIds,
    rebooking: {
      slots: input.durations.map((duration) => ({ duration })),
    },
  };
  data.tasks.unshift(task);
  return task;
}

export type OffboardTransitionContext = {
  nowMs: number;
  today: string;
  recordedAt: string;
  operator: string;
  getProgress?: ScheduleProgressLookup;
};

function resolveOffboardNoticeAt(
  teacher: Teacher,
  lesson: Pick<Lesson, "date">,
  fallbackAt: string,
): string {
  const ob = teacher.offboarding;
  if (!ob) return fallbackAt;
  if (
    ob.effectiveDateMovedEarlierAt &&
    ob.previousEffectiveDate &&
    lesson.date <= ob.previousEffectiveDate
  ) {
    return ob.effectiveDateMovedEarlierAt;
  }
  return ob.requestedAt || fallbackAt;
}

function applyOffboardCancelToLesson(
  data: DemoState,
  teacher: Teacher,
  course: Lesson,
  ctx: OffboardTransitionContext,
) {
  const noticeAt = resolveOffboardNoticeAt(teacher, course, ctx.recordedAt);
  const lead = computeLeadMinutes(course, noticeAt);
  const code =
    lead !== null
      ? deriveTeacherCancelOutcomeCode(lead)
      : "pre_teacher_leave_gt_5d";
  course.cancellation = {
    kind: "老师离职",
    at: noticeAt,
    responsibility: "老师",
    waived: false,
  };
  course.outcome = {
    code,
    category: "teacher_offboard",
    source: "system",
    cancelledAt: noticeAt,
    note: "老师离职，不扣学员课时",
    updatedAt: ctx.recordedAt,
    updatedBy: ctx.operator,
  };
  rememberLessonPay(data, course, ctx.recordedAt);
}

export function cancelTeacherLessonsAfterEffectiveDate(
  data: DemoState,
  teacher: Teacher,
  effectiveDate: string,
  ctx: OffboardTransitionContext,
) {
  const canceledLessons = data.lessons.filter(
    (l) =>
      l.teacherId === teacher.id &&
      l.date > effectiveDate &&
      isUnstartedBooking(l, ctx.nowMs),
  );
  for (const course of canceledLessons) {
    applyOffboardCancelToLesson(data, teacher, course, ctx);
  }
  const impactedStudents = data.students.filter(
    (s) =>
      canceledLessons.some((l) => l.studentId === s.id) ||
      data.slotLocks?.some(
        (lock) =>
          lock.studentId === s.id &&
          lock.teacherId === teacher.id &&
          lock.date > effectiveDate,
      ),
  );
  for (const s of impactedStudents) {
    const courseIds = cancelForRebooking(
      data,
      s.id,
      "老师离职，不扣学员课时",
      teacher.id,
      effectiveDate,
      ctx.nowMs,
      undefined,
      "teacher_offboard",
      true,
    );
    if (["停课", "结课", "退费"].includes(s.status)) continue;
    const canceled = canceledLessons.filter((l) => l.studentId === s.id);
    const durations = canceled.length
      ? canceled.map((l) => l.duration)
      : [s.scheduleIntent?.duration ?? 25];
    if (courseIds.length) {
      upsertOffboardRebookingTask(data, {
        teacher,
        student: s,
        courseIds,
        durations,
        recordedAt: ctx.recordedAt,
        operator: ctx.operator,
      });
    }
  }
  return canceledLessons;
}

export function finalizeTeacherOffboard(
  data: DemoState,
  teacher: Teacher,
  ctx: OffboardTransitionContext,
) {
  const effectiveDate =
    teacher.offboarding?.effectiveDate || teacher.payrollEndDate || ctx.today;
  const reason = teacher.offboarding?.reason || "离职";
  const remainingLessons = data.lessons.filter(
    (l) => l.teacherId === teacher.id && isUnstartedBooking(l, ctx.nowMs),
  );
  for (const course of remainingLessons) {
    applyOffboardCancelToLesson(data, teacher, course, ctx);
  }
  const related = data.students.filter(
    (s) =>
      s.teacherId === teacher.id ||
      remainingLessons.some((l) => l.studentId === s.id) ||
      data.slotLocks?.some(
        (l) => l.studentId === s.id && l.teacherId === teacher.id,
      ),
  );
  teacher.status = "已离职";
  teacher.payrollEndDate = effectiveDate;
  if (teacher.offboarding) {
    teacher.offboarding.status = "completed";
    teacher.offboarding.confirmedAt ||= ctx.recordedAt;
    teacher.offboarding.completedAt = ctx.recordedAt;
  }
  if (teacher.payMode === "OP" && teacher.availability.length) {
    const until = addDays(effectiveDate, 1);
    teacher.payScheduleHistory ??= [];
    if (teacher.payScheduleHistory.at(-1)?.until !== until) {
      teacher.payScheduleHistory.push({
        from: teacher.availabilityFrom || teacher.startDate || "",
        until,
        slots: teacher.availability,
      });
    }
  }
  for (const s of related) {
    const courseIds = cancelForRebooking(
      data,
      s.id,
      "老师离职，不扣学员课时",
      teacher.id,
      undefined,
      ctx.nowMs,
      undefined,
      "teacher_offboard",
      true,
    );
    if (s.teacherId === teacher.id) {
      s.teacherId = "";
      s.teacherName = "";
    }
    s.teacherChanges.push({
      id: crypto.randomUUID(),
      date: ctx.today,
      fromTeacher: teacher.name,
      toTeacher: "待重新排课",
      reason,
    });
    if (["停课", "结课", "退费"].includes(s.status)) continue;
    const hasOtherTeacher =
      Boolean(s.teacherId) ||
      data.lessons.some(
        (l) =>
          l.studentId === s.id &&
          l.teacherId !== teacher.id &&
          isUnstartedBooking(l, ctx.nowMs),
      ) ||
      data.slotLocks?.some(
        (l) => l.studentId === s.id && l.teacherId !== teacher.id,
      );
    s.status = hasOtherTeacher ? "在读" : "待排课";
    const existingTask = data.tasks.find(
      (task) =>
        task.studentId === s.id &&
        task.sourceType === "teacher" &&
        task.sourceId === `offboard:${teacher.id}`,
    );
    if (existingTask && !courseIds.length) continue;
    const canceled = remainingLessons.filter((l) => l.studentId === s.id);
    const progress =
      s.scheduleIntent && ctx.getProgress
        ? ctx.getProgress(data, s.id, s.scheduleIntent)
        : undefined;
    const durations = canceled.length
      ? canceled.map((l) => l.duration)
      : Array.from(
          {
            length: Math.max(
              1,
              progress ? progress.requiredCount - progress.scheduledCount : 1,
            ),
          },
          () => s.scheduleIntent?.duration ?? 25,
        );
    upsertOffboardRebookingTask(data, {
      teacher,
      student: s,
      courseIds,
      durations,
      recordedAt: ctx.recordedAt,
      operator: ctx.operator,
    });
  }
  const linkedAccount = data.accounts.find(
    (account) => account.teacherId === teacher.id,
  );
  const disabledAccount = Boolean(linkedAccount?.enabled);
  if (linkedAccount) linkedAccount.enabled = false;
  pushOffboardTeacherMessage(data, {
    teacherId: teacher.id,
    title: "离职已生效通知",
    titleEn: "Offboarding Effective",
    body: `您的离职已正式生效，离职生效及薪资结算截止时间为 ${effectiveDate}（含当天）。相关教学安排已解除${disabledAccount ? "，老师端登录账号已同步停用" : ""}。`,
    bodyEn: `Your offboarding is now effective. Effective & payroll cutoff date: ${effectiveDate} (inclusive). Teaching assignments have been released${disabledAccount ? " and your teacher portal login has been disabled" : ""}.`,
    recordedAt: ctx.recordedAt,
    operator: ctx.operator,
    relatedId: `offboard-completed:${teacher.id}:${effectiveDate}`,
  });
  pushOffboardEvent(data, {
    type: "老师离职",
    content: `${reason}，离职生效及薪资结算时间 ${effectiveDate}（含当天）${disabledAccount ? "，已同步停用老师端登录账号" : ""}`,
    teacherId: teacher.id,
    today: ctx.today,
    recordedAt: ctx.recordedAt,
    operator: ctx.operator,
  });
  return { related, disabledAccount };
}

export function confirmTeacherOffboard(
  data: DemoState,
  teacher: Teacher,
  ctx: OffboardTransitionContext,
): { stage: "scheduled" | "completed"; canceledCount: number } {
  const offboarding = teacher.offboarding!;
  const effectiveDate = offboarding.effectiveDate;
  teacher.payrollEndDate = effectiveDate;
  const canceled = cancelTeacherLessonsAfterEffectiveDate(
    data,
    teacher,
    effectiveDate,
    ctx,
  );
  const hasLessonOnOrBefore = data.lessons.some(
    (l) =>
      l.teacherId === teacher.id &&
      l.date <= effectiveDate &&
      isUnstartedBooking(l, ctx.nowMs),
  );
  const reachedCutoff =
    ctx.today > effectiveDate ||
    (ctx.today === effectiveDate && !hasLessonOnOrBefore);
  if (reachedCutoff) {
    finalizeTeacherOffboard(data, teacher, ctx);
    return { stage: "completed", canceledCount: canceled.length };
  }
  teacher.status = "待离职";
  offboarding.status = "scheduled";
  offboarding.confirmedAt ||= ctx.recordedAt;
  pushOffboardTeacherMessage(data, {
    teacherId: teacher.id,
    title: "离职申请已确认生效",
    titleEn: "Offboarding Scheduled",
    body: `您的离职前置手续已完成，离职生效及薪资结算截止时间为 ${effectiveDate}（含当天）。${effectiveDate} 之后的课程已取消，${effectiveDate} 及之前的既有课程照常进行，到期后将正式离职。`,
    bodyEn: `Offboarding prerequisites are complete. Effective & payroll cutoff date: ${effectiveDate} (inclusive). Lessons after ${effectiveDate} have been cancelled, while existing lessons on or before ${effectiveDate} will continue as scheduled.`,
    recordedAt: ctx.recordedAt,
    operator: ctx.operator,
    relatedId: `offboard-scheduled:${teacher.id}:${offboarding.requestedAt}:${effectiveDate}`,
  });
  pushOffboardEvent(data, {
    type: "老师离职生效待到期",
    content: `学员通知已全部完成，将于 ${effectiveDate} 结束后正式离职（本次取消生效日后 ${canceled.length} 节课程）`,
    teacherId: teacher.id,
    today: ctx.today,
    recordedAt: ctx.recordedAt,
    operator: ctx.operator,
  });
  return { stage: "scheduled", canceledCount: canceled.length };
}

export function processDueTeacherOffboardings(
  data: DemoState,
  nowMs = operationsNow(),
  getProgress?: ScheduleProgressLookup,
): DemoState {
  const today = new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dueIds = data.teachers
    .filter(
      (t) =>
        t.status === "待离职" &&
        t.offboarding?.status === "scheduled" &&
        today > t.offboarding.effectiveDate,
    )
    .map((t) => t.id);
  if (!dueIds.length) return data;
  const next = structuredClone(data);
  const recordedAt = new Date(nowMs).toISOString();
  for (const teacherId of dueIds) {
    const teacher = next.teachers.find((t) => t.id === teacherId);
    if (!teacher) continue;
    finalizeTeacherOffboard(next, teacher, {
      nowMs,
      today,
      recordedAt,
      operator: "系统",
      getProgress,
    });
  }
  return next;
}

export function refreshOffboardRebooking(data: DemoState) {
  for (const task of data.tasks) {
    if (!task.rebooking) continue;
    const complete = task.rebooking.slots.every((slot) =>
      data.lessons.some(
        (l) =>
          l.id === slot.lessonId &&
          l.status !== "已取消" &&
          (!l.syncState || l.syncState === "completed"),
      ),
    );
    task.status = complete ? "已完成" : "待处理";
    task.result = complete ? "已完成离职老师对应课程的重新安排" : "";
    task.completedAt = complete
      ? task.completedAt || new Date(operationsNow()).toISOString()
      : "";
    if (complete) {
      task.completedBy = "系统";
      const student = data.students.find((s) => s.id === task.studentId)!;
      if (student.status === "待排课") student.status = "在读";
    }
  }
}
