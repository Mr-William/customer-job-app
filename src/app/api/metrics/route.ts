import { NextResponse } from "next/server";
import { db, ensureCalendarColumns, ensureJobGroupColumns } from "@/db";
import { customers, jobGroups, jobs } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { and, count, eq, isNull } from "drizzle-orm";

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureCalendarColumns();
  await ensureJobGroupColumns();

  const [{ totalCustomers }] = await db
    .select({ totalCustomers: count() })
    .from(customers);

  const [{ totalJobs }] = await db
    .select({ totalJobs: count() })
    .from(jobs);

  const [{ completedJobs }] = await db
    .select({ completedJobs: count() })
    .from(jobs)
    .where(eq(jobs.jobCompleted, true));

  const [{ partialJobs }] = await db
    .select({ partialJobs: count() })
    .from(jobs)
    .where(eq(jobs.jobPartiallyCompleted, true));

  const [{ additionalJobs }] = await db
    .select({ additionalJobs: count() })
    .from(jobs)
    .where(eq(jobs.additionalWorkRecommended, true));

  // ── Billing units ──
  // A grouped job is billed with its group, so bills are counted per billing
  // unit: each ungrouped job with its own flags counts once, and each group
  // counts once no matter how many jobs it contains.
  const [{ standaloneSent }] = await db
    .select({ standaloneSent: count() })
    .from(jobs)
    .where(and(isNull(jobs.groupId), eq(jobs.billSent, true)));
  const [{ standalonePaid }] = await db
    .select({ standalonePaid: count() })
    .from(jobs)
    .where(and(isNull(jobs.groupId), eq(jobs.billPaid, true)));
  const [{ groupSent }] = await db
    .select({ groupSent: count() })
    .from(jobGroups)
    .where(eq(jobGroups.billSent, true));
  const [{ groupPaid }] = await db
    .select({ groupPaid: count() })
    .from(jobGroups)
    .where(eq(jobGroups.billPaid, true));
  const [{ standaloneOutstanding }] = await db
    .select({ standaloneOutstanding: count() })
    .from(jobs)
    .where(
      and(isNull(jobs.groupId), eq(jobs.billSent, true), eq(jobs.billPaid, false))
    );
  const [{ groupOutstanding }] = await db
    .select({ groupOutstanding: count() })
    .from(jobGroups)
    .where(and(eq(jobGroups.billSent, true), eq(jobGroups.billPaid, false)));

  const billsSent = standaloneSent + groupSent;
  const billsPaid = standalonePaid + groupPaid;
  // Outstanding = bill sent but not paid (per billing unit)
  const outstandingBills = standaloneOutstanding + groupOutstanding;

  // Jobs scheduled for the current day (dashboard "Today's Jobs" card)
  const [{ todaysJobs }] = await db
    .select({ todaysJobs: count() })
    .from(jobs)
    .where(eq(jobs.scheduledDate, todayKey()));

  return NextResponse.json({
    totalCustomers,
    totalJobs,
    completedJobs,
    partialJobs,
    additionalJobs,
    billsSent,
    billsPaid,
    outstandingBills,
    todaysJobs,
  });
}
