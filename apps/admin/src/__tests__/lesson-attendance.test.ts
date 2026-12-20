import { describe, it, expect } from "vitest";
import { demoRepository } from "../../../../packages/shared/src/repository";
import {
  adminCancellationAbsenceTag,
  formatCancellationLead,
  isTeacherStudentAbsent,
  studentCancellationLeadMinutes,
} from "@crazytalk/shared";
import {
  attendanceLabels,
  attendanceOptions,
  attendanceIssue,
  personAttendance,
} from "../lib/lessonAttendance";
describe("考勤展示口径", () => {
  const base = demoRepository.read().lessons[0];
  it("未开始与已取消不能显示正常", () => {
    expect(
      attendanceLabels({ ...base, status: "未开始", attendance: "正常" }),
    ).toEqual([]);
    expect(
      attendanceLabels({ ...base, status: "已取消", attendance: "正常" }),
    ).toEqual([]);
  });
  it("独立展示双方迟到早退，不丢失组合异常", () => {
    expect(
      attendanceLabels({
        ...base,
        status: "待确认",
        attendance: "正常",
        teacherAttendance: ["迟到", "早退"],
        studentAttendance: ["迟到"],
      }),
    ).toEqual(["老师迟到", "老师早退", "学员迟到"]);
  });
  it("记录不完整时待核实，筛选选项不依赖现有数据", () => {
    expect(
      attendanceLabels({
        ...base,
        status: "待确认",
        attendance: "正常",
        teacherAttendance: undefined,
        studentAttendance: undefined,
        studentOut: "",
      }),
    ).toEqual(["待核实"]);
    expect(attendanceOptions).toContain("学员早退");
  });
});

it("数据问题统一为待核实，原因独立保留", () => {
  const base = demoRepository.read().lessons[0];
  for (const attendance of ["无数据", "账号待关联"] as const) {
    const lesson = { ...base, status: "待确认" as const, attendance };
    expect(attendanceLabels(lesson)).toEqual(["待核实"]);
    expect(attendanceIssue(lesson)).toBeTruthy();
  }
  expect(attendanceOptions).toHaveLength(8);
});
it("双方缺席可组合，一方待核实不会判为正常", () => {
  const base = {
    ...demoRepository.read().lessons[0],
    status: "待确认" as const,
    attendance: "正常" as const,
  };
  expect(
    attendanceLabels({
      ...base,
      teacherAttendance: ["缺席"],
      studentAttendance: ["缺席"],
    }),
  ).toEqual(["老师缺席", "学员缺席"]);
  const lesson = {
    ...base,
    teacherAttendance: ["正常"] as ["正常"],
    studentAttendance: ["待核实"] as ["待核实"],
  };
  expect(attendanceLabels(lesson)).toEqual(["待核实"]);
  expect(personAttendance(lesson, "老师")).toEqual(["正常"]);
  expect(personAttendance(lesson, "学员")).toEqual(["待核实"]);
});

describe("学员请假取消的独立缺席与豁免标记", () => {
  const base = {
    ...demoRepository.read().lessons[0],
    date: "2026-11-02",
    time: "19:00",
    status: "已取消" as const,
    attendance: "正常" as const,
  };

  it("管理端按 3 小时内（< 180 分钟）区分普通取消、学员缺席与已豁免", () => {
    const over3h = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T16:00:00+08:00", waived: false },
    };
    const within3h = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T16:01:00+08:00", waived: false },
    };
    const within3hWaived = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T18:45:00+08:00", waived: true },
    };
    const reschedule = {
      ...base,
      cancellation: { kind: "换时间", responsibility: "学员", at: "2026-11-02T18:45:00+08:00", waived: false },
    };
    const network = {
      ...base,
      cancellation: { kind: "已核实网络故障", responsibility: "学员", at: "2026-11-02T18:45:00+08:00", waived: false },
    };

    expect(studentCancellationLeadMinutes(over3h)).toBe(180);
    expect(adminCancellationAbsenceTag(over3h)).toBeUndefined();
    expect(adminCancellationAbsenceTag(within3h)).toBe("学员缺席");
    expect(adminCancellationAbsenceTag(within3hWaived)).toBe("已豁免");
    expect(adminCancellationAbsenceTag(reschedule)).toBeUndefined();
    expect(adminCancellationAbsenceTag(network)).toBeUndefined();
    expect(formatCancellationLead(179)).toBe("课前 2 小时 59 分钟取消");
    expect(formatCancellationLead(120)).toBe("课前 2 小时取消");
    expect(formatCancellationLead(15)).toBe("课前 15 分钟取消");
    expect(formatCancellationLead(-5)).toBe("开课后取消");
  });

  it("老师端在课前 30 分钟内取消（含豁免）或课中学员缺席时标为学员缺席，老师缺席优先排除", () => {
    const at30m = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T18:30:00+08:00", waived: false },
    };
    const under30m = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T18:31:00+08:00", waived: false },
    };
    const under30mWaived = {
      ...base,
      cancellation: { kind: "学员请假", responsibility: "学员", at: "2026-11-02T18:45:00+08:00", waived: true },
    };
    const studentNoShow = {
      ...base,
      status: "已完成" as const,
      attendance: "学员缺席" as const,
      studentAttendance: ["缺席" as const],
      teacherAttendance: ["正常" as const],
    };
    const bothNoShow = {
      ...studentNoShow,
      attendance: "老师缺席" as const,
      teacherAttendance: ["缺席" as const],
    };

    expect(isTeacherStudentAbsent(at30m, 30)).toBe(false);
    expect(isTeacherStudentAbsent(under30m, 30)).toBe(false);
    expect(isTeacherStudentAbsent(under30mWaived, 30)).toBe(false);
    expect(isTeacherStudentAbsent(studentNoShow, 30)).toBe(true);
    expect(isTeacherStudentAbsent(bothNoShow, 30)).toBe(false);
  });
});
