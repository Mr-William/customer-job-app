export async function register() {
  // Only run on the Node.js server runtime (not edge)
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail fast at startup if production is missing its session-signing secret.
    if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET must be set in production.");
    }

    const {
      ensureDefaultAdmin,
      ensureCalendarColumns,
      ensureCalendarFeedTokenColumn,
      ensureJobGroupColumns,
      ensureLastActiveColumn,
    } = await import("@/db");
    await ensureCalendarColumns();
    await ensureCalendarFeedTokenColumn();
    await ensureJobGroupColumns();
    await ensureLastActiveColumn();
    await ensureDefaultAdmin();
  }
}
