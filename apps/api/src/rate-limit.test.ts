// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpException, HttpStatus } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { checkRateLimit, clearRateLimitBuckets, clientIp } from "./rate-limit";

describe("checkRateLimit", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevDisable = process.env.DISABLE_RATE_LIMIT;

  beforeEach(() => {
    clearRateLimitBuckets();
  });

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevDisable === undefined) delete process.env.DISABLE_RATE_LIMIT;
    else process.env.DISABLE_RATE_LIMIT = prevDisable;
    clearRateLimitBuckets();
  });

  it("enforces sliding window and throws 429 when limit exceeded outside test mode", () => {
    process.env.NODE_ENV = "production";
    delete process.env.DISABLE_RATE_LIMIT;

    const t0 = 1_700_000_000_000;
    checkRateLimit("login:1.2.3.4", 3, 60_000, t0);
    checkRateLimit("login:1.2.3.4", 3, 60_000, t0 + 100);
    checkRateLimit("login:1.2.3.4", 3, 60_000, t0 + 200);

    let thrown: unknown;
    try {
      checkRateLimit("login:1.2.3.4", 3, 60_000, t0 + 300);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);

    // Window slides past t0
    checkRateLimit("login:1.2.3.4", 3, 60_000, t0 + 60_001);
  });

  it("is bypassed when NODE_ENV === 'test'", () => {
    process.env.NODE_ENV = "test";
    for (let i = 0; i < 50; i++) {
      checkRateLimit("login:127.0.0.1", 2, 60_000, 1_700_000_000_000);
    }
  });

  it("extracts trusted proxy IP (x-real-ip or rightmost x-forwarded-for) and blocks spoofed XFF prefixes", () => {
    process.env.NODE_ENV = "production";
    delete process.env.DISABLE_RATE_LIMIT;

    expect(
      clientIp({
        headers: {
          "x-real-ip": "198.51.100.7",
          "x-forwarded-for": "1.1.1.1, 203.0.113.10",
        },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as IncomingMessage),
    ).toBe("198.51.100.7");

    expect(
      clientIp({
        headers: { "x-forwarded-for": "spoof-1, spoof-2, 203.0.113.10" },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as IncomingMessage),
    ).toBe("203.0.113.10");

    expect(
      clientIp({
        headers: {},
        socket: { remoteAddress: "10.0.0.5" },
      } as unknown as IncomingMessage),
    ).toBe("10.0.0.5");

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 20; i++) {
      const ip = clientIp({
        headers: { "x-forwarded-for": `192.0.2.${i + 1}, 203.0.113.10` },
        socket: { remoteAddress: "127.0.0.1" },
      } as unknown as IncomingMessage);
      checkRateLimit(`login:${ip}:stage-admin`, 20, 60_000, t0 + i);
    }

    const ip21 = clientIp({
      headers: { "x-forwarded-for": "192.0.2.99, 203.0.113.10" },
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as IncomingMessage);
    expect(() =>
      checkRateLimit(`login:${ip21}:stage-admin`, 20, 60_000, t0 + 25),
    ).toThrow(/请求过于频繁/);
  });
});
