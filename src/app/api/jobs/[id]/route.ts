import { NextRequest, NextResponse } from "next/server";
import { db, ensureCalendarColumns, ensureJobGroupColumns } from "@/db";
import { jobs } from "@/db/schema";
import {
  cleanupGroupAfterJobDelete,
  ensureGroupForTarget,
  leaveGroup,
  syncGroupCompletionStatus,
} from "@/db/jobGroups";
import { eq } from "drizzle-orm";
import { getSession } from "@/lib/auth";

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureJobGroupColumns();

  const { id } = await params;
  const jobId = parseInt(id);
  const body = await req.json();

  const {
    employeeName,
    totalHoursWorked,
    workCompleted,
    jobCompleted,
    jobPartiallyCompleted,
    additionalWorkRecommended,
    billSent,
    billPaid,
    additionalDetails,
    scheduledDate,
    scheduledTime,
    scheduledEndTime,
    partOfJobId,
    removeFromGroup,
  } = body;

  if (partOfJobId && removeFromGroup) {
    return NextResponse.json(
      { error: "Choose either a job to group with or to leave the group, not both." },
      { status: 400 }
    );
  }

  const [current] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!current) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }

  // ── Grouping: "part of another job" / leave the group ──
  let groupId: number | null = current.groupId ?? null;
  let carryFlags: { billSent: boolean; billPaid: boolean } | null = null;
  const hasGroupOp =
    (partOfJobId !== undefined && partOfJobId !== null && partOfJobId !== "") ||
    !!removeFromGroup;

  if (partOfJobId !== undefined && partOfJobId !== null && partOfJobId !== "") {
    const result = await ensureGroupForTarget(
      db,
      Number(current.customerId),
      Number(partOfJobId),
      jobId
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    if (current.groupId && current.groupId !== result.groupId) {
      // Moving from one group to another: clean up the old group.
      await leaveGroup(db, jobId, current.groupId);
    }
    groupId = result.groupId;
  } else if (removeFromGroup && current.groupId) {
    carryFlags = await leaveGroup(db, jobId, current.groupId);
    groupId = null;
  }

  const finalGrouped = groupId !== null;

  const patch: Partial<typeof jobs.$inferInsert> = {
    employeeName,
    totalHoursWorked: parseFloat(totalHoursWorked),
    workCompleted,
    jobCompleted: !!jobCompleted,
    jobPartiallyCompleted: !!jobPartiallyCompleted && !jobCompleted,
    additionalWorkRecommended: !!additionalWorkRecommended,
    additionalDetails: additionalDetails || null,
    // Only touch the schedule when the client sends the field (allows clearing with null/"")
    ...(body && Object.prototype.hasOwnProperty.call(body, "scheduledDate")
      ? { scheduledDate: scheduledDate || null }
      : {}),
    ...(body && Object.prototype.hasOwnProperty.call(body, "scheduledTime")
      ? { scheduledTime: scheduledTime || null }
      : {}),
    ...(body && Object.prototype.hasOwnProperty.call(body, "scheduledEndTime")
      ? { scheduledEndTime: scheduledEndTime || null }
      : {}),
    updatedAt: new Date(),
  };

  if (hasGroupOp) {
    patch.groupId = groupId;
  }

  // When the job ends up grouped, billing belongs to the group: the job's
  // own flags are left alone (ignored while grouped, resumed if ungrouped).
  if (!finalGrouped) {
    if (carryFlags) {
      // Leaving a group: the group's billing carries over (never downgrade
      // it here — an explicit later edit can clear it).
      patch.billSent = carryFlags.billSent || !!billSent;
      patch.billPaid = carryFlags.billPaid || !!billPaid;
    } else {
      patch.billSent = !!billSent;
      patch.billPaid = !!billPaid;
    }
  }

  try {
    const [updated] = await db
      .update(jobs)
      .set(patch)
      .where(eq(jobs.id, jobId))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }
    if (updated.groupId) {
      await syncGroupCompletionStatus(db, updated.groupId, {
        jobCompleted: updated.jobCompleted,
        jobPartiallyCompleted: updated.jobPartiallyCompleted,
      });
    }

    return NextResponse.json({ job: updated });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Failed to update job." }, { status: 500 });
  }
}

// PATCH — lightweight partial updates used by the calendar:
//   { action: "complete" }            → mark job done (preserves recommendations)
//   { action: "reopen" }              → undo completion (preserves recommendations)
//   { scheduledDate: "YYYY-MM-DD" }   → schedule / reschedule (drag & drop)
//   { scheduledDate: null }           → move back to unscheduled
//   { scheduledTime: "HH:MM" | null } → set / clear start time
//   { scheduledEndTime: "HH:MM" | null } → set / clear end time
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureCalendarColumns();
  await ensureJobGroupColumns();

  const { id } = await params;
  const jobId = parseInt(id);
  if (isNaN(jobId)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }

  const body = await req.json();
  const patch: Partial<typeof jobs.$inferInsert> = {};

  if (body.action === "complete") {
    patch.jobCompleted = true;
    patch.jobPartiallyCompleted = false;
  } else if (body.action === "reopen") {
    patch.jobCompleted = false;
    patch.jobPartiallyCompleted = false;
  } else if (body.action !== undefined) {
    return NextResponse.json({ error: "Invalid action." }, { status: 400 });
  }

  if (Object.prototype.hasOwnProperty.call(body, "scheduledDate")) {
    const v = body.scheduledDate;
    if (v !== null && v !== "" && !DATE_RE.test(v)) {
      return NextResponse.json({ error: "Invalid scheduled date." }, { status: 400 });
    }
    patch.scheduledDate = v || null;
  }

  if (Object.prototype.hasOwnProperty.call(body, "scheduledTime")) {
    const v = body.scheduledTime;
    if (v !== null && v !== "" && !TIME_RE.test(v)) {
      return NextResponse.json({ error: "Invalid scheduled time." }, { status: 400 });
    }
    patch.scheduledTime = v || null;
  }

  if (Object.prototype.hasOwnProperty.call(body, "scheduledEndTime")) {
    const v = body.scheduledEndTime;
    if (v !== null && v !== "" && !TIME_RE.test(v)) {
      return NextResponse.json({ error: "Invalid scheduled end time." }, { status: 400 });
    }
    patch.scheduledEndTime = v || null;
  }

  if (patch.scheduledTime && patch.scheduledEndTime && patch.scheduledEndTime <= patch.scheduledTime) {
    return NextResponse.json(
      { error: "End time must be after start time." },
      { status: 400 }
    );
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  try {
    const [updated] = await db
      .update(jobs)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(jobs.id, jobId))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }
    if (updated.groupId && patch.jobCompleted !== undefined) {
      await syncGroupCompletionStatus(db, updated.groupId, {
        jobCompleted: updated.jobCompleted,
        jobPartiallyCompleted: updated.jobPartiallyCompleted,
      });
    }
    return NextResponse.json({ job: updated });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Failed to update job." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureJobGroupColumns();

  const { id } = await params;
  const jobId = parseInt(id);

  const [current] = await db
    .select({ id: jobs.id, groupId: jobs.groupId })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);

  await db.delete(jobs).where(eq(jobs.id, jobId));

  // A group that drops to one (or zero) members dissolves, carrying its
  // billing flags onto the remaining job.
  if (current?.groupId) {
    await cleanupGroupAfterJobDelete(db, current.groupId);
  }

  return NextResponse.json({ message: "Job deleted." });
}
