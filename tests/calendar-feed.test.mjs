import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCalendarIcs } from "../src/lib/ical.ts";

function job(overrides = {}) {
  return {
    id: 17,
    customerName: "Acme Co",
    employeeName: "Jordan",
    workCompleted: "Repair the front gate",
    additionalDetails: null,
    jobAddress: "12 Main St, St. Louis, MO",
    scheduledDate: "2026-10-14",
    scheduledTime: null,
    scheduledEndTime: null,
    jobCompleted: false,
    jobPartiallyCompleted: false,
    additionalWorkRecommended: false,
    updatedAt: "2026-10-13T18:22:11.000Z",
    ...overrides,
  };
}

test("builds an RFC 5545 calendar with all-day and timed jobs", () => {
  const calendar = buildCalendarIcs([
    job({ id: 22, scheduledDate: "2026-10-14", scheduledTime: "23:30:00" }),
    job({ id: 17, scheduledDate: "2026-10-15" }),
  ]);

  assert.ok(calendar.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(calendar.endsWith("END:VCALENDAR\r\n"));
  assert.match(calendar, /UID:job-22@digitalrevolution-job-tracker/);
  assert.match(calendar, /DTSTART:20261014T233000\r\nDTEND:20261015T003000/);
  assert.match(calendar, /UID:job-17@digitalrevolution-job-tracker/);
  assert.match(calendar, /DTSTART;VALUE=DATE:20261015\r\nDTEND;VALUE=DATE:20261016/);
  assert.match(calendar, /DTSTAMP:20261013T182211Z/);
  assert.match(calendar, /LOCATION:12 Main St\\, St\. Louis\\, MO/);
});

test("keeps completed status and includes a separate additional-work recommendation", () => {
  const calendar = buildCalendarIcs([
    job({ jobCompleted: true, additionalWorkRecommended: true }),
  ]);

  const unfolded = calendar.replace(/\r\n[ \t]/g, "");
  assert.match(unfolded, /Status: Completed/);
  assert.match(unfolded, /Additional work recommended: Yes/);
});

test("uses the entered end time for the event duration", () => {
  const calendar = buildCalendarIcs([
    job({ id: 31, scheduledTime: "09:00:00", scheduledEndTime: "11:30:00" }),
  ]);
  assert.match(calendar, /DTSTART:20261014T090000\r\nDTEND:20261014T113000/);
});

test("ignores an end time that is not after the start time", () => {
  const calendar = buildCalendarIcs([
    job({ id: 32, scheduledTime: "09:00:00", scheduledEndTime: "08:00:00" }),
  ]);
  assert.match(calendar, /DTSTART:20261014T090000\r\nDTEND:20261014T100000/);
});

test("escapes text values so customer data cannot inject calendar properties", () => {
  const calendar = buildCalendarIcs([
    job({
      customerName: "Acme; East, LLC\\Ops",
      workCompleted: "Fix the gate\r\nATTENDEE:attacker@example.com",
      additionalDetails: "Use care; test, then finish",
    }),
  ]);

  const unfolded = calendar.replace(/\r\n[ \t]/g, "");
  assert.match(unfolded, /SUMMARY:Acme\\; East\\, LLC\\\\Ops — Fix the gate\\nATTENDEE:attacker@example\.com/);
  assert.match(unfolded, /Notes: Use care\\; test\\, then finish/);
  assert.doesNotMatch(calendar, /\r\nATTENDEE:/);
});

test("folds long UTF-8 content lines at 75 octets", () => {
  const calendar = buildCalendarIcs([
    job({ customerName: "客户😀".repeat(30), workCompleted: "訪問 " + "門".repeat(50) }),
  ]);
  const physicalLines = calendar.split("\r\n").filter(Boolean);
  const encoder = new TextEncoder();

  assert.ok(physicalLines.some((line) => line.startsWith(" ")));
  for (const line of physicalLines) {
    assert.ok(encoder.encode(line).length <= 75, `line is ${encoder.encode(line).length} octets`);
  }
});

test("omits invalid dates and emits a valid empty calendar", () => {
  const calendar = buildCalendarIcs([
    job({ id: 1, scheduledDate: "2026-02-31" }),
    job({ id: 2, scheduledDate: null }),
  ]);

  assert.match(calendar, /BEGIN:VCALENDAR/);
  assert.match(calendar, /END:VCALENDAR/);
  assert.doesNotMatch(calendar, /BEGIN:VEVENT/);
});

test("treats a PostgreSQL DATE Date at local midnight like its YYYY-MM-DD string (consistent with the calendar API)", () => {
  // new Date(2026, 9, 14) is local midnight Oct 14 in whatever TZ the process runs in.
  // It must resolve to the same calendar day as the equivalent "2026-10-14" string,
  // so the iCal feed matches the calendar UI even on servers ahead of UTC.
  const fromDate = buildCalendarIcs([job({ id: 40, scheduledDate: new Date(2026, 9, 14) })]);
  const fromString = buildCalendarIcs([job({ id: 40, scheduledDate: "2026-10-14" })]);
  assert.match(fromDate, /DTSTART;VALUE=DATE:20261014\r\nDTEND;VALUE=DATE:20261015/);
  assert.equal(fromDate, fromString);
});
