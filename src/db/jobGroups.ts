import { and, count, eq, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { jobGroups, jobs } from "./schema.ts";

// ─── Job grouping ────────────────────────────────────────────────────────────
// A job becomes part of a group by picking another job of the same customer:
// if that job already belongs to a group the job joins it, otherwise a group
// is created on the spot (seeded from the target job's billing flags so no
// billing state is lost). While a job is grouped its own bill flags are
// ignored — the group is the single billing unit.
//
// Groups always hold at least two jobs: whenever membership would drop to one
// (or zero), the group dissolves and its billing flags carry over to the
// remaining job (if any).

type Db = NodePgDatabase;

export type GroupActionResult =
  | { ok: true; groupId: number }
  | { ok: false; error: string };

export interface GroupCompletionStatus {
  jobCompleted: boolean;
  jobPartiallyCompleted: boolean;
}

/**
 * Apply the completion status from the job that initiated a change to every
 * member of its group. Additional-work recommendations stay job-specific.
 */
export async function syncGroupCompletionStatus(
  db: Db,
  groupId: number,
  status: GroupCompletionStatus
): Promise<void> {
  const jobCompleted = !!status.jobCompleted;
  await db
    .update(jobs)
    .set({
      jobCompleted,
      jobPartiallyCompleted: !jobCompleted && !!status.jobPartiallyCompleted,
      updatedAt: new Date(),
    })
    .where(eq(jobs.groupId, groupId));
}

/**
 * Resolve the group a job should belong to because it is "part of"
 * `partOfJobId`. Creates the group when the target job stands alone.
 * Used both when creating a job that joins a group and when editing a job
 * to move it into one.
 */
export async function ensureGroupForTarget(
  db: Db,
  customerId: number,
  partOfJobId: number,
  excludeJobId?: number
): Promise<GroupActionResult> {
  if (!Number.isInteger(partOfJobId) || partOfJobId < 1) {
    return { ok: false, error: "Invalid job to group with." };
  }
  if (excludeJobId !== undefined && partOfJobId === excludeJobId) {
    return { ok: false, error: "A job cannot be grouped with itself." };
  }

  const [target] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, partOfJobId))
    .limit(1);
  if (!target) return { ok: false, error: "The job to group with was not found." };
  if (Number(target.customerId) !== Number(customerId)) {
    return {
      ok: false,
      error: "Jobs can only be grouped with other jobs of the same customer.",
    };
  }

  if (target.groupId) return { ok: true, groupId: target.groupId };

  // Target stands alone: create the group, seeded from its billing flags.
  const [group] = await db
    .insert(jobGroups)
    .values({
      customerId: Number(customerId),
      billSent: target.billSent,
      billPaid: target.billPaid,
    })
    .returning();
  await db
    .update(jobs)
    .set({ groupId: group.id, updatedAt: new Date() })
    .where(eq(jobs.id, target.id));
  return { ok: true, groupId: group.id };
}

/**
 * Take `jobId` out of `groupId`: carries the group's billing flags over to
 * the job and dissolves the group when at most one member would remain.
 * Returns the group's billing flags (for the caller to merge into its
 * update) or null when the group no longer exists.
 */
export async function leaveGroup(
  db: Db,
  jobId: number,
  groupId: number
): Promise<{ billSent: boolean; billPaid: boolean } | null> {
  const [group] = await db
    .select()
    .from(jobGroups)
    .where(eq(jobGroups.id, groupId))
    .limit(1);
  if (!group) return null;

  const others = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.groupId, groupId), ne(jobs.id, jobId)));

  if (others.length <= 1) {
    // Last or second-to-last member leaving: dissolve. The remaining job
    // (if any) becomes standalone and inherits the group's billing.
    if (others.length === 1) {
      await db
        .update(jobs)
        .set({
          groupId: null,
          billSent: group.billSent,
          billPaid: group.billPaid,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, others[0].id));
    }
    await db.delete(jobGroups).where(eq(jobGroups.id, groupId));
    // Deleting the group sets remaining member references (incl. this job)
    // to NULL via the FK, so the caller's update just applies the flags.
  }

  return { billSent: group.billSent, billPaid: group.billPaid };
}

/**
 * Call after a grouped job has been deleted: dissolves the group when one
 * or zero members remain, carrying the billing flags onto the survivor.
 */
export async function cleanupGroupAfterJobDelete(
  db: Db,
  groupId: number
): Promise<void> {
  const [group] = await db
    .select()
    .from(jobGroups)
    .where(eq(jobGroups.id, groupId))
    .limit(1);
  if (!group) return;

  const others = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(eq(jobs.groupId, groupId));

  if (others.length <= 1) {
    if (others.length === 1) {
      await db
        .update(jobs)
        .set({
          groupId: null,
          billSent: group.billSent,
          billPaid: group.billPaid,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, others[0].id));
    }
    await db.delete(jobGroups).where(eq(jobGroups.id, groupId));
  }
}

/** Number of jobs currently in a group. */
export async function countGroupMembers(db: Db, groupId: number): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(jobs)
    .where(eq(jobs.groupId, groupId));
  return n;
}
