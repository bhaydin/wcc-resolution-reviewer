import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/lib/config";
import { closestCountyResolutions, countyForPrompt, loadCountyResolutions } from "../src/lib/county";

test("the same text filed in several counties is one entry", () => {
  const all = loadCountyResolutions();
  assert.equal(all.reduce((n, r) => n + r.counties.length, 0), 1450); // 1,454 in the file, 4 of them never voted on
  const contests = all.find((r) => r.year === 2022 && r.title === "Ban Coyote Killing Contests")!;
  assert.equal(contests.counties.length, 14);
  assert.equal(contests.outcome, "Supported in 5 of the 14 counties that voted on it");
});

test("finds the closest earlier resolutions, within five years of the hearing", () => {
  const before = config.hearingYear;
  try {
    config.hearingYear = 2025;
    const text = "Reduce daily bag limit of walleye on Green Bay from 5 to 3";
    const found = countyForPrompt(closestCountyResolutions(text, 5));
    assert.match(found, /2021 \| 091021 \| Supported in Chippewa County, 76 yes to 19 no \| Lower walleye limit on Green Bay/);
    config.hearingYear = 2027;
    assert.ok(closestCountyResolutions(text).every((r) => r.year >= 2022));
  } finally {
    config.hearingYear = before;
  }
});
