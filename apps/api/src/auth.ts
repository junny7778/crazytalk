import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import type { IncomingMessage } from "node:http";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { database } from "./store";

const scryptAsync = promisify(scrypt);

export async function passwordHash(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return salt + ":" + derived.toString("hex");
}

export async function passwordMatches(
  password: string,
  stored: string,
): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const actual = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
export const ADMIN_SESSION_COOKIE = "ct_admin_session";
export const TEACHER_SESSION_COOKIE = "ct_teacher_session";
export const LEGACY_SESSION_COOKIE = "ct_session";
export type SessionPortal = "admin" | "teacher";

export interface AuthenticatedIdentity {
  accountId: string;
  roleId: string;
  teacherId?: string;
  name: string;
  csrfToken: string;
}

export function requestPortal(req: IncomingMessage): SessionPortal | undefined {
  const raw = req.headers["x-portal"];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  if (value === "admin" || value === "teacher") return value;
  return undefined;
}

export function sessionCookieName(portal: SessionPortal): string {
  return portal === "teacher" ? TEACHER_SESSION_COOKIE : ADMIN_SESSION_COOKIE;
}

function parseCookies(req: IncomingMessage): Map<string, string> {
  const map = new Map<string, string>();
  const raw = req.headers.cookie;
  if (!raw) return map;
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !map.has(key)) map.set(key, val);
  }
  return map;
}

function isTeacherIdentity(identity: {
  roleId: string;
  teacherId?: string | null;
}): boolean {
  return identity.roleId === "teacher" || Boolean(identity.teacherId);
}

async function lookupIdentityByToken(
  token: string,
): Promise<AuthenticatedIdentity | null> {
  if (!token) return null;
  const session = await database.session.findUnique({
    where: { id: tokenHash(token) },
    include: { account: true },
  });
  if (
    !session ||
    session.expiresAt.getTime() <= Date.now() ||
    !session.account.enabled
  )
    return null;
  return {
    accountId: session.account.id,
    roleId: session.account.roleId,
    teacherId: session.account.teacherId || undefined,
    name: session.account.name,
    csrfToken: session.csrfToken,
  };
}

export function sessionTokenWithCookie(
  req: IncomingMessage,
): { cookieName: string; token: string } | null {
  const cookies = parseCookies(req);
  const portal = requestPortal(req);
  const candidates = portal
    ? [sessionCookieName(portal), LEGACY_SESSION_COOKIE]
    : [ADMIN_SESSION_COOKIE, TEACHER_SESSION_COOKIE, LEGACY_SESSION_COOKIE];
  for (const cookieName of candidates) {
    const token = cookies.get(cookieName);
    if (token) return { cookieName, token };
  }
  return null;
}

export function sessionToken(req: IncomingMessage) {
  return sessionTokenWithCookie(req)?.token || "";
}
export function assertOrigin(req: IncomingMessage) {
  if (
    !req.headers.origin ||
    !(
      process.env.BUSINESS_ORIGIN ||
      "http://127.0.0.1:5175,http://127.0.0.1:5176"
    )
      .split(",")
      .includes(req.headers.origin)
  )
    throw new ForbiddenException("请求来源无效");
}
export async function optionalIdentity(
  req: IncomingMessage,
): Promise<AuthenticatedIdentity | null> {
  const cookies = parseCookies(req);
  const portal = requestPortal(req);
  if (portal) {
    const portalToken = cookies.get(sessionCookieName(portal));
    if (portalToken) {
      const identity = await lookupIdentityByToken(portalToken);
      if (identity) return identity;
    }
    const legacyToken = cookies.get(LEGACY_SESSION_COOKIE);
    if (legacyToken) {
      const legacyIdentity = await lookupIdentityByToken(legacyToken);
      if (
        legacyIdentity &&
        isTeacherIdentity(legacyIdentity) === (portal === "teacher")
      ) {
        return legacyIdentity;
      }
    }
    return null;
  }
  for (const name of [
    ADMIN_SESSION_COOKIE,
    TEACHER_SESSION_COOKIE,
    LEGACY_SESSION_COOKIE,
  ]) {
    const token = cookies.get(name);
    if (!token) continue;
    const identity = await lookupIdentityByToken(token);
    if (identity) return identity;
  }
  return null;
}

export async function optionalIdentities(
  req: IncomingMessage,
): Promise<AuthenticatedIdentity[]> {
  const portal = requestPortal(req);
  if (portal) {
    const identity = await optionalIdentity(req);
    return identity ? [identity] : [];
  }
  const cookies = parseCookies(req);
  const results: AuthenticatedIdentity[] = [];
  const seenTokens = new Set<string>();
  const seenAccounts = new Set<string>();
  for (const name of [
    ADMIN_SESSION_COOKIE,
    TEACHER_SESSION_COOKIE,
    LEGACY_SESSION_COOKIE,
  ]) {
    const token = cookies.get(name);
    if (!token || seenTokens.has(token)) continue;
    seenTokens.add(token);
    const identity = await lookupIdentityByToken(token);
    if (identity && !seenAccounts.has(identity.accountId)) {
      seenAccounts.add(identity.accountId);
      results.push(identity);
    }
  }
  return results;
}
export async function requireIdentity(req: IncomingMessage, write = false) {
  const identity = await optionalIdentity(req);
  if (!identity) throw new UnauthorizedException("请登录");
  if (write) {
    assertOrigin(req);
    if (req.headers["x-csrf-token"] !== identity.csrfToken)
      throw new ForbiddenException("请求校验失败");
  }
  return identity;
}
