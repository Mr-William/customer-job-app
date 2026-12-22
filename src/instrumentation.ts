export async function register() {
  // Only run on the Node.js server runtime (not edge)
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail fast at startup if production is missing its session-signing secret.
    if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET must be set in production.");
    }

    const {
      pingDatabase,
      ensureDefaultAdmin,
      ensureCalendarColumns,
      ensureCalendarFeedTokenColumn,
      ensureJobGroupColumns,
      ensureLastActiveColumn,
    } = await import("@/db");

    // Probe once before bootstrapping: if the database host is unreachable,
    // each step below would otherwise wait out the connection timeout in turn
    // and stall startup (and every page load) for minutes with no clear cause.
    let databaseReady: boolean;
    try {
      databaseReady = await pingDatabase();
    } catch (error) {
      console.error(
        "Database unreachable — skipping startup bootstrap. Check DATABASE_URL " +
          "(host, port, credentials) and that PostgreSQL is running and reachable " +
          "from this server. Pages will load, but every data request will fail " +
          "until the database is reachable again.",
        error
      );
      return;
    }

    if (!databaseReady) {
      console.warn(
        "DATABASE_URL is not set — starting without a database. Pages will load, " +
          "but login and data features need DATABASE_URL (see .env.example)."
      );
      return;
    }

    await ensureCalendarColumns();
    await ensureCalendarFeedTokenColumn();
    await ensureJobGroupColumns();
    await ensureLastActiveColumn();
    await ensureDefaultAdmin();
  }
}
