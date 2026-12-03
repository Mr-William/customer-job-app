import { NextRequest, NextResponse } from "next/server.js";
import { getClientIp, createRateLimiter } from "./rateLimit.ts";
import { getCaptchaSiteKey, verifyCaptcha } from "./captcha.ts";
import { sendAdminAlertEmail } from "./email.ts";

// Tune these to taste. Counting every attempt (not just failures) means a
// genuine user essentially never sees the captcha; an attacker hammering an
// account or the endpoint will.
const loginEmailLimiter = createRateLimiter("login-email", { windowMs: 15 * 60 * 1000, max: 10 });
const loginIpLimiter = createRateLimiter("login-ip", { windowMs: 15 * 60 * 1000, max: 40 });
const registerIpLimiter = createRateLimiter("register-ip", { windowMs: 60 * 60 * 1000, max: 15 });
const registerEmailLimiter = createRateLimiter("register-email", { windowMs: 60 * 60 * 1000, max: 5 });

// A CAPTCHA is not a hard limit: keep a separate ceiling even when solved.
const loginCaptchaIpLimiter = createRateLimiter("login-captcha-ip", { windowMs: 15 * 60 * 1000, max: 5 });
const loginCaptchaEmailLimiter = createRateLimiter("login-captcha-email", { windowMs: 15 * 60 * 1000, max: 5 });
const registerCaptchaIpLimiter = createRateLimiter("register-captcha-ip", { windowMs: 60 * 60 * 1000, max: 5 });
const registerCaptchaEmailLimiter = createRateLimiter("register-captcha-email", { windowMs: 60 * 60 * 1000, max: 5 });

// Prevent unlimited verification traffic even when tokens are invalid.
const captchaVerificationLimiter = createRateLimiter("captcha-verification-ip", { windowMs: 15 * 60 * 1000, max: 30 });
const CAPTCHA_FAIL_THRESHOLD = 3;

interface CaptchaFail {
  count: number;
  expiresAt: number;
}
const captchaFails = new Map<string, CaptchaFail>();

export type ThrottleDecision =
  | { allowed: true }
  | { allowed: false; response: NextResponse };

function captchaChallenge(
  message: string,
  retryAfterSec: number,
  challenge: { siteKey: string; action: "login" | "register" }
) {
  return NextResponse.json(
    { error: message, captcha: challenge },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
  );
}

function recordCaptchaFail(ip: string): number {
  const now = Date.now();
  if (captchaFails.size >= 10000 && !captchaFails.has(ip)) {
    for (const [key, value] of captchaFails) if (value.expiresAt <= now) captchaFails.delete(key);
    // Failures beyond this limit are still rejected, but cannot all be tracked.
    if (captchaFails.size >= 10000) return 0;
  }
  const existing = captchaFails.get(ip);
  if (!existing || existing.expiresAt <= now) {
    captchaFails.set(ip, { count: 1, expiresAt: now + 60 * 60 * 1000 });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

/**
 * Enforces per-IP / per-account rate limits on the auth endpoints. When the
 * limit is exceeded the caller must present a valid captcha (returned in the
 * 429 response) to proceed. Three rejected verification tokens from one IP trigger
 * an admin security alert email.
 *
 * `body` is the already-parsed request JSON (so it is not read twice).
 */
export async function enforceAuthThrottle(
  req: NextRequest,
  opts: { kind: "login" | "register"; email?: string; body?: Record<string, unknown> }
): Promise<ThrottleDecision> {
  const ip = getClientIp(req);
  const emailKey = (opts.email || "").toLowerCase() || ip;

  const results =
    opts.kind === "login"
      ? [loginEmailLimiter(emailKey), loginIpLimiter(ip)]
      : [registerIpLimiter(ip), registerEmailLimiter(emailKey)];

  const blocked = results.find((r) => !r.success);
  if (!blocked) return { allowed: true };

  const siteKey = getCaptchaSiteKey();
  const unavailable = () => ({
    allowed: false as const,
    response: NextResponse.json(
      { error: "Verification is temporarily unavailable. Please try again later." },
      { status: 503, headers: { "Retry-After": "60" } },
    ),
  });
  if (!siteKey) return unavailable();

  const body = opts.body || {};
  const token = typeof body.captchaToken === "string" ? body.captchaToken : "";
  const challenge = { siteKey, action: opts.kind };
  if (!token) {
    return {
      allowed: false,
      response: captchaChallenge("Too many attempts. Please complete the verification.", blocked.retryAfterSec, challenge),
    };
  }

  const verificationLimit = captchaVerificationLimiter(ip);
  if (!verificationLimit.success) {
    return {
      allowed: false,
      response: NextResponse.json(
        { error: "Too many verification attempts. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(verificationLimit.retryAfterSec) } },
      ),
    };
  }
  const verification = await verifyCaptcha(token, opts.kind, ip);
  if (verification === "unavailable") return unavailable();
  if (verification === "invalid") {
    const fails = recordCaptchaFail(ip);
    if (fails === CAPTCHA_FAIL_THRESHOLD) {
      await sendAdminAlertEmail({
        subject: `Repeated captcha failures on ${opts.kind}`,
        lines: [
          `Event: ${opts.kind} captcha failed ${CAPTCHA_FAIL_THRESHOLD} times`,
          `Client IP: ${ip}`,
          `Email attempted: ${opts.email || "(none provided)"}`,
          `Time (UTC): ${new Date().toISOString()}`,
          `User-Agent: ${req.headers.get("user-agent") || "unknown"}`,
        ],
      }).catch((e) => console.error("Failed to send captcha-failure admin alert:", e));
    }
    return {
      allowed: false,
      response: captchaChallenge(
        "Verification failed or expired. Please try again.",
        blocked.retryAfterSec,
        challenge
      ),
    };
  }

  // Even an automated client that solves the challenge cannot obtain
  // unlimited password guesses. Limit solved challenges independently.
  const hardResults = opts.kind === "login"
    ? [loginCaptchaIpLimiter(ip), loginCaptchaEmailLimiter(emailKey)]
    : [registerCaptchaIpLimiter(ip), registerCaptchaEmailLimiter(emailKey)];
  const hardBlocked = hardResults.find((r) => !r.success);
  if (hardBlocked) {
    return {
      allowed: false,
      response: NextResponse.json(
        { error: "Too many attempts. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(hardBlocked.retryAfterSec) } }
      ),
    };
  }
  return { allowed: true };
}
