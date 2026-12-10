import assert from "node:assert/strict";
import { test } from "node:test";
import { getNavigationOptions } from "../src/lib/navigation.ts";

test("builds direct navigation links for Google Maps, Waze, and Apple Maps", () => {
  assert.deepEqual(
    getNavigationOptions("123 Main St, Longview, TX 75601"),
    [
      {
        name: "Google Maps",
        href: "https://www.google.com/maps/search/?api=1&query=123%20Main%20St%2C%20Longview%2C%20TX%2075601",
      },
      {
        name: "Waze",
        href: "https://waze.com/ul?q=123%20Main%20St%2C%20Longview%2C%20TX%2075601&navigate=yes",
      },
      {
        name: "Apple Maps",
        href: "https://maps.apple.com/?q=123%20Main%20St%2C%20Longview%2C%20TX%2075601",
      },
    ],
  );
});

test("trims the address and omits options for empty values", () => {
  assert.equal(getNavigationOptions("  123 Main St  ")[0].href, "https://www.google.com/maps/search/?api=1&query=123%20Main%20St");
  assert.deepEqual(getNavigationOptions("  "), []);
  assert.deepEqual(getNavigationOptions(null), []);
});
