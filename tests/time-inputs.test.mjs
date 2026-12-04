import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

for (const component of ["AddJobModal", "CalendarAddJobModal", "EditJobModal"]) {
  test(`${component} uses quarter-hour increments for both time inputs`, () => {
    const source = readFileSync(new URL(`../src/components/${component}.tsx`, import.meta.url), "utf8");
    const inputs = [...source.matchAll(/<input\b[^>]*\btype="time"[^>]*?(?=\/>|=>)/g)];
    assert.equal(inputs.length, 2, "start and end time inputs must be covered");
    for (const [input] of inputs) {
      assert.match(input, /\bstep=\{900\}/, "time steps are 900 seconds (15 minutes)");
      assert.match(input, /\bmin="00:00"/, "steps are anchored to midnight, not an existing off-quarter time");
    }
  });
}
