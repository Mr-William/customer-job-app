import { NextRequest, NextResponse } from "next/server";
import { db, ensureJobGroupColumns } from "@/db";
import { jobs } from "@/db/schema";
import { ensureGroupForTarget, syncGroupCompletionStatus } from "@/db/jobGroups";
import { getSession } from "@/lib/auth";

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureJobGroupColumns();

  try {
    const body = await req.json();
    const {
      customerId,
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
    } = body;

    if (!customerId || !employeeName || totalHoursWorked === undefined || !workCompleted) {
      return NextResponse.json({ error: "Required fields missing." }, { status: 400 });
    }
    if (scheduledDate && !DATE_RE.test(scheduledDate)) {
      return NextResponse.json({ error: "Invalid scheduled date." }, { status: 400 });
    }
    if (scheduledTime && !TIME_RE.test(scheduledTime)) {
      return NextResponse.json({ error: "Invalid scheduled time." }, { status: 400 });
    }
    if (scheduledEndTime && !TIME_RE.test(scheduledEndTime)) {
      return NextResponse.json({ error: "Invalid scheduled end time." }, { status: 400 });
    }
    if (scheduledTime && scheduledEndTime && scheduledEndTime <= scheduledTime) {
      return NextResponse.json(
        { error: "End time must be after start time." },
        { status: 400 }
      );
    }

    // "This job is part of another job": resolve (or create) the billing
    // group it joins. Grouped jobs never carry their own billing flags —
    // the group is counted once for the customer.
    let groupId: number | null = null;
    if (partOfJobId !== undefined && partOfJobId !== null && partOfJobId !== "") {
      const result = await ensureGroupForTarget(db, Number(customerId), Number(partOfJobId));
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      groupId = result.groupId;
    }

    const [job] = await db
      .insert(jobs)
      .values({
        customerId,
        groupId,
        employeeName,
        totalHoursWorked: parseFloat(totalHoursWorked),
        workCompleted,
        jobCompleted: !!jobCompleted,
        jobPartiallyCompleted: !!jobPartiallyCompleted && !jobCompleted,
        additionalWorkRecommended: !!additionalWorkRecommended,
        billSent: groupId ? false : !!billSent,
        billPaid: groupId ? false : !!billPaid,
        additionalDetails: additionalDetails || null,
        scheduledDate: scheduledDate || null,
        scheduledTime: scheduledTime || null,
        scheduledEndTime: scheduledEndTime || null,
      })
      .returning();

    if (groupId !== null) {
      await syncGroupCompletionStatus(db, groupId, {
        jobCompleted: job.jobCompleted,
        jobPartiallyCompleted: job.jobPartiallyCompleted,
      });
    }

    return NextResponse.json({ job });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Failed to create job." }, { status: 500 });
  }
}
