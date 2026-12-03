import { NextRequest, NextResponse } from "next/server";
import { db, ensureLastActiveColumn } from "@/db";
import { users } from "@/db/schema";
import { enforceAuthThrottle } from "@/lib/authGuard";
import { hashPassword } from "@/lib/auth";
import { sendApprovalRequestEmail } from "@/lib/email";
import { randomUUID } from "crypto";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { firstName, lastName, email, password } = body ?? {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase().slice(0, 255) : "";
    const throttle = await enforceAuthThrottle(req, { kind: "register", email: normalizedEmail, body });
    if (!throttle.allowed) return throttle.response;

    if (typeof firstName !== "string" || !firstName.trim() || firstName.length > 100 ||
        typeof lastName !== "string" || !lastName.trim() || lastName.length > 100 ||
        typeof email !== "string" || !normalizedEmail || email.trim().length > 255 ||
        typeof password !== "string" || !password) {
      return NextResponse.json(
        { error: "All fields are required." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters." },
        { status: 400 }
      );
    }

    await ensureLastActiveColumn();

    const passwordHash = await hashPassword(password);
    const approvalToken = randomUUID();

    const [newUser] = await db
      .insert(users)
      .values({
        firstName,
        lastName,
        email: normalizedEmail,
        passwordHash,
        approvalToken,
        approved: false,
        role: "user",
      })
      .onConflictDoNothing({ target: users.email })
      .returning();

    // Do not send a duplicate approval request for an existing account.
    if (newUser) try {
      await sendApprovalRequestEmail({
        applicantName: `${firstName} ${lastName}`,
        applicantEmail: normalizedEmail,
        approvalToken,
      });
    } catch (emailErr) {
      console.error("Failed to send approval email:", emailErr);
    }

    return NextResponse.json({
      message:
        "If your request can be processed, an administrator will review it. You will be notified by email if it is approved.",
    });
  } catch (err) {
    console.error("Register error:", err);
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 }
    );
  }
}
