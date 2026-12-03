import type { NextRequest } from "next/server";
import { isIP } from "node:net";

// Trust this header only when the app is reachable exclusively through a
// trusted proxy that overwrites it with the actual client address.
export function getClientIp(req: NextRequest): string {
  if (process.env.AUTH_TRUST_REAL_IP !== "true") return "unknown";
  const ip = req.headers.get("x-real-ip")?.trim();
  return ip && isIP(ip) ? ip : "unknown";
}

interface Bucket { count: number; resetAt: number }
export interface RateLimitResult { success: boolean; retryAfterSec: number }

// Per-process fixed windows. Bound memory and fail closed when full.
export function createRateLimiter(_name: string, opts: { windowMs: number; max: number }) {
  const store = new Map<string, Bucket>();
  return function limit(key: string): RateLimitResult {
    const now = Date.now();
    const bucket = store.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (store.size >= 10000) {
        for (const [k, value] of store) if (value.resetAt <= now) store.delete(k);
        if (store.size >= 10000 && !bucket) {
          return { success: false, retryAfterSec: Math.ceil(opts.windowMs / 1000) };
        }
      }
      store.set(key, { count: 1, resetAt: now + opts.windowMs });
      return { success: true, retryAfterSec: 0 };
    }
    if (bucket.count >= opts.max) {
      return { success: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
    }
    bucket.count++;
    return { success: true, retryAfterSec: 0 };
  };
}
