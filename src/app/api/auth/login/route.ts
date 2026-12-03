import { NextRequest, NextResponse } from "next/server";
import { db, ensureLastActiveColumn } from "@/db";
import { users } from "@/db/schema";
import { recordUserActivity } from "@/db/userActivity";
import { eq } from "drizzle-orm";
import { enforceAuthThrottle } from "@/lib/authGuard";
import { verifyPassword, signToken, setSessionCookie } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password } = body ?? {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase().slice(0, 255) : "";
    const throttle = await enforceAuthThrottle(req, { kind: "login", email: normalizedEmail, body });
    if (!throttle.allowed) return throttle.response;

    if (typeof email !== "string" || !normalizedEmail || email.trim().length > 255 || typeof password !== "string" || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    await ensureLastActiveColumn();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    if (!user.approved) {
      return NextResponse.json(
        {
          error:
            "Your account is pending approval. Please wait for an administrator to approve your account.",
        },
        { status: 403 }
      );
    }

    try {
      await recordUserActivity(db, user.id, { force: true });
    } catch (activityErr) {
      console.error("Failed to update last login:", activityErr);
    }

    const token = signToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      firstName: user.firstName,
      lastName: user.lastName,
    });

    const response = NextResponse.json({
      message: "Login successful",
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
      },
    });

    const cookieOptions = setSessionCookie(token);
    response.cookies.set(cookieOptions);

    return response;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 }
    );
  }
}
