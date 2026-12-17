import {
  pgTable,
  serial,
  varchar,
  text,
  boolean,
  timestamp,
  integer,
  real,
  date,
  time,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// ─── Users ───────────────────────────────────────────────────────────────────
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    email: varchar("email", { length: 255 }).notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: varchar("role", { length: 50 }).notNull().default("user"), // 'admin' | 'user'
    approved: boolean("approved").notNull().default(false),
    approvalToken: text("approval_token"),
    // Opaque bearer token used by read-only calendar subscription clients.
    calendarFeedToken: text("calendar_feed_token"),
    lastActiveAt: timestamp("last_active_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("users_calendar_feed_token_unique").on(table.calendarFeedToken)]
);

// ─── Customers ────────────────────────────────────────────────────────────────
export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  // name covers business names or full names from imports
  name: varchar("name", { length: 200 }),
  firstName: varchar("first_name", { length: 100 }),
  lastName: varchar("last_name", { length: 100 }),
  phone: varchar("phone", { length: 30 }),
  email: varchar("email", { length: 255 }),
  jobAddress: text("job_address").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ─── Job groups ──────────────────────────────────────────────────────────────
// Several jobs of one customer can be grouped so they are billed as a single
// unit: while grouped, the billing flags on each job are ignored and the
// group's flags are the ones metrics count. Groups are created implicitly
// when a job is marked as "part of another job".
export const jobGroups = pgTable("job_groups", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id, { onDelete: "cascade" }),
  label: varchar("label", { length: 200 }),
  billSent: boolean("bill_sent").notNull().default(false),
  billPaid: boolean("bill_paid").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ─── Jobs ────────────────────────────────────────────────────────────────────
export const jobs = pgTable("jobs", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id, { onDelete: "cascade" }),
  // Billing group this job belongs to. Null = job bills on its own.
  groupId: integer("group_id").references(() => jobGroups.id, {
    onDelete: "set null",
  }),
  employeeName: varchar("employee_name", { length: 150 }).notNull(),
  totalHoursWorked: real("total_hours_worked").notNull(),
  workCompleted: text("work_completed").notNull(),
  // Completion status is exclusive; additional work can also be recommended.
  jobCompleted: boolean("job_completed").notNull().default(false),
  jobPartiallyCompleted: boolean("job_partially_completed").notNull().default(false),
  additionalWorkRecommended: boolean("additional_work_recommended").notNull().default(false),
  // Billing (only relevant when jobCompleted = true)
  billSent: boolean("bill_sent").notNull().default(false),
  billPaid: boolean("bill_paid").notNull().default(false),
  // Additional notes
  additionalDetails: text("additional_details"),
  // Scheduling (calendar feature). Null = unscheduled / legacy job.
  scheduledDate: date("scheduled_date"),
  scheduledTime: time("scheduled_time"),
  scheduledEndTime: time("scheduled_end_time"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
