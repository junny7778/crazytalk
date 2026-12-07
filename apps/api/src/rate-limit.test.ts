// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpException, HttpStatus } from "@nestjs/common";
import { checkRateLimit, clearRateLimitBuckets } from "./rate-limit";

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
});
