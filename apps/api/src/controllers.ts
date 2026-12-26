import { halfMonthStatement } from "../../../packages/shared/src/halfMonthPayroll";
import { operationsNow } from "../../../packages/shared/src/clock";
import { payPeriod } from "../../../packages/shared/src/halfMonthPayrollSchema";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  database,
  getSnapshotEventsByStudent,
  readAuthoritativeSnapshot,
  readState,
  readStateReadOnly,
  writeState,
  lockBusiness,
  runBusinessTransaction,
} from "./store";
import {
  buildScopedSyncResult,
  buildSyncPayloadFromSnapshot,
  computeScopeHash,
  sendJsonOrPreGzipped,
} from "./state-response";
import { extractFileIds } from "./integrations/file-access";
import {
  LEGACY_SESSION_COOKIE,
  optionalIdentity,
  requireIdentity,
  assertOrigin,
  passwordHash,
  passwordMatches,
  sessionCookieName,
  tokenHash,
  sessionToken,
  sessionTokenWithCookie,
} from "./auth";
import { checkRateLimit, clientIp } from "./rate-limit";
import { applyBusinessEffects } from "../../../packages/shared/src/businessEffects";
import { loadClassInConfiguration } from "./integrations/credentials";
import { ClassInClient } from "./integrations/classin";
import { retryClassInLesson } from "./integrations/worker";
import {
  commandOperationResult,
  commandOperationResultFromJobs,
  resumeCommandOperation,
} from "./integrations/operation-result";
import { queueClassInChanges } from "./integrations/outbox";
import { undoSchema, undoConfirmation } from "./undo";
import {
  accountPasswordHint,
  accountPasswordSchema,
} from "../../../packages/shared/src/accountPassword";
import { teacherOffboardPreview } from "../../../packages/shared/src/teacherOffboard";
import { parseCommand } from "../../../packages/shared/src/commandSchema";
import {
  CommandAccessError,
  assertCommandAccess,
  scopeState,
  canBusiness,
  type BusinessIdentity,
} from "../../../packages/shared/src/access";
import { resolveAccountVisibility, studentInScope } from "../../../packages/shared/src/organization";
import { isChannelScope, isSoaScope } from "../../../packages/shared/src/model";
import { transition } from "../../../packages/shared/src/domain";
import { addDays, configureBusinessClock, isTeacherAccount, visitScreenshots, type DemoState } from "../../../packages/shared/src/model";
import { visitEventTags } from "../../../packages/shared/src/studentVisits";
import {
  CLASSIN_NETWORK_ABNORMAL_THRESHOLD,
  calcThreeTierPercentages,
  formatClassInDevice,
  formatClassInExitReason,
  isAbnormalExitReason,
  isNetworkDisconnectReason,
  summarizeNetworkReports,
  type ClassInClassroomExitItem,
  type ClassInNetworkReportItem,
  type LessonNetworkReportsResponse,
  type ParticipantNetworkSummary,
} from "../../../packages/shared/src/classInNetwork";
async function readAccountLanguage(
  db: Pick<Prisma.TransactionClient, "account">,
  accountId: string,
): Promise<"zh" | "en"> {
  const account = await db.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { preferences: true },
  });
  const preferences = account.preferences as { language?: "en" | "zh" };
  return preferences.language || "zh";
}

const MAX_PAYROLL_CACHE = 80;
const MAX_PAYROLL_CACHE_TTL_MS = 60_000;
type PayrollCacheEntry = {
  value: Record<string, ReturnType<typeof halfMonthStatement>>;
  expiresAt: number;
};
const payrollResponseCache = new Map<string, PayrollCacheEntry>();

function computePayrollCacheExpiresAt(
  period: string,
  computed: Record<string, ReturnType<typeof halfMonthStatement>>,
  now: number,
): number {
  let expiresAt = now + MAX_PAYROLL_CACHE_TTL_MS;
  for (const statement of Object.values(computed)) {
    for (const row of statement.rows) {
      if (row.nextChangeAt === undefined) continue;
      const ms = row.nextChangeAt;
      if (Number.isFinite(ms) && ms > now && ms < expiresAt) {
        expiresAt = ms;
      }
    }
  }
  const [y, m, half] = period.split("-").map(Number);
  const lastDay = half === 1 ? 15 : new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${period.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;
  const lastMidnightMs = Date.parse(`${last}T00:00:00+08:00`);
  if (Number.isFinite(lastMidnightMs) && lastMidnightMs > now && lastMidnightMs < expiresAt) {
    expiresAt = lastMidnightMs;
  }
  const nextDayMidnightMs = Date.parse(`${addDays(last, 1)}T00:00:00+08:00`);
  if (
    Number.isFinite(nextDayMidnightMs) &&
    nextDayMidnightMs > now &&
    nextDayMidnightMs < expiresAt
  ) {
    expiresAt = nextDayMidnightMs;
  }
  return expiresAt;
}

function getCachedPayroll(key: string, now: number) {
  const hit = payrollResponseCache.get(key);
  if (!hit) return undefined;
  if (now >= hit.expiresAt) {
    payrollResponseCache.delete(key);
    return undefined;
  }
  payrollResponseCache.delete(key);
  payrollResponseCache.set(key, hit);
  return hit.value;
}

function setCachedPayroll(
  key: string,
  value: Record<string, ReturnType<typeof halfMonthStatement>>,
  expiresAt: number,
) {
  if (payrollResponseCache.size >= MAX_PAYROLL_CACHE) {
    const oldest = payrollResponseCache.keys().next().value;
    if (oldest !== undefined) payrollResponseCache.delete(oldest);
  }
  payrollResponseCache.set(key, { value, expiresAt });
}

const SESSION_EXPIRED_MESSAGES = new Set([
  "账号已停用或权限已变化",
  "老师登录账号尚未关联档案",
]);

function scopedStateForIdentity(state: DemoState, identity: BusinessIdentity) {
  try {
    return scopeState(state, identity);
  } catch (err) {
    if (err instanceof CommandAccessError) {
      if (SESSION_EXPIRED_MESSAGES.has(err.message)) {
        throw new UnauthorizedException(err.message);
      }
      throw new ForbiddenException(err.message);
    }
    throw err;
  }
}

type EventFilterInput = {
  type?: string;
  operator?: string;
  studentId?: string;
  teacherId?: string;
  from?: string;
  to?: string;
  relatedType?: string;
  relatedId?: string;
  q?: string;
};

function normalizeEventDateBeijing(raw: string): string {
  if (!raw) return "";
  if (raw.includes("T")) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      return new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
    }
  }
  return raw.slice(0, 10);
}

function filterEventsForQuery(
  events: DemoState["events"],
  filters: EventFilterInput,
): DemoState["events"] {
  const qLower = filters.q?.trim().toLowerCase() || "";
  return events.filter((item) => {
    if (filters.type && item.type !== filters.type) return false;
    if (filters.operator && item.operator !== filters.operator) return false;
    if (filters.studentId && item.studentId !== filters.studentId) return false;
    if (filters.teacherId && item.teacherId !== filters.teacherId) return false;
    if (filters.relatedType && item.relatedType !== filters.relatedType) return false;
    if (filters.relatedId && item.relatedId !== filters.relatedId) return false;
    const itemDate = normalizeEventDateBeijing(item.date);
    if (filters.from && itemDate < filters.from) return false;
    if (filters.to && itemDate > filters.to) return false;
    if (qLower) {
      const hay = `${item.operator} ${item.type} ${item.content}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });
}

const SLOT_LOCK_EVENT_TYPES = new Set([
  "锁课",
  "解锁分配",
  "改派锁课",
  "收回锁课",
  "释放锁课",
]);

function filterEventsForIdentity(
  state: DemoState,
  identity: BusinessIdentity,
  events: DemoState["events"],
): DemoState["events"] {
  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId) {
    throw new UnauthorizedException("账号已停用或权限已变化");
  }
  const canAudit = canBusiness(state, identity, "audit.view");
  const canStudentView = canBusiness(state, identity, "student.view");
  const canFeedbackView = canBusiness(state, identity, "feedback.view");
  if (identity.teacherId) {
    return events.filter(
      (e) =>
        e.teacherId === identity.teacherId && !SLOT_LOCK_EVENT_TYPES.has(e.type),
    );
  }
  if (!canStudentView && !canAudit) {
    return [];
  }
  const role = state.roles.find((r) => r.id === account.roleId);
  const vis = resolveAccountVisibility(state, account);
  let visible = events.filter((e) => {
    if ((vis.isSoa || vis.isChannel) && SLOT_LOCK_EVENT_TYPES.has(e.type)) {
      return false;
    }
    if (vis.isSoa) {
      return Boolean(e.teacherId && vis.teacherIds.has(e.teacherId));
    }
    if (account.roleId === "tm") {
      return canAudit ? true : Boolean(e.teacherId || e.studentId);
    }
    if (account.scope === "全部") {
      return canAudit ? true : Boolean(e.studentId);
    }
    return e.studentId ? vis.studentIds.has(e.studentId) : canAudit;
  });
  if (!canFeedbackView) {
    visible = visible.filter(
      (e) => e.relatedType !== "feedback" && !/反馈|投诉/.test(e.type),
    );
  }
  return visible;
}

function visibleEventsForIdentity(
  state: DemoState,
  identity: BusinessIdentity,
): DemoState["events"] {
  return filterEventsForIdentity(state, identity, state.events);
}

function canViewStudent(
  state: DemoState,
  identity: BusinessIdentity,
  studentId: string,
): boolean {
  const student = state.students.find((s) => s.id === studentId);
  if (!student) return false;
  const account = state.accounts.find(
    (item) => item.id === identity.accountId && item.enabled,
  );
  if (!account || account.roleId !== identity.roleId) return false;
  if (identity.teacherId) {
    return (
      student.teacherId === identity.teacherId ||
      state.lessons.some(
        (l) => l.studentId === studentId && l.teacherId === identity.teacherId,
      )
    );
  }
  return studentInScope(state, student, account.scope, account);
}

function escapeCsvCell(value: unknown): string {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return '"' + text.replaceAll('"', '""') + '"';
  }
  return text;
}

async function storedCommand(command: ReturnType<typeof parseCommand>) {
  return JSON.parse(
    JSON.stringify(
      (command.type === "account.save" ||
        command.type === "teacher.account.create") &&
        command.initialPassword
        ? {
            ...command,
            initialPassword: await passwordHash(command.initialPassword),
          }
        : command,
    ),
  );
}
async function matchesStoredCommand(
  stored: unknown,
  command: ReturnType<typeof parseCommand>,
) {
  if (
    (command.type !== "account.save" &&
      command.type !== "teacher.account.create") ||
    !command.initialPassword
  )
    return isDeepStrictEqual(stored, JSON.parse(JSON.stringify(command)));
  const record = z
    .object({ initialPassword: z.string() })
    .passthrough()
    .parse(stored);
  const { initialPassword, ...rest } = record;
  const { initialPassword: submitted, ...input } = command;
  return (
    (await passwordMatches(submitted, initialPassword)) &&
    isDeepStrictEqual(rest, JSON.parse(JSON.stringify(input)))
  );
}
const loginSchema = z.object({
  login: z.string().min(1),
  password: z.string().min(1),
  portal: z.enum(["admin", "teacher"]).optional(),
});
function buildParticipantNetworkSummary(
  role: "teacher" | "student",
  name: string,
  device: number | undefined,
  firstInTime: string | undefined,
  reports: ClassInNetworkReportItem[],
  exits: ClassInClassroomExitItem[],
): ParticipantNetworkSummary {
  const roleReports = reports.filter((item) => item.role === role);
  const roleExits = exits.filter((item) => item.role === role);
  const abnormalExits = roleExits.filter((item) => item.isAbnormal);
  let totalSamples = 0;
  let totalGood = 0;
  let totalNormal = 0;
  let totalBad = 0;
  let totalPoor = 0;
  let totalNotReach = 0;
  let poorReportCount = 0;
  let offlineReportCount = 0;
  let issueCount = 0;
  for (const r of roleReports) {
    totalSamples += r.total;
    totalGood += r.good;
    totalNormal += r.normal;
    totalBad += r.bad;
    totalPoor += r.poor;
    totalNotReach += r.notReach;
    if (r.isPoor) poorReportCount += 1;
    if (r.isOffline) offlineReportCount += 1;
    if (r.isIssue) issueCount += 1;
  }
  const status: ParticipantNetworkSummary["status"] =
    roleReports.length === 0
      ? "暂无数据"
      : issueCount >= CLASSIN_NETWORK_ABNORMAL_THRESHOLD
        ? "网络异常"
        : "正常";
  return {
    role,
    name,
    device,
    deviceLabel: formatClassInDevice(device),
    firstInTime,
    totalReports: roleReports.length,
    issueCount,
    poorReportCount,
    offlineReportCount,
    status,
    percentages: calcThreeTierPercentages(
      totalGood,
      totalNormal,
      totalBad,
      totalPoor,
      totalNotReach,
      totalSamples,
    ),
    reports: roleReports,
    abnormalExits,
    allExits: roleExits,
  };
}

@Controller()
export class BusinessController {
  @Post("session")
  async login(
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
    @Body() input: unknown,
  ) {
    assertOrigin(req);
    const parsed = loginSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("请填写账号和密码");
    checkRateLimit(
      `session:${clientIp(req)}:${parsed.data.login.trim().toLowerCase()}`,
      20,
      60_000,
    );
    const account = await database.account.findUnique({
      where: { login: parsed.data.login },
    });
    if (
      !account?.enabled ||
      !(await passwordMatches(parsed.data.password, account.passwordHash))
    )
      throw new UnauthorizedException("账号或密码错误");
    const isTeacher = account.roleId === "teacher" || Boolean(account.teacherId);
    if (parsed.data.portal === "admin" && isTeacher)
      throw new ForbiddenException("老师账号请前往老师端登录");
    if (parsed.data.portal === "teacher" && !isTeacher)
      throw new ForbiddenException("请使用老师账号登录老师端");
    const token = randomBytes(32).toString("hex"),
      csrfToken = randomBytes(32).toString("hex");
    await database.session.create({
      data: {
        id: tokenHash(token),
        accountId: account.id,
        csrfToken,
        expiresAt: new Date(Date.now() + 86400000),
      },
    });
    const cookieName = sessionCookieName(isTeacher ? "teacher" : "admin");
    res.setHeader(
      "Set-Cookie",
      cookieName +
        "=" +
        token +
        "; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400" +
        (process.env.NODE_ENV === "production" ? "; Secure" : ""),
    );
    return {
      accountId: account.id,
      roleId: account.roleId,
      teacherId: account.teacherId || undefined,
      name: account.name,
      csrfToken,
    };
  }
  @Get("session") async currentSession(@Req() req: IncomingMessage) {
    const identity = await optionalIdentity(req);
    return identity
      ? { authenticated: true, identity }
      : { authenticated: false, identity: null };
  }
  @Get("me") me(@Req() req: IncomingMessage) {
    return requireIdentity(req);
  }
  @Delete("session") async logout(
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    const identity = await requireIdentity(req, true);
    const active = sessionTokenWithCookie(req);
    const activeToken = active?.token || sessionToken(req);
    if (activeToken) {
      await database.session.deleteMany({
        where: { id: tokenHash(activeToken) },
      });
    }
    const isTeacher =
      identity.roleId === "teacher" || Boolean(identity.teacherId);
    const portalCookie = sessionCookieName(isTeacher ? "teacher" : "admin");
    const clearCookie = (name: string) =>
      name +
      "=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" +
      (process.env.NODE_ENV === "production" ? "; Secure" : "");
    const cookiesToClear =
      active?.cookieName === LEGACY_SESSION_COOKIE
        ? [clearCookie(portalCookie), clearCookie(LEGACY_SESSION_COOKIE)]
        : [clearCookie(portalCookie)];
    res.setHeader(
      "Set-Cookie",
      cookiesToClear.length === 1 ? cookiesToClear[0] : cookiesToClear,
    );
    return { message: "已退出" };
  }
  @Post("password") async password(
    @Req() req: IncomingMessage,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z
      .object({ current: z.string(), next: accountPasswordSchema })
      .safeParse(input);
    if (!parsed.success) throw new BadRequestException(accountPasswordHint);
    await database.$transaction(async (tx) => {
      await lockBusiness(tx);
      const account = await tx.account.findUniqueOrThrow({
        where: { id: identity.accountId },
      });
      if (
        !account.enabled ||
        !(await passwordMatches(parsed.data.current, account.passwordHash))
      )
        throw new BadRequestException("当前密码错误");
      const nextHash = await passwordHash(parsed.data.next);
      await tx.account.update({
        where: { id: account.id },
        data: { passwordHash: nextHash },
      });
      await tx.session.deleteMany({
        where: {
          accountId: account.id,
          id: { not: tokenHash(sessionToken(req)) },
        },
      });
    });
    return { message: "密码已更新" };
  }
  @Get("preferences") async preferences(@Req() req: IncomingMessage) {
    const identity = await requireIdentity(req);
    return (
      await database.account.findUniqueOrThrow({
        where: { id: identity.accountId },
      })
    ).preferences;
  }
  @Patch("preferences") async savePreferences(
    @Req() req: IncomingMessage,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z
      .object({
        trainingDone: z.boolean().optional(),
        seenNotifications: z.array(z.string()).optional(),
      })
      .strict()
      .safeParse(input);
    if (!parsed.success) throw new BadRequestException("偏好格式无效");
    return database.$transaction(async (tx) => {
      await lockBusiness(tx);
      const account = await tx.account.findUniqueOrThrow({
        where: { id: identity.accountId },
      });
      const preferences = {
        ...(account.preferences as object),
        ...parsed.data,
      };
      await tx.account.update({
        where: { id: account.id },
        data: { preferences },
      });
      return preferences;
    });
  }
  @Post("accounts/:id/password") async resetPassword(
    @Req() req: IncomingMessage,
    @Param("id") id: string,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z.object({ next: accountPasswordSchema }).safeParse(input);
    if (!parsed.success) throw new BadRequestException(accountPasswordHint);
    await database.$transaction(async (tx) => {
      await lockBusiness(tx);
      const state = await readState(tx);
      const operator = state.accounts.find(
        (item) =>
          item.id === identity.accountId &&
          item.enabled &&
          item.roleId === identity.roleId,
      );
      if (!operator) throw new UnauthorizedException("账号已停用或权限已变化");
      if (!canBusiness(state, identity, "account.manage"))
        throw new ForbiddenException("无账号管理权限");
      const account = state.accounts.find((item) => item.id === id);
      if (!account) throw new BadRequestException("账号不存在");
      if (isTeacherAccount(account))
        throw new BadRequestException("老师端账号请在老师详情页重置密码");
      const nextHash = await passwordHash(parsed.data.next);
      await tx.account.upsert({
        where: { id },
        create: {
          id,
          login: account.phone,
          name: account.name,
          enabled: account.enabled,
          roleId: account.roleId,
          passwordHash: nextHash,
        },
        update: { passwordHash: nextHash },
      });
      await tx.session.deleteMany({ where: { accountId: id } });
    });
    return { message: "密码已重置" };
  }
  @Post("teachers/:teacherId/account/password")
  async resetTeacherPassword(
    @Req() req: IncomingMessage,
    @Param("teacherId") teacherId: string,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z.object({ next: accountPasswordSchema }).safeParse(input);
    if (!parsed.success) throw new BadRequestException(accountPasswordHint);
    await runBusinessTransaction(async (tx) => {
      await lockBusiness(tx);
      configureBusinessClock();
      const before = await readState(tx);
      const operator = before.accounts.find(
        (item) =>
          item.id === identity.accountId &&
          item.enabled &&
          item.roleId === identity.roleId,
      );
      if (
        !operator ||
        identity.teacherId ||
        !canBusiness(before, identity, "teacher.account")
      )
        throw new ForbiddenException("无管理老师端账号权限");
      const teacher = before.teachers.find((item) => item.id === teacherId);
      if (!teacher) throw new BadRequestException("老师不存在");
      const operatorRole = before.roles.find((r) => r.id === operator.roleId);
      if (isSoaScope(operator, operatorRole)) {
        const targetSo = (operator.so ?? "").trim();
        if (!targetSo || teacher.so !== targetSo)
          throw new ForbiddenException("只能操作所属 SO 的老师");
      } else if (isChannelScope(operator, operatorRole)) {
        const vis = resolveAccountVisibility(before, operator);
        if (!vis.teacherIds.has(teacher.id))
          throw new ForbiddenException("老师不在当前渠道数据范围内");
      } else if (
        identity.roleId !== "admin" &&
        identity.roleId !== "tm" &&
        (operator.scope === "本队" || operator.scope === "本组")
      ) {
        if (!operator.team || teacher.team !== operator.team)
          throw new ForbiddenException("只能操作同队老师");
      }
      if (teacher.status === "已离职")
        throw new BadRequestException("老师已离职，无法重置密码");
      const dbAccount = await tx.account.findFirst({ where: { teacherId } });
      const stateAccount = before.accounts.find(
        (item) => item.teacherId === teacherId,
      );
      if (!dbAccount || !stateAccount)
        throw new BadRequestException("该老师尚未开通老师端登录账号");
      await tx.account.update({
        where: { id: dbAccount.id },
        data: { passwordHash: await passwordHash(parsed.data.next) },
      });
      await tx.session.deleteMany({ where: { accountId: dbAccount.id } });
      const date = configureBusinessClock();
      const state = {
        ...before,
        events: [
          {
            id: randomUUID(),
            type: "老师账号",
            content: `重置老师端登录密码（${dbAccount.login}）`,
            studentId: "",
            teacherId,
            date,
            operator: identity.name,
            recordedAt: new Date().toISOString(),
          },
          ...before.events,
        ],
      };
      await writeState(tx, state, before);
    });
    return { message: "密码已重置，该老师所有登录态已失效" };
  }
  @Get("classin/connection")
  @Header("Cache-Control", "no-store")
  async classInConnection(@Req() req: IncomingMessage) {
    const identity = await requireIdentity(req);
    if (!canBusiness(await readState(), identity, "classin.view")) {
      throw new ForbiddenException("没有查看 ClassIn 连接的权限");
    }
    const configuration = await loadClassInConfiguration().catch(() => null);
    if (!configuration) {
      return { status: "配置不可用", sid: null, maskedSecret: null };
    }
    const secret = configuration.CLASSIN_SECRET;
    const maskedSecret = secret.length > 2 ? `${secret[0]}••••••••${secret.at(-1)}` : "••••••••";
    const status = await new ClassInClient(configuration).checkCredentials().then(
      () => "正常",
      () => "验证失败",
    );
    return { status, sid: configuration.CLASSIN_SID, maskedSecret };
  }
  @Get("teachers/:id/offboard-preview")
  @Header("Cache-Control", "no-store")
  async teacherOffboardPreview(
    @Req() req: IncomingMessage,
    @Param("id") teacherId: string,
  ) {
    const identity = await requireIdentity(req);
    configureBusinessClock();
    const state = await readStateReadOnly();
    if (
      identity.teacherId ||
      (!canBusiness(state, identity, "teacher.offboard") &&
        !canBusiness(state, identity, "teacher.view"))
    ) {
      throw new ForbiddenException("没有查看老师离职影响范围的权限");
    }
    const scoped = scopedStateForIdentity(state, identity);
    if (!scoped.teachers.some((teacher) => teacher.id === teacherId)) {
      throw new BadRequestException("找不到这位老师");
    }
    return teacherOffboardPreview(state, teacherId);
  }
  @Get("state") async state(
    @Req() req: IncomingMessage,
    @Res() res: ServerResponse,
    @Query("sinceRevision") sinceRevisionRaw?: string,
    @Query("scopeHash") scopeHashParam?: string,
  ) {
    const identity = await requireIdentity(req);
    configureBusinessClock();
    const [snapshot, language] = await Promise.all([
      readAuthoritativeSnapshot(),
      readAccountLanguage(database, identity.accountId),
    ]);
    const sinceRevision =
      sinceRevisionRaw !== undefined && /^\d+$/.test(sinceRevisionRaw)
        ? Number(sinceRevisionRaw)
        : undefined;
    const sync = buildScopedSyncResult(snapshot, identity, language, {
      sinceRevision,
      scopeHash: scopeHashParam,
    });
    if (sync.kind === "not-modified") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (sync.kind === "delta") {
      const body = JSON.stringify(sync.delta);
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(body);
      return;
    }
    sendJsonOrPreGzipped(req, res, 200, sync.cacheEntry);
  }
  @Get("audit-logs") async auditLogs(
    @Req() req: IncomingMessage,
    @Query("page") pageRaw?: string,
    @Query("pageSize") pageSizeRaw?: string,
    @Query("type") type?: string,
    @Query("operator") operator?: string,
    @Query("studentId") studentId?: string,
    @Query("teacherId") teacherId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("q") q?: string,
  ) {
    const identity = await requireIdentity(req);
    const state = await readStateReadOnly();
    if (identity.teacherId || !canBusiness(state, identity, "audit.view")) {
      throw new ForbiddenException("没有查看操作日志的权限");
    }
    const page = Math.max(1, Number(pageRaw) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(pageSizeRaw) || 25));
    const filtered = filterEventsForQuery(
      visibleEventsForIdentity(state, identity),
      { type, operator, studentId, teacherId, from, to, q },
    );
    const skip = (page - 1) * pageSize;
    return {
      page,
      pageSize,
      total: filtered.length,
      items: filtered.slice(skip, skip + pageSize),
    };
  }
  @Get("audit-logs/export") async exportAuditLogs(
    @Req() req: IncomingMessage,
    @Res() res: ServerResponse,
    @Query("type") type?: string,
    @Query("operator") operator?: string,
    @Query("studentId") studentId?: string,
    @Query("teacherId") teacherId?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("q") q?: string,
  ) {
    const identity = await requireIdentity(req);
    const state = await readStateReadOnly();
    if (identity.teacherId || !canBusiness(state, identity, "audit.view")) {
      throw new ForbiddenException("没有查看操作日志的权限");
    }
    const filtered = filterEventsForQuery(
      visibleEventsForIdentity(state, identity),
      { type, operator, studentId, teacherId, from, to, q },
    );
    const header = ["日期", "操作人", "动作", "内容"].map(escapeCsvCell).join(",");
    const lines = filtered.map((e) =>
      [e.date, e.operator, e.type, e.content].map(escapeCsvCell).join(","),
    );
    const csv = "\uFEFF" + [header, ...lines].join("\r\n");
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="audit-logs.csv"');
    res.end(csv);
  }
  @Get("students/:id/events") async studentEvents(
    @Req() req: IncomingMessage,
    @Param("id") studentId: string,
    @Query("page") pageRaw?: string,
    @Query("pageSize") pageSizeRaw?: string,
    @Query("type") type?: string,
    @Query("relatedType") relatedType?: string,
    @Query("relatedId") relatedId?: string,
    @Query("q") q?: string,
  ) {
    const identity = await requireIdentity(req);
    const snapshot = await readAuthoritativeSnapshot();
    const state = snapshot.state;
    if (identity.teacherId) {
      throw new ForbiddenException("老师端不支持查看学员事件记录");
    }
    if (!state.students.some((s) => s.id === studentId)) {
      throw new NotFoundException("找不到这位学员");
    }
    if (!canViewStudent(state, identity, studentId)) {
      throw new ForbiddenException("学员不在当前数据范围内");
    }
    const page = Math.max(1, Number(pageRaw) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(pageSizeRaw) || 50));
    const scopedEvents = filterEventsForIdentity(
      state,
      identity,
      getSnapshotEventsByStudent(snapshot, studentId),
    );
    const filtered = filterEventsForQuery(scopedEvents, {
      type,
      relatedType,
      relatedId,
      q,
    });
    const skip = (page - 1) * pageSize;
    return {
      page,
      pageSize,
      total: filtered.length,
      items: filtered.slice(skip, skip + pageSize),
    };
  }
  @Post("students/visits/export") async exportStudentVisits(
    @Req() req: IncomingMessage,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z
      .object({
        studentIds: z.array(z.string().min(1)).max(20000),
      })
      .safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException("请提供有效的学员列表");
    }
    const snapshot = await readAuthoritativeSnapshot();
    const state = snapshot.state;
    if (
      identity.teacherId ||
      !canBusiness(state, identity, "student.export") ||
      !canBusiness(state, identity, "student.view")
    ) {
      throw new ForbiddenException("没有导出学员回访明细的权限");
    }
    const seen = new Set<string>();
    const items: {
      id: string;
      studentId: string;
      date: string;
      recordedAt: string;
      stage: string;
      month: string;
      tags: string[];
      stars: number | null;
      classStatusStars: number | null;
      content: string;
      operator: string;
      screenshotCount: number;
    }[] = [];
    for (const sid of parsed.data.studentIds) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      if (!canViewStudent(state, identity, sid)) continue;
      const events = getSnapshotEventsByStudent(snapshot, sid);
      for (const ev of events) {
        if (ev.type !== "回访") continue;
        const stage = ev.visit?.stage || "";
        items.push({
          id: ev.id,
          studentId: ev.studentId,
          date: ev.date,
          recordedAt: ev.recordedAt || "",
          stage,
          month: ev.visit?.month || ev.date.slice(0, 7),
          tags: visitEventTags(ev),
          stars: ev.visit?.stars ?? null,
          classStatusStars: ev.visit?.classStatusStars ?? null,
          content: ev.visit?.text || ev.content,
          operator: ev.operator || "",
          screenshotCount: visitScreenshots(ev.visit).length,
        });
      }
    }
    return { items };
  }
  @Get("lessons/:id/network-reports") async lessonNetworkReports(
    @Req() req: IncomingMessage,
    @Param("id") lessonId: string,
  ): Promise<LessonNetworkReportsResponse> {
    const identity = await requireIdentity(req);
    const snapshot = await readAuthoritativeSnapshot();
    const state = snapshot.state;
    const lesson = state.lessons.find((item) => item.id === lessonId);
    if (!lesson) {
      throw new NotFoundException("找不到这节课");
    }
    if (identity.teacherId) {
      if (lesson.teacherId !== identity.teacherId) {
        throw new ForbiddenException("课程不在当前老师范围内");
      }
    } else {
      if (!canBusiness(state, identity, "lesson.view")) {
        throw new ForbiddenException("没有查看课程网络诊断的权限");
      }
      const account = state.accounts.find(
        (item) => item.id === identity.accountId && item.enabled,
      );
      if (!account || account.roleId !== identity.roleId) {
        throw new UnauthorizedException("账号已停用或权限已变化");
      }
      const vis = resolveAccountVisibility(state, account);
      if (
        !vis.studentIds.has(lesson.studentId) ||
        (vis.restrictLessonsByTeacher && !vis.teacherIds.has(lesson.teacherId))
      ) {
        throw new ForbiddenException("课程不在当前数据范围内");
      }
    }

    const [rawReports, rawExits] = await Promise.all([
      database.classInNetworkReport.findMany({
        where: { lessonId },
        orderBy: [{ reportTime: "asc" }, { actionTime: "asc" }],
      }),
      database.classInClassroomExit.findMany({
        where: { lessonId },
        orderBy: { actionTime: "asc" },
      }),
    ]);

    const reports: ClassInNetworkReportItem[] = rawReports.map((r) => ({
      id: r.id,
      lessonId: r.lessonId,
      uid: r.uid,
      role: r.role === "teacher" ? "teacher" : "student",
      actionTime: r.actionTime,
      reportTime: r.reportTime,
      mediaDuration: r.mediaDuration,
      localIP: r.localIP,
      socket: r.socket === "TCP" ? "TCP" : "UDP",
      mediaPort: r.mediaPort,
      good: r.good,
      normal: r.normal,
      bad: r.bad,
      poor: r.poor,
      notReach: r.notReach,
      total: r.total,
      avgDelay: r.avgDelay,
      avgVariance: r.avgVariance,
      loss: r.loss,
      udpTotalPkts: r.udpTotalPkts,
      isPoor: r.isPoor,
      isOffline: r.isOffline,
      isIssue: r.isIssue,
      gatewayGood: r.gatewayGood,
      gatewayNormal: r.gatewayNormal,
      gatewayBad: r.gatewayBad,
      gatewayPoor: r.gatewayPoor,
      gatewayNotReach: r.gatewayNotReach,
      gatewayTotal: r.gatewayTotal,
      gatewayAvgDelay: r.gatewayAvgDelay,
      gatewayAvgVariance: r.gatewayAvgVariance,
      gatewayLoss: r.gatewayLoss,
      gatewayAddress: r.gatewayAddress,
      gateway2Good: r.gateway2Good,
      gateway2Normal: r.gateway2Normal,
      gateway2Bad: r.gateway2Bad,
      gateway2Poor: r.gateway2Poor,
      gateway2NotReach: r.gateway2NotReach,
      gateway2Total: r.gateway2Total,
      gateway2AvgDelay: r.gateway2AvgDelay,
      gateway2AvgVariance: r.gateway2AvgVariance,
      gateway2Loss: r.gateway2Loss,
      gateway2Address: r.gateway2Address,
      cpuLow: r.cpuLow,
      cpuMedium: r.cpuMedium,
      cpuHigh: r.cpuHigh,
      cpuBusy: r.cpuBusy,
      cpuTotal: r.cpuTotal,
    }));

    const exits: ClassInClassroomExitItem[] = rawExits.map((e) => ({
      id: e.id,
      lessonId: e.lessonId,
      uid: e.uid,
      role: e.role === "teacher" ? "teacher" : "student",
      clientId: e.clientId,
      actionTime: e.actionTime,
      reason: e.reason,
      reasonLabel: formatClassInExitReason(e.reason),
      isAbnormal: isAbnormalExitReason(e.reason),
      isDisconnect: isNetworkDisconnectReason(e.reason),
    }));

    const teacherDevice =
      lesson.classInTeacherDevice ?? lesson.classInNetworkSummary?.teacherDevice;
    const studentDevice =
      lesson.classInStudentDevice ?? lesson.classInNetworkSummary?.studentDevice;
    const summary =
      summarizeNetworkReports(reports, exits, { teacherDevice, studentDevice }) ??
      lesson.classInNetworkSummary ??
      null;
    const teacherName =
      state.teachers.find((t) => t.id === lesson.teacherId)?.name || "授课老师";
    const studentName =
      state.students.find((s) => s.id === lesson.studentId)?.name || "上课学员";

    return {
      lessonId,
      summary,
      participants: {
        teacher: buildParticipantNetworkSummary(
          "teacher",
          teacherName,
          teacherDevice,
          lesson.teacherIn || undefined,
          reports,
          exits,
        ),
        student: buildParticipantNetworkSummary(
          "student",
          studentName,
          studentDevice,
          lesson.studentIn || undefined,
          reports,
          exits,
        ),
      },
    };
  }
  @Get("payroll/half-month") async halfMonthPayroll(
    @Req() req: IncomingMessage,
    @Query("period") period: string,
    @Query("teacherId") teacherId?: string,
  ) {
    const identity = await requireIdentity(req);
    configureBusinessClock();
    if (!payPeriod.safeParse(period).success) throw new BadRequestException("请选择有效的半月周期");
    const [snapshot, language] = await Promise.all([
      readAuthoritativeSnapshot(),
      readAccountLanguage(database, identity.accountId),
    ]);
    const state = snapshot.state;
    const activeAccount = state.accounts.find(
      (item) => item.id === identity.accountId && item.enabled,
    );
    if (!activeAccount || activeAccount.roleId !== identity.roleId) {
      throw new UnauthorizedException("账号已停用或权限已变化");
    }
    if (identity.teacherId || !canBusiness(state, identity, "payroll.view") ||
        !canBusiness(state, identity, "field.pay_amount"))
      throw new ForbiddenException("没有查看薪资金额的权限");
    const scopeHash = computeScopeHash(state, identity, language);
    const cacheKey = `${snapshot.fingerprint}:${snapshot.payrollRevision}:${scopeHash}:${teacherId || "all"}:${period}`;
    const now = operationsNow();
    const cached = getCachedPayroll(cacheKey, now);
    if (cached) return cached;
    const scopedTeachers = scopedStateForIdentity(state, identity).teachers;
    const targetTeachers = teacherId
      ? scopedTeachers.filter((t) => t.id === teacherId)
      : scopedTeachers;
    const computed = Object.fromEntries(
      targetTeachers.map((teacher) => [
        teacher.id,
        halfMonthStatement(state, teacher, period),
      ]),
    );
    setCachedPayroll(
      cacheKey,
      computed,
      computePayrollCacheExpiresAt(period, computed, now),
    );
    return computed;
  }
  @Post("undo") async undo(
    @Req() req: IncomingMessage,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z
      .object({
        token: z.string().uuid(),
        clientRevision: z.number().int().optional(),
        scopeHash: z.string().optional(),
      })
      .safeParse(input);
    if (!parsed.success) throw new BadRequestException("撤销标识无效");
    const txOut = await runBusinessTransaction(
      async (tx) => {
        await lockBusiness(tx);
        const record = await tx.appliedCommand.findUnique({
          where: { id: parsed.data.token },
        });
        if (
          !record ||
          record.accountId !== identity.accountId ||
          !record.undo ||
          Date.now() - record.createdAt.getTime() > 10000
        )
          throw new BadRequestException("撤销时间已过，请在上课记录中更正");
        const before = await readState(tx);
        const snapshot = undoSchema.parse(record.undo);
        try {
          assertCommandAccess(before, identity, {
            type: "lesson.resolve",
            ids: snapshot.before.map((lesson) => lesson.id),
            decision: "不扣",
            reason: "撤销确认",
          });
        } catch (error) {
          if (error instanceof CommandAccessError)
            throw new ForbiddenException(error.message);
          throw error;
        }
        configureBusinessClock();
        const state = undoConfirmation(
          before,
          snapshot,
          identity.name,
        );
        await writeState(tx, state, before);
        await tx.appliedCommand.update({
          where: { id: record.id },
          data: { undo: Prisma.DbNull },
        });
        return {
          language: await readAccountLanguage(tx, identity.accountId),
        };
      },
      { timeout: 30000 },
    );
    const snap = await readAuthoritativeSnapshot();
    const syncPayload = buildSyncPayloadFromSnapshot(
      snap,
      identity,
      txOut.language,
      {
        clientRevision: parsed.data.clientRevision,
        clientScopeHash: parsed.data.scopeHash,
      },
    );
    return {
      message: "已撤销",
      ...syncPayload,
    };
  }
  @Get("classin-operations") async operations(@Req() req: IncomingMessage) {
    const identity = await requireIdentity(req);
    const state = await readStateReadOnly();
    const scoped = scopedStateForIdentity(state, identity);
    const scopedStudentIds = new Set(scoped.students.map((s) => s.id));
    const lessonById = new Map(state.lessons.map((l) => [l.id, l]));
    const activeJobs = await database.classInJob.findMany({
      where: { operationId: { not: null }, status: { notIn: ["completed", "superseded"] } },
    });
    const ids = [
      ...new Set([
        ...activeJobs.map((j) => j.operationId!),
        ...state.students.flatMap((s) =>
          s.classInChange?.operationId ? [s.classInChange.operationId] : [],
        ),
      ]),
    ];
    if (!ids.length) return [];
    const commands = await database.appliedCommand.findMany({
      where: { id: { in: ids }, accountId: identity.accountId },
      orderBy: { createdAt: "desc" },
    });
    const commandIds = commands.map((c) => c.id);
    const allJobsForCommands = commandIds.length
      ? await database.classInJob.findMany({
          where: { operationId: { in: commandIds } },
        })
      : [];
    const jobsByOpId = new Map<string, (typeof allJobsForCommands)[number][]>();
    for (const job of allJobsForCommands) {
      if (!job.operationId) continue;
      let list = jobsByOpId.get(job.operationId);
      if (!list) {
        list = [];
        jobsByOpId.set(job.operationId, list);
      }
      list.push(job);
    }
    const results = [];
    for (const command of commands) {
      const opJobs = jobsByOpId.get(command.id) ?? [];
      const activeOpJobs = activeJobs.filter((j) => j.operationId === command.id);
      const students = [
        ...new Set([
          ...activeOpJobs.flatMap((j) => {
            const id = j.lessonId
              ? lessonById.get(j.lessonId)?.studentId
              : z.object({ studentId: z.string() }).parse(j.payload).studentId;
            return id ? [id] : [];
          }),
          ...state.students
            .filter((s) => s.classInChange?.operationId === command.id)
            .map((s) => s.id),
        ]),
      ];
      if (!students.length || students.some((id) => !scopedStudentIds.has(id))) continue;
      const lessonIds = [
        ...new Set(
          opJobs
            .map((j) => j.lessonId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      results.push({
        id: command.id,
        type: z.object({ type: z.string() }).parse(command.command).type,
        studentIds: students,
        lessonIds,
        ...commandOperationResultFromJobs(command, state, opJobs),
      });
    }
    return results;
  }

  @Post("commands/:id/continue") async continueOperation(@Req() req: IncomingMessage, @Param("id") id: string) {
    const identity = await requireIdentity(req, true);
    configureBusinessClock();
    return runBusinessTransaction(async tx=>{
      await lockBusiness(tx);
      configureBusinessClock();
      const command=await tx.appliedCommand.findUnique({where:{id}});
      if (!command || command.accountId!==identity.accountId) throw new ForbiddenException();
      const state=await readState(tx);
      try { await resumeCommandOperation(tx,command,state,identity); }
      catch(error) { throw new BadRequestException(error instanceof Error?error.message:"无法继续操作"); }
      return {operationId:id};
    });
  }

  @Get("commands/:id") async commandResult(
    @Req() req: IncomingMessage,
    @Param("id") id: string,
    @Query("sinceRevision") sinceRevisionRaw?: string,
    @Query("scopeHash") scopeHashParam?: string,
  ) {
    const identity = await requireIdentity(req);
    const command = await database.appliedCommand.findUnique({ where: { id } });
    if (!command || command.accountId !== identity.accountId) throw new ForbiddenException();
    const [snapshot, language] = await Promise.all([
      readAuthoritativeSnapshot(),
      readAccountLanguage(database, identity.accountId),
    ]);
    const sinceRevision =
      sinceRevisionRaw !== undefined && /^\d+$/.test(sinceRevisionRaw)
        ? Number(sinceRevisionRaw)
        : undefined;
    const opResult = await commandOperationResult(database, command, snapshot.state);
    const syncPayload = buildSyncPayloadFromSnapshot(
      snapshot,
      identity,
      language,
      {
        clientRevision: sinceRevision,
        clientScopeHash: scopeHashParam,
      },
    );
    return { ...opResult, ...syncPayload };
  }

  @Post("commands") async command(
    @Req() req: IncomingMessage,
    @Body() input: unknown,
  ) {
    const identity = await requireIdentity(req, true);
    const parsed = z
      .object({
        requestId: z.string().uuid(),
        command: z.unknown(),
        clientRevision: z.number().int().optional(),
        scopeHash: z.string().optional(),
      })
      .safeParse(input);
    if (!parsed.success) throw new BadRequestException("请求格式无效");
    let command;
    try {
      command = parseCommand(parsed.data.command);
    } catch {
      throw new BadRequestException("操作参数无效");
    }
    try {
      const txOut = await runBusinessTransaction(
        async (tx) => {
          await lockBusiness(tx);
          configureBusinessClock();
          const state = await readState(tx);
          const previous = await tx.appliedCommand.findUnique({
            where: { id: parsed.data.requestId },
          });
          if (previous) {
            if (
              previous.accountId !== identity.accountId ||
              !(await matchesStoredCommand(previous.command, command))
            )
              throw new ConflictException("请求标识已被其他操作使用");
            await resumeCommandOperation(tx, previous, state, identity);
            return {
              operationId: previous.id,
              message: previous.message,
              language: await readAccountLanguage(tx, identity.accountId),
              undoToken:
                previous.undo &&
                Date.now() - previous.createdAt.getTime() < 10000
                  ? previous.id
                  : undefined,
            };
          }
          assertCommandAccess(state, identity, command);
          if (command.type === "teacher.account.create") {
            if (!command.initialPassword)
              throw new BadRequestException("请设置初始密码");
            if (
              await tx.account.findFirst({
                where: { teacherId: command.teacherId },
              })
            )
              throw new BadRequestException(
                "该老师已开通老师端登录账号，登录账号开通后不可修改",
              );
            if (
              await tx.account.findFirst({
                where: {
                  login: { equals: command.login.trim(), mode: "insensitive" },
                },
              })
            )
              throw new BadRequestException("该登录账号已被其他账号使用，请更换");
          }
          if (command.type === "account.save") {
            if (
              command.account.roleId !== "admin" &&
              !state.roles.some((role) => role.id === command.account.roleId)
            )
              throw new BadRequestException("角色不存在");
            if (
              await tx.account.findFirst({
                where: {
                  login: {
                    equals: command.account.phone.trim(),
                    mode: "insensitive",
                  },
                  NOT: { id: command.account.id },
                },
              })
            )
              throw new BadRequestException("该登录账号已被其他账号使用");
            const existing = state.accounts.find(
              (account) => account.id === command.account.id,
            );
            if (
              existing?.roleId === "admin" &&
              existing.enabled &&
              (!command.account.enabled ||
                command.account.roleId !== "admin") &&
              !state.accounts.some(
                (account) =>
                  account.id !== existing.id &&
                  account.enabled &&
                  account.roleId === "admin",
              )
            )
              throw new BadRequestException("至少保留一个启用的管理员");
          }
          if (command.type === "survey.issue") {
            const intake = command.token
              ? await tx.intake.findUnique({ where: { token: command.token } })
              : null;
            if (
              !intake ||
              intake.creatorAccountId !== identity.accountId ||
              !command.secret ||
              tokenHash(command.secret) !== intake.secretHash
            )
              throw new BadRequestException("问卷授权无效");
          }
          const fileIds = new Set<string>();
          extractFileIds(command, fileIds);
          if (fileIds.size > 0) {
            const visibleIds = new Set<string>();
            extractFileIds(scopeState(state, identity), visibleIds);
            for (const fileId of fileIds) {
              const attachment = await tx.attachment.findUnique({
                where: { id: fileId },
              });
              if (
                !attachment ||
                (attachment.ownerId !== identity.accountId &&
                  !visibleIds.has(fileId))
              )
                throw new BadRequestException("附件不在授权范围内");
            }
          }
          if (command.type === "lesson.retry") {
            try { await retryClassInLesson(command.id, tx); }
            catch (error) { throw new BadRequestException(error instanceof Error ? error.message : "同步恢复失败"); }
          }
          if (command.type === "language.set") {
            const account = await tx.account.findUniqueOrThrow({
              where: { id: identity.accountId },
            });
            await tx.account.update({
              where: { id: account.id },
              data: {
                preferences: {
                  ...(account.preferences as object),
                  language: command.language,
                },
              },
            });
            const message = "语言已更新";
            await tx.appliedCommand.create({
              data: {
                id: parsed.data.requestId,
                accountId: identity.accountId,
                command,
                message,
              },
            });
            return {
              operationId: undefined,
              message,
              language: command.language,
              undoToken: undefined,
            };
          }
          const originalTeacher =
            command.type === "teacher.save"
              ? state.teachers.find(
                  (teacher) => teacher.id === command.teacher.id,
                )
              : undefined;
          const canSeePayAmount = canBusiness(state, identity, "field.pay_amount");
          const canSeeOfficeRate =
            !identity.teacherId &&
            canBusiness(state, identity, "payroll.view") &&
            canSeePayAmount;
          const canEditPayRate = canBusiness(state, identity, "pay_rate.edit");
          let appliedCommand =
            command.type === "teacher.save" &&
            originalTeacher &&
            !canEditPayRate &&
            (!canSeePayAmount || !canSeeOfficeRate)
              ? {
                  ...command,
                  teacher: {
                    ...command.teacher,
                    ...(!canSeePayAmount ? { rate: originalTeacher.rate } : {}),
                    ...(!canSeeOfficeRate ? { officeRate: originalTeacher.officeRate } : {}),
                  },
                }
              : command;
          if (
            appliedCommand.type === "teacher.save" &&
            originalTeacher &&
            !identity.teacherId &&
            !canBusiness(state, identity, "teacher.view") &&
            !canBusiness(state, identity, "schedule.view")
          ) {
            const {
              phone,
              notes,
              teachingPhilosophy,
              educationBackground,
              classInAccount,
              photo,
              photos,
              introVideo,
              certificates,
              teacherTraining,
              quizScore,
              availabilityNote,
              tags,
            } = originalTeacher;
            appliedCommand = {
              ...appliedCommand,
              teacher: {
                ...appliedCommand.teacher,
                phone,
                notes,
                teachingPhilosophy,
              educationBackground,
              classInAccount,
                photo,
                photos,
                introVideo,
                certificates,
                teacherTraining,
                quizScore,
                availabilityNote,
                tags,
              },
            };
          }
          if (command.type === "student.lifecycle" && command.status === "退费" &&
              state.students.find(item => item.id === command.studentId)?.status === "退费")
            throw new BadRequestException("该账号已退费，请勿重复提交");
          const result = transition(state, {
            ...appliedCommand,
            operator: identity.name,
            operatorAccountId: identity.accountId,
          });
          if (command.type === "student.bindClassIn") {
            const change = result.data.students.find(s => s.id === command.id)?.classInChange;
            if (change) { change.requestedByAccountId = identity.accountId; change.operationId = parsed.data.requestId; }
          }
          if (command.type === "lesson.retry") {
            const lesson = result.data.lessons.find(
              (item) => item.id === command.id,
            )!;
            delete lesson.classInCreateFailed;
            lesson.sync = "处理中";
            lesson.syncState = "pending";
            lesson.syncReason = "等待 ClassIn 同步";
            lesson.syncRetryable = false;
            result.message = "已加入同步队列";
          }
          applyBusinessEffects(result.data, { ...command, operator: identity.name });
          await queueClassInChanges(tx, state, result.data, parsed.data.requestId);
          await writeState(tx, result.data, state);
          if (command.type === "teacher.account.create") {
            const account = result.data.accounts.find(
              (a) => a.teacherId === command.teacherId,
            );
            if (account) {
              await tx.account.create({
                data: {
                  id: account.id,
                  name: account.name,
                  login: account.phone,
                  enabled: true,
                  roleId: "teacher",
                  teacherId: command.teacherId,
                  passwordHash: await passwordHash(command.initialPassword!),
                },
              });
            }
          }
          if (command.type === "teacher.account.status") {
            const account = result.data.accounts.find(
              (a) => a.teacherId === command.teacherId,
            );
            if (account) {
              await tx.account.update({
                where: { id: account.id },
                data: { enabled: account.enabled },
              });
              if (!account.enabled) {
                await tx.session.deleteMany({
                  where: { accountId: account.id },
                });
              }
            }
          }
          if (
            command.type === "teacher.save" &&
            originalTeacher &&
            originalTeacher.name !== command.teacher.name
          ) {
            await tx.account.updateMany({
              where: { teacherId: command.teacher.id },
              data: { name: command.teacher.name },
            });
          }
          for (const afterTeacher of result.data.teachers) {
            const beforeTeacher = state.teachers.find(
              (item) => item.id === afterTeacher.id,
            );
            if (
              beforeTeacher?.status !== "已离职" &&
              afterTeacher.status === "已离职"
            ) {
              const dbTeacherAccount = await tx.account.findFirst({
                where: { teacherId: afterTeacher.id },
              });
              if (dbTeacherAccount) {
                await tx.account.update({
                  where: { id: dbTeacherAccount.id },
                  data: { enabled: false },
                });
                await tx.session.deleteMany({
                  where: { accountId: dbTeacherAccount.id },
                });
              }
            }
          }
          if (command.type === "account.save") {
            const account = result.data.accounts.find(
              (a) => a.id === command.account.id,
            );
            if (account) {
              const existing = await tx.account.findUnique({
                where: { id: account.id },
              });
              if (!existing && !command.initialPassword)
                throw new BadRequestException("请设置初始密码");
              if (existing) {
                await tx.account.update({
                  where: { id: account.id },
                  data: {
                    name: account.name,
                    login: account.phone,
                    enabled: account.enabled,
                    roleId: account.roleId,
                  },
                });
                if (!account.enabled || existing.login !== account.phone) {
                  await tx.session.deleteMany({
                    where: { accountId: account.id },
                  });
                }
              } else
                await tx.account.create({
                  data: {
                    id: account.id,
                    name: account.name,
                    login: account.phone,
                    enabled: account.enabled,
                    roleId: account.roleId,
                    passwordHash: await passwordHash(command.initialPassword!),
                  },
                });
            }
          }
          await tx.appliedCommand.create({
            data: {
              id: parsed.data.requestId,
              accountId: identity.accountId,
              command: await storedCommand(command),
              message: result.message,
              undo:
                command.type === "lesson.resolve"
                  ? JSON.parse(
                      JSON.stringify({
                        before: state.lessons.filter((lesson) =>
                          command.ids.includes(lesson.id),
                        ),
                        after: result.data.lessons.filter((lesson) =>
                          command.ids.includes(lesson.id),
                        ),
                        decision: command.decision,
                        capturedPayIds: command.ids.filter(id => !state.lessonPayBasis?.[id] && result.data.lessonPayBasis?.[id]),
                      }),
                    )
                  : Prisma.DbNull,
            },
          });
          return {
            operationId: (await tx.classInJob.count({where:{operationId:parsed.data.requestId}})) || result.data.students.some(s=>s.classInChange?.operationId===parsed.data.requestId) ? parsed.data.requestId : undefined,
            message: result.message,
            language: await readAccountLanguage(tx, identity.accountId),
            undoToken:
              command.type === "lesson.resolve"
                ? parsed.data.requestId
                : undefined,
          };
        },
        { timeout: 30000 },
      );
      const snap = await readAuthoritativeSnapshot();
      const syncPayload = buildSyncPayloadFromSnapshot(
        snap,
        identity,
        txOut.language,
        {
          clientRevision: parsed.data.clientRevision,
          clientScopeHash: parsed.data.scopeHash,
        },
      );
      return {
        operationId: txOut.operationId,
        message: txOut.message,
        undoToken: txOut.undoToken,
        ...syncPayload,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof ConflictException ||
        error instanceof ServiceUnavailableException
      )
        throw error;
      if (error instanceof CommandAccessError)
        throw new ForbiddenException(error.message);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError ||
        error instanceof Prisma.PrismaClientUnknownRequestError
      )
        throw new ServiceUnavailableException("数据保存失败，请核对操作状态");
      if (error instanceof Error) throw new BadRequestException(error.message);
      throw error;
    }
  }
}
