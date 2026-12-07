import { applyClassInfoEvent } from "./class-info";
import { z } from "zod";
import { Transaction, readState, writeState } from "../store";
import { transition } from "../../../../packages/shared/src/domain";
import { hasFinalPayrollAttendance, rememberLessonPay } from "../../../../packages/shared/src/halfMonthPayroll";
import { bothAttendedInClassIn, cancellationAttendanceConflict } from "../../../../packages/shared/src/lessonAttendance";
import type { Lesson } from "../../../../packages/shared/src/model";

const eventSchema = z.object({
  Cmd: z.union([z.string(), z.number()]), ClassID: z.coerce.string(),
  CourseID: z.coerce.string(), ActionTime: z.coerce.number().optional(),
}).passthrough();
const memberSchema = z.object({
  Uid: z.coerce.string(), AttendanceTime: z.number().optional(), FirstInTime: z.number().optional(), LastOutTime: z.number().optional(), Identity: z.number().optional(),
});
const clock = (seconds: number) => new Date(seconds * 1000 + 8 * 3600000).toISOString().slice(11, 16);

const GRACE_SECONDS = 5;
const ABSENCE_LIMIT_SECONDS = 600;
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
  if (lateSec > ABSENCE_LIMIT_SECONDS || earlySec > ABSENCE_LIMIT_SECONDS) {
    tags.push("缺席");
  } else {
    if (lateSec > 0) tags.push("迟到");
    if (earlySec > 0) tags.push("早退");
    if (!tags.length) tags.push("正常");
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
    minutes: tags.includes("缺席") ? undefined : lateMinutes + earlyMinutes,
    entered: true,
  };
}

export async function applyClassInEvent(tx: Transaction, input: unknown) {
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
  const manualAttendance = !!lesson.incident || !!lesson.attendanceFinal?.老师 || !!lesson.attendanceFinal?.学员;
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
    if (manualAttendance || lesson.classInAttendanceReceived) return null;
    const entry = z.object({ UID: z.coerce.string(), Identity: z.number(), ActionTime: z.number() }).parse(input);
    const person = entry.Identity === 3 && entry.UID === mapping.teacherUid ? "老师" :
      entry.Identity === 1 && entry.UID === mapping.studentUid ? "学员" : null;
    if (!person) return "回调成员与课节身份不匹配";
    state = transition(state, { type: "lesson.attendance", id: lesson.id, person, result: "到堂", at: new Date(entry.ActionTime * 1000).toISOString(), operator: "ClassIn 回调" }).data;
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
      const teacherAbsentOnEntry = !teacher.entered || teacher.lateSec > ABSENCE_LIMIT_SECONDS;
      if (!teacherAbsentOnEntry && student.entered && student.lateSec > ABSENCE_LIMIT_SECONDS) {
        const overlap = (teacher.lastSec ?? 0) >= (student.firstSec ?? Infinity);
        if (overlap) {
          const sTags: AttendanceTag[] = [];
          if (student.lateSec > 0) sTags.push("迟到");
          if (student.earlySec > ABSENCE_LIMIT_SECONDS) sTags.push("缺席");
          else if (student.earlySec > 0) sTags.push("早退");
          if (!sTags.length) sTags.push("正常");
          student.tags = sTags;
        } else if ((teacher.lastSec ?? 0) >= start + ABSENCE_LIMIT_SECONDS) {
          student.tags = ["缺席"];
          studentAbsentByRule = true;
        }
      }
      if (
        student.tags.includes("缺席") &&
        !teacherAbsentOnEntry &&
        (teacher.lastSec ?? 0) >= start + ABSENCE_LIMIT_SECONDS
      ) {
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
      const absentTargets = teacher.tags.includes("缺席") ? [teacher] : facts.filter(fact => fact.tags.includes("缺席"));
      for (const fact of absentTargets) {
        state = transition(state, { type: "lesson.attendance", id: lesson.id, person: fact.person, result: "缺席",
          at: new Date(summary.ClassEndTime * 1000).toISOString(), operator: "ClassIn 回调" }).data;
        lesson = state.lessons.find(item => item.id === mapping.lessonId)!;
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
    const rating = z.object({ TUID: z.coerce.string(), Comments: z.record(z.object({ S2T: z.object({ Score: z.number().int().min(1).max(5), Comment: z.string() }).optional() })) }).parse(input);
    if (rating.TUID !== mapping.teacherUid) return "评价老师与课节不匹配";
    const comment = rating.Comments[mapping.studentUid || ""]?.S2T;
    if (!comment) return "评价未包含本节学员对老师的评分";
    if (comment.Score !== 5 && comment.Score > 2) return "三星、四星评价待人工核实";
    state = transition(state, { type: "feedback.create", feedback: {
      studentId: lesson.studentId, teacherId: lesson.teacherId, lessonId: lesson.id,
      rating: comment.Score === 5 ? "好评" : "差评", category: "",
      content: comment.Comment || ("ClassIn " + comment.Score + " 星评价"),
    }, operator: "ClassIn 回调" }).data;
    const firstFeedback = { ...state.feedback[0], grade: ["", "一星", "二星", "三星", "四星", "五星"][comment.Score] };
    state = { ...state, feedback: [firstFeedback, ...state.feedback.slice(1)] };
  } else if (event.Cmd === "Net") {
    const network = z.object({ UID: z.coerce.string(), ActionTime: z.number(), Data: z.record(z.unknown()) }).parse(input);
    if (network.UID !== mapping.teacherUid && network.UID !== mapping.studentUid) return "网络报告成员与课节不匹配";
    const evaluation = evaluateClassInNetworkReport(network.Data);
    if (!evaluation.abnormal) return null;
    const roleLabel = network.UID === mapping.teacherUid ? "老师" : "学员";
    const targetLessonId = lesson.id;
    if (
      before.events.some(
        (e) =>
          e.type === "网络报告待核实" &&
          e.relatedType === "lesson" &&
          e.relatedId === targetLessonId &&
          e.content.includes(roleLabel),
      )
    ) {
      return null;
    }
    state = {
      ...before,
      events: [
        {
          id: crypto.randomUUID(), studentId: lesson.studentId, teacherId: lesson.teacherId,
          date: new Date(network.ActionTime * 1000).toISOString(), type: "网络报告待核实",
          content: `ClassIn 检测到${roleLabel}网络异常（${evaluation.summary}），需核实后判定责任。`, operator: "ClassIn 回调",
          relatedType: "lesson", relatedId: lesson.id,
        },
        ...before.events,
      ],
    };
  } else {
    return "事件已保存，待实现业务映射：" + event.Cmd;
  }
  await writeState(tx, state, before);
  return null;
}

/**
 * 评估 ClassIn `Net` 回调里的网络质量指标，过滤正常心跳并提炼异常摘要。
 */
export function evaluateClassInNetworkReport(
  data: Record<string, unknown>,
): { abnormal: boolean; summary: string } {
  const num = (key: string) => {
    const value = data[key];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  };
  const total = num("total");
  const poor = num("poor");
  const bad = num("bad");
  const notReach = num("notReach");
  const loss = num("loss");
  const udpTotalPkts = num("udpTotalPkts");
  const avgDelay = num("avgDelay");
  const tcpTotal = num("tcpTotal");
  const tcpPoor = num("tcpPoor");
  const tcpBad = num("tcpBad");
  const tcpNotReach = num("tcpNotReach");
  const tcpAvgDelay = num("tcpAvgDelay");

  const udpDegradedRatio = total > 0 ? (poor + bad + notReach) / total : 0;
  const tcpDegradedRatio =
    tcpTotal > 0 ? (tcpPoor + tcpBad + tcpNotReach) / tcpTotal : 0;
  const udpBadRatio = total > 0 ? (bad + notReach) / total : 0;
  const lossBase = udpTotalPkts > 0 ? udpTotalPkts : total;
  const lossRatio = lossBase > 0 ? loss / lossBase : 0;

  const disconnected = notReach + tcpNotReach;
  const degradedCount = poor + bad + tcpPoor + tcpBad;
  const maxDelay = Math.max(avgDelay, tcpAvgDelay);

  const reasons: string[] = [];
  if (disconnected > 0) reasons.push(`断连 ${disconnected} 次`);
  if (loss >= 5 && lossRatio >= 0.1) {
    reasons.push(`丢包 ${loss}（${Math.round(lossRatio * 100)}%）`);
  }
  if (
    udpDegradedRatio >= 0.2 ||
    tcpDegradedRatio >= 0.2 ||
    udpBadRatio >= 0.1
  ) {
    reasons.push(`较差/弱网 ${degradedCount} 次`);
  }
  if (maxDelay >= 300) reasons.push(`平均延迟 ${maxDelay}ms`);

  return {
    abnormal: reasons.length > 0,
    summary: reasons.join("，"),
  };
}
