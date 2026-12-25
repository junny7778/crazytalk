import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { DemoState } from "../../../packages/shared/src/model";
import { passwordHash } from "./auth";

export async function verifyTeacherAccounts(
  baseUrl: string,
  adminHeaders: Record<string, string>,
  verification: PrismaClient,
  state: DemoState,
  adminPassword: string,
) {
  const adminOrigin = {
    "content-type": "application/json",
    origin: "http://127.0.0.1:5175",
  };
  const teacherOrigin = {
    "content-type": "application/json",
    origin: "http://127.0.0.1:5176",
  };

  async function command(
    commandPayload: unknown,
    headers = adminHeaders,
  ) {
    return fetch(`${baseUrl}/api/commands`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        requestId: randomUUID(),
        command: commandPayload,
      }),
    });
  }

  // 1. Admin creates teacher account for teachers[1]
  const targetTeacher = state.teachers[1];
  const initialPassword = "Init1!" + randomUUID().slice(0, 8);
  const teacherLogin = "verify-teacher-" + randomUUID().slice(0, 6);

  const createRes = await command({
    type: "teacher.account.create",
    teacherId: targetTeacher.id,
    login: teacherLogin,
    initialPassword,
  });
  assert.equal(createRes.status, 201, "create teacher account succeeds");
  const createdState = (await createRes.json()).data as DemoState;
  const teacherAccountId = createdState.accounts.find(
    (a) => a.teacherId === targetTeacher.id,
  )!.id;

  // Ensure AppliedCommand never persists plaintext password
  const commands = await verification.appliedCommand.findMany();
  assert.ok(
    commands.every((row) => !JSON.stringify(row.command).includes(initialPassword)),
    "teacher account initialPassword never persisted in AppliedCommand",
  );

  // Duplicate creation / duplicate login return 400
  const dupTeacherRes = await command({
    type: "teacher.account.create",
    teacherId: targetTeacher.id,
    login: "another-" + teacherLogin,
    initialPassword,
  });
  assert.equal(dupTeacherRes.status, 400);

  const dupLoginRes = await command({
    type: "teacher.account.create",
    teacherId: state.teachers[2].id,
    login: teacherLogin.toUpperCase(),
    initialPassword,
  });
  assert.equal(dupLoginRes.status, 400);

  // 2. Cross-portal isolation at POST /session
  const teacherOnAdmin = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: adminOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: initialPassword,
      portal: "admin",
    }),
  });
  assert.equal(teacherOnAdmin.status, 403);
  assert.equal((await teacherOnAdmin.json()).message, "老师账号请前往老师端登录");

  const adminOnTeacher = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: "verification",
      password: adminPassword,
      portal: "teacher",
    }),
  });
  assert.equal(adminOnTeacher.status, 403);
  assert.equal((await adminOnTeacher.json()).message, "请使用老师账号登录老师端");

  const loginRes = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: initialPassword,
      portal: "teacher",
    }),
  });
  assert.equal(loginRes.status, 201);
  const identity1 = await loginRes.json();
  assert.equal(identity1.teacherId, targetTeacher.id);
  const teacherHeaders1 = {
    "content-type": "application/json",
    origin: "http://127.0.0.1:5176",
    cookie: loginRes.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": identity1.csrfToken,
  };

  // 3. Reset teacher password -> revokes existing session, old password rejected, new password works
  const resetPassword = "Reset2!" + randomUUID().slice(0, 8);
  const legacyResetRes = await fetch(
    `${baseUrl}/api/accounts/${teacherAccountId}/password`,
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ next: resetPassword }),
    },
  );
  assert.equal(legacyResetRes.status, 400);
  assert.equal(
    (await legacyResetRes.json()).message,
    "老师端账号请在老师详情页重置密码",
  );

  const resetRes = await fetch(
    `${baseUrl}/api/teachers/${targetTeacher.id}/account/password`,
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ next: resetPassword }),
    },
  );
  assert.equal(resetRes.status, 201);
  const auditRaw = await (
    await fetch(`${baseUrl}/api/audit-logs?page=1&pageSize=50&teacherId=${targetTeacher.id}`, {
      headers: adminHeaders,
    })
  ).json();
  const resetEvent = (auditRaw.items as DemoState["events"]).find(
    (e) =>
      e.type === "老师账号" &&
      e.teacherId === targetTeacher.id &&
      e.content.includes("重置老师端登录密码"),
  );
  assert.ok(resetEvent, "password reset audit event persisted");
  assert.ok(!resetEvent!.content.includes(resetPassword));
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: teacherHeaders1 })).status,
    401,
  );
  const oldPwdLogin = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: initialPassword,
      portal: "teacher",
    }),
  });
  assert.equal(oldPwdLogin.status, 401);

  const loginRes2 = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: resetPassword,
      portal: "teacher",
    }),
  });
  assert.equal(loginRes2.status, 201);
  const identity2 = await loginRes2.json();
  const teacherHeaders2 = {
    "content-type": "application/json",
    origin: "http://127.0.0.1:5176",
    cookie: loginRes2.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": identity2.csrfToken,
  };

  // 4. Disable teacher account -> revokes session immediately, re-enable does NOT revive old session
  const disableRes = await command({
    type: "teacher.account.status",
    teacherId: targetTeacher.id,
    enabled: false,
  });
  assert.equal(disableRes.status, 201);
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: teacherHeaders2 })).status,
    401,
  );
  const disabledLogin = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: resetPassword,
      portal: "teacher",
    }),
  });
  assert.equal(disabledLogin.status, 401);

  const enableRes = await command({
    type: "teacher.account.status",
    teacherId: targetTeacher.id,
    enabled: true,
  });
  assert.equal(enableRes.status, 201);
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: teacherHeaders2 })).status,
    401,
  );

  const loginRes3 = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: teacherLogin,
      password: resetPassword,
      portal: "teacher",
    }),
  });
  assert.equal(loginRes3.status, 201);
  const identity3 = await loginRes3.json();
  const teacherHeaders3 = {
    "content-type": "application/json",
    origin: "http://127.0.0.1:5176",
    cookie: loginRes3.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": identity3.csrfToken,
  };

  // 5. Offboarding teacher auto-disables account and invalidates active session once effective
  const offboardRes = await command({
    type: "teacher.offboard",
    teacherId: targetTeacher.id,
    reason: "账号联动离职验收",
  });
  assert.equal(offboardRes.status, 201);
  const stateAfterOffboardRaw = await (
    await fetch(`${baseUrl}/api/state`, { headers: adminHeaders })
  ).json();
  const stateAfterOffboard = (stateAfterOffboardRaw.data ?? stateAfterOffboardRaw) as DemoState;
  const offboardedTeacher = stateAfterOffboard.teachers.find(
    (t) => t.id === targetTeacher.id,
  )!;
  if (offboardedTeacher.status === "待离职" && offboardedTeacher.offboarding) {
    assert.equal(
      (await fetch(`${baseUrl}/api/me`, { headers: teacherHeaders3 })).status,
      200,
    );
    for (const notice of offboardedTeacher.offboarding.studentNotices) {
      const notifyRes = await command({
        type: "teacher.offboard.notifyStudent",
        teacherId: targetTeacher.id,
        studentId: notice.studentId,
        notified: true,
      });
      assert.equal(notifyRes.status, 201);
    }
  }
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: teacherHeaders3 })).status,
    401,
  );
  const reenableAfterOffboard = await command({
    type: "teacher.account.status",
    teacherId: targetTeacher.id,
    enabled: true,
  });
  assert.equal(reenableAfterOffboard.status, 400);

  // 6. Legacy DB teacher account without teacherId in TeamAccount.data gets backfilled by readState
  const legacyTeacher = state.teachers[3];
  const legacyLogin = "legacy-teacher-" + randomUUID().slice(0, 6);
  const legacyId = randomUUID();
  await verification.account.create({
    data: {
      id: legacyId,
      login: legacyLogin,
      name: legacyTeacher.name,
      roleId: "teacher",
      teacherId: legacyTeacher.id,
      passwordHash: await passwordHash(resetPassword),
    },
  });
  await verification.$transaction(async (tx) => {
    const latest = await tx.teamAccount.findMany({ orderBy: { position: "asc" } });
    await tx.teamAccount.create({
      data: {
        id: legacyId,
        position: latest.length,
        data: {
          id: legacyId,
          name: legacyTeacher.name,
          phone: legacyLogin,
          roleId: "teacher",
          scope: "本组",
          enabled: true,
        },
      },
    });
  });
  const stateResponse = await fetch(`${baseUrl}/api/state`, {
    headers: adminHeaders,
  });
  assert.equal(stateResponse.status, 200);
  const refreshedRaw = await stateResponse.json();
  const refreshedState = (refreshedRaw.data ?? refreshedRaw) as DemoState;
  const backfilled = refreshedState.accounts.find((a) => a.id === legacyId);
  assert.equal(backfilled?.teacherId, legacyTeacher.id);
  assert.equal(backfilled?.scope, "本人");

  // 7. Team account disable clears sessions
  const staffId = randomUUID();
  const staffLogin = "staff-disable-" + randomUUID().slice(0, 6);
  const staffPwd = "Staff1!" + randomUUID().slice(0, 8);
  assert.equal(
    (
      await command({
        type: "account.save",
        account: {
          id: staffId,
          name: "停用清会话教务",
          phone: staffLogin,
          roleId: "ops",
          scope: "全部",
          enabled: true,
        },
        initialPassword: staffPwd,
      })
    ).status,
    201,
  );
  const staffLoginRes = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: adminOrigin,
    body: JSON.stringify({ login: staffLogin, password: staffPwd, portal: "admin" }),
  });
  assert.equal(staffLoginRes.status, 201);
  const staffIdentity = await staffLoginRes.json();
  const staffHeaders = {
    ...adminOrigin,
    cookie: staffLoginRes.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": staffIdentity.csrfToken,
  };
  assert.equal(
    (
      await command({
        type: "account.save",
        account: {
          id: staffId,
          name: "停用清会话教务",
          phone: staffLogin,
          roleId: "ops",
          scope: "全部",
          enabled: false,
        },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await command({
        type: "account.save",
        account: {
          id: staffId,
          name: "停用清会话教务",
          phone: staffLogin,
          roleId: "ops",
          scope: "全部",
          enabled: true,
        },
      })
    ).status,
    201,
  );
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: staffHeaders })).status,
    401,
  );

  // 8. TM manages all teachers across teams; team-scoped manager is denied out-of-team teacher
  const tmLogin = "tm-scope-" + randomUUID().slice(0, 6);
  const tmId = randomUUID();
  const tmPwd = "TmScope1!" + randomUUID().slice(0, 6);
  assert.equal(
    (
      await command({
        type: "account.save",
        account: {
          id: tmId,
          name: "范围验收TM",
          phone: tmLogin,
          roleId: "tm",
          scope: "全部",
          enabled: true,
        },
        initialPassword: tmPwd,
      })
    ).status,
    201,
  );
  const tmTeacherAssigned = state.teachers[4];
  const tmTeacherUnassigned = state.teachers[5];
  assert.equal(
    (
      await command({
        type: "teacher.save",
        teacher: { ...tmTeacherAssigned, tmAccountId: tmId },
      })
    ).status,
    201,
  );
  const tmSession = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: adminOrigin,
    body: JSON.stringify({ login: tmLogin, password: tmPwd, portal: "admin" }),
  });
  assert.equal(tmSession.status, 201);
  const tmIdentity = await tmSession.json();
  const tmHeaders = {
    ...adminOrigin,
    cookie: tmSession.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": tmIdentity.csrfToken,
  };
  const tmTeacherLogin = "tm-ok-" + randomUUID().slice(0, 6);
  assert.equal(
    (
      await command(
        {
          type: "teacher.account.create",
          teacherId: tmTeacherAssigned.id,
          login: tmTeacherLogin,
          initialPassword,
        },
        tmHeaders,
      )
    ).status,
    201,
  );
  // Team-scoped manager with teacher.account permission cannot manage a teacher from another team
  const otherTeamEntry = state.catalog.find(
    (c) => c.type === "队伍" && c.enabled && c.name !== tmTeacherUnassigned.team,
  )!;
  const otherGroupEntry = state.catalog.find(
    (c) => c.type === "组别" && c.enabled && c.parentId === otherTeamEntry.id,
  )!;
  const teamRoleId = "team-mgr-" + randomUUID().slice(0, 6);
  assert.equal(
    (
      await command({
        type: "role.save",
        role: {
          id: teamRoleId,
          name: "队伍老师账号管理员",
          description: "仅管本队老师账号",
          scope: "本队",
          permissions: ["teacher.view", "teacher.account"],
        },
      })
    ).status,
    201,
  );
  const teamMgrLogin = "team-mgr-" + randomUUID().slice(0, 6);
  const teamMgrPwd = "TeamMgr1!" + randomUUID().slice(0, 6);
  assert.equal(
    (
      await command({
        type: "account.save",
        account: {
          id: randomUUID(),
          name: "本队范围验收",
          phone: teamMgrLogin,
          roleId: teamRoleId,
          scope: "本队",
          team: otherTeamEntry.name,
          group: otherGroupEntry.name,
          enabled: true,
        },
        initialPassword: teamMgrPwd,
      })
    ).status,
    201,
  );
  const teamMgrSession = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: adminOrigin,
    body: JSON.stringify({ login: teamMgrLogin, password: teamMgrPwd, portal: "admin" }),
  });
  assert.equal(teamMgrSession.status, 201);
  const teamMgrIdentity = await teamMgrSession.json();
  const teamMgrHeaders = {
    ...adminOrigin,
    cookie: teamMgrSession.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": teamMgrIdentity.csrfToken,
  };
  assert.equal(
    (
      await command(
        {
          type: "teacher.account.create",
          teacherId: tmTeacherUnassigned.id,
          login: "team-deny-" + randomUUID().slice(0, 6),
          initialPassword,
        },
        teamMgrHeaders,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/teachers/${tmTeacherUnassigned.id}/account/password`, {
        method: "POST",
        headers: teamMgrHeaders,
        body: JSON.stringify({ next: resetPassword }),
      })
    ).status,
    403,
  );

  // 9. Dual-track teacher leave workflow + delta sync adminTodos + Option B persistence
  const tmTeacherLoginRes = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: teacherOrigin,
    body: JSON.stringify({
      login: tmTeacherLogin,
      password: initialPassword,
      portal: "teacher",
    }),
  });
  assert.equal(tmTeacherLoginRes.status, 201);
  const tmTeacherIdentity = await tmTeacherLoginRes.json();
  const tmTeacherHeaders = {
    ...teacherOrigin,
    cookie: tmTeacherLoginRes.headers.get("set-cookie")!.split(";")[0],
    "x-csrf-token": tmTeacherIdentity.csrfToken,
  };

  // Ensure tmTeacherAssigned has a future unstarted lesson
  const futureStudent = state.students[0];
  let targetLesson = state.lessons.find(
    (l) => l.teacherId === tmTeacherAssigned.id && l.status === "未开始",
  );
  if (!targetLesson) {
    const scheduleDate = "2099-05-10";
    const scheduleTime = "19:00";
    assert.equal(
      (
        await command({
          type: "teacher.save",
          teacher: {
            ...tmTeacherAssigned,
            tmAccountId: tmId,
            availability: [{ day: new Date(`${scheduleDate}T12:00:00+08:00`).getUTCDay(), start: "18:00", end: "21:00" }],
          },
        })
      ).status,
      201,
    );
    const schedRes = await command({
      type: "lesson.schedule",
      lesson: {
        studentId: futureStudent.id,
        teacherId: tmTeacherAssigned.id,
        date: scheduleDate,
        time: scheduleTime,
        duration: 25,
        kind: "临时课",
        material: futureStudent.material,
      },
    });
    assert.equal(schedRes.status, 201);
    const schedData = (await schedRes.json()).data as DemoState;
    targetLesson = schedData.lessons.find(
      (l) => l.teacherId === tmTeacherAssigned.id && l.date === scheduleDate && l.time === scheduleTime,
    )!;
  }

  // Capture TM baseline revision & scopeHash before teacher submits leave.request
  const tmBaselineRes = await fetch(`${baseUrl}/api/state`, { headers: tmHeaders });
  assert.equal(tmBaselineRes.status, 200);
  const tmBaseline = (await tmBaselineRes.json()) as {
    mode: string;
    scopeHash: string;
    data: DemoState;
  };

  // Teacher submits lessons-mode leave.request
  const leaveReqRes = await command(
    {
      type: "leave.request",
      leave: {
        teacherId: tmTeacherAssigned.id,
        mode: "lessons",
        lessonIds: [targetLesson.id],
        reason: "集成测试申请取消本节",
      },
    },
    tmTeacherHeaders,
  );
  assert.equal(leaveReqRes.status, 201, "teacher can submit leave.request");
  const afterLeaveReq = (await leaveReqRes.json()).data as DemoState;
  const submittedLeave = afterLeaveReq.leaves.find(
    (lv) => lv.teacherId === tmTeacherAssigned.id && lv.reason === "集成测试申请取消本节",
  )!;
  assert.equal(submittedLeave.status, "待审批");

  // TM delta sync receives updated adminTodos with leave_review
  const tmDeltaRes = await fetch(
    `${baseUrl}/api/state?sinceRevision=${tmBaseline.data.revision}&scopeHash=${encodeURIComponent(tmBaseline.scopeHash)}`,
    { headers: tmHeaders },
  );
  assert.equal(tmDeltaRes.status, 200);
  const tmDelta = (await tmDeltaRes.json()) as {
    mode: string;
    settingsPatch?: {
      adminTodos?: { kind: string; leaveId?: string; status: string }[];
    };
  };
  assert.equal(tmDelta.mode, "delta");
  const reviewTodo = tmDelta.settingsPatch?.adminTodos?.find(
    (item) => item.kind === "leave_review" && item.leaveId === submittedLeave.id,
  );
  assert.ok(reviewTodo, "TM delta sync includes new leave_review todo");
  assert.equal(reviewTodo?.status, "待处理");

  // TM approves with waiveCancelPenalty + note
  const reviewRes = await command(
    {
      type: "leave.review",
      id: submittedLeave.id,
      approve: true,
      waiveCancelPenalty: true,
      note: "同意",
    },
    tmHeaders,
  );
  assert.equal(reviewRes.status, 201, "TM can approve leave.review");
  const afterReview = (await reviewRes.json()).data as DemoState;
  const reviewedLeave = afterReview.leaves.find((lv) => lv.id === submittedLeave.id)!;
  assert.equal(reviewedLeave.status, "已通过");
  assert.equal(reviewedLeave.waiveCancelPenalty, true);
  assert.equal(reviewedLeave.reviewNote, "同意");
  const flaggedLesson = afterReview.lessons.find((l) => l.id === targetLesson!.id)!;
  assert.equal(flaggedLesson.status, "未开始", "Option B: lesson stays unstarted");
  assert.equal(flaggedLesson.leaveFlag, true);
  const csTodo = afterReview.adminTodos?.find(
    (item) => item.kind === "teacher_leave" && item.lessonId === targetLesson!.id,
  );
  assert.ok(csTodo, "CS teacher_leave todo created after approval");

  // Teacher submits time_range leave and withdraws it
  const leaveReq2Res = await command(
    {
      type: "leave.request",
      leave: {
        teacherId: tmTeacherAssigned.id,
        mode: "time_range",
        start: "2099-06-01T10:00",
        end: "2099-06-01T12:00",
        reason: "集成测试待撤回",
      },
    },
    tmTeacherHeaders,
  );
  assert.equal(leaveReq2Res.status, 201);
  const afterLeaveReq2 = (await leaveReq2Res.json()).data as DemoState;
  const withdrawTarget = afterLeaveReq2.leaves.find(
    (lv) => lv.reason === "集成测试待撤回",
  )!;
  const withdrawRes = await command(
    { type: "leave.withdraw", id: withdrawTarget.id },
    tmTeacherHeaders,
  );
  assert.equal(withdrawRes.status, 201, "teacher can withdraw pending leave");
  const afterWithdraw = (await withdrawRes.json()).data as DemoState;
  assert.equal(
    afterWithdraw.leaves.find((lv) => lv.id === withdrawTarget.id)?.status,
    "已撤回",
  );
  assert.ok(
    !afterWithdraw.adminTodos?.some(
      (item) => item.kind === "leave_review" && item.leaveId === withdrawTarget.id,
    ),
    "withdrawn leave does not appear in adminTodos",
  );

  process.stdout.write(
    "PASS teacher account lifecycle, password reset, session revocation, cross-portal guard, backfill, team disable cleanup, TM scoping\n",
  );
}
