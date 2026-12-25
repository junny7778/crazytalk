import { describe, it, expect, vi } from "vitest";
import { createSeed } from "./seed";
import { transition } from "./domain";
import {
  emptyStudentProfile,
  studentProfileSchema,
  studentHistorySchema,
  studentSchema,
  stateSchema,
  type Command,
} from "./model";
import { assertStudentCommandAccess } from "./react";
import { demoRepository, DEMO_STORAGE_KEY } from "./repository";
const profile = () => ({
  ...emptyStudentProfile(),
  openingBalance: 0,
  name: "原表学员",
  teacherName: "未建档老师",
  groupName: "学习群",
  orderStatus: "正常",
  status: "在读" as const,
  ageText: "/",
  sourceSequence: "25",
  purchaseDate: "2026-07-01",
  scheduleText: "周一18:00",
  frequencyText: "2*25mins",
  firstLessonDate: "2026-07-02",
  gender: "女",
  personality: "/",
  foreignTeacherExperience: "无",
  renewalStatus: "是",
  legacyComplaints: "0",
  legacyCompensations: "1",
  legacyMissed: "",
  originalTeacher: "原老师",
  firstChangedTeacher: "第一次",
  secondChangedTeacher: "第二次",
  monthlyRecords: [
    {
      id: "m1",
      month: "7月（原表，年份未注明）",
      planned: null,
      actual: 0,
      note: "原表",
    },
  ],
});
describe("student digital profiles", () => {
  it("preserves original fields, blanks and zero through import, history correction and serialization", () => {
    const p = profile();
    const made = transition(createSeed(), {
      type: "student.import",
      students: [p],
      mode: "skip",
    }).data;
    const stored = stateSchema.parse(JSON.parse(JSON.stringify(made)));
    const learner = stored.students.find((student) => student.name === p.name);
    if (!learner) throw new Error("原表学员未导入");
    expect(studentProfileSchema.parse(learner)).toEqual(studentProfileSchema.parse({...p, openingBalance:undefined}));
    expect(learner.age).toBeNull();
    expect(learner.ageText).toBe("/");
    expect(learner.totalUnits).toBeNull();
    expect(learner.balance).toBe(0);
    const edited = transition(stored, {
      type: "student.details.update",
      id: learner.id,
      patch: { age: 0, ageText: "" },
      expected: { age: learner.age, ageText: learner.ageText },
    }).data;
    const result = transition(edited, {
      type: "student.history.update",
      id: learner.id,
      history: studentHistorySchema.parse({ ...learner, totalUnits: 0 }),
      reason: "核对原表课时为0",
    }).data.students.find((student) => student.id === learner.id);
    expect(result?.age).toBe(0);
    expect(result?.totalUnits).toBe(0);
  });
  it("defaults old JSON without erasing existing data", () => {
    const old: Record<string, unknown> = { ...createSeed().students[1] };
    for (const key of Object.keys(emptyStudentProfile()))
      if (
        ![
          "name",
          "chineseName",
          "age",
          "project",
          "channel",
          "owner",
          "phone",
          "status",
          "level",
          "material",
          "unit",
          "teacherId",
          "preferences",
          "goal",
        ].includes(key)
      )
        delete old[key];
    delete old.balanceKnown;
    delete old.teacherChanges;
    const restored = studentSchema.parse(old);
    expect(restored.name).toBe(old.name);
    expect(restored.balance).toBe(old.balance);
    expect(restored.balance).toBe(old.balance);
    expect(restored.monthlyRecords).toEqual([]);
  });
  it("accepts missing phone but rejects malformed phones and imports atomically", () => {
    const before = createSeed();
    expect(() =>
      transition(before, {
        type: "student.import",
        students: [profile(), { ...profile(), phone: "123" }],
        mode: "skip",
      }),
    ).toThrow();
    expect(before.students.some((s) => s.name === profile().name)).toBe(false);
    expect(() =>
      transition(before, {
        type: "student.import",
        students: [0, 1].map(() => ({ ...profile(), importStudentId: before.students[0].id })),
        mode: "skip",
      }),
    ).toThrow(/重复/);
  });
  it("imports unknown teacher names and skips or updates only workbook fields", () => {
    const first = transition(createSeed(), {
      type: "student.import",
      students: [profile()],
      mode: "skip",
    }).data;
    const learner = first.students.at(-1)!;
    expect(learner.teacherName).toBe("未建档老师");
    expect(learner.teacherId).toBe("");
    expect(learner.balance).toBe(0);
    learner.owner = "原负责人";
    learner.project = "原项目";
    learner.balance = 12;
    first.orders!.find(o => o.studentIds.includes(learner.id))!.balance = 12;
    learner.teacherChanges = [
      {
        id: "h",
        date: "2026-01-01",
        fromTeacher: "A",
        toTeacher: "B",
        reason: "换老师",
      },
    ];
    const changed = {
      ...profile(),
      importStudentId: learner.id,
      name: "更新名字",
      phone: "",
      owner: "不要覆盖",
      project: "不要覆盖",
      teacherId: "t1",
      status: "退费" as const,
    };
    expect(
      transition(first, {
        type: "student.import",
        students: [changed],
        mode: "skip",
      }).data.students.at(-1)?.name,
    ).toBe("原表学员");
    const updated = transition(first, {
      type: "student.import",
      students: [changed],
      mode: "update",
    }).data.students.at(-1)!;
    expect(updated.name).toBe("更新名字");
    expect(updated.owner).toBe("原负责人");
    expect(updated.project).toBe("原项目");
    expect(updated.balance).toBe(12);
    expect(updated.status).toBe("在读");
    expect(updated.teacherId).toBe("");
    expect(updated.teacherChanges).toEqual(learner.teacherChanges);
  });
  it("records an opening balance once before credit operations, including confirmed zero", () => {
    const imported = transition(createSeed(), {
      type: "student.import",
      students: [profile()],
      mode: "skip",
    }).data;
    const id = imported.students.at(-1)!.id;
    const opened = imported;
    expect(opened.credits.find(c => c.studentId === id)?.units).toBe(0);
    expect(
      transition(opened, {
        type: "credit.add",
        studentId: id,
        units: 3,
        kind: "购课",
        note: "",
      }).data.students.at(-1)?.balance,
    ).toBe(3);
  });
  it("retains legacy teachers and appends business teacher-change history", () => {
    const before = createSeed();
    before.lessons = [];
    const learner = before.students[0];
    learner.age = null;
    learner.originalTeacher = "原表老师";
    const changed = transition(before, {
      type: "lesson.changeTeacher",
      studentId: learner.id,
      originalTeacherId: learner.teacherId,
      reason: "家长申请",
    }).data.students[0];
    expect(changed.originalTeacher).toBe("原表老师");
    expect(changed.teacherChanges).toHaveLength(1);
    expect(changed.teacherChanges[0].reason).toBe("家长申请");
    expect(changed.teacherChanges[0].fromTeacher).toBe(
      before.teachers.find((t) => t.id === learner.teacherId)?.name,
    );
  });
  it("guards business state and teacher relationship from profile bypass", () => {
    const state = createSeed(),
      learner = state.students[0],
      p = studentProfileSchema.parse(learner);
    expect(() =>
      transition(state, {
        type: "student.profile",
        id: learner.id,
        profile: { ...p, status: "停课" },
      }),
    ).toThrow(/停课/);
    expect(() =>
      transition(state, {
        type: "student.profile",
        id: learner.id,
        profile: { ...p, teacherId: "t2" },
      }),
    ).toThrow(/换老师/);
  });
  it("atomically rejects deductions with unknown balances and permits nonfinancial service stop", () => {
    const before = createSeed();
    const pending = before.lessons.filter(
      (item) => item.status === "待确认" && item.attendance === "正常",
    );
    const first = pending[0];
    const unknown = {
      ...first,
      id: "unknown-lesson",
      studentId: before.students[1].id,
    };
    before.lessons.push(unknown);
    before.students[1].balance = 0;
    const snapshot = structuredClone(before);
    expect(() =>
      transition(before, {
        type: "lesson.resolve",
        ids: [first.id, unknown.id],
        decision: "扣课",
        reason: "",
      }),
    ).toThrow();
    expect(before).toEqual(snapshot);
    expect(() =>
      transition(before, {
        type: "lesson.correct",
        id: unknown.id,
        deduct: true,
        reason: "核对",
      }),
    ).toThrow();
    before.lessons = before.lessons.map((l) =>
      l.studentId === before.students[1].id && l.status === "未开始"
        ? { ...l, status: "已取消" as const }
        : l,
    );
    const stopped = transition(before, {
      type: "student.lifecycle",
      studentId: before.students[1].id,
      status: "退费",
      reason: "申请",
    }).data.students[1];
    expect(stopped).toMatchObject({
      balance: 0,
      orderStatus: "退款",
    });
    expect(stopped.serviceStopResults).toHaveLength(4);
    expect(before.students[1].balance).toBe(0);
    expect(before.students[1].status).toBe(snapshot.students[1].status);
  });
  it("rejects undo when the original package is missing without partially reverting lessons", () => {
    const state = createSeed();
    const lesson = state.lessons.find(
      (item) => item.status === "待确认" && item.attendance === "正常",
    )!;
    const store = new Map([[DEMO_STORAGE_KEY, JSON.stringify(state)]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) || null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    });
    try {
      demoRepository.refresh();
      const action = demoRepository.execute({
        type: "lesson.resolve",
        ids: [lesson.id],
        decision: "扣课",
        reason: "",
      });
      const current = demoRepository.read();
      const chargedPackageId = current.lessons.find(record => record.id === lesson.id)!.orderId;
      current.orders = current.orders!.filter(pack => pack.id !== chargedPackageId);
      const snapshot = structuredClone(current);
      expect(() => action.undo?.()).toThrow(/原扣课套餐/);
      expect(demoRepository.read()).toEqual(snapshot);
    } finally {
      vi.unstubAllGlobals();
      demoRepository.refresh();
    }
  });
  it("updates only imported months, preserving other months and clearing original blank values", () => {
    const initial = transition(createSeed(), {
      type: "student.import",
      students: [profile()],
      mode: "skip",
    }).data;
    const learner = initial.students.at(-1)!;
    learner.monthlyRecords.push({
      id: "future",
      month: "2026-11",
      planned: 8,
      actual: 2,
      note: "系统登记",
    });
    const incoming = {
      ...profile(),
      importStudentId: learner.id,
      monthlyRecords: [
        {
          id: "new-original",
          month: profile().monthlyRecords[0].month,
          planned: null,
          actual: null,
          note: "",
        },
      ],
    };
    const result = transition(initial, {
      type: "student.import",
      students: [incoming],
      mode: "update",
    }).data.students.at(-1)!;
    expect(result.monthlyRecords).toHaveLength(2);
    expect(
      result.monthlyRecords.find((record) => record.month === "2026-11"),
    ).toEqual(learner.monthlyRecords[1]);
    expect(
      result.monthlyRecords.find(
        (record) => record.month === incoming.monthlyRecords[0].month,
      )?.actual,
    ).toBeNull();
  });
  it("matches skip and update imports by student ID", () => {
    const state = createSeed();
    const learner = state.students[0];
    const skipped = transition(state, {
      type: "student.import",
      mode: "skip",
      students: [{ ...profile(), importStudentId: learner.id }],
    }).data;
    expect(skipped.students).toHaveLength(state.students.length);
    const updated = transition(state, {
      type: "student.import",
      mode: "update",
      students: [
        {
          ...profile(),
          importStudentId: learner.id,
          teacherName: learner.teacherName,
          teacherId: learner.teacherId,
        },
      ],
    }).data;
    expect(updated.students).toHaveLength(state.students.length);
    expect(updated.students[0].name).toBe(profile().name);
    expect(updated.students[0].channel).toBe(learner.channel);
    expect(updated.students[0].project).toBe(learner.project);
  });
  it("rejects missing and negative balances and imports shared opening credits once", () => {
    const before = createSeed();
    for (const balance of [undefined, -2]) {
      expect(() => transition(before, {type:"student.import", mode:"skip",
        students:[{...profile(), openingBalance:balance}]})).toThrow();
    }
    const rows = ["甲","乙"].map(name => ({...profile(), name, openingBalance:12, openingGroup:"家庭A"}));
    const data = transition(before, {type:"student.import", mode:"skip", students:rows}).data;
    const ids = data.students.slice(-2).map(s => s.id);
    expect(data.orders?.filter(o => o.studentIds.includes(ids[0]))).toMatchObject([{studentIds:ids, balance:12}]);
    const credits = data.credits.filter(c => ids.includes(c.studentId));
    expect(credits.map(c => c.units)).toEqual([12]);
    const importMember = (amount: number) => transition(data, {type:"student.import", mode:"skip",
      students:[{...rows[0], name:"丙", openingBalance:amount}]}).data;
    expect(() => importMember(18)).toThrow("剩余课时不一致");
    const joined = importMember(12);
    expect(joined.orders?.find(o => o.openingGroup === "家庭A")?.studentIds).toHaveLength(3);
    expect(joined.credits.length).toBe(data.credits.length);
    const updated = transition(data, {type:"student.import",mode:"update",students:[
      {...profile(), importStudentId:ids[0],orderStatus:"",openingBalance:80}
    ]}).data;
    expect(updated.students.slice(-2).map(s => s.balance)).toEqual([12,12]);
    expect(updated.students.at(-2)?.orderStatus).toBe(rows[0].orderStatus);
  });
  it("requires edit, import and credit permissions for the new actions", () => {
    const commands: Command[] = [
      { type: "student.profile", id: "s1", profile: profile() },
      { type: "student.import", students: [profile()], mode: "skip" },
    ];
    commands.forEach((command, i) => {
      expect(() => assertStudentCommandAccess(command, () => false)).toThrow(
        /权限/,
      );
      expect(() =>
        assertStudentCommandAccess(
          command,
          (p) => p === ["student.edit", "student.import", "credit.add"][i],
        ),
      ).not.toThrow();
    });
  });
  it("reads original stored students without resetting the repository", () => {
    const old = createSeed();
    const raw = JSON.parse(JSON.stringify(old));
    delete raw.students[0].groupName;
    delete raw.students[0].balanceKnown;
    raw.students[0].name = "旧档案保留";
    const store = new Map([[DEMO_STORAGE_KEY, JSON.stringify(raw)]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) || null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    expect(demoRepository.refresh().students[0].name).toBe("旧档案保留");
    expect(demoRepository.read().students[0].balance).toBe(old.students[0].balance);
    vi.unstubAllGlobals();
    demoRepository.refresh();
  });
  it("enforces L1-L3 on student write commands while normalizing imports and surveys", () => {
    const base = createSeed();
    const s = base.students[0];
    expect(() =>
      transition(base, { type: "student.create", student: { ...emptyStudentProfile(), name: "旧等级", chineseName: "旧等级", level: "A2" } }),
    ).toThrow("L1、L2、L3");
    const created = transition(base, {
      type: "student.create",
      student: { ...emptyStudentProfile(), name: "新等级", chineseName: "新等级", level: "L2(基础)能日常简单交流" },
    }).data.students[0];
    expect(created.level).toBe("L2");

    expect(() =>
      transition(base, { type: "student.details.update", id: s.id, patch: { level: "Pre-A1" }, expected: { level: s.level } }),
    ).toThrow("L1、L2、L3");
    expect(() =>
      transition(base, { type: "student.edit", id: s.id, patch: { level: "B1" } }),
    ).toThrow("L1、L2、L3");
    expect(() =>
      transition(base, { type: "student.profile", id: s.id, profile: { ...s, level: "待评估" } }),
    ).toThrow("L1、L2、L3");

    const imported = transition(base, {
      type: "student.import",
      mode: "skip",
      students: [
        { ...profile(), name: "导入归一化", chineseName: "导入归一化", level: "L1(入门)能自我介绍能说简单句子" },
        { ...profile(), name: "导入旧等级", chineseName: "导入旧等级", level: "L0(零基础)" },
      ],
    }).data;
    expect(imported.students.find((item) => item.name === "导入归一化")?.level).toBe("L1");
    expect(imported.students.find((item) => item.name === "导入旧等级")?.level).toBe("");

    const issued = transition(base, { type: "survey.issue", id: s.id }).data;
    const submitted = transition(issued, {
      type: "survey.submit",
      token: issued.students[0].surveyToken!,
      answers: { age: 8, level: "L0", personality: "内向", interests: "画画", experience: "无", material: "", times: "", needs: "" },
    }).data;
    expect(submitted.students[0].level).toBe("");
  });
});
