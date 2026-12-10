import assert from "node:assert/strict";
import { test } from "node:test";
import { getNavigationHref } from "../src/lib/navigation.ts";

test("creates an encoded geo URI for a device navigation app chooser", () => {
  assert.equal(
    getNavigationHref("123 Main St, Longview, TX 75601"),
    "geo:0,0?q=123%20Main%20St%2C%20Longview%2C%20TX%2075601",
  );
});

test("trims addresses and omits links for empty values", () => {
  assert.equal(getNavigationHref("  123 Main St  "), "geo:0,0?q=123%20Main%20St");
  assert.equal(getNavigationHref("  "), null);
  assert.equal(getNavigationHref(null), null);
});
