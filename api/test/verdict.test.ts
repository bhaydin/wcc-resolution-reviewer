import { test } from "node:test";
import assert from "node:assert/strict";
import { runChecks } from "../src/lib/checks";
import type { Feedback, Fit, PriorMatch } from "../src/pipeline/schemas";
import { settle, startingVerdict, withEffects } from "../src/pipeline/verdict";

const draft = { title: "Panfish limit", issue: "x".repeat(200), question: "Would you support a limit?", supporting_data: "" };
const ok = runChecks(draft);
const fit = (...problems: Fit["problems"]): Fit => ({ rubric_findings: [], mission_fit: "", problems });
const prior = (over: Partial<PriorMatch> = {}): PriorMatch => ({
  source: "wcc_position", year: 2025, question_no: "1", position: "Advance", question: "", similarity: "same", explanation: "", within_five_years: true, needs_whats_new: false, ...over,
});

test("a resolution with nothing to send back is likely to advance", () => {
  assert.equal(startingVerdict(fit(), ok, []), "likely_to_advance");
  assert.equal(startingVerdict(fit({ effect: "send_back", kind: "unclear_change", explanation: "" }), ok, []), "needs_work");
  assert.equal(startingVerdict(fit({ effect: "send_back", kind: "unclear_change", explanation: "" }, { effect: "reject", kind: "out_of_scope", explanation: "" }), ok, []), "likely_rejected");
});

test("the kind of problem decides whether it rejects, whatever the model says", () => {
  const checked = withEffects(fit({ effect: "reject", kind: "wrong_about_current_rule", explanation: "" }));
  assert.equal(startingVerdict(checked, ok, []), "needs_work");
  assert.equal(startingVerdict(withEffects(fit({ effect: "send_back", kind: "out_of_scope", explanation: "" })), ok, []), "likely_rejected");
});

test("a draft over a form limit needs work, however good it is", () => {
  assert.equal(startingVerdict(fit(), runChecks({ ...draft, issue: "x".repeat(2001) }), []), "needs_work");
});

test("only a WCC position on the same issue within five years blocks a resolution", () => {
  assert.equal(startingVerdict(fit(), ok, [prior()]), "likely_rejected");
  assert.equal(startingVerdict(fit(), ok, [prior({ within_five_years: false }), prior({ similarity: "similar" })]), "likely_to_advance");
});

test("a repeat of a supported county resolution needs work until it says what is new", () => {
  const county = { source: "county_resolution" as const };
  assert.equal(startingVerdict(fit(), ok, [prior({ ...county, needs_whats_new: true })]), "needs_work");
  assert.equal(startingVerdict(fit(), ok, [prior(county)]), "likely_to_advance");
});

test("research can lower the verdict but never raise it, and a ready resolution has no must-fix", () => {
  const written = (verdict: Feedback["verdict"]) =>
    ({ verdict, improvements: [{ priority: "must", issue: "", why_it_matters: "", how_to_fix: "" }] }) as unknown as Feedback;
  assert.equal(settle(written("likely_to_advance"), "likely_rejected").verdict, "likely_rejected");
  assert.equal(settle(written("needs_work"), "likely_to_advance").verdict, "needs_work");
  assert.equal(settle(written("needs_work"), "likely_to_advance").improvements[0].priority, "must");
  assert.equal(settle(written("likely_to_advance"), "likely_to_advance").improvements[0].priority, "should");
});
