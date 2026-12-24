import { test } from "node:test";
import assert from "node:assert/strict";
import { findRepeats, fingerprint, ReviewRow } from "../src/lib/repeats";
import { ipKey } from "../src/lib/tables";

const lake = {
  title: "Lower the panfish limit on Fox Lake",
  issue:
    "Fox Lake draws anglers from across the state, and heavy winter harvest has left mostly small panfish. The current rule allows 25 panfish a day in aggregate. A 10 fish limit is already an option in the Fisheries Toolbox and would let the size structure recover.",
  question: "Would you support reducing the daily bag limit for panfish on Fox Lake from 25 to 10 in aggregate?",
};
const edited = {
  ...lake,
  title: "Panfish daily bag limit on Fox Lake",
  issue: lake.issue.replace("heavy winter harvest", "heavy ice fishing pressure") + " Creel surveys from 2019 to 2024 show average bluegill length falling by an inch.",
};
const deer = {
  title: "Extend the deer registration deadline",
  issue: "Hunters who harvest a deer late in the evening have little time to register it by 5 p.m. the next day. Many public hunting areas have no cell service.",
  question: "Would you support extending the deadline for registering a harvested deer to 48 hours?",
};
const row = (d: typeof lake, over: Partial<ReviewRow> = {}): ReviewRow => ({
  requestId: "r1", receivedAt: "2027-01-02T10:00:00.000Z", clientId: "home", ipKey: ipKey("203.0.113.9"), submitted: fingerprint(d), ...over,
});
const atHome = { clientId: "home", ip: "203.0.113.9" };
const stranger = { clientId: "other", ip: "198.51.100.1" };

test("an edited draft is a repeat, by the same browser, the same address, or another device", () => {
  assert.equal(findRepeats([row(lake)], edited, atHome)[0].match, "browser");
  assert.equal(findRepeats([row(lake)], edited, { ...atHome, clientId: "phone" })[0].match, "address");
  assert.equal(findRepeats([row(lake)], { ...lake, title: "Panfish limit on Fox Lake" }, stranger)[0].match, "text");
});

test("a different resolution isn't a repeat, even from the same person", () => {
  assert.deepEqual(findRepeats([row(lake)], deer, atHome), []);
});

test("coming back with the suggested rewrite is a repeat", () => {
  assert.deepEqual(findRepeats([row(deer)], lake, atHome), []);
  assert.equal(findRepeats([row(deer, { suggested: fingerprint(lake) })], edited, atHome).length, 1);
});

test("the caller's own review comes first, then the newest", () => {
  const rows = [
    row(lake, { requestId: "text", clientId: "x", ipKey: "x", receivedAt: "2027-01-05T00:00:00.000Z" }),
    row(lake, { requestId: "old" }),
    row(lake, { requestId: "new", receivedAt: "2027-01-03T00:00:00.000Z" }),
  ];
  assert.deepEqual(findRepeats(rows, lake, atHome).map((r) => r.requestId), ["new", "old", "text"]);
});
