import { createHash } from "node:crypto";
import { applyClassInfoEvent } from "./class-info";
import { z } from "zod";
import { Transaction, readState, writeState } from "../store";
import { transition } from "../../../../packages/shared/src/domain";
import { hasFinalPayrollAttendance, rememberLessonPay } from "../../../../packages/shared/src/halfMonthPayroll";
import { bothAttendedInClassIn, cancellationAttendanceConflict } from "../../../../packages/shared/src/lessonAttendance";
import {
  CLASSIN_NETWORK_ABNORMAL_THRESHOLD,
  isNetworkDisconnectReason,
  parseClassInNetPayload,
  summarizeNetworkReports,
} from "../../../../packages/shared/src/classInNetwork";
import type { Feedback, Lesson } from "../../../../packages/shared/src/model";
import { addDays } from "../../../../packages/shared/src/model";

const eventSchema = z.object({
  Cmd: z.union([z.string(), z.number()]), ClassID: z.coerce.string(),
  CourseID: z.coerce.string(), ActionTime: z.coerce.number().optional(),
}).passthrough();
const memberSchema = z.object({
  Uid: z.coerce.string(),
  AttendanceTime: z.number().optional(),
  FirstInTime: z.number().optional(),
  LastOutTime: z.number().optional(),
  Identity: z.number().optional(),
  FirstInDevice: z.coerce.number().int().optional(),
});
const clock = (seconds: number) => new Date(seconds * 1000 + 8 * 3600000).toISOString().slice(11, 16);

const GRACE_SECONDS = 5;
const ABSENCE_LIMIT_SECONDS = 600;
const TEACHER_SEVERE_EARLY_SECONDS = 300;
type AttendanceTag = NonNullable<Lesson["teacherAttendance"]>[number];
type ParsedMemberFact = {
  person: "老师" | "学员";
  issue: string;
  tags: AttendanceTag[];
  first: string;
  last: string;
  firstSec?: number;
  lastSec?: number;
  lateSec: number;
  earlySec: number;
  lateMinutes?: number;
  earlyMinutes?: number;
  minutes?: number;
  entered: boolean;
};

function summaryFact(
  person: "老师" | "学员",
  uid: string,
  data: z.infer<typeof memberSchema>[],
  start: number,
  end: number,
  absentFromRoll = false,
): ParsedMemberFact {
  const members = data.filter(m => m.Uid === uid);
  const pending = (issue: string): ParsedMemberFact => ({
    person,
    issue: person + issue,
    tags: ["待核实"],
    first: "",
    last: "",
    lateSec: 0,
    earlySec: 0,
    entered: false,
  });
  const absent: ParsedMemberFact = {
    person,
    issue: "",
    tags: ["缺席"],
    first: "",
    last: "",
    lateSec: 0,
    earlySec: 0,
    entered: false,
  };
  if (!members.length) return absentFromRoll ? absent : pending("缺少考勤摘要");
  const [member] = members;
  if (members.length !== 1 || member.Identity !== (person === "老师" ? 3 : 1))
    return pending("的摘要成员身份不一致");
  const { FirstInTime: first, LastOutTime: last, AttendanceTime: seconds } = member;
  if (seconds === 0 && !first && !last) return absent;
  if (seconds === undefined || first === undefined || last === undefined)
    return pending("考勤数据缺失：缺少出勤时长或进出时间");
  if (seconds <= 0 || first <= 0 || last - first < seconds)
    return pending("的出勤时长与进出记录矛盾");
  const rawLate = Math.max(0, first - start);
  const rawEarly = Math.max(0, end - last);
  const lateSec = rawLate > GRACE_SECONDS ? rawLate : 0;
  const earlySec = rawEarly > GRACE_SECONDS ? rawEarly : 0;
  const lateMinutes = lateSec ? Math.ceil(lateSec / 60) : 0;
  const earlyMinutes = earlySec ? Math.ceil(earlySec / 60) : 0;
  const tags: AttendanceTag[] = [];
  let exceptionMinutes: number | undefined;
  if (person === "老师") {
    if (lateSec >= ABSENCE_LIMIT_SECONDS) {
      tags.push("缺席");
    } else if (earlySec >= TEACHER_SEVERE_EARLY_SECONDS) {
      // 老师早退 >= 5 分钟：归入「课中异常-老师早退」（不判缺席，返学员课时，不计薪）
      tags.push("早退");
      exceptionMinutes = earlyMinutes;
    } else if (lateSec > 0) {
      // 迟到判定 > 轻微早退：同时迟到与轻微早退时，只显示迟到并仅按迟到扣款
      tags.push("迟到");
      exceptionMinutes = lateMinutes;
    } else if (earlySec > 0) {
      tags.push("早退");
      exceptionMinutes = earlyMinutes;
    } else {
      tags.push("正常");
      exceptionMinutes = 0;
    }
  } else {
    if (lateSec >= ABSENCE_LIMIT_SECONDS) {
      tags.push("缺席");
    } else {
      if (lateSec > 0) tags.push("迟到");
      if (earlySec > 0) tags.push("早退");
      if (!tags.length) tags.push("正常");
      exceptionMinutes = lateMinutes + earlyMinutes;
    }
  }
  return {
    person,
    issue: "",
    tags,
    first: clock(first),
    last: clock(last),
    firstSec: first,
    lastSec: last,
    lateSec,
    earlySec,
    lateMinutes,
    earlyMinutes,
    minutes: exceptionMinutes,
    entered: true,
  };
}

function fallbackEventKey(input: unknown): string {
  if (input && typeof input === "object" && "_id" in input && typeof (input as { _id?: unknown })._id === "string") {
    return String((input as { _id: string })._id);
  }
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function updateLessonDeviceAndSummary(
  lesson: Lesson,
  role: "teacher" | "student",
  device?: number,
): Lesson {
  if (device === undefined || !Number.isFinite(device)) return lesson;
  const next: Lesson = {
    ...lesson,
    ...(role === "teacher" ? { classInTeacherDevice: device } : { classInStudentDevice: device }),
  };
  if (next.classInNetworkSummary) {
    next.classInNetworkSummary = {
      ...next.classInNetworkSummary,
      ...(role === "teacher" ? { teacherDevice: device } : { studentDevice: device }),
    };
  }
  return next;
}

function isLessonActiveForInClassAlert(lesson: Lesson, eventTimeSec: number): boolean {
  if (lesson.status === "已取消" || lesson.status === "已完成" || lesson.status === "缺席") {
    return false;
  }
  const endMs =
    Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) + lesson.duration * 60_000;
  return Number.isFinite(endMs) && eventTimeSec * 1000 < endMs;
}

function mergeNetworkAlertSides(
  existing: Lesson["networkAlertSides"],
  additions: ("老师" | "学员")[],
): ("老师" | "学员")[] {
  const set = new Set<"老师" | "学员">(existing ?? []);
  for (const side of additions) set.add(side);
  return [...set];
}

export async function applyClassInEvent(tx: Transaction, input: unknown, eventKey?: string) {
  const command = z.object({Cmd:z.union([z.string(),z.number()])}).parse(input).Cmd;
  if (command === "Test" || command === "test") return null;
  if (["eeoCourseInfoChange","eeoClassInfoChange","eeoCourseStudentChange","eeoClassStudentChange"].includes(String(command))) return applyClassInfoEvent(tx,input);
  const event = eventSchema.parse(input);
  const mapping = await tx.classInLesson.findFirst({ where: { courseId: event.CourseID, classId: event.ClassID } });
  if (!mapping) return "待关联外部课节";
  const before = await readState(tx);
  let state = before;
  let lesson = before.lessons.find(item => item.id === mapping.lessonId);
  if (!lesson) return "本地课节不存在";
  if (lesson.status === "已取消" && event.Cmd !== "Attendance") return null;
  const manualAttendance =
    lesson.outcome?.source === "manual" ||
    !!lesson.incident ||
    !!lesson.attendanceFinal?.老师 ||
    !!lesson.attendanceFinal?.学员;
  if (!mapping.teacherUid || !mapping.studentUid) {
    if (event.Cmd === "Attendance" && lesson.status !== "已取消" && !manualAttendance && !hasFinalPayrollAttendance(lesson)) {
      const nextLesson: Lesson = {
        ...lesson,
        classInAttendanceReceived: true,
        classInAttendanceIssue: "课节的 ClassIn 师生账号尚未关联，无法核对最终考勤",
        ...(lesson.status === "未开始" ? { status: "待确认" as const } : {}),
      };
      const nextState = {
        ...before,
        lessons: before.lessons.map(item => item.id === nextLesson.id ? nextLesson : item),
      };
      await writeState(tx, nextState, before);
    }
    return "待关联外部课节";
  }
  if (String(event.Cmd) === "67371107") {
    const entry = z.object({
      UID: z.coerce.string(),
      Identity: z.number(),
      ActionTime: z.number(),
      Device: z.coerce.number().int().optional(),
    }).parse(input);
    const person = entry.Identity === 3 && entry.UID === mapping.teacherUid ? "老师" :
      entry.Identity === 1 && entry.UID === mapping.studentUid ? "学员" : null;
    if (!person) return "回调成员与课节身份不匹配";
    const role: "teacher" | "student" = person === "老师" ? "teacher" : "student";
    if (!manualAttendance && !lesson.classInAttendanceReceived) {
      state = transition(state, { type: "lesson.attendance", id: lesson.id, person, result: "到堂", at: new Date(entry.ActionTime * 1000).toISOString(), operator: "ClassIn 回调" }).data;
    }
    if (entry.Device !== undefined) {
      const targetLessonId = lesson.id;
      state = {
        ...state,
        lessons: state.lessons.map(item =>
          item.id === targetLessonId ? updateLessonDeviceAndSummary(item, role, entry.Device) : item,
        ),
      };
    } else if (manualAttendance || lesson.classInAttendanceReceived) {
      return null;
    }
  } else if (String(event.Cmd) === "67371111") {
    const exit = z.object({
      UID: z.coerce.string(),
      Identity: z.coerce.number().optional(),
      ClientID: z.coerce.number().int().optional(),
      Reason: z.coerce.number().int(),
      ActionTime: z.coerce.number(),
    }).parse(input);
    const role = exit.UID === mapping.teacherUid ? "teacher" : exit.UID === mapping.studentUid ? "student" : null;
    if (!role) return null;
    const id = eventKey || fallbackEventKey(input);
    const exitModel = (tx as unknown as {
      classInClassroomExit?: {
        upsert: (args: unknown) => Promise<unknown>;
        findMany: (args: unknown) => Promise<Array<{ role: string; reason: number }>>;
      };
    }).classInClassroomExit;
    if (exitModel?.upsert) {
      await exitModel.upsert({
        where: { id },
        create: {
          id,
          lessonId: lesson.id,
          courseId: event.CourseID,
          classId: event.ClassID,
          uid: exit.UID,
          role,
          clientId: exit.ClientID ?? 0,
          actionTime: exit.ActionTime,
          reason: exit.Reason,
        },
        update: {
          clientId: exit.ClientID ?? 0,
          actionTime: exit.ActionTime,
          reason: exit.Reason,
        },
      });
    }
    const shouldCheckNetworkDisconnect =
      isNetworkDisconnectReason(exit.Reason) &&
      isLessonActiveForInClassAlert(lesson, exit.ActionTime);
    if ((lesson.classInNetworkSummary || shouldCheckNetworkDisconnect) && exitModel?.findMany) {
      const exits = await exitModel.findMany({ where: { lessonId: lesson.id } });
      let updatedSummary = lesson.classInNetworkSummary;
      if (lesson.classInNetworkSummary) {
        const reportModel = (tx as unknown as {
          classInNetworkReport?: {
            findMany: (args: unknown) => Promise<Array<{ role: string; isIssue: boolean; actionTime: number; reportTime: number }>>;
          };
        }).classInNetworkReport;
        if (reportModel?.findMany) {
          const reports = await reportModel.findMany({ where: { lessonId: lesson.id } });
          updatedSummary =
            summarizeNetworkReports(reports, exits, {
              teacherDevice: lesson.classInTeacherDevice,
              studentDevice: lesson.classInStudentDevice,
            }) ?? lesson.classInNetworkSummary;
        }
      }
      const roleLabel: "老师" | "学员" = role === "teacher" ? "老师" : "学员";
      const disconnectCount = exits.filter(
        (item) => item.role === role && isNetworkDisconnectReason(item.reason),
      ).length;
      const triggerNetworkAlert = shouldCheckNetworkDisconnect && disconnectCount >= 2;
      if (updatedSummary !== lesson.classInNetworkSummary || triggerNetworkAlert) {
        const nextSides = triggerNetworkAlert
          ? mergeNetworkAlertSides(lesson.networkAlertSides, [roleLabel])
          : lesson.networkAlertSides;
        const nextAlertAt = triggerNetworkAlert
          ? lesson.networkAlertAt || new Date(exit.ActionTime * 1000).toISOString()
          : lesson.networkAlertAt;
        state = {
          ...before,
          lessons: before.lessons.map(item =>
            item.id === lesson!.id
              ? {
                  ...item,
                  ...(updatedSummary ? { classInNetworkSummary: updatedSummary } : {}),
                  ...(nextAlertAt ? { networkAlertAt: nextAlertAt } : {}),
                  ...(nextSides?.length ? { networkAlertSides: nextSides } : {}),
                }
              : item,
          ),
        };
      }
    }
    if (state === before) return null;
  } else if (event.Cmd === "Attendance") {
    if (hasFinalPayrollAttendance(lesson) || (manualAttendance && lesson.status !== "已取消")) return null;
    if (lesson.status === "已取消" && lesson.classInAttendanceReceived &&
      (!lesson.classInAttendanceIssue || lesson.classInAttendanceIssue === cancellationAttendanceConflict)) return null;
    const summary = z.object({ ClassEndTime: z.number(), Data: z.array(memberSchema) }).parse(input);
    const observedAt = event.ActionTime ?? summary.ClassEndTime;
    if (lesson.classInSummaryAt !== undefined && observedAt < lesson.classInSummaryAt) return null;
    const start = Date.parse(lesson.date + "T" + lesson.time + ":00+08:00") / 1000;
    const end = start + lesson.duration * 60;
    const teacher = summaryFact("老师", mapping.teacherUid, summary.Data, start, end);
    // The final roll of a one-to-one class may contain only its attending teacher.
    const teacherOnly = !teacher.issue && teacher.entered && summary.Data.length === 1;
    const student = summaryFact("学员", mapping.studentUid, summary.Data, start, end, teacherOnly);
    let studentAbsentByRule = false;
    if (!teacher.issue && !student.issue) {
      const teacherAbsentOnEntry =
        !teacher.entered || teacher.lateSec >= ABSENCE_LIMIT_SECONDS;
      const teacherWaitedFullWindow =
        !teacherAbsentOnEntry &&
        (teacher.lastSec ?? 0) >= start + ABSENCE_LIMIT_SECONDS;
      if (
        !teacherAbsentOnEntry &&
        student.entered &&
        student.lateSec >= ABSENCE_LIMIT_SECONDS
      ) {
        const overlap = (teacher.lastSec ?? 0) >= (student.firstSec ?? Infinity);
        if (overlap) {
          const sTags: AttendanceTag[] = [];
          if (student.lateSec > 0) sTags.push("迟到");
          if (student.earlySec > 0) sTags.push("早退");
          if (!sTags.length) sTags.push("正常");
          student.tags = sTags;
        } else if (teacherWaitedFullWindow) {
          student.tags = ["缺席"];
          studentAbsentByRule = true;
        } else {
          // 老师未等满 10 分钟便提前离场，不得将学员判定为缺席
          const sTags: AttendanceTag[] = [];
          if (student.lateSec > 0) sTags.push("迟到");
          if (student.earlySec > 0) sTags.push("早退");
          if (!sTags.length) sTags.push("正常");
          student.tags = sTags;
        }
      }
      if (
        !teacherAbsentOnEntry &&
        !teacherWaitedFullWindow &&
        student.tags.includes("缺席")
      ) {
        // 老师未履约等满 10 分钟（无论学员是否迟到入室或未入室），不得优先归责学员缺席
        student.tags = student.entered
          ? [
              ...(student.lateSec > 0 ? (["迟到"] as AttendanceTag[]) : []),
              ...(student.earlySec > 0 ? (["早退"] as AttendanceTag[]) : []),
              ...(student.lateSec <= 0 && student.earlySec <= 0
                ? (["正常"] as AttendanceTag[])
                : []),
            ]
          : ["待核实"];
        studentAbsentByRule = false;
      }
      if (student.tags.includes("缺席") && teacherWaitedFullWindow) {
        teacher.earlySec = 0;
        teacher.earlyMinutes = 0;
        const tTags: AttendanceTag[] = [];
        if (teacher.lateSec > 0) tTags.push("迟到");
        if (!tTags.length) tTags.push("正常");
        teacher.tags = tTags;
        teacher.minutes = teacher.lateMinutes ?? 0;
      }
      if (teacher.tags.includes("缺席")) {
        studentAbsentByRule = false;
      }
    }
    const facts = [teacher, student];
    const issues = facts.map(fact => fact.issue).filter(Boolean);
    lesson = {
      ...lesson,
      ...(lesson.attendanceUpdates ? { attendanceUpdates: { ...lesson.attendanceUpdates } } : {}),
    };
    state = {
      ...before,
      lessons: before.lessons.map(item => item.id === lesson!.id ? lesson! : item),
      ...(before.lessonPayBasis ? { lessonPayBasis: { ...before.lessonPayBasis } } : {}),
    };
    for (const fact of facts) {
      const isTeacher = fact.person === "老师";
      const inKey = isTeacher ? "teacherIn" : "studentIn";
      const tagsKey = isTeacher ? "teacherAttendance" : "studentAttendance";
      if (fact.tags.includes("缺席") && !fact.entered && lesson.attendanceUpdates?.[fact.person] && lesson[inKey]) {
        issues.push(fact.person + "已有到堂记录，与摘要缺席矛盾");
        lesson[tagsKey] = ["待核实"];
      } else {
        lesson[tagsKey] = fact.tags;
        // A partial summary must preserve any earlier realtime entry for reconciliation.
        if (!fact.issue) lesson[inKey] = fact.first;
      }
      lesson[isTeacher ? "teacherOut" : "studentOut"] = fact.last;
    }
    const teacherMember = summary.Data.find(m => m.Uid === mapping.teacherUid);
    const studentMember = summary.Data.find(m => m.Uid === mapping.studentUid);
    if (teacherMember?.FirstInDevice !== undefined) {
      Object.assign(lesson, updateLessonDeviceAndSummary(lesson, "teacher", teacherMember.FirstInDevice));
    }
    if (studentMember?.FirstInDevice !== undefined) {
      Object.assign(lesson, updateLessonDeviceAndSummary(lesson, "student", studentMember.FirstInDevice));
    }
    lesson.classInAttendanceReceived = true;
    lesson.classInSummaryAt = observedAt;
    if (teacher.minutes === undefined) delete lesson.classInTeacherExceptionMinutes;
    else lesson.classInTeacherExceptionMinutes = teacher.minutes;
    if (teacher.lateMinutes === undefined) delete lesson.classInTeacherLateMinutes;
    else lesson.classInTeacherLateMinutes = teacher.lateMinutes;
    if (teacher.earlyMinutes === undefined) delete lesson.classInTeacherEarlyMinutes;
    else lesson.classInTeacherEarlyMinutes = teacher.earlyMinutes;
    if (teacher.entered) {
      lesson.classInTeacherLateSeconds = teacher.lateSec;
      lesson.classInTeacherEarlySeconds = teacher.earlySec;
    } else {
      delete lesson.classInTeacherLateSeconds;
      delete lesson.classInTeacherEarlySeconds;
    }
    if (student.entered) lesson.classInStudentLateSeconds = student.lateSec;
    else delete lesson.classInStudentLateSeconds;
    if (studentAbsentByRule) lesson.classInStudentAbsentByRule = true;
    else delete lesson.classInStudentAbsentByRule;
    if (issues.length) lesson.classInAttendanceIssue = issues.join("；");
    else delete lesson.classInAttendanceIssue;
    if (lesson.status === "已取消") {
      if (!bothAttendedInClassIn(lesson)) return null;
      lesson.classInAttendanceIssue = cancellationAttendanceConflict;
    } else if (lesson.status === "未开始") lesson.status = "待确认";
    if (lesson.classInAttendanceIssue && lesson.status !== "已取消") {
      lesson.attendance = "待核实";
    }
    if (!lesson.classInAttendanceIssue) {
      lesson.attendance = "正常";
      const absentTargets = facts.filter((fact) => fact.tags.includes("缺席"));
      for (const fact of absentTargets) {
        const prevUpdateIso = lesson.attendanceUpdates?.[fact.person];
        const prevUpdateMs = prevUpdateIso ? Date.parse(prevUpdateIso) : 0;
        const authoritativeAtMs = Math.max(
          summary.ClassEndTime * 1000,
          (event.ActionTime ?? 0) * 1000,
          Number.isFinite(prevUpdateMs) && prevUpdateMs > 0
            ? prevUpdateMs + 1000
            : 0,
        );
        state = transition(state, {
          type: "lesson.attendance",
          id: lesson.id,
          person: fact.person,
          result: "缺席",
          at: new Date(authoritativeAtMs).toISOString(),
          operator: "ClassIn 回调",
        }).data;
        lesson = state.lessons.find((item) => item.id === mapping.lessonId)!;
      }
      if (
        !absentTargets.length &&
        lesson.status === "待确认" &&
        teacher.earlySec >= TEACHER_SEVERE_EARLY_SECONDS &&
        !lesson.autoSettlementPaused
      ) {
        state = transition(state, {
          type: "lesson.resolve",
          ids: [lesson.id],
          decision: "不扣",
          outcomeCode: "in_teacher_early",
          minutes: teacher.earlyMinutes,
          reason:
            "课程已结束且收到 ClassIn 最终考勤，按「课中-老师早退」自动判定（不扣课）",
          operator: "系统自动判定",
        }).data;
        lesson = state.lessons.find((item) => item.id === mapping.lessonId)!;
      }
      if (hasFinalPayrollAttendance(lesson)) {
        if (!state.lessonPayBasis || state.lessonPayBasis === before.lessonPayBasis) {
          state = { ...state, lessonPayBasis: state.lessonPayBasis ? { ...state.lessonPayBasis } : {} };
        }
        rememberLessonPay(state, lesson, new Date().toISOString());
      }
    }
  } else if (event.Cmd === "End") {
    if (lesson.status === "未开始") {
      const updatedLesson: Lesson = { ...lesson, status: "待确认" };
      state = {
        ...before,
        lessons: before.lessons.map(item => item.id === updatedLesson.id ? updatedLesson : item),
      };
    }
  } else if (event.Cmd === "Rating") {
    const rating = z.object({
      TUID: z.coerce.string(),
      Comments: z.record(
        z.object({
          S2T: z
            .object({
              Score: z.coerce.number().int().min(1).max(5),
              Comment: z.string().nullish().transform((v) => v ?? ""),
            })
            .optional(),
        }),
      ),
    }).parse(input);
    if (rating.TUID !== mapping.teacherUid) return "评价老师与课节不匹配";
    const comment = rating.Comments[mapping.studentUid || ""]?.S2T;
    if (!comment) return "评价未包含本节学员对老师的评分";
    const grade = ["", "一星", "二星", "三星", "四星", "五星"][comment.Score];
    const isLowStar = comment.Score <= 2;
    const ratingLabel: "好评" | "中评" | "差评" = isLowStar
      ? "差评"
      : comment.Score === 5
        ? "好评"
        : "中评";
    const trimmedComment = comment.Comment.trim();
    const content = trimmedComment || `ClassIn ${comment.Score} 星评价`;
    const feedbackDate = event.ActionTime
      ? new Date(event.ActionTime * 1000 + 8 * 3600_000).toISOString().slice(0, 10)
      : lesson.date;
    const ratedAt = event.ActionTime
      ? new Date(event.ActionTime * 1000).toISOString()
      : new Date().toISOString();
    const studentObj = before.students.find((item) => item.id === lesson!.studentId);
    const teacherObj = before.teachers.find((item) => item.id === lesson!.teacherId);
    const existingIndex = before.feedback.findIndex(
      (item) =>
        item.lessonId === lesson!.id &&
        item.studentId === lesson!.studentId &&
        (item.entrySource === "classin" ||
          item.followUps.some((fu) => fu.operator === "ClassIn 回调")),
    );
    if (existingIndex >= 0) {
      const existing = before.feedback[existingIndex];
      const nextFollowUp: Feedback["followUps"][number] = {
        id: crypto.randomUUID(),
        date: ratedAt,
        operator: "ClassIn 回调",
        section: "反馈资料",
        content: `更新 ClassIn ${grade}评价${trimmedComment ? `：${trimmedComment}` : ""}`,
      };
      let updated: Feedback = {
        ...existing,
        entrySource: "classin",
        grade,
        classInScore: comment.Score,
        classInComment: trimmedComment,
        content,
        date: feedbackDate,
        followUps: [...existing.followUps, nextFollowUp],
      };
      if (existing.autoArchived) {
        if (isLowStar) {
          updated = {
            ...updated,
            rating: "差评",
            status: "待处理",
            customerProgress: "未处理",
            autoArchived: false,
            createdAt: ratedAt,
            completedAt: undefined,
            completedBy: undefined,
            completedByAccountId: undefined,
            completedByRoleId: undefined,
            repeat: before.feedback.some(
              (other) =>
                other.id !== existing.id &&
                other.studentId === existing.studentId &&
                other.teacherId === existing.teacherId &&
                other.rating === "差评" &&
                other.date >= addDays(feedbackDate, -7) &&
                other.date <= feedbackDate,
            ),
          };
        } else {
          updated = {
            ...updated,
            rating: ratingLabel,
            status: "已完成",
            autoArchived: true,
          };
        }
      } else if (!existing.tmResult) {
        updated = {
          ...updated,
          rating: ratingLabel,
          repeat:
            ratingLabel === "差评"
              ? before.feedback.some(
                  (other) =>
                    other.id !== existing.id &&
                    other.studentId === existing.studentId &&
                    other.teacherId === existing.teacherId &&
                    other.rating === "差评" &&
                    other.date >= addDays(feedbackDate, -7) &&
                    other.date <= feedbackDate,
                )
              : false,
        };
      }
      state = {
        ...before,
        feedback: before.feedback.map((item, idx) =>
          idx === existingIndex ? updated : item,
        ),
      };
    } else {
      state = transition(before, {
        type: "feedback.create",
        feedback: {
          studentId: lesson.studentId,
          teacherId: lesson.teacherId,
          lessonId: lesson.id,
          date: feedbackDate,
          owner: studentObj?.owner || "",
          source: studentObj?.project || "",
          teacherName: teacherObj?.name || "",
          so: teacherObj?.so || "",
          stage: "",
          grade,
          categories: [],
          rating: ratingLabel,
          content,
          screenshots: [],
        },
        entrySource: "classin",
        autoArchived: !isLowStar,
        classInScore: comment.Score,
        classInComment: trimmedComment,
        createdAt: ratedAt,
        operator: "ClassIn 回调",
      }).data;
    }
  } else if (event.Cmd === "Net") {
    const network = z.object({
      UID: z.coerce.string(),
      ActionTime: z.coerce.number().optional(),
      Data: z.record(z.unknown()),
    }).parse(input);
    const role = network.UID === mapping.teacherUid ? "teacher" : network.UID === mapping.studentUid ? "student" : null;
    if (!role) return "网络报告成员与课节不匹配";
    const parsed = parseClassInNetPayload(network.Data, network.ActionTime ?? event.ActionTime ?? Math.floor(Date.now() / 1000));
    const id = eventKey || fallbackEventKey(input);
    const reportRow = {
      id,
      lessonId: lesson.id,
      courseId: event.CourseID,
      classId: event.ClassID,
      uid: network.UID,
      role,
      ...parsed,
    };
    const reportModel = (tx as unknown as {
      classInNetworkReport?: {
        upsert: (args: unknown) => Promise<unknown>;
        findMany: (args: unknown) => Promise<Array<{ role: string; isIssue: boolean; actionTime: number; reportTime: number }>>;
      };
    }).classInNetworkReport;
    if (reportModel?.upsert) {
      await reportModel.upsert({
        where: { id },
        create: reportRow,
        update: reportRow,
      });
    }
    const exitModel = (tx as unknown as {
      classInClassroomExit?: {
        findMany: (args: unknown) => Promise<Array<{ role: string; reason: number }>>;
      };
    }).classInClassroomExit;
    const allReports = reportModel?.findMany
      ? await reportModel.findMany({ where: { lessonId: lesson.id } })
      : [reportRow];
    const allExits = exitModel?.findMany
      ? await exitModel.findMany({ where: { lessonId: lesson.id } })
      : [];
    const summary = summarizeNetworkReports(allReports, allExits, {
      teacherDevice: lesson.classInTeacherDevice,
      studentDevice: lesson.classInStudentDevice,
    });
    if (!summary) return null;
    const roleLabel = role === "teacher" ? "老师" : "学员";
    const issueCount = role === "teacher" ? summary.teacherIssueCount : summary.studentIssueCount;
    const shouldAddEvent =
      issueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD &&
      !before.events.some(
        (e) =>
          e.type === "网络报告待核实" &&
          e.relatedType === "lesson" &&
          e.relatedId === lesson!.id &&
          e.content.includes(roleLabel),
      );
    const alertSides: ("老师" | "学员")[] = [];
    if (summary.teacherIssueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD) {
      alertSides.push("老师");
    }
    if (summary.studentIssueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD) {
      alertSides.push("学员");
    }
    const eventTimeSec = parsed.actionTime || summary.updatedAt;
    const triggerInClassAlert =
      summary.status === "网络异常" &&
      alertSides.length > 0 &&
      isLessonActiveForInClassAlert(lesson, eventTimeSec);
    const nextAlertSides = triggerInClassAlert
      ? mergeNetworkAlertSides(lesson.networkAlertSides, alertSides)
      : lesson.networkAlertSides;
    const nextAlertAt = triggerInClassAlert
      ? lesson.networkAlertAt || new Date(eventTimeSec * 1000).toISOString()
      : lesson.networkAlertAt;

    state = {
      ...before,
      lessons: before.lessons.map(item =>
        item.id === lesson!.id
          ? {
              ...item,
              classInNetworkSummary: summary,
              ...(nextAlertAt ? { networkAlertAt: nextAlertAt } : {}),
              ...(nextAlertSides?.length ? { networkAlertSides: nextAlertSides } : {}),
            }
          : item,
      ),
      ...(shouldAddEvent
        ? {
            events: [
              {
                id: crypto.randomUUID(),
                studentId: lesson.studentId,
                teacherId: lesson.teacherId,
                date: new Date(parsed.actionTime * 1000 + 8 * 3_600_000)
                  .toISOString()
                  .slice(0, 10),
                recordedAt: new Date(parsed.actionTime * 1000).toISOString(),
                type: "网络报告待核实",
                content: `ClassIn 检测到${roleLabel}本节课出现 ${issueCount} 次糟糕/掉线网络上报，请按需核实。`,
                operator: "ClassIn 回调",
                relatedType: "lesson",
                relatedId: lesson.id,
              },
              ...before.events,
            ],
          }
        : {}),
    };
  } else {
    return "事件已保存，待实现业务映射：" + event.Cmd;
  }
  await writeState(tx, state, before);
  return null;
}

/**
 * 评估单条 ClassIn `Net` 回调是否为糟糕或掉线上报（`poor > 0 || notReach > 0`）。
 */
export function evaluateClassInNetworkReport(
  data: Record<string, unknown>,
): { abnormal: boolean; summary: string } {
  const parsed = parseClassInNetPayload(data);
  const reasons: string[] = [];
  if (parsed.isOffline) reasons.push(`掉线 ${parsed.notReach} 次`);
  if (parsed.isPoor) reasons.push(`糟糕 ${parsed.poor} 次`);
  return {
    abnormal: parsed.isIssue,
    summary: reasons.join("，"),
  };
}
