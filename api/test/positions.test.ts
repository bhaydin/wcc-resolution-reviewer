import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadPositions, parseCsv, withinFiveYears } from "../src/lib/positions";

test("parses quoted CSV fields with commas and quotes", () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\n1,2,3\n'), [["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
});

test("loads every position from the versioned source file", () => {
  const rows = loadPositions(join(__dirname, "..", "..", "..", "sources", "wcc-positions-2021-2026.csv"));
  assert.equal(rows.length, 365);
  assert.ok(rows.every((r) => r.year >= 2021 && r.year <= 2026 && r.question.length > 10));
  assert.ok(rows.some((r) => r.year === 2026 && r.questionNo === "19"));
});

test("five-year window for the 2027 hearings starts at 2022", () => {
  assert.equal(withinFiveYears(2022), true);
  assert.equal(withinFiveYears(2021), false);
});
