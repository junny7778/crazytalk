// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeed } from "../../../../packages/shared/src/seed";
import type { DemoState, Lesson } from "../../../../packages/shared/src/model";
import { ClassInApiError } from "./classin";
import { commandOperationResultFromJobs, resumeCommandOperation } from "./operation-result";
import { processClassInJob, retryClassInLesson } from "./worker";

const { mockDb, stateRef } = vi.hoisted(() => {
  const stateRef: {
    state: DemoState | null;
    jobs: Array<{
      id: string;
      operationId: string | null;
      lessonId: string | null;
      classLocalId: string | null;
      operation: string;
      status: string;
      attempts: number;
      retryAt: Date | null;
      createdAt: Date;
      error: string | null;
      payload: Record<string, unknown>;
    }>;
    mappings: Array<{
      lessonId: string;
      classLocalId: string | null;
      courseId: string | null;
      classId: string | null;
      activityId: string | null;
      teacherUid: string | null;
      studentUid: string | null;
    }>;
  } = { state: null, jobs: [], mappings: [] };

  function matchesWhere(job: (typeof stateRef.jobs)[number], where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
      if (k === "OR" && Array.isArray(v)) {
        if (!v.some((clause) => matchesWhere(job, clause as Record<string, unknown>))) return false;
        continue;
      }
      if (k === "id" && v && typeof v === "object" && "not" in v) {
        if (job.id === (v as { not: string }).not) return false;
        continue;
      }
      if (k === "id" && v && typeof v === "object" && "in" in v) {
        if (!(v as { in: string[] }).in.includes(job.id)) return false;
        continue;
      }
      if (k === "createdAt" && v && typeof v === "object" && "gt" in v) {
        if (!(job.createdAt > (v as { gt: Date }).gt)) return false;
        continue;
      }
      if (k === "retryAt" && v && typeof v === "object" && "lte" in v) {
        if (!job.retryAt || !(job.retryAt <= (v as { lte: Date }).lte)) return false;
        continue;
      }
      if (k === "status" && v && typeof v === "object" && "in" in v) {
        if (!(v as { in: string[] }).in.includes(job.status)) return false;
        continue;
      }
      if ((job as Record<string, unknown>)[k] !== v) return false;
    }
    return true;
  }

  const mockDb = {
    $queryRaw: async () => [{ acquired: true }],
    classInJob: {
      findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
        stateRef.jobs.filter((j) => !where || matchesWhere(j, where)),
      findUnique: async ({ where }: { where: { id: string } }) =>
        stateRef.jobs.find((j) => j.id === where.id) ?? null,
      count: async ({ where }: { where: Record<string, unknown> }) =>
        stateRef.jobs.filter((j) => matchesWhere(j, where)).length,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const target = stateRef.jobs.find((j) => j.id === where.id)!;
        Object.assign(target, data);
        return target;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const j of stateRef.jobs) {
          if (matchesWhere(j, where)) {
            if (data.attempts && typeof data.attempts === "object" && "increment" in data.attempts) {
              j.attempts += (data.attempts as { increment: number }).increment;
            }
            const rest = { ...data };
            delete rest.attempts;
            Object.assign(j, rest);
            count++;
          }
        }
        return { count };
      },
    },
    classInLesson: {
      upsert: async ({ where }: { where: { lessonId: string } }) => {
        let found = stateRef.mappings.find((m) => m.lessonId === where.lessonId);
        if (!found) {
          found = {
            lessonId: where.lessonId,
            classLocalId: null,
            courseId: null,
            classId: null,
            activityId: null,
            teacherUid: null,
            studentUid: null,
          };
          stateRef.mappings.push(found);
        }
        return found;
      },
      update: async ({ where, data }: { where: { lessonId: string }; data: Record<string, unknown> }) => {
        const found = stateRef.mappings.find((m) => m.lessonId === where.lessonId)!;
        Object.assign(found, data);
        return found;
      },
      count: async () => 0,
    },
    classInClass: {
      updateMany: async () => ({ count: 0 }),
    },
  };
  return { mockDb, stateRef };
});

type JobRow = (typeof stateRef.jobs)[number];

vi.mock("./account-change", () => ({ advanceAccountChanges: async () => {} }));
vi.mock("./refund-sync", () => ({ refreshRefundSync: async () => {} }));
vi.mock("./webhook-replay", () => ({ processMappedClassInEvents: async () => {} }));
vi.mock("./credentials", () => ({
  loadClassInConfiguration: async () => ({
    CLASSIN_API_BASE: "https://api.eeo.cn",
    CLASSIN_SID: "sid",
    CLASSIN_SECRET: "sec",
  }),
}));
vi.mock("./classes", () => ({
  ensureClass: async () => ({
    id: "cls-1",
    courseId: "3170001",
    studentUid: "s-uid",
  }),
  syncCourseOwner: async () => "headteacher",
}));

vi.mock("../store", () => ({
  database: {
    ...mockDb,
    $transaction: async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb),
  },
  lockBusiness: async () => {},
  readState: async () => stateRef.state!,
  readStateReadOnly: async () => stateRef.state!,
  writeState: async (_tx: unknown, next: DemoState) => {
    stateRef.state = next;
  },
  runBusinessTransaction: async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb),
}));

function setupLesson(status: Lesson["status"] = "未开始"): Lesson {
  const s = createSeed();
  const base = s.lessons[0];
  const lesson: Lesson = {
    ...base,
    id: "s1-lesson",
    date: "2026-12-15",
    time: "10:00",
    duration: 25,
    status,
  };
  s.lessons = [lesson];
  s.teachers = [{ ...s.teachers.find((t) => t.id === lesson.teacherId)!, classInUid: "t-uid" }];
  s.classInAccounts = [{ id: "ca1", phone: "13800138000", uid: "s-uid", studentIds: [lesson.studentId] }];
  stateRef.state = s;
  stateRef.mappings = [];
  stateRef.jobs = [];
  return lesson;
}

describe("S1: ClassIn 建课明确失败后取消课次与后续换老师闭环", () => {
  beforeEach(() => {
    stateRef.mappings = [];
    stateRef.jobs = [];
  });

  it("lesson.create 返回 ClassIn v2 code 767 后记录 not-applied，随后取消课次直接本地完结并同步", async () => {
    const lesson = setupLesson("未开始");
    const jobs: JobRow[] = stateRef.jobs;
    jobs.push({
      id: "job-create-1",
      operationId: "op-create",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "create",
      status: "pending",
      attempts: 0,
      retryAt: null,
      createdAt: new Date("2026-12-07T10:00:00Z"),
      error: null,
      payload: { ...lesson },
    });

    const cancelLesson = vi.fn();
    const clientFactory = async () =>
      ({
        callV2: async () => {
          throw new ClassInApiError(767, "ClassIn v2 code 767");
        },
        cancelLesson,
      }) as never;

    await processClassInJob(clientFactory);
    expect(jobs[0].status).toBe("failed");
    expect(jobs[0].error).toBe("ClassIn v2 code 767");
    expect((jobs[0].payload as { verification?: { outcome: string } }).verification).toEqual({
      outcome: "not-applied",
    });

    // Now staff cancels the lesson; state transitions to 已取消, create job becomes superseded, and cancel job runs
    stateRef.state!.lessons[0] = { ...stateRef.state!.lessons[0], status: "已取消" };
    jobs[0].status = "superseded";
    jobs.push({
      id: "job-cancel-1",
      operationId: "op-cancel",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "cancel",
      status: "pending",
      attempts: 0,
      retryAt: null,
      createdAt: new Date("2026-12-07T10:05:00Z"),
      error: null,
      payload: { ...stateRef.state!.lessons[0] },
    });

    await processClassInJob(clientFactory);
    expect(cancelLesson).not.toHaveBeenCalled();
    expect(jobs[1].status).toBe("completed");
    expect(stateRef.state!.lessons[0].sync).toBe("已同步");
    expect(stateRef.state!.lessons[0].syncState).toBe("completed");
  });

  it("历史已卡死的 767 superseded create + failed cancel 现场再次重试取消可直接通过", async () => {
    const lesson = setupLesson("已取消");
    stateRef.mappings.push({
      lessonId: lesson.id,
      classLocalId: "cls-1",
      courseId: "3170001",
      classId: null,
      activityId: null,
      teacherUid: null,
      studentUid: "s-uid",
    });
    const jobs = stateRef.jobs;
    jobs.push(
      {
        id: "job-old-create",
        operationId: "op-1",
        lessonId: lesson.id,
        classLocalId: "cls-1",
        operation: "create",
        status: "superseded",
        attempts: 1,
        retryAt: null,
        createdAt: new Date("2026-12-07T10:00:00Z"),
        error: "ClassIn v2 code 767",
        payload: { ...lesson, classinStep: "lesson.create" },
      },
      {
        id: "job-old-cancel",
        operationId: "op-2",
        lessonId: lesson.id,
        classLocalId: "cls-1",
        operation: "cancel",
        status: "failed",
        attempts: 1,
        retryAt: null,
        createdAt: new Date("2026-12-07T10:01:00Z"),
        error: "缺少外部课节映射，待核实取消结果",
        payload: { ...lesson },
      },
      {
        id: "job-retry-cancel",
        operationId: "op-3",
        lessonId: lesson.id,
        classLocalId: "cls-1",
        operation: "cancel",
        status: "pending",
        attempts: 0,
        retryAt: null,
        createdAt: new Date("2026-12-07T10:02:00Z"),
        error: null,
        payload: { ...lesson },
      },
    );

    const cancelLesson = vi.fn();
    await processClassInJob(async () => ({ cancelLesson }) as never);
    expect(cancelLesson).not.toHaveBeenCalled();
    expect(jobs[2].status).toBe("completed");
    expect(stateRef.state!.lessons[0].sync).toBe("已同步");
    expect(stateRef.state!.lessons[0].syncState).toBe("completed");
  });

  it("D-01: 带 result.msg 说明的建课失败记录在取消课节时仍识别为未创建并直接完结", async () => {
    const lesson = setupLesson("已取消");
    stateRef.mappings.push({
      lessonId: lesson.id,
      classLocalId: "cls-1",
      courseId: "3170001",
      classId: null,
      activityId: null,
      teacherUid: null,
      studentUid: "s-uid",
    });
    const jobs = stateRef.jobs;
    jobs.push(
      {
        id: "job-old-create-msg",
        operationId: "op-1",
        lessonId: lesson.id,
        classLocalId: "cls-1",
        operation: "create",
        status: "superseded",
        attempts: 1,
        retryAt: null,
        createdAt: new Date("2026-12-07T10:00:00Z"),
        error: "ClassIn v2 code 767: 机构余额不足",
        payload: { ...lesson, classinStep: "lesson.create" },
      },
      {
        id: "job-cancel-msg",
        operationId: "op-2",
        lessonId: lesson.id,
        classLocalId: "cls-1",
        operation: "cancel",
        status: "pending",
        attempts: 0,
        retryAt: null,
        createdAt: new Date("2026-12-07T10:02:00Z"),
        error: null,
        payload: { ...lesson },
      },
    );

    const cancelLesson = vi.fn();
    await processClassInJob(async () => ({ cancelLesson }) as never);
    expect(cancelLesson).not.toHaveBeenCalled();
    expect(jobs[1].status).toBe("completed");
    expect(stateRef.state!.lessons[0].sync).toBe("已同步");
    expect(stateRef.state!.lessons[0].syncState).toBe("completed");
  });

  it("lesson.create 返回 ClassIn v2 code 120（开课时间已过）时标记 classInCreateFailed 且不可重试，取消后本地直接完结", async () => {
    const lesson = setupLesson("未开始");
    const jobs: JobRow[] = stateRef.jobs;
    jobs.push({
      id: "job-create-120",
      operationId: "op-create-120",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "create",
      status: "pending",
      attempts: 0,
      retryAt: null,
      createdAt: new Date("2026-12-25T04:14:06Z"),
      error: null,
      payload: { ...lesson },
    });

    const cancelLesson = vi.fn();
    const clientFactory = async () =>
      ({
        callV2: async () => {
          throw new ClassInApiError(120, "ClassIn v2 code 120: 开课时间至少一分钟以后");
        },
        cancelLesson,
      }) as never;

    await processClassInJob(clientFactory);
    expect(jobs[0].status).toBe("failed");
    expect(jobs[0].error).toBe("ClassIn v2 code 120: 开课时间至少一分钟以后");
    expect((jobs[0].payload as { verification?: { outcome: string } }).verification).toEqual({
      outcome: "not-applied",
    });
    expect(stateRef.state!.lessons[0].syncState).toBe("failed");
    expect(stateRef.state!.lessons[0].classInCreateFailed).toBe(true);
    expect(stateRef.state!.lessons[0].syncRetryable).toBe(false);

    // 不允许对 code 120 失败建课盲目重试
    await expect(retryClassInLesson(lesson.id, mockDb as never)).rejects.toThrow(
      /开课时间已过.*取消该课节后重新排课/,
    );

    // 取消清理后，cancel 任务识别 neverCreated 本地直接完结并清除 classInCreateFailed
    stateRef.state!.lessons[0] = { ...stateRef.state!.lessons[0], status: "已取消" };
    jobs[0].status = "superseded";
    jobs.push({
      id: "job-cancel-120",
      operationId: "op-cancel-120",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "cancel",
      status: "pending",
      attempts: 0,
      retryAt: null,
      createdAt: new Date("2026-12-25T08:00:00Z"),
      error: null,
      payload: { ...stateRef.state!.lessons[0] },
    });

    await processClassInJob(clientFactory);
    expect(cancelLesson).not.toHaveBeenCalled();
    expect(jobs[1].status).toBe("completed");
    expect(stateRef.state!.lessons[0].sync).toBe("已同步");
    expect(stateRef.state!.lessons[0].syncState).toBe("completed");
    expect(stateRef.state!.lessons[0].classInCreateFailed).toBeUndefined();
  });

  it("commandOperationResultFromJobs 对 code 120 建课失败返回 retryable:false，resumeCommandOperation 拦截 code 120 并在可重试时清除 classInCreateFailed", async () => {
    const lesson = setupLesson("未开始");
    const cmdRecord = {
      id: "op-sched-120",
      accountId: "u1",
      command: {
        type: "lesson.schedule",
        studentId: lesson.studentId,
        teacherId: lesson.teacherId,
        slots: [{ date: lesson.date, time: lesson.time }],
        duration: lesson.duration,
        kind: lesson.kind,
        material: lesson.material,
      },
      message: "排课完成",
      createdAt: new Date("2026-12-25T04:14:00Z"),
    };

    const res120 = commandOperationResultFromJobs(
      cmdRecord as never,
      stateRef.state!,
      [
        {
          operation: "create",
          status: "failed",
          error: "ClassIn v2 code 120: 开课时间至少一分钟以后",
          lessonId: lesson.id,
        },
      ],
    );
    expect(res120.status).toBe("failed");
    expect(res120.retryable).toBe(false);
    expect(res120.message).toContain("开课时间已过");

    stateRef.jobs.push({
      id: "job-120-blocked",
      operationId: "op-sched-120",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "create",
      status: "failed",
      attempts: 1,
      retryAt: null,
      createdAt: new Date("2026-12-25T04:14:00Z"),
      error: "ClassIn v2 code 120: 开课时间至少一分钟以后",
      payload: { ...stateRef.state!.lessons[0] },
    });
    await expect(
      resumeCommandOperation(
        mockDb as never,
        cmdRecord as never,
        stateRef.state!,
        { accountId: "u1", roleId: "admin", name: "管理员" },
      ),
    ).rejects.toThrow(/开课时间已过/);

    // 临时网络错误导致的 failed 建课任务可续传，且续传时必须清除 classInCreateFailed
    stateRef.jobs.length = 0;
    stateRef.state!.lessons[0] = {
      ...stateRef.state!.lessons[0],
      sync: "未同步",
      syncState: "failed",
      syncRetryable: true,
      classInCreateFailed: true,
    };
    stateRef.jobs.push({
      id: "job-retryable-create",
      operationId: "op-sched-retry",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "create",
      status: "failed",
      attempts: 1,
      retryAt: null,
      createdAt: new Date("2026-12-25T05:00:00Z"),
      error: "ClassIn HTTP 502",
      payload: { ...stateRef.state!.lessons[0] },
    });
    const retryCmd = { ...cmdRecord, id: "op-sched-retry" };
    await resumeCommandOperation(
      mockDb as never,
      retryCmd as never,
      stateRef.state!,
      { accountId: "u1", roleId: "admin", name: "管理员" },
    );
    expect(stateRef.state!.lessons[0].classInCreateFailed).toBeUndefined();
    expect(stateRef.state!.lessons[0].syncState).toBe("pending");
    expect(stateRef.jobs[0].status).toBe("pending");
  });

  it("QA-12: create 在 setStep 前失败后取消课程，cancel 任务判定 neverCreated 一次成功并释放课时", async () => {
    const lesson = stateRef.state!.lessons[0]!;
    lesson.status = "已取消";
    lesson.sync = "处理中";
    lesson.syncState = "pending";
    // 历史 create 任务在 setStep 前失败（attempts=1, 无 classinStep, 无 verification）并已被 superseded
    stateRef.jobs.push(
      {
        id: "job-create-prestep-fail",
        operationId: "op-create-pre",
        lessonId: lesson.id,
        classLocalId: null,
        operation: "create",
        status: "superseded",
        attempts: 1,
        retryAt: null,
        createdAt: new Date("2026-12-25T04:00:00Z"),
        error: "请先关联老师和学员的 ClassIn UID",
        payload: { ...lesson, status: "未开始" },
      },
      {
        id: "job-cancel-after-prestep",
        operationId: "op-cancel-pre",
        lessonId: lesson.id,
        classLocalId: null,
        operation: "cancel",
        status: "pending",
        attempts: 0,
        retryAt: null,
        createdAt: new Date("2026-12-25T05:00:00Z"),
        error: null,
        payload: { ...lesson },
      },
    );

    await processClassInJob();
    expect(stateRef.jobs[1]!.status).toBe("completed");
    expect(stateRef.state!.lessons[0]!.sync).toBe("已同步");
    expect(stateRef.state!.lessons[0]!.syncState).toBe("completed");
  });

  it("QA-13: resumeCommandOperation 重试已落库的取消/排课同步不受当前 3h 窗口或后续锁课拦截", async () => {
    const ops = stateRef.state!.accounts.find((a) => a.id === "u2")!;
    const student = stateRef.state!.students.find((s) => s.ownerAccountId === ops.id)!;
    const teacher = stateRef.state!.teachers.find((t) => t.team === ops.team) ?? stateRef.state!.teachers[0]!;
    const lesson = stateRef.state!.lessons[0]!;
    lesson.studentId = student.id;
    lesson.teacherId = teacher.id;
    lesson.date = "2026-12-26";
    lesson.time = "23:00";
    lesson.status = "已取消";
    lesson.sync = "未同步";
    lesson.syncState = "failed";
    lesson.syncRetryable = true;

    // 1. T-3.5h 取消命令（未写 cancelledAt），后续进入 T-2h 且学员无免扣权益，重试同步仍应成功放行
    stateRef.jobs.push({
      id: "job-cancel-retry-qa13",
      operationId: "op-cancel-qa13",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "cancel",
      status: "failed",
      attempts: 1,
      retryAt: null,
      createdAt: new Date("2026-12-26T11:30:00Z"),
      error: "ClassIn HTTP 502",
      payload: { ...lesson },
    });
    const cancelCmdRecord = {
      id: "op-cancel-qa13",
      accountId: ops.id,
      command: {
        type: "lesson.cancel",
        id: lesson.id,
        responsibility: "学员",
        kind: "学员请假",
        reason: "提前3.5h取消但ClassIn瞬时失败",
      },
      message: "已取消",
      createdAt: new Date("2026-12-26T11:30:00Z"),
    };
    await resumeCommandOperation(
      mockDb as never,
      cancelCmdRecord as never,
      stateRef.state!,
      { accountId: ops.id, roleId: ops.roleId, name: ops.name },
    );
    expect(stateRef.jobs[0]!.status).toBe("pending");

    // 2. 排课后该时段被管理员加锁，原操作人重试建课同步仍应成功放行
    stateRef.jobs.length = 0;
    lesson.status = "未开始";
    lesson.sync = "未同步";
    lesson.syncState = "failed";
    lesson.syncRetryable = true;
    stateRef.state!.teacherSlotLocks = [
      {
        id: "lock-after-sched",
        teacherId: teacher.id,
        kind: "single",
        date: lesson.date,
        time: lesson.time,
        status: "locked",
        lockedBy: "管理员",
        lockedByAccountId: "u1",
        lockNote: "",
        assignNote: "",
        lockedAt: "2026-12-26T00:00:00Z",
        updatedAt: "2026-12-26T00:00:00Z",
      },
    ];
    stateRef.jobs.push({
      id: "job-create-retry-qa13",
      operationId: "op-create-qa13",
      lessonId: lesson.id,
      classLocalId: null,
      operation: "create",
      status: "failed",
      attempts: 1,
      retryAt: null,
      createdAt: new Date("2026-12-26T10:00:00Z"),
      error: "ClassIn HTTP 502",
      payload: { ...lesson },
    });
    const schedCmdRecord = {
      id: "op-create-qa13",
      accountId: ops.id,
      command: {
        type: "lesson.schedule",
        studentId: student.id,
        teacherId: teacher.id,
        kind: "临时课",
        material: lesson.material,
        duration: 25,
        slots: [{ date: lesson.date, time: lesson.time }],
      },
      message: "已排课",
      createdAt: new Date("2026-12-26T10:00:00Z"),
    };
    await resumeCommandOperation(
      mockDb as never,
      schedCmdRecord as never,
      stateRef.state!,
      { accountId: ops.id, roleId: ops.roleId, name: ops.name },
    );
    expect(stateRef.jobs[0]!.status).toBe("pending");
  });

  it("QA-28: create 写回时课节已转为待确认（未取消），仍正确回写 sync=已同步 不卡处理中", async () => {
    const lesson = stateRef.state!.lessons[0]!;
    const teacher = stateRef.state!.teachers.find((t) => t.id === lesson.teacherId)!;
    teacher.classInUid = "10001";
    stateRef.state!.classInAccounts = [
      {
        id: "cia-qa28",
        phone: "13800000028",
        uid: "20001",
        studentIds: [lesson.studentId],
      },
    ];
    lesson.status = "待确认";
    lesson.sync = "处理中";
    lesson.syncState = "pending";
    stateRef.mappings.push({
      lessonId: lesson.id,
      classLocalId: "cls-local-qa28",
      courseId: "99001",
      classId: null,
      activityId: null,
      teacherUid: "10001",
      studentUid: "20001",
    });
    stateRef.jobs.push({
      id: "job-create-qa28",
      operationId: "op-create-qa28",
      lessonId: lesson.id,
      classLocalId: "cls-local-qa28",
      operation: "create",
      status: "pending",
      attempts: 0,
      retryAt: null,
      createdAt: new Date("2026-12-26T00:00:00Z"),
      error: null,
      payload: { ...lesson, status: "未开始" },
    });

    await processClassInJob(async () => ({
      callV2: async () => ({ classId: "556677", activityId: "889900" }),
    }) as never);

    expect(stateRef.jobs[0]!.status).toBe("completed");
    expect(stateRef.state!.lessons[0]!.sync).toBe("已同步");
    expect(stateRef.state!.lessons[0]!.syncState).toBe("completed");
  });
});
