import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const COOKIE_NAME = "dr_session";

// Fallback key used ONLY in non-production when JWT_SECRET is unset.
//
// It used to be a random per-process value, which broke dev logins whenever
// the key rotated: a restart, a hot reload, or a second dev instance would
// start verifying cookies with a different key than the one that signed them
// ("invalid signature"), and /api/auth/me answered 401 — bouncing the user
// back to /login right after a successful login. Persisting the key in the
// OS temp dir keeps every dev process on this machine (and every restart)
// signing and verifying with the same value.
//
// Never hardcode a production fallback: a literal in the source is a known
// secret that lets anyone forge sessions if the env var is missing.
const devSecretFile = join(tmpdir(), "digrev-job-tracker-dev-jwt");
let cachedDevSecret: string | null = null;

function loadDevSecret(): string {
  if (cachedDevSecret) return cachedDevSecret;

  try {
    const existing = readFileSync(devSecretFile, "utf8").trim();
    if (existing) {
      cachedDevSecret = existing;
      return existing;
    }
  } catch {
    // Missing (or unreadable) — create it below.
  }

  const fresh = randomBytes(32).toString("hex");
  try {
    writeFileSync(devSecretFile, fresh, { mode: 0o600, flag: "wx" });
    cachedDevSecret = fresh;
    return fresh;
  } catch {
    // Another process created it between our read and write — use theirs so
    // both processes agree on the signing key.
    try {
      const theirs = readFileSync(devSecretFile, "utf8").trim();
      if (theirs) {
        cachedDevSecret = theirs;
        return theirs;
      }
    } catch {
      // Fall through to the per-process key; the warning below still fires.
    }
  }
  cachedDevSecret = fresh;
  return fresh;
}

// Resolve the session-signing secret at request time (not import time, so
// `next build` never fails). In production a missing secret throws instead of
// degrading to a guessable key.
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "JWT_SECRET is not set. Refusing to start in production without a session-signing secret."
    );
  }

  console.warn(
    `[auth] JWT_SECRET is not set — using the shared dev key at ${devSecretFile}. ` +
      "Set JWT_SECRET so sessions also work across machines or containers."
  );
  return loadDevSecret();
}

export interface JWTPayload {
  userId: number;
  email: string;
  role: string;
  firstName: string;
  lastName: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: JWTPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: "7d" });
}

const rejectedTokenLoggedAt = new Map<string, number>();

export function verifyToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as JWTPayload;
  } catch (error) {
    // Surface rejections in the server log (rate-limited) so a session that
    // fails on every request is diagnosable: "invalid signature" means the
    // cookie was signed with a different JWT_SECRET than this process uses.
    const reason = error instanceof Error ? error.message : "unknown error";
    const now = Date.now();
    if (now - (rejectedTokenLoggedAt.get(reason) ?? 0) > 60_000) {
      rejectedTokenLoggedAt.set(reason, now);
      if (rejectedTokenLoggedAt.size > 50) rejectedTokenLoggedAt.clear();
      const hint =
        reason === "invalid signature"
          ? " — cookie was signed with a different JWT_SECRET (another process, a restart, or the secret changed); the user must log in again."
          : "";
      console.warn(`[auth] Rejected session token: ${reason}${hint}`);
    }
    return null;
  }
}

async function touchSessionActivity(userId: number) {
  if (!process.env.DATABASE_URL) return;
  try {
    const [{ db, ensureLastActiveColumn }, { recordUserActivity }] =
      await Promise.all([import("@/db"), import("@/db/userActivity")]);
    await ensureLastActiveColumn();
    await recordUserActivity(db, userId);
  } catch (error) {
    console.error("Failed to record user activity:", error);
  }
}

export async function getSession(): Promise<JWTPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (payload && typeof payload.userId === "number") {
    await touchSessionActivity(payload.userId);
  }
  return payload;
}

export function setSessionCookie(token: string) {
  return {
    name: COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge: 60 * 60 * 24 * 7, // 7 days
    path: "/",
  };
}

export function clearSessionCookie() {
  return {
    name: COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    maxAge: 0,
    path: "/",
  };
}
