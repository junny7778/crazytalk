// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createManagedSignal, createRandomId } from "./browserCompat";

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const timeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");

function disableModernAbortSignalHelpers() {
  Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true, writable: true });
  Object.defineProperty(AbortSignal, "any", { value: undefined, configurable: true, writable: true });
}

function restoreAbortSignalHelpers() {
  if (timeoutDescriptor) Object.defineProperty(AbortSignal, "timeout", timeoutDescriptor);
  else delete (AbortSignal as unknown as Record<string, unknown>).timeout;

  if (anyDescriptor) Object.defineProperty(AbortSignal, "any", anyDescriptor);
  else delete (AbortSignal as unknown as Record<string, unknown>).any;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  restoreAbortSignalHelpers();
});

describe("browserCompat", () => {
  it("createManagedSignal works when AbortSignal.timeout and AbortSignal.any are unavailable and aborts with TimeoutError", () => {
    vi.useFakeTimers();
    disableModernAbortSignalHelpers();

    const managed = createManagedSignal(1500);
    expect(managed.signal.aborted).toBe(false);

    vi.advanceTimersByTime(1499);
    expect(managed.signal.aborted).toBe(false);

    vi.advanceTimersByTime(1);
    expect(managed.signal.aborted).toBe(true);
    expect((managed.signal.reason as Error)?.name).toBe("TimeoutError");
    managed.cleanup();
  });

  it("cleanup() cancels pending timeout so the signal stays non-aborted", () => {
    vi.useFakeTimers();
    disableModernAbortSignalHelpers();

    const managed = createManagedSignal(500);
    managed.cleanup();
    managed.cleanup(); // idempotent

    vi.advanceTimersByTime(2000);
    expect(managed.signal.aborted).toBe(false);
  });

  it("aborts immediately when parent signal is already aborted without scheduling a timer", () => {
    const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const parent = new AbortController();
    const cancelReason = new Error("already-cancelled");
    parent.abort(cancelReason);

    const managed = createManagedSignal(5000, parent.signal);
    expect(managed.signal.aborted).toBe(true);
    expect(managed.signal.reason).toBe(cancelReason);
    expect(timeoutSpy).not.toHaveBeenCalled();
    managed.cleanup();
  });

  it("propagates mid-flight parent abort immediately and clears timeout timer", () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    disableModernAbortSignalHelpers();

    const parent = new AbortController();
    const managed = createManagedSignal(5000, parent.signal);
    expect(managed.signal.aborted).toBe(false);

    const cancelReason = new Error("unmounted");
    parent.abort(cancelReason);

    expect(managed.signal.aborted).toBe(true);
    expect(managed.signal.reason).toBe(cancelReason);
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it("createRandomId supports native randomUUID, getRandomValues fallback, and Math.random fallback", () => {
    const fixedUuid = "11111111-2222-4333-8444-555555555555";
    vi.stubGlobal("crypto", {
      randomUUID: vi.fn(() => fixedUuid),
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    });
    expect(createRandomId()).toBe(fixedUuid);

    vi.stubGlobal("crypto", {
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    });
    const fromGetRandomValues = createRandomId();
    expect(fromGetRandomValues).toMatch(UUID_V4_RE);

    vi.stubGlobal("crypto", undefined);
    const fromMathRandom = createRandomId();
    expect(fromMathRandom).toMatch(UUID_V4_RE);
    expect(fromMathRandom).not.toBe(fromGetRandomValues);
  });
});
