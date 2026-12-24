import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const web = join(__dirname, "..", "..", "..", "web");
const { buildPrompt } = require(join(web, "own-ai.js"));
const kit = JSON.parse(readFileSync(join(web, "own-ai.json"), "utf8"));
const build = (draft: object) => buildPrompt(kit, { title: "", issue: "", question: "", supporting_data: "", ...draft }, "https://site/wcc-positions.txt", "https://site/county-resolutions.txt") as string;

test("the own-AI prompt carries the draft, the rubric and the closest prior positions", () => {
  const p = build({ title: "Panfish on Fox Lake", issue: "Costs $& $1 a day.", question: "Would you support a daily limit of 10 panfish on Fox Lake?" });
  assert.match(p, /Title: Panfish on Fox Lake/);
  assert.ok(p.includes("Costs $& $1 a day."));
  assert.match(p, /A1\. Statewide impact/);
  assert.match(p, /2026 \| 29 \| Advance \| .*Fox Lake/);
  assert.ok(p.includes("https://site/wcc-positions.txt"));
  assert.match(p, /2025 \| 140125 \| Supported in Dodge County, .* \| Reducing the Panfish Limit on Fox Lake/);
  assert.ok(p.includes("https://site/county-resolutions.txt"));
  assert.doesNotMatch(p, /\{\{/);
});

test("the prompt fits a chat box at the form's limits, and works with nothing typed yet", () => {
  assert.ok(build({ title: "t".repeat(250), issue: "panfish lake limit ".repeat(105), question: "bag limit? ".repeat(90), supporting_data: "s".repeat(500) }).length <= 24_000);
  assert.match(build({}), /I'll describe my idea here/);
  assert.match(build({ title: "Panfish on Fox Lake", issue: "Too many panfish. ".repeat(800), question: "Limit panfish on Fox Lake?" }), /2026 \| 29 \| Advance/);
});
