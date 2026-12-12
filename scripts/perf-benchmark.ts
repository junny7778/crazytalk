import "dotenv/config";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { rm } from "node:fs/promises";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  addDays,
  DEMO_TODAY,
  emptyStudentProfile,
  staffRoles,
  stateSchema,
  superAdminRole,
  type DemoState,
} from "../packages/shared/src/model";
import { getStudentSummary } from "../packages/shared/src/studentSummary";
import { getStateIndexes } from "../packages/shared/src/stateIndexes";
import { createSeed } from "../packages/shared/src/seed";
import { passwordHash } from "../apps/api/src/auth";

const TARGET_STUDENTS = 1000;
const TARGET_TEACHERS = 100;
const TARGET_ORDERS = 1200;
const TARGET_LESSONS = 30000;
const TARGET_CREDITS = 30000;
const TARGET_REPORTS = 20000;
const TARGET_FEEDBACK = 3000;
const TARGET_EVENTS = 50000;
const TARGET_TASKS = 1000;
const TARGET_MESSAGES = 1000;
const TARGET_CLASSES = 300;
const TARGET_CLASS_LESSONS = 10000;
const TARGET_JOBS = 1000;
const TARGET_WEBHOOKS = 500;

function buildLargeState(adminAccount: { id: string; name: string; login: string }): DemoState {
  const base = createSeed();
  const projects = ["K12", "14", "乐说"];
  const channels = ["许老师", "ToC", "黄子妈妈", "艺动"];
  const sos = ["BigBrains", "CleverOaks", "WeTalk", "Mellany"];

  const teachers = Array.from({ length: TARGET_TEACHERS }, (_, i) => {
    const template = base.teachers[i % base.teachers.length];
    return {
      ...structuredClone(template),
      id: `bench-t-${i + 1}`,
      name: `T. Bench${i + 1}`,
      teacherNumber: String(10000001 + i),
      so: sos[i % sos.length],
      phone: `1391000${String(i).padStart(4, "0")}`,
      classInUid: String(1000000 + i),
      team: i % 2 === 0 ? "A队" : "B队",
      group: i % 2 === 0 ? "一组" : "二组",
    };
  });

  const students = Array.from({ length: TARGET_STUDENTS }, (_, i) => {
    const teacher = teachers[i % teachers.length];
    return {
      ...emptyStudentProfile(),
      id: `bench-s-${i + 1}`,
      name: `学员${i + 1}`,
      chineseName: `学员${i + 1}`,
      englishName: `Student${i + 1}`,
      age: 7 + (i % 10),
      project: projects[i % projects.length],
      channel: channels[i % channels.length],
      owner: adminAccount.name,
      ownerAccountId: adminAccount.id,
      phone: `1381000${String(i).padStart(4, "0")}`,
      status: "在读" as const,
      orderStatus: "正常" as const,
      level: (["L1", "L2", "L3"] as const)[i % 3],
      material: "Power Up 1",
      teacherId: teacher.id,
      teacherName: teacher.name,
      balance: 24,
      createdAt: "2026-01-01",
      lastLesson: DEMO_TODAY,
      teacherChanges: [],
      serviceStopResults: [],
      monthlyRecords: [],
    };
  });

  const orders = Array.from({ length: TARGET_ORDERS }, (_, i) => {
    const s = students[i % students.length];
    return {
      id: `bench-ord-${i + 1}`,
      studentIds: [s.id],
      units: 48,
      balance: 24,
      date: "2026-01-01",
      kind: "新购",
      channel: s.channel,
      project: s.project,
    };
  });

  const lessons = Array.from({ length: TARGET_LESSONS }, (_, i) => {
    const s = students[i % students.length];
    const t = teachers[i % teachers.length];
    const o = orders[i % orders.length];
    const dayOffset = (i % 180) - 150;
    const date = addDays(DEMO_TODAY, dayOffset);
    const hour = 10 + (i % 12);
    const time = `${String(hour).padStart(2, "0")}:${i % 2 === 0 ? "00" : "30"}`;
    const isPast = dayOffset < 0;
    return {
      id: `bench-l-${i + 1}`,
      studentId: s.id,
      teacherId: t.id,
      orderId: o.id,
      date,
      time,
      duration: 25,
      kind: (i % 4 === 0 ? "临时课" : "固定课") as "临时课" | "固定课",
      status: (isPast ? "已完成" : "未开始") as "已完成" | "未开始",
      attendance: "正常",
      deducted: isPast,
      confirmedUnits: 1,
      sync: "已同步" as const,
      syncReason: "",
      material: "Power Up 1",
      note: "",
      teacherIn: isPast ? time : "",
      teacherOut: isPast ? time : "",
      studentIn: isPast ? time : "",
      studentOut: isPast ? time : "",
      leaveFlag: false,
      conflict: false,
    };
  });

  const credits = Array.from({ length: TARGET_CREDITS }, (_, i) => {
    const s = students[i % students.length];
    const l = lessons[i % lessons.length];
    const o = orders[i % orders.length];
    return {
      id: `bench-c-${i + 1}`,
      studentId: s.id,
      orderId: o.id,
      lessonId: l.id,
      type: (i % 20 === 0 ? "续费" : "上课扣减") as "续费" | "上课扣减",
      units: i % 20 === 0 ? 48 : -1,
      balance: 24,
      date: l.date,
      note: "基准压测流水记录",
      operator: adminAccount.name,
      recordedAt: "2026-10-01T10:00:00.000Z",
    };
  });

  const reports = Array.from({ length: TARGET_REPORTS }, (_, i) => {
    const l = lessons[i % lessons.length];
    return {
      id: `bench-r-${i + 1}`,
      studentId: l.studentId,
      teacherId: l.teacherId,
      lessonId: l.id,
      date: l.date,
      material: "Power Up 1",
      from: "Unit 1",
      to: "Unit 2",
      rating: 5,
      comment: "Great progress in class today!",
      suggestedLevel: "L2",
    };
  });

  const feedback = Array.from({ length: TARGET_FEEDBACK }, (_, i) => {
    const s = students[i % students.length];
    const t = teachers[i % teachers.length];
    const l = lessons[i % lessons.length];
    return {
      id: `bench-fb-${i + 1}`,
      studentId: s.id,
      teacherId: t.id,
      lessonId: l.id,
      teacherName: t.name,
      source: s.project,
      so: t.so,
      date: addDays(DEMO_TODAY, -(i % 90)),
      rating: (i % 5 === 0 ? "差评" : "好评") as "差评" | "好评",
      category: "教学态度",
      categories: ["教学态度"],
      content: `压测反馈内容第 ${i + 1} 条，用于模拟真实文本负载`,
      status: (i % 3 === 0 ? "待处理" : "已完成") as "待处理" | "已完成",
      owner: adminAccount.name,
      verdict: i % 3 === 0 ? "" : "无责",
      measures: [],
      repeat: false,
      stage: "课中问题",
      grade: "",
      customerProgress: "",
      customerResult: "",
      jointVerdict: "",
      tmResult: "",
      tmDate: "",
      tmNote: "",
      processNote: "",
      screenshots: [],
      followUps: [],
    };
  });

  const events = Array.from({ length: TARGET_EVENTS }, (_, i) => {
    const s = students[i % students.length];
    return {
      id: `bench-ev-${i + 1}`,
      studentId: s.id,
      teacherId: s.teacherId,
      date: addDays(DEMO_TODAY, -(i % 120)),
      type: i % 3 === 0 ? "确认上课" : "回访",
      content: `压测操作日志 #${i + 1}：学员 ${s.name} 完成服务动作记录`,
      operator: adminAccount.name,
      recordedAt: new Date(Date.UTC(2026, 9, 31, 10, 0, 0) - i * 60000).toISOString(),
    };
  });

  const tasks = Array.from({ length: TARGET_TASKS }, (_, i) => {
    const s = students[i % students.length];
    return {
      id: `bench-task-${i + 1}`,
      studentId: s.id,
      title: "回访跟进",
      owner: adminAccount.name,
      ownerAccountId: adminAccount.id,
      dueDate: DEMO_TODAY,
      note: "跟进学习情况",
      status: (i % 2 === 0 ? "待处理" : "已完成") as "待处理" | "已完成",
      result: i % 2 === 0 ? "" : "已完成回访",
      completedAt: i % 2 === 0 ? "" : "2026-10-30T10:00:00.000Z",
    };
  });

  const teacherMessages = Array.from({ length: TARGET_MESSAGES }, (_, i) => {
    const t = teachers[i % teachers.length];
    return {
      id: `bench-msg-${i + 1}`,
      teacherId: t.id,
      category: "academic",
      title: `教学通知 #${i + 1}`,
      body: "请及时确认近期课表安排与课后反馈。",
      createdAt: "2026-10-30T10:00:00.000Z",
      createdBy: adminAccount.name,
    };
  });

  return stateSchema.parse({
    ...base,
    revision: 100,
    students,
    teachers,
    orders,
    lessons,
    credits,
    reports,
    feedback,
    events,
    tasks,
    teacherMessages,
    roles: [superAdminRole(), ...staffRoles().filter((r) => r.id !== "admin")],
    accounts: [
      {
        id: adminAccount.id,
        name: adminAccount.name,
        phone: adminAccount.login,
        roleId: "admin",
        scope: "全部",
        enabled: true,
        classInUid: "9990001",
      },
    ],
  });
}

async function batchSeedDatabase(prisma: PrismaClient, state: DemoState) {
  await prisma.businessSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      data: {
        version: state.version,
        revision: state.revision,
        packageBalanceVersion: state.packageBalanceVersion,
        importedBatches: state.importedBatches,
        rules: state.rules,
        connection: state.connection,
        language: state.language,
      },
    },
    update: {
      data: {
        version: state.version,
        revision: state.revision,
        packageBalanceVersion: state.packageBalanceVersion,
        importedBatches: state.importedBatches,
        rules: state.rules,
        connection: state.connection,
        language: state.language,
      },
    },
  });

  const simpleTables: [string, unknown[]][] = [
    ["Teacher", state.teachers],
    ["Order", state.orders ?? []],
    ["Feedback", state.feedback],
    ["Event", state.events],
    ["TeacherAction", state.actions],
    ["Payroll", state.payroll],
    ["Role", state.roles],
    ["TeamAccount", state.accounts],
    ["Catalog", state.catalog],
    ["Leave", state.leaves],
    ["Referral", state.referrals],
    ["Task", state.tasks],
    ["ClassInAccount", state.classInAccounts ?? []],
    ["SlotLock", state.slotLocks ?? []],
    ["PayTerms", state.payTerms ?? []],
    ["Settlement", state.settlements ?? []],
    ["TeacherCheckIn", state.teacherCheckIns ?? []],
    ["Announcement", state.announcements ?? []],
    ["TeacherMessage", state.teacherMessages ?? []],
    ["TrainingCourse", state.trainingCourses ?? []],
    ["TrainingAttempt", state.trainingAttempts ?? []],
    ["StudentFeedback", state.studentFeedbacks ?? []],
  ];

  const CHUNK = 5000;
  for (let i = 0; i < state.students.length; i += CHUNK) {
    const slice = state.students.slice(i, i + CHUNK);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Student" ("id","position","data","owner","project","channel")
       SELECT * FROM UNNEST($1::text[], $2::int[], $3::jsonb[], $4::text[], $5::text[], $6::text[])`,
      slice.map((r) => r.id),
      slice.map((_, idx) => i + idx),
      slice.map((r) => JSON.stringify(r)),
      slice.map((r) => r.owner),
      slice.map((r) => r.project),
      slice.map((r) => r.channel),
    );
  }

  for (const [table, rows] of simpleTables) {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await prisma.$executeRawUnsafe(
        `INSERT INTO "${table}" ("id","position","data")
         SELECT * FROM UNNEST($1::text[], $2::int[], $3::jsonb[])`,
        slice.map((r: any, idx) => r.id || `${table}-${i + idx}`),
        slice.map((_, idx) => i + idx),
        slice.map((r) => JSON.stringify(r)),
      );
    }
  }

  for (let i = 0; i < state.lessons.length; i += CHUNK) {
    const slice = state.lessons.slice(i, i + CHUNK);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Lesson" ("id","position","data","studentId","teacherId","orderId","date","time","status")
       SELECT * FROM UNNEST($1::text[], $2::int[], $3::jsonb[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])`,
      slice.map((r) => r.id),
      slice.map((_, idx) => i + idx),
      slice.map((r) => JSON.stringify(r)),
      slice.map((r) => r.studentId),
      slice.map((r) => r.teacherId),
      slice.map((r) => r.orderId ?? null),
      slice.map((r) => r.date),
      slice.map((r) => r.time),
      slice.map((r) => r.status),
    );
  }

  for (let i = 0; i < state.credits.length; i += CHUNK) {
    const slice = state.credits.slice(i, i + CHUNK);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Credit" ("id","position","data","studentId","orderId","lessonId")
       SELECT * FROM UNNEST($1::text[], $2::int[], $3::jsonb[], $4::text[], $5::text[], $6::text[])`,
      slice.map((r) => r.id),
      slice.map((_, idx) => i + idx),
      slice.map((r) => JSON.stringify(r)),
      slice.map((r) => r.studentId),
      slice.map((r) => r.orderId ?? null),
      slice.map((r) => r.lessonId ?? null),
    );
  }

  for (let i = 0; i < state.reports.length; i += CHUNK) {
    const slice = state.reports.slice(i, i + CHUNK);
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Report" ("id","position","data","lessonId")
       SELECT * FROM UNNEST($1::text[], $2::int[], $3::jsonb[], $4::text[])`,
      slice.map((r) => r.id),
      slice.map((_, idx) => i + idx),
      slice.map((r) => JSON.stringify(r)),
      slice.map((r) => r.lessonId),
    );
  }

  // Seed ClassInClass, ClassInLesson, ClassInJob, ClassInWebhook
  const classes = Array.from({ length: TARGET_CLASSES }, (_, i) => {
    const s = state.students[i];
    const t = state.teachers[i % state.teachers.length];
    return {
      id: `bench-cls-${i + 1}`,
      studentId: s.id,
      teacherId: t.id,
      courseId: String(700000 + i + 1),
      name: `${s.chineseName} ${s.id} - ${t.name} 学习群`,
      ownerAccountId: state.accounts[0].id,
      studentUid: String(2000000 + i),
      teacherUids: [t.classInUid!],
      mainTeacherUid: state.accounts[0].classInUid,
      ownerMode: "headteacher",
    };
  });
  await prisma.classInClass.createMany({ data: classes });

  const classLessons = Array.from({ length: TARGET_CLASS_LESSONS }, (_, i) => {
    const l = state.lessons[i];
    const cls = classes[i % classes.length];
    return {
      lessonId: l.id,
      courseId: cls.courseId,
      classId: String(8000000 + i + 1),
      activityId: String(9000000 + i + 1),
      classLocalId: cls.id,
      teacherUid: cls.teacherUids[0],
      studentUid: cls.studentUid,
    };
  });
  await prisma.classInLesson.createMany({ data: classLessons });

  const jobs = Array.from({ length: TARGET_JOBS }, (_, i) => {
    const l = state.lessons[i];
    const cls = classes[i % classes.length];
    return {
      id: `bench-job-${i + 1}`,
      lessonId: i % 5 === 0 ? null : l.id,
      classLocalId: cls.id,
      operation: i % 5 === 0 ? "course.member" : "create",
      payload: i % 5 === 0
        ? { courseId: cls.courseId, studentId: cls.studentId, memberUid: cls.teacherUids[0] }
        : { ...l, classinStep: "lesson.create" },
      status: i === 0 ? "failed" : "completed",
      attempts: 1,
      error: i === 0 ? "Mock error" : null,
    };
  });
  await prisma.classInJob.createMany({ data: jobs });

  const webhooks = Array.from({ length: TARGET_WEBHOOKS }, (_, i) => {
    const cls = classes[i % classes.length];
    return {
      id: `bench-wh-${i + 1}`,
      command: "Attendance",
      payload: { Cmd: "Attendance", CourseID: cls.courseId, ClassID: String(8000000 + i + 1) },
      processedAt: new Date(),
      error: i === 0 ? "Mock webhook notice" : null,
    };
  });
  await prisma.classInWebhook.createMany({ data: webhooks });
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx] * 100) / 100;
}

async function main() {
  const outArg = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
  const label = process.argv.find((a) => a.startsWith("--label="))?.slice(8) || "run";
  const baseUrl = process.env.DATABASE_URL || "postgresql://crazytalk:local-development-only@127.0.0.1:55432/crazytalk_dev";
  const url = new URL(baseUrl);
  const schema = "bench_" + randomUUID().replaceAll("-", "");
  url.searchParams.set("schema", schema);

  const prisma = new PrismaClient({ datasourceUrl: url.href });
  const migration = spawn(resolve(process.cwd(), "apps/api/node_modules/.bin/prisma"), ["migrate", "deploy"], {
    cwd: resolve(process.cwd(), "apps/api"),
    env: { ...process.env, DATABASE_URL: url.href },
    stdio: "pipe",
  });
  const [exit] = await once(migration, "exit");
  if (exit !== 0) throw new Error("Benchmark schema migration failed");

  const password = "Bench1!" + randomUUID().slice(0, 8);
  const identity = await prisma.account.create({
    data: {
      login: "bench_admin",
      name: "压测管理员",
      roleId: "admin",
      passwordHash: await passwordHash(password),
    },
  });

  console.log(`[${label}] Building & seeding 1,000 students / 30k lessons / 50k events...`);
  const seedStart = performance.now();
  const state = buildLargeState({ id: identity.id, name: identity.name, login: identity.login });
  await batchSeedDatabase(prisma, state);
  console.log(`[${label}] Seeded in ${Math.round(performance.now() - seedStart)} ms`);

  // Client summary computation benchmark (with WeakMap O(1) indexes)
  const indexes = getStateIndexes(state);
  const summaryStart = performance.now();
  for (const s of state.students) {
    getStudentSummary(state, s.id, undefined, indexes);
  }
  const clientSummaryMs = Math.round((performance.now() - summaryStart) * 100) / 100;

  const port = "3199";
  const server = spawn(resolve(process.cwd(), "apps/api/node_modules/.bin/tsx"), ["src/integration-server.ts"], {
    cwd: resolve(process.cwd(), "apps/api"),
    env: {
      ...process.env,
      DATABASE_URL: url.href,
      API_PORT: port,
      NODE_ENV: "test",
      CLASSIN_API_BASE: "https://127.0.0.1:1",
      CLASSIN_SID: "test",
      CLASSIN_SECRET: "test",
      FEISHU_ENABLED: "false",
      FEISHU_APP_ID: "",
      FEISHU_APP_SECRET: "",
      CLASSIN_DATA_DIRECTORY: ".data/" + schema,
      UPLOAD_DIRECTORY: ".data/" + schema + "/uploads",
      BUSINESS_ORIGIN: "http://127.0.0.1:5175,http://127.0.0.1:5176",
    },
    stdio: "pipe",
  });

  let serverLogs = "";
  server.stdout?.on("data", (d) => (serverLogs += String(d)));
  server.stderr?.on("data", (d) => (serverLogs += String(d)));

  const results: Record<string, unknown> = {
    label,
    dataset: {
      students: TARGET_STUDENTS,
      teachers: TARGET_TEACHERS,
      lessons: TARGET_LESSONS,
      credits: TARGET_CREDITS,
      reports: TARGET_REPORTS,
      events: TARGET_EVENTS,
      classes: TARGET_CLASSES,
      classLessons: TARGET_CLASS_LESSONS,
    },
    clientSummaryAll1000Ms: clientSummaryMs,
  };

  try {
    const origin = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${origin}/api/health`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }

    const loginRes = await fetch(`${origin}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5175" },
      body: JSON.stringify({ login: "bench_admin", password }),
    });
    const loginBody = await loginRes.json();
    const cookie = loginRes.headers.get("set-cookie")!.split(";")[0];
    const headers: Record<string, string> = {
      "content-type": "application/json",
      origin: "http://127.0.0.1:5175",
      cookie,
      "x-csrf-token": loginBody.csrfToken,
    };

    // 1. Cold GET /api/state
    let scopeHash = "";
    let revision = 100;
    let fingerprint = "";
    const coldStart = performance.now();
    try {
      const coldRes = await fetch(`${origin}/api/state`, { headers, signal: AbortSignal.timeout(20000) });
      const coldBuf = Buffer.from(await coldRes.arrayBuffer());
      const coldMs = Math.round((performance.now() - coldStart) * 100) / 100;
      const coldJson = JSON.parse(coldBuf.toString("utf8"));
      const statePayload = coldJson.data ?? coldJson;
      scopeHash = coldJson.scopeHash || coldRes.headers.get("x-scope-hash") || "";
      revision = statePayload.revision ?? coldJson.revision ?? 100;
      fingerprint = coldJson.fingerprint || coldRes.headers.get("x-state-fingerprint") || "";
      results.coldState = {
        status: coldRes.status,
        ms: coldMs,
        rawBytes: coldBuf.length,
        gzipBytes: gzipSync(coldBuf).length,
        returnedEvents: Array.isArray(statePayload.events) ? statePayload.events.length : 0,
      };
    } catch (err) {
      results.coldState = {
        status: "TIMEOUT",
        ms: Math.round((performance.now() - coldStart) * 100) / 100,
        error: String(err),
      };
    }
    console.log(`[${label}] coldState:`, JSON.stringify(results.coldState));

    // 2. Single write POST /api/commands (service.add -> unshift to events!)
    const prevRevision = revision;
    const prevFingerprint = fingerprint;
    const writeStart = performance.now();
    let writeResult: Record<string, unknown>;
    try {
      const wRes = await fetch(`${origin}/api/commands`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(35000),
        body: JSON.stringify({
          requestId: randomUUID(),
          ...(scopeHash ? { clientRevision: revision, scopeHash } : {}),
          command: {
            type: "service.add",
            studentId: "bench-s-1",
            content: "压测回访写入验证",
            stage: "常规跟进",
            stars: 4,
          },
        }),
      });
      const wBuf = Buffer.from(await wRes.arrayBuffer());
      if (wRes.ok) {
        const wJson = JSON.parse(wBuf.toString("utf8"));
        revision = wJson.delta?.revision ?? wJson.data?.revision ?? revision + 1;
        fingerprint = wJson.fingerprint ?? fingerprint;
      }
      writeResult = {
        status: wRes.status,
        ms: Math.round((performance.now() - writeStart) * 100) / 100,
        bytes: wBuf.length,
      };
    } catch (err) {
      writeResult = {
        status: "TIMEOUT_OR_ERROR",
        ms: Math.round((performance.now() - writeStart) * 100) / 100,
        error: String(err),
      };
    }
    results.singleWriteCommand = writeResult;
    console.log(`[${label}] singleWriteCommand:`, JSON.stringify(results.singleWriteCommand));

    // 2b. Delta sync after single write
    try {
      const dStart = performance.now();
      const dUrl = `${origin}/api/state?sinceRevision=${prevRevision}&sinceFingerprint=${encodeURIComponent(prevFingerprint)}&scopeHash=${encodeURIComponent(scopeHash)}`;
      const dRes = await fetch(dUrl, { headers, signal: AbortSignal.timeout(5000) });
      const dBuf = Buffer.from(await dRes.arrayBuffer());
      const dJson = dBuf.length ? JSON.parse(dBuf.toString("utf8")) : {};
      fingerprint = dJson.fingerprint ?? fingerprint;
      revision = dJson.revision ?? revision;
      results.deltaSync = {
        status: dRes.status,
        mode: dJson.mode ?? "unknown",
        ms: Math.round((performance.now() - dStart) * 100) / 100,
        bytes: dBuf.length,
      };
      console.log(`[${label}] deltaSync:`, JSON.stringify(results.deltaSync));
    } catch {}

    // 3. 50 concurrent steady-state sync requests
    const syncUrl = scopeHash
      ? `${origin}/api/state?sinceRevision=${revision}&sinceFingerprint=${encodeURIComponent(fingerprint)}&scopeHash=${encodeURIComponent(scopeHash)}`
      : `${origin}/api/state`;
    const syncWallStart = performance.now();
    const syncTimings = await Promise.all(
      Array.from({ length: 50 }, async () => {
        const t0 = performance.now();
        try {
          const r = await fetch(syncUrl, { headers, signal: AbortSignal.timeout(25000) });
          const b = Buffer.from(await r.arrayBuffer());
          return { status: String(r.status), ms: performance.now() - t0, bytes: b.length };
        } catch {
          return { status: "TIMEOUT", ms: performance.now() - t0, bytes: 0 };
        }
      }),
    );
    const syncWallMs = Math.round((performance.now() - syncWallStart) * 100) / 100;
    const sortedSync = syncTimings.map((x) => x.ms).sort((a, b) => a - b);
    results.concurrent50Sync = {
      wallMs: syncWallMs,
      statuses: [...new Set(syncTimings.map((x) => x.status))],
      p50Ms: percentile(sortedSync, 50),
      p95Ms: percentile(sortedSync, 95),
      avgBytes: Math.round(syncTimings.reduce((s, x) => s + x.bytes, 0) / syncTimings.length),
    };
    console.log(`[${label}] concurrent50Sync:`, JSON.stringify(results.concurrent50Sync));

    // 4. GET /api/classin-classes (student scoped & full)
    const clsStart = performance.now();
    try {
      const clsRes = await fetch(`${origin}/api/classin-classes?studentId=bench-s-1`, {
        headers,
        signal: AbortSignal.timeout(15000),
      });
      const clsBuf = Buffer.from(await clsRes.arrayBuffer());
      results.classInClassesScoped = {
        status: clsRes.status,
        ms: Math.round((performance.now() - clsStart) * 100) / 100,
        bytes: clsBuf.length,
      };
      const clsAllStart = performance.now();
      const clsAllRes = await fetch(`${origin}/api/classin-classes`, {
        headers,
        signal: AbortSignal.timeout(15000),
      });
      const clsAllBuf = Buffer.from(await clsAllRes.arrayBuffer());
      results.classInClasses = {
        status: clsAllRes.status,
        ms: Math.round((performance.now() - clsAllStart) * 100) / 100,
        bytes: clsAllBuf.length,
      };
    } catch (err) {
      results.classInClasses = { status: "TIMEOUT_OR_ERROR", ms: Math.round(performance.now() - clsStart), error: String(err) };
    }
    console.log(`[${label}] classInClasses:`, JSON.stringify(results.classInClasses), "scoped:", JSON.stringify(results.classInClassesScoped));

    // 5. GET /api/classin-classes/logs?page=1&pageSize=50 (paginated)
    const logsStart = performance.now();
    try {
      const logsRes = await fetch(`${origin}/api/classin-classes/logs?page=1&pageSize=50`, {
        headers,
        signal: AbortSignal.timeout(15000),
      });
      const logsBuf = Buffer.from(await logsRes.arrayBuffer());
      results.classInLogs = {
        status: logsRes.status,
        ms: Math.round((performance.now() - logsStart) * 100) / 100,
        bytes: logsBuf.length,
      };
    } catch (err) {
      results.classInLogs = { status: "TIMEOUT_OR_ERROR", ms: Math.round(performance.now() - logsStart), error: String(err) };
    }
    console.log(`[${label}] classInLogs:`, JSON.stringify(results.classInLogs));

    // 6. Wave 3 endpoints: audit-logs & student events paginated
    try {
      const auditRes = await fetch(`${origin}/api/audit-logs?page=1&pageSize=25`, { headers, signal: AbortSignal.timeout(5000) });
      if (auditRes.ok) {
        const t0 = performance.now();
        const r2 = await fetch(`${origin}/api/audit-logs?page=1&pageSize=25`, { headers });
        const b2 = Buffer.from(await r2.arrayBuffer());
        results.auditLogsPage1 = {
          status: r2.status,
          ms: Math.round((performance.now() - t0) * 100) / 100,
          bytes: b2.length,
        };
        console.log(`[${label}] auditLogsPage1:`, JSON.stringify(results.auditLogsPage1));
      }
      const evStart = performance.now();
      const evRes = await fetch(`${origin}/api/students/bench-s-1/events?page=1&pageSize=25`, { headers });
      const evBuf = Buffer.from(await evRes.arrayBuffer());
      results.studentEventsPage1 = {
        status: evRes.status,
        ms: Math.round((performance.now() - evStart) * 100) / 100,
        bytes: evBuf.length,
      };
      console.log(`[${label}] studentEventsPage1:`, JSON.stringify(results.studentEventsPage1));
    } catch {}

    console.log(JSON.stringify(results, null, 2));
    if (outArg) {
      const target = resolve(outArg);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify(results, null, 2));
    }
  } finally {
    server.kill("SIGKILL");
    await Promise.race([once(server, "exit"), new Promise((r) => setTimeout(r, 2000))]).catch(() => undefined);
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await prisma.$disconnect();
    await rm(resolve(process.cwd(), "apps/api/.data", schema), { recursive: true, force: true }).catch(() => undefined);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
