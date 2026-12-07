import { HttpException, HttpStatus } from "@nestjs/common";
import type { IncomingMessage } from "node:http";

const MAX_BUCKETS = 5000;
const buckets = new Map<string, number[]>();

export function clientIp(req: IncomingMessage): string {
  const realIp = req.headers["x-real-ip"];
  if (realIp) {
    const value = (Array.isArray(realIp) ? realIp[0] : realIp).trim();
    if (value) return value;
  }
  const forwarded = req.headers["x-forwarded-for"];
  if (forwarded) {
    const raw = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
    const parts = raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return req.socket?.remoteAddress || "unknown";
}

function pruneOldestIfFull(now: number, maxWindowMs: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, stamps] of buckets) {
    if (!stamps.length || now - stamps[stamps.length - 1] >= maxWindowMs) {
      buckets.delete(k);
    }
    if (buckets.size < MAX_BUCKETS) return;
  }
  const oldest = buckets.keys().next().value;
  if (oldest !== undefined) buckets.delete(oldest);
}

/**
 * In-memory sliding-window rate limiter for single-ECS API protection.
 * Automatically bypassed in NODE_ENV="test" or when DISABLE_RATE_LIMIT="1".
 */
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  now = Date.now(),
) {
  if (process.env.NODE_ENV === "test" || process.env.DISABLE_RATE_LIMIT === "1") {
    return;
  }
  const cutoff = now - windowMs;
  const existing = buckets.get(key) ?? [];
  const active = existing.filter((t) => t > cutoff);
  if (active.length >= maxRequests) {
    buckets.set(key, active);
    throw new HttpException("请求过于频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
  }
  pruneOldestIfFull(now, windowMs);
  active.push(now);
  buckets.set(key, active);
}

export function clearRateLimitBuckets() {
  buckets.clear();
}
