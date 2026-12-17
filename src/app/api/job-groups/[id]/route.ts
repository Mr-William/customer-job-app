import { NextRequest, NextResponse } from "next/server";
import { db, ensureJobGroupColumns } from "@/db";
import { jobGroups } from "@/db/schema";
import { countGroupMembers } from "@/db/jobGroups";
import { eq } from "drizzle-orm";
import { getSession } from "@/lib/auth";

// GET /api/job-groups/[id] — the group plus its member count. Used by job
// detail views to show the shared billing status of grouped jobs.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureJobGroupColumns();

  const groupId = parseInt((await params).id);
  if (isNaN(groupId)) {
    return NextResponse.json({ error: "Invalid group id." }, { status: 400 });
  }

  const [group] = await db
    .select()
    .from(jobGroups)
    .where(eq(jobGroups.id, groupId))
    .limit(1);
  if (!group) return NextResponse.json({ error: "Group not found." }, { status: 404 });

  const memberCount = await countGroupMembers(db, groupId);
  return NextResponse.json({ group, memberCount });
}

// PATCH /api/job-groups/[id] — update the group's single billing status
// (and optional label). billPaid implies billSent.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureJobGroupColumns();

  const groupId = parseInt((await params).id);
  if (isNaN(groupId)) {
    return NextResponse.json({ error: "Invalid group id." }, { status: 400 });
  }

  const [group] = await db
    .select()
    .from(jobGroups)
    .where(eq(jobGroups.id, groupId))
    .limit(1);
  if (!group) return NextResponse.json({ error: "Group not found." }, { status: 404 });

  const body = await req.json();
  const patch: Partial<typeof jobGroups.$inferInsert> = { updatedAt: new Date() };

  if (Object.prototype.hasOwnProperty.call(body, "billSent") ||
      Object.prototype.hasOwnProperty.call(body, "billPaid")) {
    const billPaid = !!body.billPaid;
    patch.billPaid = billPaid;
    patch.billSent = billPaid ? true : !!body.billSent;
  }
  if (Object.prototype.hasOwnProperty.call(body, "label")) {
    patch.label = body.label ? String(body.label).slice(0, 200) : null;
  }

  const [updated] = await db
    .update(jobGroups)
    .set(patch)
    .where(eq(jobGroups.id, groupId))
    .returning();

  return NextResponse.json({ group: updated });
}
