import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { enforceAuthThrottle } from "../src/lib/authGuard.ts";
import { createRateLimiter, getClientIp } from "../src/lib/rateLimit.ts";
import { getCaptchaSiteKey, verifyCaptcha } from "../src/lib/captcha.ts";

function request(ip = "192.0.2.1") {
  return new NextRequest("http://localhost/api/auth/login", {
    headers: { "x-real-ip": ip, "x-forwarded-for": "203.0.113.99", "user-agent": "auth-test" },
  });
}

test("untrusted proxy headers are ignored; explicitly trusted real IP is validated", () => {
  delete process.env.AUTH_TRUST_REAL_IP;
  assert.equal(getClientIp(request()), "unknown");
  process.env.AUTH_TRUST_REAL_IP = "true";
  assert.equal(getClientIp(request()), "192.0.2.1");
  assert.equal(getClientIp(request("not-an-ip")), "unknown");
});

test("fixed windows expire", () => {
  const oldNow = Date.now;
  let now = oldNow();
  Date.now = () => now;
  try {
    const limiter = createRateLimiter("test", { max: 1, windowMs: 1000 });
    assert.equal(limiter("a").success, true);
    assert.equal(limiter("a").retryAfterSec, 1);
    now += 1000;
    assert.equal(limiter("a").success, true);
  } finally { Date.now = oldNow; }
});

test("Turnstile verification distinguishes invalid tokens from provider and config errors", async () => {
  const originalFetch = globalThis.fetch;
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SITE_KEY;
  assert.equal(await verifyCaptcha("token", "login", "unknown"), "unavailable");
  process.env.TURNSTILE_SECRET_KEY = "test-secret";
  process.env.TURNSTILE_SITE_KEY = "test-site";
  let responseBody;
  let payload;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    payload = JSON.parse(options.body);
    return Response.json(responseBody);
  };
  try {
    responseBody = { success: true, action: "login" };
    assert.equal(await verifyCaptcha("token", "login", "192.0.2.1"), "valid");
    assert.deepEqual(payload, { secret: "test-secret", response: "token", remoteip: "192.0.2.1" });
    assert.equal(await verifyCaptcha("token", "login", "unknown"), "invalid"); // local replay
    assert.equal(await verifyCaptcha("token2", "register", "unknown"), "invalid");
    assert.equal(payload.remoteip, undefined);
    responseBody = { success: false, "error-codes": ["timeout-or-duplicate"] };
    assert.equal(await verifyCaptcha("token3", "login", "unknown"), "invalid");
    responseBody = { success: false, "error-codes": ["invalid-input-secret"] };
    assert.equal(await verifyCaptcha("token4", "login", "unknown"), "unavailable");
    responseBody = { success: false, "error-codes": ["internal-error"] };
    assert.equal(await verifyCaptcha("token5", "login", "unknown"), "unavailable");
    responseBody = { bad: "payload" };
    assert.equal(await verifyCaptcha("token6", "login", "unknown"), "unavailable");
    assert.equal(await verifyCaptcha("x".repeat(2049), "login", "unknown"), "invalid");
    globalThis.fetch = async () => new Response("oops", { status: 503 });
    assert.equal(await verifyCaptcha("token7", "login", "unknown"), "unavailable");
  } finally { globalThis.fetch = originalFetch; }
});

test("test keys fail closed in production and concurrent token replay is rejected", async () => {
  const oldNodeEnv = process.env.NODE_ENV;
  const originalFetch = globalThis.fetch;
  try {
    process.env.NODE_ENV = "production";
    process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    process.env.TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA";
    assert.equal(getCaptchaSiteKey(), null);
    assert.equal(await verifyCaptcha("dummy", "login", "unknown"), "unavailable");
    process.env.TURNSTILE_SITE_KEY = "test-site";
    process.env.TURNSTILE_SECRET_KEY = "test-secret";
    let finish;
    globalThis.fetch = () => new Promise((resolve) => { finish = resolve; });
    const first = verifyCaptcha("concurrent-test-token", "login", "unknown");
    assert.equal(await verifyCaptcha("concurrent-test-token", "login", "unknown"), "invalid");
    finish(Response.json({ success: true, action: "login" }));
    assert.equal(await first, "valid");
  } finally {
    globalThis.fetch = originalFetch;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
  }
});

test("both auth modes fail closed, verify tokens, alert after three rejections, and cap solved challenges", async () => {
  process.env.AUTH_TRUST_REAL_IP = "true";
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  const originalFetch = globalThis.fetch;
  let providerFailure = false;
  const used = new Set();
  globalThis.fetch = async (_url, options) => {
    if (providerFailure) return new Response("unavailable", { status: 503 });
    const { response: token } = JSON.parse(options.body);
    if (!token.startsWith("valid-") || used.has(token)) return Response.json({ success: false, "error-codes": ["invalid-input-response"] });
    used.add(token);
    return Response.json({ success: true, action: token.split("-")[1] });
  };
  try {
    for (const [kind, allowed, ip] of [["login", 10, "192.0.2.2"], ["register", 5, "192.0.2.3"]]) {
      const req = request(ip);
      const opts = { kind, email: `${kind}@example.com` };
      for (let i = 0; i < allowed; i++) assert.equal((await enforceAuthThrottle(req, opts)).allowed, true);
      delete process.env.TURNSTILE_SECRET_KEY;
      let result = await enforceAuthThrottle(req, opts);
      assert.equal(result.response.status, 503);
      process.env.TURNSTILE_SECRET_KEY = "test-secret";
      result = await enforceAuthThrottle(req, opts);
      assert.equal(result.response.status, 429);
      assert.ok(Number(result.response.headers.get("retry-after")) > 0);
      assert.deepEqual((await result.response.json()).captcha, { siteKey: "test-site", action: kind });
      providerFailure = true;
      result = await enforceAuthThrottle(req, { ...opts, body: { captchaToken: `outage-${kind}` } });
      assert.equal(result.response.status, 503);
      providerFailure = false;
      const logs = [];
      const oldLog = console.log;
      console.log = (...args) => logs.push(args.join(" "));
      try {
        for (let i = 0; i < 4; i++) {
          result = await enforceAuthThrottle(req, { ...opts, body: { captchaToken: `bad-${kind}-${i}` } });
          assert.equal(result.response.status, 429);
        }
      } finally { console.log = oldLog; }
      assert.equal(logs.filter((line) => line.startsWith("Subject: [Job Tracker Security]")).length, 1);
      assert.ok(logs.some((line) => line.includes(`Client IP: ${ip}`) && line.includes(`${kind}@example.com`) && line.includes("auth-test")));
      for (let i = 0; i < 5; i++) {
        result = await enforceAuthThrottle(req, { ...opts, body: { captchaToken: `valid-${kind}-${i}` } });
        assert.equal(result.allowed, true);
      }
      result = await enforceAuthThrottle(req, { ...opts, body: { captchaToken: `valid-${kind}-5` } });
      assert.equal(result.response.status, 429);
      assert.equal((await result.response.json()).captcha, undefined);
    }
  } finally { globalThis.fetch = originalFetch; }
});

// Run the actual handlers with an isolated DB and email adapter. The guard is
// real, so these checks catch accidentally removing it from either route.
test("auth routes enforce limits and registration responses do not reveal existing users", async () => {
  process.env.AUTH_TRUST_REAL_IP = "true";
  const state = globalThis.__authRouteTest = { rows: new Map(), approvalEmails: 0, loginLookups: 0 };
  const dbModule = `
    const s = globalThis.__authRouteTest;
    export const ensureLastActiveColumn = async () => {};
    export const db = {
      insert() { return { values(v) { return { onConflictDoNothing() { return { async returning() {
        if (s.rows.has(v.email)) return [];
        s.rows.set(v.email, v); return [{ id: 1 }];
      } }; } }; } }; },
      select() { s.loginLookups++; return { from() { return { where() { return { async limit() { return []; } }; } }; } }; }
    };`;
  const authModule = `export const hashPassword = async () => 'hash'; export const verifyPassword = async () => false; export const signToken = () => ''; export const setSessionCookie = () => ({});`;
  const emailModule = `export async function sendApprovalRequestEmail() { globalThis.__authRouteTest.approvalEmails++; }`;
  const activityModule = `export async function recordUserActivity() {}`;
  const data = (s) => `data:text/javascript,${encodeURIComponent(s)}`;
  const mapping = {
    "@/db": data(dbModule),
    "@/db/schema": pathToFileURL(`${process.cwd()}/src/db/schema.ts`).href,
    "@/db/userActivity": data(activityModule),
    "@/lib/auth": data(authModule),
    "@/lib/authGuard": pathToFileURL(`${process.cwd()}/src/lib/authGuard.ts`).href,
    "@/lib/email": data(emailModule),
    "next/server": "next/server.js",
  };
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
    if (mapping[specifier]) return nextResolve(mapping[specifier], context);
    return nextResolve(specifier, context);
  }});
  try {
    const { POST: register } = await import("../src/app/api/auth/register/route.ts");
    const { POST: login } = await import("../src/app/api/auth/login/route.ts");
    const submit = (handler, body, ip) => handler(new NextRequest("http://localhost/api/auth", {
      method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: JSON.stringify(body),
    }));
    const form = { firstName: "Test", lastName: "User", email: "User@Example.com", password: "password123" };
    const first = await submit(register, form, "198.51.100.1");
    const second = await submit(register, { ...form, email: "user@example.com" }, "198.51.100.1");
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(await first.json(), await second.json());
    assert.equal(state.rows.size, 1);
    assert.equal(state.approvalEmails, 1);
    for (let i = 0; i < 3; i++) assert.equal((await submit(register, form, "198.51.100.1")).status, 200);
    assert.equal((await submit(register, form, "198.51.100.1")).status, 429);
    for (let i = 0; i < 10; i++) assert.equal((await submit(login, { email: "victim@example.com", password: "wrong" }, "198.51.100.2")).status, 401);
    assert.equal((await submit(login, { email: "victim@example.com", password: "wrong" }, "198.51.100.2")).status, 429);
    assert.equal(state.loginLookups, 10);
  } finally { hooks.deregister(); delete globalThis.__authRouteTest; }
});
