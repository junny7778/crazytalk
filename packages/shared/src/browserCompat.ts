function createTimeoutError(timeoutMs: number): Error {
  if (typeof DOMException === "function") {
    return new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError");
  }
  const error = new Error(`Request timed out after ${timeoutMs}ms`);
  error.name = "TimeoutError";
  return error;
}

/**
 * Creates a request-scoped AbortSignal combining a timeout and an optional parent signal,
 * without relying on AbortSignal.timeout or AbortSignal.any (unsupported on older Chrome/Safari).
 */
export function createManagedSignal(
  timeoutMs: number,
  parent?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  if (parent?.aborted) {
    controller.abort((parent as { reason?: unknown }).reason);
    return { signal: controller.signal, cleanup: () => {} };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let cleaned = false;

  const onParentAbort = () => {
    cleanup();
    controller.abort((parent as { reason?: unknown } | undefined)?.reason);
  };

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
      timer = undefined;
    }
    parent?.removeEventListener("abort", onParentAbort);
  };

  if (parent) {
    parent.addEventListener("abort", onParentAbort, { once: true });
  }

  timer = globalThis.setTimeout(() => {
    cleanup();
    controller.abort(createTimeoutError(timeoutMs));
  }, timeoutMs);

  return { signal: controller.signal, cleanup };
}

function formatUuidV4(bytes: Uint8Array): string {
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Generates an RFC 4122 v4 UUID, falling back cleanly when crypto.randomUUID is unavailable.
 */
export function createRandomId(): string {
  const cryptoObj = globalThis.crypto;
  if (typeof cryptoObj?.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (typeof cryptoObj?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    return formatUuidV4(bytes);
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return formatUuidV4(bytes);
}
