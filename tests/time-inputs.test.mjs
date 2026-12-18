import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  QUARTER_HOUR_MINUTES,
  joinClock,
  minuteOptions,
  nearestQuarterHour,
  splitClock,
  suggestEndTime,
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

test("new calendar jobs can be left unscheduled and appear in the unscheduled list", () => {
  const modal = readFileSync(new URL("../src/components/CalendarAddJobModal.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/calendar/route.ts", import.meta.url), "utf8");
  assert.match(modal, /useState\(""\)/, "scheduled date starts empty");
  assert.match(modal, /Scheduled Date[\s\S]*?\(optional\)/, "date is labeled optional");
  assert.match(modal, /scheduledDate: scheduledDate \|\| null/, "empty date is submitted as null");
  assert.match(route, /scheduledDate: scheduledDate \|\| null/, "API persists an empty date as null");
});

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

test("TimeSelect is a scroll wheel, not dropdowns", () => {
  const source = readFileSync(new URL("../src/components/TimeSelect.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /<select\b/, "no <select> dropdowns");
  assert.equal([...source.matchAll(/<Wheel\b/g)].length, 3, "hour, minute and AM/PM wheels");
  assert.match(source, /options=\{minutes\}/, "minute wheel uses the quarter-hour minute options");
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.dr-wheel \{[^}]*scroll-snap-type: y mandatory/, "wheels snap to a row");
});

test("End Time wheel starts one hour after the start time, on a quarter hour", () => {
  assert.equal(suggestEndTime(""), "");
  assert.equal(suggestEndTime(null), "");
  assert.equal(suggestEndTime("bogus"), "");
  assert.equal(suggestEndTime("09:00"), "10:00");
  assert.equal(suggestEndTime("09:45:00"), "10:45");
  assert.equal(suggestEndTime("11:30"), "12:30");
  assert.equal(suggestEndTime("09:07"), "10:00");
  assert.equal(suggestEndTime("09:08"), "10:15");
  assert.equal(suggestEndTime("23:15"), "23:45");
});

test("empty Start Time opens at the current time, rounded to the nearest quarter hour", () => {
  const at = (h, m) => nearestQuarterHour(new Date(2026, 11, 5, h, m));
  assert.equal(at(14, 38), "14:45");
  assert.equal(at(14, 37), "14:30");
  assert.equal(at(9, 0), "09:00");
  assert.equal(at(9, 7), "09:00");
  assert.equal(at(9, 8), "09:15");
  assert.equal(at(11, 53), "12:00");
  assert.equal(at(0, 5), "00:00");
  assert.equal(at(23, 58), "23:45");
});
