import { createHash } from "node:crypto";

// Siteverify replay detection is eventually consistent. Prevent concurrent
// reuse within this process as well, without retaining raw tokens.
const seenTokens = new Map<string, number>();
const TOKEN_TTL_MS = 5 * 60 * 1000;
const MAX_SEEN_TOKENS = 10000;

// Turnstile tokens are verified on the server, never trusted from the browser.
// A provider/configuration outage is distinct from a rejected user token.
export type CaptchaVerification = "valid" | "invalid" | "unavailable";

export function getCaptchaSiteKey(): string | null {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  // Cloudflare's public dummy keys provide no bot protection.
  const isTestKey = siteKey?.startsWith("1x000000") || siteKey?.startsWith("2x000000") ||
    siteKey?.startsWith("3x000000") || secret?.startsWith("1x000000") ||
    secret?.startsWith("2x000000") || secret?.startsWith("3x000000");
  if (process.env.NODE_ENV === "production" && isTestKey) return null;
  return siteKey && secret ? siteKey : null;
}

export async function verifyCaptcha(
  token: string,
  action: "login" | "register",
  clientIp: string,
): Promise<CaptchaVerification> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret || !getCaptchaSiteKey()) return "unavailable";
  if (!token || token.length > 2048) return "invalid";

  const now = Date.now();
  const digest = createHash("sha256").update(token).digest("hex");
  const expiresAt = seenTokens.get(digest);
  if (expiresAt && expiresAt > now) return "invalid";
  if (seenTokens.size >= MAX_SEEN_TOKENS) {
    for (const [key, expiry] of seenTokens) if (expiry <= now) seenTokens.delete(key);
    if (seenTokens.size >= MAX_SEEN_TOKENS) return "unavailable";
  }
  seenTokens.set(digest, now + TOKEN_TTL_MS);

  const payload: Record<string, string> = { secret, response: token };
  if (clientIp !== "unknown") payload.remoteip = clientIp;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return "unavailable";
    const result: unknown = await response.json();
    if (!result || typeof result !== "object") return "unavailable";
    const data = result as { success?: unknown; action?: unknown; "error-codes"?: unknown };
    if (data.success === true) return data.action === action ? "valid" : "invalid";
    if (data.success !== false || !Array.isArray(data["error-codes"])) return "unavailable";
    const errors = data["error-codes"] as unknown[];
    if (errors.length === 0 || errors.some((error) =>
      typeof error !== "string" || !["missing-input-response", "invalid-input-response", "timeout-or-duplicate"].includes(error)
    )) return "unavailable";
    return "invalid";
  } catch (error) {
    console.error("Turnstile verification unavailable:", error instanceof Error ? error.message : "unknown error");
    return "unavailable";
  }
}
