import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { customers, jobGroups, jobs } from "../src/db/schema.ts";
import {
  cleanupGroupAfterJobDelete,
  ensureGroupForTarget,
  leaveGroup,
  syncGroupCompletionStatus,
} from "../src/db/jobGroups.ts";
import { searchCustomers } from "../src/db/searchCustomers.ts";
import { customerBillStatus, partitionJobSegments } from "../src/lib/jobGroups.ts";

// Same approach as customer-search.test.mjs: real PostgreSQL (PGlite) with
// the app's own schema and grouping logic, no live database required.
const pg = new PGlite();
const db = drizzle(pg);

const baseJob = (customerId, extra = {}) => ({
  customerId,
  employeeName: "Sam",
  workCompleted: "Repair",
  totalHoursWorked: 2,
  ...extra,
});

before(async () => {
  const ddl = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson({ customers, jobGroups, jobs })
  );
  await pg.exec(ddl.join("\n"));
  await db.insert(customers).values([
    { id: 10, name: "Group Co", jobAddress: "10 Main St" },
    { id: 11, name: "Solo Co", jobAddress: "11 Main St" },
    { id: 12, name: "Filter Co", jobAddress: "12 Main St" },
    { id: 13, name: "Stale Co", jobAddress: "13 Main St" },
  ]);
});
after(() => pg.close());

async function insertJob(values) {
  const [job] = await db.insert(jobs).values(values).returning();
  return job;
}

// ── ensureGroupForTarget ─────────────────────────────────────────────────────

test("joining an ungrouped job creates one group seeded from its billing flags", async () => {
  const paid = await insertJob(baseJob(10, { jobCompleted: true, billSent: true, billPaid: true }));
  const first = await ensureGroupForTarget(db, 10, paid.id);
  assert.equal(first.ok, true);

  // The target job now belongs to the new group, which inherited its flags.
  const [target] = await db.select().from(jobs).where(eq(jobs.id, paid.id));
  assert.equal(target.groupId, first.groupId);
  const [group] = await db.select().from(jobGroups).where(eq(jobGroups.id, first.groupId));
  assert.equal(group.billSent, true);
  assert.equal(group.billPaid, true);

  // Resolving against the same target again returns the same group (no duplicates).
  const again = await ensureGroupForTarget(db, 10, paid.id);
  assert.equal(again.groupId, first.groupId);
});

test("joining a job that is already grouped reuses its group", async () => {
  const target = await insertJob(baseJob(11, { jobCompleted: true, billSent: true }));
  const created = await ensureGroupForTarget(db, 11, target.id);
  const joined = await ensureGroupForTarget(db, 11, target.id);
  assert.equal(joined.groupId, created.groupId);
});

test("rejects grouping with another customer's job or with itself", async () => {
  const target = await insertJob(baseJob(10));
  const wrongCustomer = await ensureGroupForTarget(db, 11, target.id);
  assert.equal(wrongCustomer.ok, false);
  const itself = await ensureGroupForTarget(db, 10, target.id, target.id);
  assert.equal(itself.ok, false);
  const missing = await ensureGroupForTarget(db, 10, 999999);
  assert.equal(missing.ok, false);
});

test("completion status is shared across a group without changing additional-work recommendations", async () => {
  const first = await insertJob(baseJob(10, {
    jobCompleted: false,
    jobPartiallyCompleted: false,
    additionalWorkRecommended: true,
  }));
  const second = await insertJob(baseJob(10, {
    jobCompleted: true,
    jobPartiallyCompleted: false,
    additionalWorkRecommended: false,
  }));
  const { groupId } = await ensureGroupForTarget(db, 10, first.id);
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, second.id));

  // Completed takes precedence if legacy data has both flags set.
  await syncGroupCompletionStatus(db, groupId, {
    jobCompleted: true,
    jobPartiallyCompleted: true,
  });
  let members = await db.select().from(jobs).where(eq(jobs.groupId, groupId));
  assert.equal(members.length, 2);
  assert.ok(members.every((job) => job.jobCompleted));
  assert.ok(members.every((job) => !job.jobPartiallyCompleted));
  assert.equal(members.find((job) => job.id === first.id).additionalWorkRecommended, true);
  assert.equal(members.find((job) => job.id === second.id).additionalWorkRecommended, false);

  // Reopening/partial completion also applies to every member.
  await syncGroupCompletionStatus(db, groupId, {
    jobCompleted: false,
    jobPartiallyCompleted: true,
  });
  members = await db.select().from(jobs).where(eq(jobs.groupId, groupId));
  assert.ok(members.every((job) => !job.jobCompleted && job.jobPartiallyCompleted));
  assert.equal(members.find((job) => job.id === first.id).additionalWorkRecommended, true);
  assert.equal(members.find((job) => job.id === second.id).additionalWorkRecommended, false);
});

// ── leaveGroup ───────────────────────────────────────────────────────────────

test("leaving a two-job group carries the group's billing onto the remaining job and dissolves it", async () => {
  const a = await insertJob(baseJob(10));
  const b = await insertJob(baseJob(10));
  const { groupId } = await ensureGroupForTarget(db, 10, a.id);
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, b.id));
  // Group was seeded from a's (unbilled) flags — bill it, then leave.
  await db.update(jobGroups).set({ billSent: true }).where(eq(jobGroups.id, groupId));

  const carry = await leaveGroup(db, b.id, groupId);
  assert.deepEqual(carry, { billSent: true, billPaid: false });

  const [group] = await db.select().from(jobGroups).where(eq(jobGroups.id, groupId));
  assert.equal(group, undefined);
  const [remaining] = await db.select().from(jobs).where(eq(jobs.id, a.id));
  assert.equal(remaining.groupId, null);
  assert.equal(remaining.billSent, true); // billing not lost on dissolve
  const [leaver] = await db.select().from(jobs).where(eq(jobs.id, b.id));
  // Dissolving clears the reference via the FK (and the caller's update).
  assert.equal(leaver.groupId, null);
});

test("leaving a three-job group keeps the group and its billing intact", async () => {
  const a = await insertJob(baseJob(10));
  const b = await insertJob(baseJob(10));
  const c = await insertJob(baseJob(10));
  const { groupId } = await ensureGroupForTarget(db, 10, a.id);
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, b.id));
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, c.id));
  await db.update(jobGroups).set({ billSent: true, billPaid: true }).where(eq(jobGroups.id, groupId));

  const carry = await leaveGroup(db, c.id, groupId);
  assert.deepEqual(carry, { billSent: true, billPaid: true });

  const [group] = await db.select().from(jobGroups).where(eq(jobGroups.id, groupId));
  assert.ok(group, "group must survive with two members left");
  for (const id of [a.id, b.id]) {
    const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
    assert.equal(row.groupId, groupId);
  }
});

// ── cleanupGroupAfterJobDelete ───────────────────────────────────────────────

test("deleting a member keeps a two-job group alive, then dissolves it after the next delete", async () => {
  const a = await insertJob(baseJob(11));
  const b = await insertJob(baseJob(11));
  const c = await insertJob(baseJob(11));
  const { groupId } = await ensureGroupForTarget(db, 11, a.id);
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, b.id));
  await db.update(jobs).set({ groupId }).where(eq(jobs.id, c.id));
  await db.update(jobGroups).set({ billPaid: true, billSent: true }).where(eq(jobGroups.id, groupId));

  await db.delete(jobs).where(eq(jobs.id, c.id));
  await cleanupGroupAfterJobDelete(db, groupId);
  assert.ok(
    (await db.select().from(jobGroups).where(eq(jobGroups.id, groupId)))[0],
    "group survives with two members"
  );

  await db.delete(jobs).where(eq(jobs.id, b.id));
  await cleanupGroupAfterJobDelete(db, groupId);
  assert.equal((await db.select().from(jobGroups).where(eq(jobGroups.id, groupId))).length, 0);
  const [remaining] = await db.select().from(jobs).where(eq(jobs.id, a.id));
  assert.equal(remaining.groupId, null);
  assert.equal(remaining.billPaid, true); // billing carried over
});

// ── Billing aggregation in search ────────────────────────────────────────────

test("billing filters match grouped jobs through their group, never through stale job flags", async () => {
  // Customer 12: grouped job, job flags false but the group is paid.
  const grouped = await insertJob(baseJob(12));
  const { groupId } = await ensureGroupForTarget(db, 12, grouped.id);
  await db.update(jobGroups).set({ billSent: true, billPaid: true }).where(eq(jobGroups.id, groupId));

  // Customer 13: grouped job with stale paid flags on the job, group unpaid.
  const stale = await insertJob(baseJob(13, { billSent: true, billPaid: true }));
  const staleGroup = await insertJob(baseJob(13));
  const staleCreated = await ensureGroupForTarget(db, 13, staleGroup.id);
  await db.update(jobs).set({ groupId: staleCreated.groupId }).where(eq(jobs.id, stale.id));

  const paidIds = (await searchCustomers(db, { bill: "paid" })).customers.map((c) => c.id);
  assert.ok(paidIds.includes(12), "group-paid customer matches bill=paid");
  assert.ok(!paidIds.includes(13), "stale job flags must not match once grouped");

  const outstandingIds = (await searchCustomers(db, { bill: "outstanding" })).customers.map((c) => c.id);
  assert.ok(!outstandingIds.includes(12));
  assert.ok(!outstandingIds.includes(13));

  // Results carry the groups so the UI can render one billing unit.
  const [customer] = (await searchCustomers(db, { id: 12 })).customers;
  assert.equal(customer.jobs.length, 1);
  assert.equal(customer.jobGroups.length, 1);
  assert.equal(customer.jobGroups[0].id, groupId);
  assert.equal(customer.jobGroups[0].billPaid, true);
});

// ── Pure client helpers ──────────────────────────────────────────────────────

test("partitionJobSegments groups members under one segment in job order", () => {
  const groups = [
    { id: 1, billSent: true, billPaid: false },
    { id: 2, billSent: false, billPaid: true },
  ];
  const list = [
    { id: 5, groupId: null },
    { id: 6, groupId: 1 },
    { id: 7, groupId: null },
    { id: 8, groupId: 1 }, // later member joins the already-open segment
    { id: 9, groupId: 2 },
    { id: 10, groupId: 999 }, // unknown group falls back to standalone
  ];
  const segments = partitionJobSegments(list, groups);
  assert.deepEqual(
    segments.map((s) => (s.kind === "job" ? [s.kind, s.job.id] : [s.kind, s.group.id, s.jobs.map((j) => j.id)])),
    [
      ["job", 5],
      ["group", 1, [6, 8]],
      ["job", 7],
      ["group", 2, [9]],
      ["job", 10],
    ]
  );
});

test("customerBillStatus aggregates groups once and ignores grouped jobs' own flags", () => {
  const paidGroup = [{ id: 1, billSent: true, billPaid: true }];
  assert.equal(customerBillStatus([{ id: 1, groupId: 1 }], paidGroup), "paid");
  // Stale paid flag on a grouped job must not count.
  assert.equal(customerBillStatus([{ id: 1, groupId: 2, billPaid: true }], []), "none");
  // Ungrouped jobs keep their own flags.
  assert.equal(customerBillStatus([{ id: 3, groupId: null, billSent: true }], []), "sent");
  assert.equal(customerBillStatus([], []), "none");
});
