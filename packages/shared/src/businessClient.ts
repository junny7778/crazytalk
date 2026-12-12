import { z } from "zod";
import { createManagedSignal, createRandomId } from "./browserCompat";
import { stateSchema, type Command, type DemoState } from "./model";
import { applyStateDelta, stateDeltaSchema } from "./stateDelta";

export const businessMode = () => (import.meta as ImportMeta & { env?: { MODE: string } }).env?.MODE === "business";
export const identitySchema = z.object({
  accountId: z.string(), roleId: z.string(), teacherId: z.string().optional(),
  name: z.string(), csrfToken: z.string(),
});
export type Identity = z.infer<typeof identitySchema>;
export type BusinessPortal = "admin" | "teacher";
let csrfToken = "";
let accountId = "";
let activePortal: BusinessPortal | undefined;
let syncStateRef: DemoState | null = null;
let syncScopeHash = "";
let syncPayrollRevision = 0;

export const businessAccountId = () => accountId;
export const businessPortal = () => activePortal;
export function setBusinessPortal(portal: BusinessPortal | undefined) { activePortal = portal; }
export const businessHeaders = (): Record<string, string> => businessMode()
  ? { "X-CSRF-Token": csrfToken, ...(activePortal ? { "X-Portal": activePortal } : {}) }
  : {};
export function setBusinessIdentity(identity: Identity) { csrfToken = identity.csrfToken; accountId = identity.accountId; }
export function getBusinessScopeHash() { return syncScopeHash; }
export function getBusinessPayrollRevision() { return syncPayrollRevision; }
export function setBusinessSyncSnapshot(state: DemoState | null, scopeHash = "", payrollRevision?: number) {
  syncStateRef = state;
  syncScopeHash = scopeHash;
  if (payrollRevision !== undefined) syncPayrollRevision = payrollRevision;
  else if (state && !syncPayrollRevision) syncPayrollRevision = state.revision;
}
export function clearBusinessSyncSnapshot() {
  syncStateRef = null;
  syncScopeHash = "";
  syncPayrollRevision = 0;
}

export class BusinessRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function businessRequest(path: string, method = "GET", body?: unknown, signal?: AbortSignal, requestId?: string) {
  const response = await fetch("/api" + path, {
    method, credentials: "same-origin", signal,
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      ...(activePortal ? { "X-Portal": activePortal } : {}),
      ...(requestId ? { "X-Request-Id": requestId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) {
    csrfToken = ""; accountId = ""; clearBusinessSyncSnapshot();
    window.dispatchEvent(new Event("crazytalk-session-expired"));
  }
  if (response.status === 204) return undefined;
  const result = await response.json().catch(() => { throw new BusinessRequestError(response.ok ? "服务响应格式异常，请联系管理员" : `服务请求失败（HTTP ${response.status}），请确认业务服务已启动`, response.status); });
  if (!response.ok) throw new BusinessRequestError(typeof result.message === "string" ? result.message : result.error || "请求失败", response.status);
  return result;
}

export async function resolveBusinessSyncEnvelope(
  raw: unknown,
  signal?: AbortSignal,
): Promise<{ state: DemoState; scopeHash: string; payrollRevision: number }> {
  const deltaParsed = stateDeltaSchema.safeParse(raw);
  if (deltaParsed.success) {
    const delta = deltaParsed.data;
    if (syncStateRef && delta.baseRevision === syncStateRef.revision) {
      const nextState = applyStateDelta(syncStateRef, delta);
      setBusinessSyncSnapshot(nextState, delta.scopeHash, delta.payrollRevision);
      return { state: nextState, scopeHash: delta.scopeHash, payrollRevision: delta.payrollRevision };
    }
    // Base revision mismatch: fetch full snapshot to re-align cleanly
    const fresh = await businessRequest("/state", "GET", undefined, signal);
    return resolveBusinessSyncEnvelope(fresh, signal);
  }

  const envelopeParsed = z.object({
    mode: z.literal("full").optional(),
    scopeHash: z.string().optional(),
    payrollRevision: z.number().int().optional(),
    data: stateSchema,
  }).safeParse(raw);
  if (envelopeParsed.success) {
    const nextState = envelopeParsed.data.data;
    const nextScope = envelopeParsed.data.scopeHash ?? syncScopeHash;
    const nextPayRev = envelopeParsed.data.payrollRevision ?? nextState.revision;
    setBusinessSyncSnapshot(nextState, nextScope, nextPayRev);
    return { state: nextState, scopeHash: nextScope, payrollRevision: nextPayRev };
  }

  const directState = stateSchema.parse(raw);
  setBusinessSyncSnapshot(directState, syncScopeHash, directState.revision);
  return { state: directState, scopeHash: syncScopeHash, payrollRevision: directState.revision };
}

async function persistMedia(value: unknown): Promise<unknown> {
  if (typeof value === "string" && /^data:(image|video)\//.test(value)) {
    const blob = await (await fetch(value)).blob();
    const response = await fetch("/api/files/raw", { method: "POST", headers: { ...businessHeaders(), "Content-Type": blob.type }, body: blob });
    const uploaded = await response.json();
    if (!response.ok) throw new Error(uploaded.message || "文件上传失败");
    return z.string().parse(uploaded.url);
  }
  if (Array.isArray(value)) return Promise.all(value.map(persistMedia));
  if (value !== null && typeof value === "object") {
    const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await persistMedia(item)]));
    return Object.fromEntries(entries);
  }
  return value;
}

const commandFlights = new Map<string, Promise<CommandResult>>();
type CommandResult = { message: string; data: z.infer<typeof stateSchema>; undoToken?: string };

async function withTimeoutSignal<T>(timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const managed = createManagedSignal(timeoutMs);
  try {
    return await run(managed.signal);
  } finally {
    managed.cleanup();
  }
}

export async function waitForBusinessOperation(id: string, acceptState?: (data: z.infer<typeof stateSchema>) => void): Promise<CommandResult> {
  const deadline = Date.now() + 120000;
  while (true) {
    const query = syncStateRef && syncScopeHash
      ? `?sinceRevision=${syncStateRef.revision}&scopeHash=${encodeURIComponent(syncScopeHash)}`
      : "";
    let raw;
    try { raw = await withTimeoutSignal(15000, (signal) => businessRequest("/commands/" + id + query, "GET", undefined, signal)); }
    catch { throw new Error("暂时无法获取处理结果，请稍后查看；已提交的操作会继续处理。"); }
    const header = z.object({ status: z.enum(["processing", "completed", "failed"]), message: z.string() }).parse(raw);
    const resolved = await withTimeoutSignal(15000, (signal) => resolveBusinessSyncEnvelope(raw, signal));
    acceptState?.(resolved.state);
    if (header.status === "completed") return { message: header.message, data: resolved.state };
    if (header.status === "failed") throw new Error(header.message);
    if (Date.now() >= deadline) throw new Error("操作仍在处理中，可以关闭页面，稍后查看结果。");
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

export async function executeBusinessCommand(command: Command, acceptState?: (data: z.infer<typeof stateSchema>) => void) {
  // Keep only a digest and request ID, never account passwords or command contents.
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(command))))).map(v => v.toString(16).padStart(2, "0")).join("");
  const key = "crazytalk-operation:" + accountId + ":" + digest;
  const flight = commandFlights.get(key);
  if (flight) return flight;
  const pending = (async () => {
    const previousId = localStorage.getItem(key);
    const requestId = previousId || createRandomId();
    localStorage.setItem(key, requestId);
    let result;
    try {
      const payload: Record<string, unknown> = {
        command: await persistMedia(command),
        requestId,
        ...(syncStateRef && syncScopeHash ? { clientRevision: syncStateRef.revision, scopeHash: syncScopeHash } : {}),
      };
      result = await withTimeoutSignal(30000, (signal) => businessRequest("/commands", "POST", payload, signal));
    } catch (error) {
      if (!previousId && error instanceof BusinessRequestError && error.status >= 400 && error.status < 500) localStorage.removeItem(key);
      throw error;
    }
    const meta = z.object({
      message: z.string(),
      operationId: z.string().optional(),
      undoToken: z.string().optional(),
    }).parse(result);
    const resolved = await withTimeoutSignal(15000, (signal) => resolveBusinessSyncEnvelope(result, signal));
    const saved: CommandResult = { message: meta.message, data: resolved.state, undoToken: meta.undoToken };
    acceptState?.(saved.data);
    const completed = meta.operationId ? await waitForBusinessOperation(meta.operationId, acceptState) : saved;
    localStorage.removeItem(key);
    return { ...completed, undoToken: saved.undoToken };
  })();
  commandFlights.set(key, pending);
  try { return await pending; } finally { commandFlights.delete(key); }
}
