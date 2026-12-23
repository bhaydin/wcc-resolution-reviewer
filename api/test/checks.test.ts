import { test } from "node:test";
import assert from "node:assert/strict";
import { runChecks } from "../src/lib/checks";

const base = {
  title: "Statewide cottontail rabbit season start date",
  issue: "x".repeat(500),
  question: "Would you support creating a statewide cottontail rabbit season that begins on the Saturday nearest September 15?",
  supporting_data: "",
};
const find = (r: ReturnType<typeof runChecks>, field: string, re: RegExp) => r.find((c) => c.field === field && re.test(c.message))!;

test("a well-formed resolution passes every check", () => {
  assert.ok(runChecks(base).every((c) => c.ok));
});

test("issue over 2,000 characters fails with the overage", () => {
  const r = runChecks({ ...base, issue: "x".repeat(2050) });
  const c = r.find((c) => c.field === "issue")!;
  assert.equal(c.ok, false);
  assert.match(c.message, /Cut 50/);
});

test("question that is not yes/no fails", () => {
  assert.equal(find(runChecks({ ...base, question: "The DNR should open rabbit season earlier." }), "question", /Yes or No/).ok, false);
});

test("two questions in one fails", () => {
  assert.equal(find(runChecks({ ...base, question: "Would you support A? Would you support B?" }), "question", /Yes or No/).ok, false);
});

test("whereas wording is flagged", () => {
  assert.equal(runChecks({ ...base, issue: "WHEREAS rabbits are plentiful" }).find((c) => c.field === "all")!.ok, false);
});
