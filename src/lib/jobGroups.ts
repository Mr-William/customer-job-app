// ─── Job grouping helpers (client-side, pure) ───────────────────────────────
// Grouped jobs are rendered as one billing unit: a group card with a single
// billing status, containing its member jobs.

export interface GroupableJob {
  id: number;
  groupId?: number | null;
  billPaid?: boolean;
  billSent?: boolean;
}

export interface BillingGroup {
  id: number;
  billSent: boolean;
  billPaid: boolean;
  label?: string | null;
}

export type BillStatus = "paid" | "sent" | "none";

export type JobSegment<T extends GroupableJob, G extends BillingGroup> =
  | { kind: "job"; job: T }
  | { kind: "group"; group: G; jobs: T[] };

/** Billing status of a single group. */
export function billStatusOf(group: BillingGroup): BillStatus {
  if (group.billPaid) return "paid";
  if (group.billSent) return "sent";
  return "none";
}

/**
 * Aggregate billing status across a customer's jobs: each group counts once
 * (its own flags), ungrouped jobs use their own flags. Grouped jobs' personal
 * flags are deliberately ignored — they are stale while grouped.
 */
export function customerBillStatus(
  jobs: GroupableJob[],
  groups: BillingGroup[]
): BillStatus {
  const hasPaid =
    groups.some((g) => g.billPaid) || jobs.some((j) => !j.groupId && j.billPaid);
  if (hasPaid) return "paid";
  const hasSent =
    groups.some((g) => g.billSent) || jobs.some((j) => !j.groupId && j.billSent);
  return hasSent ? "sent" : "none";
}

/**
 * Split a customer's jobs (in their given order) into rendering segments:
 * standalone jobs and group segments bundling all members of each group.
 * The first member encountered opens the group; later members join it.
 * Jobs whose group is missing from `groups` fall back to standalone.
 */
export function partitionJobSegments<
  T extends GroupableJob,
  G extends BillingGroup,
>(jobs: T[], groups: G[]): JobSegment<T, G>[] {
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const segments: JobSegment<T, G>[] = [];
  const emittedGroups = new Set<number>();

  for (const job of jobs) {
    const group = job.groupId ? groupById.get(job.groupId) : undefined;
    if (!group) {
      segments.push({ kind: "job", job });
      continue;
    }
    if (emittedGroups.has(group.id)) continue;
    emittedGroups.add(group.id);
    segments.push({ kind: "group", group, jobs: jobs.filter((j) => j.groupId === group.id) });
  }
  return segments;
}

/** Human label for a group header, e.g. "3 jobs · 7.5h". */
export function groupSummary<T extends { totalHoursWorked?: number }>(
  memberJobs: T[]
): { count: number; hours: number } {
  return {
    count: memberJobs.length,
    hours: memberJobs.reduce((sum, j) => sum + (Number(j.totalHoursWorked) || 0), 0),
  };
}
