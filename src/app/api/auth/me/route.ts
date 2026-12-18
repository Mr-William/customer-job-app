import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";

// The session check must never be served from a cache: a cached 401 would
// bounce a freshly logged-in user back to /login, and a cached 200 could
// show another user's session.
export async function GET() {
  const headers = { "Cache-Control": "no-store", Vary: "Cookie" };
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ user: null }, { status: 401, headers });
  }
  return NextResponse.json({ user: session }, { headers });
}
