import { drizzle, NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { hashPassword } from "@/lib/auth";
import { users } from "@/db/schema";
import { eq, sql } from "drizzle-orm";

// ─── Lazy database initialization ────────────────────────────────────────────
// The connection is only created when a query actually runs, NOT at import time.
// This prevents build-time failures when DATABASE_URL isn't available.

const globalForDb = globalThis as typeof globalThis & {
  __drizzleDb?: NodePgDatabase;
};

function getDb(): NodePgDatabase {
  if (!globalForDb.__drizzleDb) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required. Set it in your .env file.");
    }
    const pool = new Pool({
      connectionString: databaseUrl,
      // Without this a host that drops packets (wrong host, firewall, closed
      // security group) leaves every query — including the startup bootstrap
      // in instrumentation.ts — waiting on the OS TCP timeout (~2 min each),
      // so the server never finishes booting and pages load forever.
      connectionTimeoutMillis: 5_000,
    });
    // Idle clients die when the database restarts; pg emits an 'error' event
    // for them, and without a listener it takes the whole server process down.
    pool.on("error", (error) => {
      console.error("Idle database client error:", error);
    });
    globalForDb.__drizzleDb = drizzle(pool);
  }
  return globalForDb.__drizzleDb;
}

// One bounded connectivity check so callers can fail once, fast, instead of
// stacking the connection timeout for every query against a dead host.
// Resolves true when the database answered; false when DATABASE_URL is not
// configured; throws within ~5s when it is configured but unreachable.
export async function pingDatabase(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  await getDb().execute(sql`SELECT 1`);
  return true;
}

// Proxy so that `db.select()...` works without an explicit getDb() call
export const db: NodePgDatabase = new Proxy({} as NodePgDatabase, {
  get(_, prop) {
    return (getDb() as any)[prop];
  },
});

// ─── Lightweight schema self-heal ─────────────────────────────────────────────
// The project has no migrations folder (schema is synced with `drizzle-kit push`),
// so additive calendar columns are applied idempotently at startup AND on-demand.
export async function ensureCalendarColumns() {
  try {
    if (!process.env.DATABASE_URL) return; // dev without DB — callers handle it
    await getDb().execute(
      sql`ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "scheduled_date" DATE`
    );
    await getDb().execute(
      sql`ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "scheduled_time" TIME`
    );
    await getDb().execute(
      sql`ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "scheduled_end_time" TIME`
    );
  } catch (error) {
    console.error("Failed to ensure calendar columns:", error);
  }
}

// Job grouping (billing): job_groups table + jobs.group_id. Idempotent like
// the calendar columns above, applied at startup and on-demand by routes.
let jobGroupColumnsReady: Promise<void> | null = null;
export function ensureJobGroupColumns(): Promise<void> {
  if (!process.env.DATABASE_URL) return Promise.resolve(); // dev without DB — callers handle it
  if (!jobGroupColumnsReady) {
    jobGroupColumnsReady = (async () => {
      await getDb().execute(
        sql`CREATE TABLE IF NOT EXISTS "job_groups" (
          "id" SERIAL PRIMARY KEY,
          "customer_id" INTEGER NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
          "label" VARCHAR(200),
          "bill_sent" BOOLEAN NOT NULL DEFAULT FALSE,
          "bill_paid" BOOLEAN NOT NULL DEFAULT FALSE,
          "created_at" TIMESTAMP NOT NULL DEFAULT NOW(),
          "updated_at" TIMESTAMP NOT NULL DEFAULT NOW()
        )`
      );
      await getDb().execute(
        sql`ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "group_id" INTEGER REFERENCES "job_groups"("id") ON DELETE SET NULL`
      );
    })().catch((error) => {
      console.error("Failed to ensure job group columns:", error);
      jobGroupColumnsReady = null; // allow a retry on the next call
    });
  }
  return jobGroupColumnsReady;
}

// Calendar feeds are account-specific, so their bearer token is stored on users.
// Keep this additive for installations that predate the subscription feature.
export async function ensureCalendarFeedTokenColumn() {
  try {
    if (!process.env.DATABASE_URL) return;
    await getDb().execute(
      sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "calendar_feed_token" TEXT`
    );
    await getDb().execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "users_calendar_feed_token_unique" ON "users" ("calendar_feed_token")`
    );
  } catch (error) {
    console.error("Failed to ensure calendar feed token column:", error);
  }
}

let lastActiveColumnReady: Promise<void> | null = null;

// Track the last time each user logged in or used an active session on the site.
export async function ensureLastActiveColumn() {
  if (!process.env.DATABASE_URL) return;
  if (!lastActiveColumnReady) {
    lastActiveColumnReady = (async () => {
      try {
        await getDb().execute(
          sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP`
        );
      } catch (error) {
        lastActiveColumnReady = null;
        console.error("Failed to ensure last active column:", error);
      }
    })();
  }
  return lastActiveColumnReady;
}

// ─── Default admin bootstrap ─────────────────────────────────────────────────
// Exported for instrumentation.ts — runs at server startup only (not during build)

export async function ensureDefaultAdmin() {
  const email = process.env.DEFAULT_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.DEFAULT_ADMIN_PASSWORD;

  if (!email || !password) {
    return;
  }

  try {
    const [existingAdmin] = await getDb()
      .select({ id: users.id, email: users.email, role: users.role })
      .from(users)
      .where(eq(users.role, "admin"))
      .limit(1);

    if (existingAdmin) {
      if (existingAdmin.email === email) {
        await getDb()
          .update(users)
          .set({
            firstName: process.env.DEFAULT_ADMIN_FIRST_NAME?.trim() || "Admin",
            lastName: process.env.DEFAULT_ADMIN_LAST_NAME?.trim() || "User",
            passwordHash: await hashPassword(password),
            approved: true,
            approvalToken: null,
            role: "admin",
          })
          .where(eq(users.id, existingAdmin.id));
      }
      return;
    }

    const [existingUser] = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const passwordHash = await hashPassword(password);

    if (existingUser) {
      await getDb()
        .update(users)
        .set({
          role: "admin",
          approved: true,
          approvalToken: null,
          passwordHash,
        })
        .where(eq(users.id, existingUser.id));
      return;
    }

    await getDb().insert(users).values({
      firstName: process.env.DEFAULT_ADMIN_FIRST_NAME?.trim() || "Admin",
      lastName: process.env.DEFAULT_ADMIN_LAST_NAME?.trim() || "User",
      email,
      passwordHash,
      approved: true,
      role: "admin",
      approvalToken: null,
    });
  } catch (error) {
    console.error("Failed to create default admin account:", error);
  }
}
