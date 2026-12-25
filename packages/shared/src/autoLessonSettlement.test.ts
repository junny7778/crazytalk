import { beforeEach, describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { autoSettleLessons } from "./autoLessonSettlement";
import {
  DEFAULT_REQUIRE_POST_CLASS_PHOTO,
  isAwaitingAttendanceReceipt,
  lessonAttendanceBlocker,
  pendingConfirmationReasons,
} from "./lessonAttendance";
import { transition } from "./domain";
import type { DemoState } from "./model";
let data: DemoState;
const now = Date.parse("2026-11-05T20:00:00+08:00");
beforeEach(() => {
  data = createSeed();
  data.lessons = [data.lessons[0]];
  Object.assign(data.lessons[0], {
    status: "待确认",
    deducted: false,
    date: "2026-11-05",
    time: "19:00",
    duration: 25,
    attendance: "正常",
    teacherAttendance: ["正常"],
    studentAttendance: ["正常"],
    confirmedUnits: 1.5,
  });
});
describe("正常课程自动扣课", () => {
  it("按配置扣课并记录流水，重复执行不重复扣除", () => {
    const lesson = data.lessons[0];
    lesson.note = "";
    const student = data.students.find((s) => s.id === lesson.studentId)!;
    const result = autoSettleLessons(data, now);
    expect(result.lessons[0]).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1.5,
      note: "",
    });
    expect(result.events[0]).toMatchObject({
      type: "确认上课",
      relatedType: "lesson",
      relatedId: lesson.id,
      operator: "系统自动扣课",
    });
    expect(result.students.find((s) => s.id === student.id)!.balance).toBe(
      student.balance - 1.5,
    );
    expect(result.credits[0]).toMatchObject({
      lessonId: lesson.id,
      units: -1.5,
      operator: "系统自动扣课",
    });
    expect(autoSettleLessons(result, now)).toBe(result);
  });
  it.each(["未开始", "已取消", "已完成"] as const)(
    "不自动处理%s课程",
    (status) => {
      data.lessons[0].status = status;
      expect(autoSettleLessons(data, now)).toBe(data);
    },
  );
  it.each(["无数据", "账号待关联", "老师缺席", "学员迟到"] as const)(
    "%s保持待处理",
    (attendance) => {
      data.lessons[0].attendance = attendance;
      delete data.lessons[0].teacherAttendance;
      delete data.lessons[0].studentAttendance;
      expect(autoSettleLessons(data, now)).toBe(data);
    },
  );
  it("缺少数量、未到结束时间、余额未核实都不扣课", () => {
    delete data.lessons[0].confirmedUnits;
    expect(autoSettleLessons(data, now)).toBe(data);
    data.lessons[0].confirmedUnits = 1;
    expect(autoSettleLessons(data, now - 3600000)).toBe(data);
    data.students.find(
      (s) => s.id === data.lessons[0].studentId,
    )!.balance = 0;
    expect(autoSettleLessons(data, now)).toBe(data);
  });
  it("人工更正不扣后不被再次自动扣回", () => {
    const result = autoSettleLessons(data, now);
    const corrected = transition(result, {
      type: "lesson.correct",
      id: result.lessons[0].id,
      deduct: false,
      reason: "人工确认不扣",
    }).data;
    expect(autoSettleLessons(corrected, now)).toBe(corrected);
  });

  it("新排课默认不强制要求上传进度图，凭 ClassIn 正常考勤即可自动完课计薪", () => {
    expect(DEFAULT_REQUIRE_POST_CLASS_PHOTO).toBe(false);
    const teacher = data.teachers[0];
    const student = data.students[0];
    teacher.availability = Array.from({ length: 7 }, (_, day) => ({
      day,
      start: "08:00",
      end: "22:00",
    }));
    teacher.availabilityFrom = "";
    teacher.trained = true;
    teacher.categories = ["少儿"];
    teacher.classInUid ||= "880001";
    const owner = data.accounts.find((a) => a.name === student.owner) ?? data.accounts.find((a) => a.roleId === "ops")!;
    owner.classInUid ||= "770001";
    student.ownerAccountId ||= owner.id;
    data.classInAccounts = [
      { id: "ca-auto-1", phone: student.phone, uid: "990001", studentIds: [student.id] },
    ];
    student.balance = 12;
    data.orders = [];

    const scheduled = transition(data, {
      type: "lesson.schedule",
      studentId: student.id,
      teacherId: teacher.id,
      slots: [{ date: "2026-11-05", time: "18:00" }],
      duration: 25,
      kind: "临时课",
      material: student.material,
      confirmedTeacher: true,
    }).data;
    const lesson = scheduled.lessons.find(
      (l) => l.studentId === student.id && l.date === "2026-11-05" && l.time === "18:00" && l.status === "未开始",
    )!;
    expect(lesson.requiresScreenshot).toBe(false);
    lesson.status = "待确认";
    lesson.classInAttendanceReceived = true;
    lesson.attendance = "正常";
    lesson.teacherAttendance = ["正常"];
    lesson.studentAttendance = ["正常"];

    expect(lessonAttendanceBlocker(lesson, now, scheduled.reports)).toBeUndefined();
    const settled = autoSettleLessons(scheduled, now);
    expect(settled.lessons.find((l) => l.id === lesson.id)).toMatchObject({
      status: "已完成",
      deducted: true,
    });
  });

  it("pendingConfirmationReasons 仅返回真实待确认原因，不包含账号待关联/课时不足/尚未结束", () => {
    const lesson = { ...data.lessons[0], status: "待确认" as const };
    // 1. 尚未收到 ClassIn 回传
    delete lesson.classInAttendanceReceived;
    expect(pendingConfirmationReasons(lesson)).toEqual([
      "尚未收到 ClassIn 课后考勤回传，收到正常考勤后将自动完课",
    ]);
    // 2. 考勤异常（老师迟到）
    lesson.classInAttendanceReceived = true;
    lesson.attendance = "老师迟到";
    lesson.teacherAttendance = ["迟到"];
    lesson.studentAttendance = ["正常"];
    expect(pendingConfirmationReasons(lesson)).toEqual([
      "考勤存在异常（老师迟到），需人工核实并确认课时",
    ]);
    // 3. 撤销确认暂停自动扣课
    lesson.attendance = "正常";
    lesson.teacherAttendance = ["正常"];
    lesson.autoSettlementPaused = true;
    delete lesson.incident;
    expect(pendingConfirmationReasons(lesson)).toEqual([
      "此前已撤销本节课时确认，请重新核定课时结果",
    ]);
    // 4. 伪场景账号待关联不会输出
    lesson.autoSettlementPaused = false;
    lesson.attendance = "账号待关联";
    expect(
      pendingConfirmationReasons(lesson).join("\n"),
    ).not.toMatch(/账号|课时不足|尚未结束/);

    // 5. 刚下课尚未收到 ClassIn 回传（默认 attendance="正常" 且进出时间为空）不应误报“考勤存在异常（待核实）”
    const unreceived = {
      ...data.lessons[0],
      status: "待确认" as const,
      attendance: "正常" as const,
      classInAttendanceReceived: undefined,
      teacherIn: "",
      teacherOut: "",
      studentIn: "",
      studentOut: "",
      teacherAttendance: undefined,
      studentAttendance: undefined,
    };
    expect(isAwaitingAttendanceReceipt(unreceived)).toBe(true);
    expect(pendingConfirmationReasons(unreceived)).toEqual([
      "尚未收到 ClassIn 课后考勤回传，收到正常考勤后将自动完课",
    ]);

    // 6. 无数据时不应输出“待核实”
    const noData = { ...unreceived, attendance: "无数据" as const };
    expect(pendingConfirmationReasons(noData)).toEqual([
      "未收到 ClassIn 考勤数据，请核实本节上课情况",
    ]);

    // 7. 已收到回传但缺少详细进出考勤时提示考勤数据不完整
    const incomplete = {
      ...unreceived,
      classInAttendanceReceived: true,
    };
    expect(isAwaitingAttendanceReceipt(incomplete)).toBe(false);
    expect(pendingConfirmationReasons(incomplete)).toEqual([
      "考勤数据不完整，需人工核实并确认课时",
    ]);
  });

  it("lesson.incident 支持一步完成异常处理与课时定论，老师缺席禁止扣课", () => {
    const lesson = data.lessons[0];
    const student = data.students.find((s) => s.id === lesson.studentId)!;
    const before = student.balance;

    // 老师缺席禁止扣课
    expect(() =>
      transition(data, {
        type: "lesson.incident",
        id: lesson.id,
        reason: "老师缺席",
        note: "未上线",
        deduct: true,
        units: 1,
      }),
    ).toThrow("老师缺席不能扣课");

    // 学员网络故障选择不扣课时 -> 直接转为已完成且不扣课时
    const waivedResult = transition(data, {
      type: "lesson.incident",
      id: lesson.id,
      reason: "学员网络故障",
      note: "掉线超过一半时长，协商不扣课时",
      deduct: false,
    }).data;
    expect(waivedResult.lessons[0]).toMatchObject({
      status: "已完成",
      deducted: false,
      incident: { reason: "学员网络故障", networkOutcome: "取消" },
    });
    expect(waivedResult.students.find((s) => s.id === student.id)!.balance).toBe(before);

    // 新待确认课按学员缺席扣 1 课时 -> 一步扣课并转为已完成
    const nextData = createSeed();
    const target = {
      ...nextData.lessons[0],
      id: "incident-deduct-1",
      status: "待确认" as const,
      deducted: false,
    };
    nextData.lessons = [target];
    const before2 = nextData.students.find((s) => s.id === target.studentId)!.balance;
    const deductResult = transition(nextData, {
      type: "lesson.incident",
      id: target.id,
      reason: "学员缺席",
      note: "已通知家长并确认扣课",
      deduct: true,
      units: 1,
    }).data;
    expect(deductResult.lessons[0]).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1,
      absenceNotice: "已送达",
    });
    expect(deductResult.students.find((s) => s.id === target.studentId)!.balance).toBe(
      before2 - 1,
    );
  });

  it("老师严重早退、学员缺席、师生双缺席支持系统直接判定，并支持后续人工更正（含免扣退回与补偿）", () => {
    const base = createSeed();
    const student = base.students[0];
    const teacher = base.teachers[0];
    const order = {
      id: "ord-auto-anom",
      date: "2026-10-01",
      kind: "新购" as const,
      units: 72,
      balance: 72,
      channel: "",
      project: "",
      studentIds: [student.id],
    };
    base.orders = [order];
    base.credits = [
      {
        id: "cr-buy-auto-anom",
        studentId: student.id,
        date: "2026-10-01",
        type: "新购",
        units: 72,
        balance: 72,
        orderId: order.id,
        note: "新购 72 课时",
        operator: "教务",
      },
    ];
    base.packageBalanceVersion = 2;
    student.balance = 72;
    const tpl = {
      ...base.lessons[0],
      studentId: student.id,
      teacherId: teacher.id,
      orderId: order.id,
      date: "2026-11-05",
      duration: 25,
      plannedUnits: 1,
      confirmedUnits: undefined,
      deducted: false,
      status: "待确认" as const,
      attendance: "正常" as const,
      classInAttendanceReceived: true,
      autoSettlementPaused: false,
      incident: undefined,
      outcome: undefined,
    };

    base.lessons = [
      // 1. 老师严重早退 6 分钟：不扣课
      {
        ...tpl,
        id: "auto-severe-early",
        time: "14:00",
        teacherIn: "14:00",
        teacherOut: "14:19",
        studentIn: "14:00",
        studentOut: "14:25",
        teacherAttendance: ["早退"],
        studentAttendance: ["正常"],
        classInTeacherEarlySeconds: 360,
        classInTeacherEarlyMinutes: 6,
        classInTeacherExceptionMinutes: 6,
      },
      // 2. 学员缺席（含课中未到堂告警且 studentIn 为空）：默认扣 1 课时
      {
        ...tpl,
        id: "auto-stu-absent",
        time: "15:00",
        teacherIn: "15:00",
        teacherOut: "15:15",
        studentIn: "",
        studentOut: "",
        teacherAttendance: ["正常"],
        studentAttendance: ["缺席"],
        attendanceMessages: { 学员: "2026-11-05T07:01:01.000Z" },
      },
      // 3. 师生双缺席（含双方课中未到堂告警）：默认扣 1 课时且不发放老师缺席补偿
      {
        ...tpl,
        id: "auto-both-absent",
        time: "16:00",
        teacherIn: "",
        teacherOut: "",
        studentIn: "",
        studentOut: "",
        teacherAttendance: ["缺席"],
        studentAttendance: ["缺席"],
        attendanceMessages: {
          老师: "2026-11-05T08:01:01.000Z",
          学员: "2026-11-05T08:01:01.000Z",
        },
      },
      // 4. 撤销暂停后不自动判定
      {
        ...tpl,
        id: "auto-paused-absent",
        time: "17:00",
        teacherIn: "17:00",
        teacherOut: "17:15",
        studentIn: "",
        studentOut: "",
        teacherAttendance: ["正常"],
        studentAttendance: ["缺席"],
        autoSettlementPaused: true,
      },
    ];

    const settled = autoSettleLessons(base, now);
    expect(settled.lessons.find((l) => l.id === "auto-severe-early")).toMatchObject({
      status: "已完成",
      deducted: false,
      outcome: expect.objectContaining({
        code: "in_teacher_early",
        source: "system",
        minutes: 6,
      }),
    });
    expect(settled.lessons.find((l) => l.id === "auto-stu-absent")).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1,
      outcome: expect.objectContaining({
        code: "in_student_absent",
        source: "system",
      }),
    });
    const bothSettled = settled.lessons.find((l) => l.id === "auto-both-absent")!;
    expect(bothSettled).toMatchObject({
      status: "已完成",
      deducted: true,
      confirmedUnits: 1,
      outcome: expect.objectContaining({
        code: "in_both_absent",
        source: "system",
      }),
    });
    expect(bothSettled.outcome?.compensatedUnits).toBeUndefined();
    expect(settled.lessons.find((l) => l.id === "auto-paused-absent")?.status).toBe("待确认");
    // 72 - 1(学员缺席) - 1(双缺席) = 70
    expect(settled.orders?.find((o) => o.id === order.id)?.balance).toBe(70);

    // 后续人工更正：学员缺席改为使用套餐免扣权益 -> 退回 1 课时（70 -> 71）
    const waivedStu = transition(settled, {
      type: "lesson.correct",
      id: "auto-stu-absent",
      outcomeCode: "in_student_absent",
      deduct: false,
      waiverMode: "entitlement",
      reason: "学员首次突发情况，改用新购免扣权益",
    }).data;
    expect(waivedStu.lessons.find((l) => l.id === "auto-stu-absent")).toMatchObject({
      status: "已完成",
      deducted: false,
      outcome: expect.objectContaining({
        code: "in_student_absent",
        source: "manual",
        waived: true,
        waiverType: "entitlement",
      }),
    });
    expect(waivedStu.orders?.find((o) => o.id === order.id)?.balance).toBe(71);

    // 后续人工更正：双缺席改判老师缺席 -> 退回所扣 1 课时并自动补偿 +1 课时（71 -> 73）
    const correctedBoth = transition(waivedStu, {
      type: "lesson.correct",
      id: "auto-both-absent",
      outcomeCode: "in_teacher_absent",
      deduct: false,
      reason: "核实为老师未进教室导致学员退出",
    }).data;
    expect(correctedBoth.lessons.find((l) => l.id === "auto-both-absent")).toMatchObject({
      status: "已完成",
      deducted: false,
      outcome: expect.objectContaining({
        code: "in_teacher_absent",
        source: "manual",
        compensatedUnits: 1,
      }),
    });
    expect(correctedBoth.orders?.find((o) => o.id === order.id)?.balance).toBe(73);
  });
});
