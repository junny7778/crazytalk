import "dotenv/config";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { addDays, type DemoState } from "../../../packages/shared/src/model";
import { createSeed } from "../../../packages/shared/src/seed";
import { passwordHash } from "./auth";
import { clearFeishuTokenCache } from "./integrations/feishu-client";
import { writeState } from "./store";

interface DeliveredFeishuMessage {
  receiveIdType: string;
  receiveId: string;
  msgType: string;
  card: Record<string, unknown>;
  uuid?: string;
}

async function waitFor<T>(
  fn: () => Promise<T | null | undefined>,
  label: string,
  timeoutMs = 8000,
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fn();
    if (res) return res;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function main() {
  clearFeishuTokenCache();
  const deliveredMessages: DeliveredFeishuMessage[] = [];
  let oauthUserProfile = {
    open_id: "ou_mock_staff_tm",
    union_id: "on_mock_tm",
    name: "TM 飞书测试",
    avatar_url: "https://example.com/tm.png",
  };
  const codeToToken = new Map<string, typeof oauthUserProfile>();

  const mockFeishu = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (url.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
      res.end(
        JSON.stringify({
          code: 0,
          msg: "ok",
          tenant_access_token: "t-feishu-integration-token",
          expire: 7200,
        }),
      );
      return;
    }

    if (url.pathname === "/open-apis/authen/v2/oauth/token") {
      const code = String(body.code || "");
      res.end(
        JSON.stringify({
          code: 0,
          access_token: `user-token:${code}`,
          token_type: "Bearer",
          expires_in: 7200,
        }),
      );
      return;
    }

    if (url.pathname === "/open-apis/authen/v1/user_info") {
      const authHeader = String(req.headers.authorization || "");
      const code = authHeader.replace(/^Bearer user-token:/, "");
      const profile = codeToToken.get(code) ?? oauthUserProfile;
      res.end(JSON.stringify({ code: 0, data: profile }));
      return;
    }

    if (url.pathname === "/open-apis/im/v1/messages") {
      deliveredMessages.push({
        receiveIdType: url.searchParams.get("receive_id_type") || "",
        receiveId: String(body.receive_id || ""),
        msgType: String(body.msg_type || ""),
        card: JSON.parse(String(body.content || "{}")) as Record<string, unknown>,
        uuid: typeof body.uuid === "string" ? body.uuid : undefined,
      });
      res.end(
        JSON.stringify({
          code: 0,
          msg: "success",
          data: { message_id: `om_int_${deliveredMessages.length}` },
        }),
      );
      return;
    }

    if (url.pathname === "/open-apis/im/v1/chats") {
      res.end(
        JSON.stringify({
          code: 0,
          data: {
            has_more: false,
            page_token: "",
            items: [
              { chat_id: "oc_tm_group", name: "TM 管理群", description: "tm" },
              { chat_id: "oc_ops_group", name: "教务通知群", description: "ops" },
            ],
          },
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ code: 404, msg: "not found" }));
  });

  await new Promise<void>((resolveListen) => {
    mockFeishu.listen(0, "127.0.0.1", () => resolveListen());
  });
  const mockAddr = mockFeishu.address() as AddressInfo;
  const mockFeishuBase = `http://127.0.0.1:${mockAddr.port}`;

  const schema = "verify_feishu_" + randomUUID().replaceAll("-", "");
  const dbUrl = new URL(process.env.DATABASE_URL!);
  dbUrl.searchParams.set("schema", schema);
  const prisma = new PrismaClient({ datasourceUrl: dbUrl.href });
  const dataDir = resolve(".data", schema);
  await mkdir(dataDir, { recursive: true });

  let server: ReturnType<typeof spawn> | undefined;
  let serverOutput = "";
  const apiPort = 3195;
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    const migration = spawn("pnpm", ["exec", "prisma", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: dbUrl.href },
      stdio: "pipe",
    });
    const [migrateCode] = await once(migration, "exit");
    assert.equal(migrateCode, 0, "feishu test schema migration");

    const adminPassword = "Test1!" + randomUUID().slice(0, 8);
    const tmPassword = "Test1!" + randomUUID().slice(0, 8);
    const csPassword = "Test1!" + randomUUID().slice(0, 8);
    const teacherPassword = "Test1!" + randomUUID().slice(0, 8);

    const adminAccount = await prisma.account.create({
      data: {
        login: "admin-feishu",
        name: "管理员",
        roleId: "admin",
        passwordHash: await passwordHash(adminPassword),
      },
    });
    const tmAccount = await prisma.account.create({
      data: {
        id: "u4",
        login: "tm-feishu",
        name: "Tina",
        roleId: "tm",
        passwordHash: await passwordHash(tmPassword),
      },
    });
    const csAccount = await prisma.account.create({
      data: {
        id: "u2",
        login: "cs-feishu",
        name: "Rita",
        roleId: "ops",
        passwordHash: await passwordHash(csPassword),
      },
    });

    const seed = createSeed();
    for (const lesson of seed.lessons) lesson.autoSettlementPaused = true;
    const targetTeacher = seed.teachers[0]!;
    targetTeacher.tmAccountId = tmAccount.id;
    targetTeacher.team = "A队";
    targetTeacher.status = "在职";
    targetTeacher.needConfirm = false;
    targetTeacher.trained = true;
    targetTeacher.availabilityFrom = "";
    targetTeacher.classInUid = targetTeacher.classInUid || "900001";
    targetTeacher.availability = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      start: "08:00",
      end: "22:00",
    }));
    const targetStudent = seed.students[0]!;
    targetStudent.ownerAccountId = csAccount.id;
    targetStudent.owner = csAccount.name;
    targetStudent.balance = Math.max(targetStudent.balance, 10);
    const firstMaterial = seed.catalog.find((c) => c.type === "教材" && c.enabled);
    if (firstMaterial) {
      targetTeacher.materialIds = [...new Set([...(targetTeacher.materialIds ?? []), firstMaterial.id])];
      targetStudent.materialIds = [firstMaterial.id];
    }
    targetStudent.status = "在读";
    const u2Acc = seed.accounts.find((a) => a.id === csAccount.id);
    if (u2Acc) {
      u2Acc.enabled = true;
      u2Acc.classInUid = u2Acc.classInUid || "700001";
    }
    seed.classInAccounts ??= [];
    if (!seed.classInAccounts.some((c) => c.studentIds.includes(targetStudent.id))) {
      seed.classInAccounts.push({
        id: "ci-feishu-s1",
        phone: targetStudent.phone,
        uid: "800001",
        studentIds: [targetStudent.id],
      });
    }
    seed.accounts.push({
      id: adminAccount.id,
      name: adminAccount.name,
      phone: adminAccount.login,
      roleId: "admin",
      scope: "全部",
      enabled: true,
    });

    await prisma.account.create({
      data: {
        id: "ut-feishu",
        login: "teacher-feishu",
        name: targetTeacher.name,
        roleId: "teacher",
        teacherId: targetTeacher.id,
        passwordHash: await passwordHash(teacherPassword),
      },
    });
    seed.accounts.push({
      id: "ut-feishu",
      name: targetTeacher.name,
      phone: "teacher-feishu",
      roleId: "teacher",
      scope: "老师",
      enabled: true,
      teacherId: targetTeacher.id,
    });

    await prisma.$transaction((tx) => writeState(tx, seed), { timeout: 60_000 });

    server = spawn("pnpm", ["exec", "tsx", "src/integration-server.ts"], {
      env: {
        ...process.env,
        DATABASE_URL: dbUrl.href,
        API_PORT: String(apiPort),
        NODE_ENV: "test",
        CLASSIN_API_BASE: "https://127.0.0.1:1",
        CLASSIN_SID: "test",
        CLASSIN_SECRET: "test",
        CLASSIN_DATA_DIRECTORY: dataDir,
        FEISHU_ENABLED: "true",
        FEISHU_APP_ID: "cli_integration_test",
        FEISHU_APP_SECRET: "sec_integration_test",
        FEISHU_ADMIN_BASE_URL: "http://127.0.0.1:5175",
        FEISHU_OAUTH_REDIRECT_URI: "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
        FEISHU_API_BASE: mockFeishuBase,
        FEISHU_AUTH_BASE: mockFeishuBase,
        FEISHU_GROUP_OPS: "oc_ops_group",
        FEISHU_GROUP_TM: "oc_tm_group",
        FEISHU_GROUP_TECH: "oc_tech_group",
        FEISHU_GROUP_ALL: "",
        FEISHU_GROUPS_JSON: "",
        FEISHU_EVENT_ROUTES_JSON: "",
        UPLOAD_DIRECTORY: resolve(dataDir, "uploads"),
        BUSINESS_ORIGIN: "http://127.0.0.1:5175,http://127.0.0.1:5176",
      },
      stdio: "pipe",
    });
    server.stdout?.on("data", (c) => {
      serverOutput += String(c);
    });
    server.stderr?.on("data", (c) => {
      serverOutput += String(c);
    });

    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`${baseUrl}/api/health`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal((await fetch(`${baseUrl}/api/health`)).ok, true, serverOutput);

    async function signIn(login: string, password: string, origin: string) {
      const res = await fetch(`${baseUrl}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify({ login, password }),
      });
      assert.equal(res.status, 201, `login ${login} failed`);
      const bodyJson = (await res.json()) as { csrfToken: string };
      const cookie = res.headers.get("set-cookie")!.split(";")[0];
      return {
        "content-type": "application/json",
        origin,
        cookie,
        "x-csrf-token": bodyJson.csrfToken,
      };
    }

    const adminHeaders = await signIn("admin-feishu", adminPassword, "http://127.0.0.1:5175");
    const tmHeaders = await signIn("tm-feishu", tmPassword, "http://127.0.0.1:5175");
    const csHeaders = await signIn("cs-feishu", csPassword, "http://127.0.0.1:5175");
    const teacherHeaders = await signIn(
      "teacher-feishu",
      teacherPassword,
      "http://127.0.0.1:5176",
    );

    // 1. 老师端账号不允许调用管理端飞书绑定接口
    const teacherMe = await fetch(`${baseUrl}/api/integrations/feishu/me`, {
      headers: { ...teacherHeaders, "x-portal": "teacher" },
    });
    assert.equal(teacherMe.status, 403);

    // 2. TM 初始未绑定 -> OAuth start -> callback 绑定 -> state 防重放 -> 发私聊测试消息
    const tmInitial = (await (
      await fetch(`${baseUrl}/api/integrations/feishu/me`, { headers: tmHeaders })
    ).json()) as { configured: boolean; bound: boolean };
    assert.equal(tmInitial.configured, true);
    assert.equal(tmInitial.bound, false);

    const startRes = await fetch(`${baseUrl}/api/integrations/feishu/oauth/start`, {
      method: "POST",
      headers: tmHeaders,
      body: JSON.stringify({ returnPath: "/todos" }),
    });
    assert.equal(startRes.status, 201);
    const { authorizeUrl } = (await startRes.json()) as { authorizeUrl: string };
    const tmState = new URL(authorizeUrl).searchParams.get("state")!;
    assert.ok(tmState);

    codeToToken.set("code-tm-1", {
      open_id: "ou_tm_real_open_id_01",
      union_id: "on_tm_1",
      name: "Tina 飞书",
      avatar_url: "https://example.com/tina.png",
    });
    const cbRes = await fetch(
      `${baseUrl}/api/integrations/feishu/oauth/callback?code=code-tm-1&state=${encodeURIComponent(tmState)}`,
      { headers: { cookie: tmHeaders.cookie }, redirect: "manual" },
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get("location"), "/todos?feishu_bind=success");

    // 一次性 state 不可重放
    const replayRes = await fetch(
      `${baseUrl}/api/integrations/feishu/oauth/callback?code=code-tm-1&state=${encodeURIComponent(tmState)}`,
      { headers: { cookie: tmHeaders.cookie }, redirect: "manual" },
    );
    assert.equal(replayRes.status, 302);
    assert.ok(replayRes.headers.get("location")?.includes("feishu_bind=error"));

    const tmBound = (await (
      await fetch(`${baseUrl}/api/integrations/feishu/me`, { headers: tmHeaders })
    ).json()) as { bound: boolean; binding: { feishuName: string; openIdMasked: string } };
    assert.equal(tmBound.bound, true);
    assert.equal(tmBound.binding.feishuName, "Tina 飞书");
    assert.equal(tmBound.binding.openIdMasked, "ou_tm_r••••d_01");

    // 同一飞书 open_id 冲突检测（CS 试图绑定 TM 已占用的 open_id -> conflict）
    const csConflictStart = (await (
      await fetch(`${baseUrl}/api/integrations/feishu/oauth/start`, {
        method: "POST",
        headers: csHeaders,
        body: JSON.stringify({ returnPath: "/" }),
      })
    ).json()) as { authorizeUrl: string };
    const conflictState = new URL(csConflictStart.authorizeUrl).searchParams.get("state")!;
    const csConflictCb = await fetch(
      `${baseUrl}/api/integrations/feishu/oauth/callback?code=code-tm-1&state=${encodeURIComponent(conflictState)}`,
      { headers: { cookie: csHeaders.cookie }, redirect: "manual" },
    );
    assert.equal(csConflictCb.status, 302);
    assert.ok(csConflictCb.headers.get("location")?.includes("feishu_bind=conflict"));

    // CS 绑定自己的飞书账号
    const csStart = (await (
      await fetch(`${baseUrl}/api/integrations/feishu/oauth/start`, {
        method: "POST",
        headers: csHeaders,
        body: JSON.stringify({ returnPath: "/" }),
      })
    ).json()) as { authorizeUrl: string };
    const csState = new URL(csStart.authorizeUrl).searchParams.get("state")!;
    codeToToken.set("code-cs-1", {
      open_id: "ou_cs_real_open_id_01",
      union_id: "on_cs_1",
      name: "Rita 飞书",
      avatar_url: "https://example.com/rita.png",
    });
    const csCb = await fetch(
      `${baseUrl}/api/integrations/feishu/oauth/callback?code=code-cs-1&state=${encodeURIComponent(csState)}`,
      { headers: { cookie: csHeaders.cookie }, redirect: "manual" },
    );
    assert.equal(csCb.status, 302);
    assert.equal(csCb.headers.get("location"), "/?feishu_bind=success");

    // 发送私聊测试消息
    const testMsgRes = await fetch(`${baseUrl}/api/integrations/feishu/test-message`, {
      method: "POST",
      headers: tmHeaders,
    });
    assert.equal(testMsgRes.status, 201);
    assert.equal(
      deliveredMessages.some(
        (m) => m.receiveIdType === "open_id" && m.receiveId === "ou_tm_real_open_id_01",
      ),
      true,
    );

    // 解绑后再重绑 CS 确认可正常换绑
    const delRes = await fetch(`${baseUrl}/api/integrations/feishu/binding`, {
      method: "DELETE",
      headers: csHeaders,
    });
    assert.equal(delRes.status, 200);
    const csReStart = (await (
      await fetch(`${baseUrl}/api/integrations/feishu/oauth/start`, {
        method: "POST",
        headers: csHeaders,
        body: JSON.stringify({ returnPath: "/" }),
      })
    ).json()) as { authorizeUrl: string };
    const csReState = new URL(csReStart.authorizeUrl).searchParams.get("state")!;
    await fetch(
      `${baseUrl}/api/integrations/feishu/oauth/callback?code=code-cs-1&state=${encodeURIComponent(csReState)}`,
      { headers: { cookie: csHeaders.cookie }, redirect: "manual" },
    );

    // 为管理员绑定一个虚拟飞书 open_id，用于验证系统业务事件绝不会向管理员个人推送私聊
    await prisma.feishuBinding.create({
      data: {
        accountId: adminAccount.id,
        openId: "ou_admin_no_dm_01",
        feishuName: "管理员测试不收私聊",
      },
    });

    // 3. 业务事件触发真实推送：老师请假 -> TM 审批通知 -> 审批通过 -> CS 通知；9-A 取消课核实；9-B 退费停用
    deliveredMessages.length = 0;

    // Schedule two future lessons for targetTeacher + targetStudent
    const todayBeijing = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    const futureDate1 = addDays(todayBeijing, 14);
    const futureDate2 = addDays(todayBeijing, 15);
    const scheduleRes = await fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        command: {
          type: "lesson.schedule",
          studentId: targetStudent.id,
          teacherId: targetTeacher.id,
          slots: [
            { date: futureDate1, time: "19:00" },
            { date: futureDate2, time: "19:00" },
          ],
          duration: 25,
          plannedUnits: 1,
          kind: "固定课",
          material: seed.catalog.find((c) => c.id === targetStudent.materialIds?.[0])?.name || "Think 1",
          confirmedTeacher: true,
        },
      }),
    });
    const scheduleText = await scheduleRes.text();
    assert.equal(scheduleRes.status, 201, scheduleText);
    const afterSchedule = (JSON.parse(scheduleText) as { data: DemoState }).data;
    const futureLessons = afterSchedule.lessons
      .filter((l) => l.studentId === targetStudent.id && l.date >= futureDate1 && l.status === "未开始")
      .sort((a, b) => a.date.localeCompare(b.date));
    assert.ok(futureLessons.length >= 2);
    const lessonForLeave = futureLessons[0]!;
    const lessonForCancelVerify = futureLessons[1]!;

    // (a) 老师端发起请假申请 -> leave_review (TM 个人 + oc_tm_group)
    const leaveReqRes = await fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers: { ...teacherHeaders, "x-portal": "teacher" },
      body: JSON.stringify({
        requestId: randomUUID(),
        command: {
          type: "leave.request",
          leave: {
            teacherId: targetTeacher.id,
            mode: "lessons",
            lessonIds: [lessonForLeave.id],
            reason: "飞书联调测试请假",
          },
        },
      }),
    });
    assert.equal(leaveReqRes.status, 201);
    const afterLeaveReq = (await leaveReqRes.json()).data as DemoState;
    const pendingLeave = afterLeaveReq.leaves.find(
      (lv) => lv.reason === "飞书联调测试请假" && lv.status === "待审批",
    )!;

    await waitFor(
      async () =>
        deliveredMessages.some((m) => m.receiveId === "ou_tm_real_open_id_01") &&
        deliveredMessages.some((m) => m.receiveId === "oc_tm_group")
          ? true
          : null,
      "leave_review personal + group delivery",
    );

    // (b) TM 审批通过 -> teacher_leave (CS 个人 + oc_ops_group)
    const reviewRes = await fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers: tmHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        command: {
          type: "leave.review",
          id: pendingLeave.id,
          approve: true,
          note: "同意",
        },
      }),
    });
    assert.equal(reviewRes.status, 201);

    await waitFor(
      async () =>
        deliveredMessages.some(
          (m) =>
            m.receiveId === "ou_cs_real_open_id_01" &&
            JSON.stringify(m.card).includes("老师请假"),
        ) &&
        deliveredMessages.some(
          (m) =>
            m.receiveId === "oc_ops_group" &&
            JSON.stringify(m.card).includes("老师请假"),
        )
          ? true
          : null,
      "teacher_leave personal + ops group delivery",
    );

    // (c) 9-A 取消课核实 (lesson.cancel 不传 kind 触发核实待办)
    const cancelRes = await fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        command: {
          type: "lesson.cancel",
          id: lessonForCancelVerify.id,
          responsibility: "学员",
          reason: "需核实课时",
        },
      }),
    });
    assert.equal(cancelRes.status, 201);

    await waitFor(
      async () =>
        deliveredMessages.some(
          (m) =>
            m.receiveId === "ou_cs_real_open_id_01" &&
            JSON.stringify(m.card).includes("取消课核实"),
        ) &&
        deliveredMessages.some(
          (m) =>
            m.receiveId === "oc_ops_group" &&
            JSON.stringify(m.card).includes("取消课核实"),
        )
          ? true
          : null,
      "cancel_verify personal + ops group delivery",
    );

    // (d) 9-B 退费停用（需先取消学员名下未开始课程）
    const beforeRefundRaw = (await (
      await fetch(`${baseUrl}/api/state`, { headers: adminHeaders })
    ).json()) as { data?: DemoState } & Partial<DemoState>;
    const beforeRefundState = (beforeRefundRaw.data ?? beforeRefundRaw) as DemoState;
    const unstartedForRefund = beforeRefundState.lessons
      .filter((l) => l.studentId === targetStudent.id && l.status === "未开始")
      .map((l) => l.id);
    if (unstartedForRefund.length > 0) {
      const preCancelRes = await fetch(`${baseUrl}/api/commands`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          requestId: randomUUID(),
          command: {
            type: "lesson.cancelBatch",
            ids: unstartedForRefund,
            responsibility: "老师",
            kind: "老师请假/取消",
            reason: "退费前取消未开始课程",
          },
        }),
      });
      assert.equal(preCancelRes.status, 201, await preCancelRes.text());
    }
    const refundRes = await fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        requestId: randomUUID(),
        command: {
          type: "student.lifecycle",
          studentId: targetStudent.id,
          status: "退费",
          reason: "飞书联调退费测试",
        },
      }),
    });
    assert.equal(refundRes.status, 201);

    await waitFor(
      async () =>
        deliveredMessages.some(
          (m) =>
            m.receiveId === "ou_cs_real_open_id_01" &&
            JSON.stringify(m.card).includes("退费停用"),
        ) &&
        deliveredMessages.some(
          (m) =>
            m.receiveId === "oc_ops_group" &&
            JSON.stringify(m.card).includes("退费停用"),
        )
          ? true
          : null,
      "refund_stop personal + ops group delivery",
    );

    // 确认群聊通知中不包含任何 @ 符号或 <at 标签
    const groupMsgs = deliveredMessages.filter((m) => m.receiveIdType === "chat_id");
    assert.ok(groupMsgs.length >= 4);
    for (const msg of groupMsgs) {
      const text = JSON.stringify(msg.card);
      assert.equal(text.includes("<at"), false);
      assert.equal(text.includes("@"), false);
    }
    // 确认管理员个人账号不会收到任何系统业务私聊
    assert.equal(
      deliveredMessages.some((m) => m.receiveId === "ou_admin_no_dm_01"),
      false,
      "admin account should never receive system Feishu DMs",
    );

    // 4. 管理员群列表与推送日志接口权限验证
    const chatsAdmin = await fetch(`${baseUrl}/api/integrations/feishu/chats`, {
      headers: adminHeaders,
    });
    assert.equal(chatsAdmin.status, 200);
    const chatsJson = (await chatsAdmin.json()) as { chats: { chatId: string }[] };
    assert.equal(chatsJson.chats.length, 2);

    const chatsNonAdmin = await fetch(`${baseUrl}/api/integrations/feishu/chats`, {
      headers: csHeaders,
    });
    assert.equal(chatsNonAdmin.status, 403);

    const deliveriesAdmin = await fetch(`${baseUrl}/api/integrations/feishu/deliveries`, {
      headers: adminHeaders,
    });
    assert.equal(deliveriesAdmin.status, 200);
    const deliveriesJson = (await deliveriesAdmin.json()) as {
      items: { status: string; eventType: string }[];
    };
    assert.ok(deliveriesJson.items.length >= 6);
    assert.ok(deliveriesJson.items.every((item) => item.status === "sent"));

    console.log("PASS Feishu OAuth binding, personal+group delivery, 1~8 & 9-A/9-B integration");
  } finally {
    if (server) {
      server.kill("SIGTERM");
      await once(server, "exit").catch(() => {});
    }
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
    await prisma.$disconnect().catch(() => {});
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    await new Promise<void>((resolveClose) => mockFeishu.close(() => resolveClose()));
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
