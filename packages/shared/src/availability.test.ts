import { bindSchedulingStaff } from "../../../tests/fixtures/scheduling";
import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { teacherSchema, stateSchema, type Command } from "./model";
import { isAvailable, transition } from "./domain";
import {
  availableMinutesOnDate,
  availableSlotsOnDate,
  availabilitySummary,
  isRegularTime,
  overlapsLeave,
} from "./availability";

function fixture() {
  const data = bindSchedulingStaff(createSeed());
  data.classInAccounts = data.students.map((student, index) => ({
    id: "account-" + student.id,
    phone: student.phone,
    uid: String(10000 + index),
    studentIds: [student.id],
  }));
  data.lessons = [];
  data.leaves = [];
  const teacher = data.teachers[0];
  teacher.needConfirm = false;
  teacher.availability = [
    { day: 1, start: "17:00", end: "18:00" },
    { day: 1, start: "19:00", end: "21:55" },
    { day: 6, start: "10:00", end: "14:00" },
  ];
  teacher.availabilityFrom = "";
  return { data, teacher };
}
function schedule(
  overrides: Partial<Extract<Command, { type: "lesson.schedule" }>> = {},
): Extract<Command, { type: "lesson.schedule" }> {
  return {
    type: "lesson.schedule",
    studentId: "s4",
    teacherId: "t1",
    slots: [{ date: "2026-11-02", time: "19:00" }],
    duration: 55,
    plannedUnits: 2,
    kind: "固定课",
    material: "Think 1",
    ...overrides,
  };
}

describe("教师可用时间与临时排课", () => {
  it("按星期多段和分钟边界判断整节课，不跨休息间隔", () => {
    const { teacher } = fixture();
    expect(isRegularTime(teacher, "2026-11-02", "21:00", 55)).toBe(true);
    expect(isRegularTime(teacher, "2026-11-02", "21:01", 55)).toBe(false);
    expect(isRegularTime(teacher, "2026-11-02", "17:30", 55)).toBe(false);
    expect(isRegularTime(teacher, "2026-11-03", "19:00", 25)).toBe(false);
    expect(isRegularTime(teacher, "2026-11-07", "10:00", 120)).toBe(true);
    expect(availableMinutesOnDate(teacher, "2026-11-02")).toBe(235);
    expect(availableSlotsOnDate(teacher, "2026-11-02")).toBe(7);
    expect(availabilitySummary(teacher)).toContain("21:55");
  });
  it("将 23:59 日末满格折算为 24:00，并按连续区间完整 30 分钟计算整数开放时段", () => {
    const { teacher } = fixture();
    teacher.availability = [
      { day: 1, start: "10:00", end: "23:59" },
      { day: 2, start: "22:00", end: "23:59" },
      { day: 3, start: "17:00", end: "17:45" },
      { day: 3, start: "17:45", end: "18:30" },
      { day: 4, start: "16:35", end: "17:00" },
    ];
    expect(availableMinutesOnDate(teacher, "2026-11-02")).toBe(840);
    expect(availableSlotsOnDate(teacher, "2026-11-02")).toBe(28);
    expect(availableSlotsOnDate(teacher, "2026-11-02", 18 * 60)).toBe(12);
    expect(availableMinutesOnDate(teacher, "2026-11-03")).toBe(120);
    expect(availableSlotsOnDate(teacher, "2026-11-03")).toBe(4);
    expect(availableSlotsOnDate(teacher, "2026-11-04")).toBe(3);
    expect(availableSlotsOnDate(teacher, "2026-11-05")).toBe(0);
    teacher.availabilityFrom = "2026-11-09";
    expect(availableSlotsOnDate(teacher, "2026-11-02")).toBe(0);
  });
  it("生效日期之前和未录入的时间不作为常规推荐", () => {
    const { teacher } = fixture();
    teacher.availabilityFrom = "2026-11-09";
    expect(isRegularTime(teacher, "2026-11-02", "19:00", 25)).toBe(false);
    expect(availableMinutesOnDate(teacher, "2026-11-02")).toBe(0);
    expect(isRegularTime(teacher, "2026-11-09", "19:00", 25)).toBe(true);
    teacher.availability = [];
    expect(isRegularTime(teacher, "2026-11-09", "19:00", 25)).toBe(false);
    expect(availabilitySummary(teacher)).toBe("可用时间待完善");
  });
  it("相邻区间视为连续可用，仍不能跨真实休息间隔", () => {
    const { teacher } = fixture();
    teacher.availability = [
      { day: 1, start: "17:00", end: "18:00" },
      { day: 1, start: "18:00", end: "19:00" },
    ];
    expect(isRegularTime(teacher, "2026-11-02", "17:45", 50)).toBe(true);
    teacher.availability[1].start = "18:01";
    expect(isRegularTime(teacher, "2026-11-02", "17:45", 50)).toBe(false);
  });
  it("正在填写的空日期和时间安全返回不可用", () => {
    const { data, teacher } = fixture();
    expect(isRegularTime(teacher, "", "", 25)).toBe(false);
    expect(isRegularTime(teacher, "2026-02-31", "17:00", 25)).toBe(false);
    expect(
      isAvailable(data, teacher.id, "", "", 25, "s4", undefined, true),
    ).toContain("请选择有效的上课日期");
    expect(
      isAvailable(
        data,
        teacher.id,
        "2026-11-02",
        "23:50",
        25,
        "s4",
        undefined,
        true,
      ),
    ).toContain("请选择有效的上课时间和时长");
  });
  it("常规固定课直接安排，未提前扣课", () => {
    const { data } = fixture();
    const result = transition(data, schedule()).data;
    expect(result.lessons[0]).toMatchObject({
      status: "未开始",
      deducted: false,
      kind: "固定课",
    });
    expect(result.lessons[0].confirmation).toBeUndefined();
  });
  it("非常规时间两种模式一律禁止排课，即使传确认标记也拦截", () => {
    const { data, teacher } = fixture();
    const slots = [{ date: "2026-11-02", time: "18:00" }];
    expect(() => transition(data, schedule({ slots }))).toThrow("只能安排在老师可上课时间内");
    expect(() =>
      transition(data, schedule({ slots, confirmedTeacher: true })),
    ).toThrow("只能安排在老师可上课时间内");
    expect(() =>
      transition(data, schedule({ slots, kind: "临时课", confirmedTeacher: true })),
    ).toThrow("只能安排在老师可上课时间内");
    expect(data.teachers[0].availability).toEqual(teacher.availability);
  });
  it("没有常规时间资料不允许排课", () => {
    const { data, teacher } = fixture();
    teacher.availability = [];
    expect(() => transition(data, schedule())).toThrow("只能安排在老师可上课时间内");
    expect(() =>
      transition(data, schedule({ kind: "临时课", confirmedTeacher: true })),
    ).toThrow("只能安排在老师可上课时间内");
  });
  it("原表生效日期不完整的老师保留说明，核实前不开放常规时间", () => {
    const teacher = bindSchedulingStaff(createSeed()).teachers.find(
      (item) => item.name === "T. Jasshiel",
    );
    expect(teacher?.availability).toEqual([]);
    expect(teacher?.availabilityNote).toContain("20号开始");
    expect(teacher?.availabilitySource).toBe("reference");
  });
  it("常规时间可直接排课，也可记录运营已联系老师", () => {
    const { data, teacher } = fixture();
    teacher.needConfirm = true;
    expect(transition(data, schedule()).data.lessons[0].confirmation).toBeUndefined();
    expect(
      transition(data, schedule({ confirmedTeacher: true })).data.lessons[0]
        .confirmation,
    ).toBeDefined();
  });
  it("常规时间仍不能绕过老师和学员冲突、请假和培训", () => {
    const { data } = fixture();
    data.students.forEach((student) => {
      if (student.id === "s5") {
        student.balance = 8;
        student.materialIds = ["m3"];
        student.owner = "Roma";
        student.ownerAccountId = "u3";
      }
    });
    const t3 = data.teachers.find((item) => item.id === "t3")!;
    t3.team = "B队";
    t3.availability = [{ day: 1, start: "19:00", end: "21:00" }];
    t3.availabilityFrom = "";
    const command = schedule({
      slots: [{ date: "2026-11-02", time: "19:00" }],
      kind: "临时课",
    });
    const booked = transition(data, command).data;
    expect(() => transition(booked, { ...command, studentId: "s5" })).toThrow(
      "老师这个时间已经有课",
    );
    expect(() => transition(booked, { ...command, teacherId: "t3" })).toThrow(
      "学员这个时间已经有课",
    );
    const leave = transition(data, {
      type: "teacher.leave",
      teacherId: "t1",
      start: "2026-11-02T19:00",
      end: "2026-11-02T20:00",
      reason: "有事",
      cancelLessons: false,
    }).data;
    expect(() => transition(leave, command)).toThrow("请假");
    data.teachers[0].trained = false;
    expect(() => transition(data, command)).toThrow("培训");
  });
  it("固定课覆盖完整所有日期，一节不可用整批不写入", () => {
    const { data } = fixture();
    const before = structuredClone(data);
    expect(() =>
      transition(
        data,
        schedule({
          slots: [
            { date: "2026-11-02", time: "19:00" },
            { date: "2026-11-03", time: "19:00" },
          ],
        }),
      ),
    ).toThrow("只能安排在老师可上课时间内");
    expect(data).toEqual(before);
  });
  it("调课超出常规时间一律禁止，仅允许调至常规时间内", () => {
    const { data } = fixture();
    const booked = transition(data, schedule()).data;
    const outsideCommand: Extract<Command, { type: "lesson.reschedule" }> = {
      type: "lesson.reschedule",
      id: booked.lessons[0].id,
      date: "2026-11-03",
      time: "19:00",
      teacherId: "t1",
      reason: "协商改期",
    };
    expect(() => transition(booked, outsideCommand)).toThrow("只能安排在老师可上课时间内");
    expect(() =>
      transition(booked, { ...outsideCommand, confirmedTeacher: true }),
    ).toThrow("只能安排在老师可上课时间内");
    const regularResult = transition(booked, {
      ...outsideCommand,
      date: "2026-11-02",
      time: "20:00",
    }).data;
    expect(regularResult.lessons[0]).toMatchObject({
      date: "2026-11-02",
      time: "20:00",
    });
  });
  it("换师取消原预约，不需要新老师覆盖原时间", () => {
    const { data } = fixture();
    data.teachers[1].availability = [];
    data.teachers[1].needConfirm = false;
    const booked = transition(data, schedule()).data;
    const command: Extract<Command, { type: "lesson.changeTeacher" }> = {
      type: "lesson.changeTeacher",
      studentId: "s4",
      originalTeacherId: booked.lessons[0].teacherId,
      reason: "家长要求",
      confirmedTeacher: true,
    };

    const result = transition(booked, command).data;
    expect(result.lessons[0].teacherId).toBe(booked.lessons[0].teacherId);
    expect(result.lessons[0].status).toBe("已取消");
    expect(result.teachers).toEqual(booked.teachers);
  });
  it("保存时间拦截重叠区间，且与未来未开始课程冲突时拦截保存并支持延后生效", () => {
    const { data, teacher } = fixture();
    const booked = transition(data, schedule()).data;
    expect(() =>
      transition(booked, {
        type: "teacher.save",
        teacher: {
          ...teacher,
          availability: [
            { day: 1, start: "19:00", end: "20:00" },
            { day: 1, start: "19:30", end: "21:00" },
          ],
        },
      }),
    ).toThrow("重叠");
    expect(() =>
      transition(booked, {
        type: "teacher.save",
        teacher: { ...teacher, availability: [] },
      }),
    ).toThrow(/未开始课程冲突/);
    expect(booked.lessons[0]).toMatchObject({
      status: "未开始",
      conflict: false,
    });

    // 延后到冲突课次（2026-11-02）次日起生效可正常保存；之后若有依赖课程则禁止撤销待生效课表
    const futureSaved = transition(booked, {
      type: "teacher.save",
      teacher: { ...teacher, availability: [] },
      scheduleEffectiveDate: "2026-11-03",
    }).data;
    expect(futureSaved.teachers[0].pendingSchedule).toEqual({
      effectiveDate: "2026-11-03",
      slots: [],
    });

    // 若新课表扩充时段并在待生效期排入新课，则撤销待生效课表时同样被拦截
    const expanded = transition(booked, {
      type: "teacher.save",
      teacher: {
        ...teacher,
        availability: [
          ...teacher.availability,
          { day: 2, start: "19:00", end: "21:00" },
        ],
      },
      scheduleEffectiveDate: "2026-11-03",
    }).data;
    const expandedWithLesson = transition(
      expanded,
      schedule({
        slots: [{ date: "2026-11-03", time: "19:00" }],
        duration: 25,
        plannedUnits: 1,
        confirmedTeacher: true,
      }),
    ).data;
    expect(() =>
      transition(expandedWithLesson, {
        type: "teacher.save",
        teacher: expandedWithLesson.teachers[0],
        clearPendingSchedule: true,
      }),
    ).toThrow(/依赖待生效课表/);
  });
  it("旧存储转为分日时间且保留原资料与课程，不重置演示数据", () => {
    const { data, teacher } = fixture();
    const {
      availability: _availability,
      availabilityFrom: _from,
      availabilityNote: _note,
      availabilitySource: _source,
      ...original
    } = teacher;
    const old = {
      ...original,
      openDays: [1, 3],
      openStart: 19.5,
      openEnd: 21.5,
    };
    const migrated = teacherSchema.parse(old);
    expect(migrated.availability).toEqual([
      { day: 1, start: "19:30", end: "21:30" },
      { day: 3, start: "19:30", end: "21:30" },
    ]);
    expect(migrated.availabilitySource).toBe("legacy");
    expect(migrated.name).toBe(teacher.name);
    expect(
      stateSchema.parse({ ...data, teachers: [old] }).students,
    ).toHaveLength(data.students.length);
  });
});

it("旧培训中和请假中资料归为在职，培训标记与请假记录保留", () => {
 const data=bindSchedulingStaff(createSeed()), teacher=data.teachers[0];
 for (const status of ["培训中", "请假中"]) {
   const parsed=teacherSchema.parse({...teacher,status,trained:false});
   expect(parsed.status).toBe("在职");
   expect(parsed.trained).toBe(false);
 }
 expect(teacherSchema.parse({...teacher,status:"已离职"}).status).toBe("已离职");
 expect(stateSchema.parse(data).leaves).toEqual(data.leaves);
 expect(data.teachers.every(t=>t.status==="在职" || t.status==="已离职")).toBe(true);
});

it("overlapsLeave 支持 YYYY-MM-DDT00:00:00 到 YYYY-MM-DDT23:59:59 及精确到秒的跨日/半日区间", () => {
  expect(
    overlapsLeave(
      "2026-11-01",
      "00:00",
      30,
      "2026-11-01T00:00:00",
      "2026-11-01T23:59:59",
    ),
  ).toBe(true);
  expect(
    overlapsLeave(
      "2026-11-01",
      "23:30",
      25,
      "2026-11-01T00:00:00",
      "2026-11-01T23:59:59",
    ),
  ).toBe(true);
  expect(
    overlapsLeave(
      "2026-11-01",
      "19:00",
      55,
      "2026-11-01T09:00:00",
      "2026-11-01T12:00:00",
    ),
  ).toBe(false);
  expect(
    overlapsLeave(
      "2026-11-01",
      "11:30",
      55,
      "2026-11-01T09:00:00",
      "2026-11-01T12:00:00",
    ),
  ).toBe(true);
});
