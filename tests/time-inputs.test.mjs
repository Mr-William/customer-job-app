import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  QUARTER_HOUR_MINUTES,
  defaultPeriodForHour,
  joinClock,
  minuteOptions,
  splitClock,
} from "../src/lib/time.ts";

// Native <input type="time"> ignores `step` in most browser/mobile pickers, so
// the job modals must use the quarter-hour TimeSelect instead.
for (const component of ["AddJobModal", "CalendarAddJobModal", "EditJobModal"]) {
  test(`${component} uses the quarter-hour TimeSelect for start and end times`, () => {
    const source = readFileSync(new URL(`../src/components/${component}.tsx`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /type="time"/, "no native time inputs (their pickers ignore step)");
    assert.equal([...source.matchAll(/<TimeSelect\b/g)].length, 2, "start and end time pickers");
  });
}

test("TimeSelect only offers 00/15/30/45 minutes", () => {
  assert.deepEqual([...QUARTER_HOUR_MINUTES], ["00", "15", "30", "45"]);
  assert.deepEqual(minuteOptions(), ["00", "15", "30", "45"]);
  assert.deepEqual(minuteOptions("30"), ["00", "15", "30", "45"]);
  // A legacy off-quarter value is preserved rather than silently changed.
  assert.deepEqual(minuteOptions("07"), ["00", "07", "15", "30", "45"]);
});

test("splits 24-hour times into 12-hour picker parts", () => {
  assert.equal(splitClock(""), null);
  assert.equal(splitClock(null), null);
  assert.equal(splitClock("25:00"), null);
  assert.deepEqual(splitClock("00:15"), { hour: "12", minute: "15", period: "AM" });
  assert.deepEqual(splitClock("09:45:00"), { hour: "9", minute: "45", period: "AM" });
  assert.deepEqual(splitClock("12:00"), { hour: "12", minute: "00", period: "PM" });
  assert.deepEqual(splitClock("14:30"), { hour: "2", minute: "30", period: "PM" });
});

test("joins picker parts back into 24-hour HH:MM", () => {
  assert.equal(joinClock({ hour: "12", minute: "15", period: "AM" }), "00:15");
  assert.equal(joinClock({ hour: "9", minute: "45", period: "AM" }), "09:45");
  assert.equal(joinClock({ hour: "12", minute: "00", period: "PM" }), "12:00");
  assert.equal(joinClock({ hour: "2", minute: "30", period: "PM" }), "14:30");
  for (let h = 0; h < 24; h++) {
    for (const m of QUARTER_HOUR_MINUTES) {
      const t = `${String(h).padStart(2, "0")}:${m}`;
      assert.equal(joinClock(splitClock(t)), t);
    }
  }
});

test("assumes working-hours AM/PM when only an hour is picked", () => {
  assert.equal(defaultPeriodForHour("7"), "AM");
  assert.equal(defaultPeriodForHour("11"), "AM");
  assert.equal(defaultPeriodForHour("12"), "PM");
  assert.equal(defaultPeriodForHour("3"), "PM");
  assert.equal(defaultPeriodForHour("6"), "PM");
});
