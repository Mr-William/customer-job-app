import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";

const COOKIE_NAME = "dr_session";

// Ephemeral, per-process key used ONLY in non-production when JWT_SECRET is
// unset. Never hardcode a production fallback: a literal in the source is a
// known secret that lets anyone forge sessions if the env var is missing.
const devEphemeralSecret = randomBytes(32).toString("hex");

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
    "[auth] JWT_SECRET is not set — using an ephemeral dev key. Set JWT_SECRET for stable sessions."
  );
  return devEphemeralSecret;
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

export function verifyToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as JWTPayload;
  } catch {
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
