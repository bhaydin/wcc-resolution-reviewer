import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { config, costUsd } from "../src/lib/config";
import { ModelAdapter, modelFor, parseModelRef, registerAdapter, StructuredRequest } from "../src/models";
import { parseAnswer } from "../src/models/answer";
import { toOutcome } from "../src/models/anthropic";
import { annotate, reviewResolution } from "../src/pipeline";
import type { StepCost } from "../src/pipeline/schemas";

const usage = { inputTokens: 100, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 10, webSearches: 0 };
const input = { title: "Panfish limit", issue: "x".repeat(200), question: "Would you support a limit?", supporting_data: "" };

const answers: Record<string, unknown> = {
  gate: { decision: "resolution", category: "citizen_resolution", reason: "ok" },
  intake: {
    title: "", topic_area: "", species_or_resource: "", problem_statement: "", requested_action: "",
    likely_change_route: "unclear", missing_elements: [], is_resolution: true,
  },
  fit: { rubric_findings: [], mission_fit: "", problems: [] },
  positions: { matches: [] },
  writer: {
    verdict: "needs_work", summary: "from the fake provider", strengths: [], improvements: [], applicable_rules: [],
    suggested: { title: "", issue: "", question: "", supporting_data: "" }, open_questions: [], process_reminders: [],
  },
};

/** A provider that isn't Claude. Deployments are named after the step. */
function fake(overrides: Record<string, unknown> = {}): ModelAdapter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async structured<T>(req: StructuredRequest<T>) {
      calls.push(req.deployment);
      const override = overrides[req.deployment];
      if (override instanceof Error) throw override;
      if (typeof override === "string") return { outcome: override as "refused", data: null, usage };
      return { outcome: "complete" as const, data: req.schema.parse(override ?? answers[req.deployment]), usage };
    },
    async search(req) {
      calls.push(req.deployment);
      return { outcome: "complete", text: "notes", sources: [{ title: "NR 20", url: "https://docs.legis.wisconsin.gov/" }], usage };
    },
  };
}

beforeEach(() => {
  for (const step of Object.keys(config.models) as (keyof typeof config.models)[]) config.models[step] = `fake:${step}`;
});

test("a bare deployment name means Claude; a prefix picks the provider", () => {
  assert.deepEqual(parseModelRef("claude-opus-5-5"), { provider: "anthropic", deployment: "claude-opus-5-5" });
  assert.deepEqual(parseModelRef("OpenAI: my-gpt"), { provider: "openai", deployment: "my-gpt" });
  assert.throws(() => parseModelRef("openai:"), /no deployment/);
});

test("the whole pipeline runs on a provider that isn't Claude", async () => {
  const adapter = fake();
  registerAdapter("fake", adapter);
  const r = await reviewResolution(input);
  assert.equal(r.feedback?.summary, "from the fake provider");
  assert.deepEqual(adapter.calls.slice().sort(), ["fit", "gate", "intake", "positions", "research", "writer"]);
  assert.ok(r.costs.every((c) => c.model === `fake:${c.step}`));
});

test("a provider with no adapter fails before any model is called", async () => {
  const adapter = fake();
  registerAdapter("fake", adapter);
  config.models.writer = "nosuch:model";
  await assert.rejects(reviewResolution(input), /No adapter for provider "nosuch"/);
  assert.equal(adapter.calls.length, 0);
});

test("research needs a provider with web search", () => {
  registerAdapter("nosearch", { structured: fake().structured });
  config.models.research = "nosearch:x";
  assert.throws(() => modelFor("research"), /no web search/);
});

test("a gate that refuses, or answers off-schema, stops the review", async () => {
  for (const outcome of ["refused", "invalid", "truncated"]) {
    const adapter = fake({ gate: outcome });
    registerAdapter("fake", adapter);
    const r = await reviewResolution(input);
    assert.equal(r.notAResolution, true);
    assert.deepEqual(adapter.calls, ["gate"]);
  }
});

test("a service error at the gate is thrown, not treated as a verdict", async () => {
  registerAdapter("fake", fake({ gate: new Error("429 rate limited") }));
  await assert.rejects(reviewResolution(input), /429/);
});

test("a review that fails partway still reports what it spent", async () => {
  registerAdapter("fake", fake({ fit: "refused" }));
  const costs: StepCost[] = [];
  await assert.rejects(reviewResolution(input, costs), /fit gave no usable answer: refused/);
  assert.deepEqual(costs.map((c) => c.step).sort(), ["fit", "gate", "intake", "positions", "research"]);
});

const match = (place: string, similarity: string) => ({
  source: "wcc_position", year: 2025, question_no: "1", position: "Advance", question: "10 panfish on Fox Lake", place, similarity, says_whats_new: false, explanation: "",
});

test("the same change in another place is precedent, not a repeat", async () => {
  const matches = [match("different_place", "same"), match("statewide_and_local", "same"), match("same_place", "same")];
  assert.deepEqual(annotate({ matches } as Parameters<typeof annotate>[0]).map((m) => m.similarity), ["same", "similar", "similar"]);

  registerAdapter("fake", fake({ positions: { matches: [matches[0]] } }));
  assert.equal((await reviewResolution(input)).feedback?.verdict, "needs_work");
  registerAdapter("fake", fake({ positions: { matches: [matches[2]] } }));
  assert.equal((await reviewResolution(input)).feedback?.verdict, "likely_rejected");
});

test("a county resolution is taken from the file, and a repeat must say what is new", async () => {
  const county = (question_no: string, says_whats_new = false) =>
    ({ ...match("same_place", "same"), source: "county_resolution", question_no, says_whats_new, position: "made up", question: "made up" });
  const found = annotate({ matches: [county("040125"), county("999925")] } as Parameters<typeof annotate>[0]);
  assert.equal(found.length, 1);
  assert.equal(found[0].question, "End Coyote Contests");
  assert.equal(found[0].position, "Supported in Bayfield County, 181 yes to 69 no");

  const verdict = async (saysNew: boolean) => {
    registerAdapter("fake", fake({ positions: { matches: [county("040125", saysNew)] }, writer: { ...(answers.writer as object), verdict: "likely_to_advance" } }));
    return (await reviewResolution(input)).feedback?.verdict;
  };
  assert.equal(await verdict(false), "needs_work");
  assert.equal(await verdict(true), "likely_to_advance");
});

test("Claude stop reasons and answers map to outcomes", () => {
  assert.equal(toOutcome("end_turn"), "complete");
  assert.equal(toOutcome("refusal"), "refused");
  assert.equal(toOutcome("max_tokens"), "truncated");
  assert.equal(toOutcome("schema_enforcement_failed"), "invalid");
  const schema = z.object({ a: z.number() });
  assert.deepEqual(parseAnswer('{"a":1}', schema), { outcome: "complete", data: { a: 1 } });
  assert.equal(parseAnswer('{"a":"x"}', schema).outcome, "invalid");
  assert.equal(parseAnswer("not json", schema).outcome, "invalid");
});

test("cached tokens bill at their own rates and unknown models at the high fallback", () => {
  const u = { inputTokens: 1e6, cacheWriteTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 0, webSearches: 2 };
  assert.ok(Math.abs(costUsd("claude-opus-5-5", u) - (4 + 5 + 0.4 + 0.02)) < 1e-9);
  assert.ok(costUsd("something-new", u) > costUsd("claude-opus-5-5", u));
  // US Data Zone deployments: 10% more on tokens, none on searches.
  assert.ok(Math.abs(costUsd("claude-opus-5-5-us", u) - ((4 + 5 + 0.4) * 1.1 + 0.02)) < 1e-9);
});
