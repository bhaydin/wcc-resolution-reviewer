import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { config, costUsd, PRICES } from "../src/lib/config";
import { decisionPrompt } from "../src/lib/prompts";
import { checkModelSettings, modelFor, SearchRequest, StructuredRequest } from "../src/models";
import { answerSchema } from "../src/models/answer";
import { FeedbackSchema, FitSchema, GateSchema, IntakeSchema, PositionsSchema, StepCost } from "../src/pipeline/schemas";
import { gate } from "../src/pipeline/steps";

// A stand-in for Foundry: every request the adapters make lands here, and nothing leaves the machine.
interface Sent {
  url: string;
  headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}
let sent: Sent[] = [];
let reply: { status?: number; body: unknown } = { body: {} };
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json", "x-should-retry": "false" } });
};
config.foundryResource = "stand-in";
config.foundryApiKey = "test-key";

const defaults = { ...config.models };
beforeEach(() => {
  sent = [];
  Object.assign(config.models, defaults);
});

const Schema = z.object({ year: z.number().int(), names: z.array(z.string()) });
const request = (deployment: string): StructuredRequest<z.infer<typeof Schema>> => ({
  deployment, schema: Schema, effort: "high", maxTokens: 500, user: "the draft", system: [{ text: "the prompt" }, { text: "the rubric", cache: true }],
});
const structured = (setting: string) => {
  config.models.fit = setting;
  const { adapter, deployment } = modelFor("fit");
  return adapter.structured!(request(deployment));
};
const search = (setting: string) => {
  config.models.research = setting;
  const { adapter, deployment } = modelFor("research");
  const req: SearchRequest = { deployment, system: [{ text: "the prompt" }], user: "find the rule", effort: "low", maxTokens: 500, maxSearches: 3, allowedDomains: ["wisconsin.gov"] };
  return adapter.search!(req);
};

const message = (text: string, annotations: unknown[] = []) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations }] });
const gpt = (over: object = {}) => ({
  status: "completed",
  output: [{ type: "reasoning", summary: [] }, message('{"year":2025,"names":["a"]}')],
  usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 600, cache_write_tokens: 100 }, output_tokens: 50 },
  ...over,
});
const mistral = (content: unknown, finish_reason = "stop") => ({
  choices: [{ index: 0, finish_reason, message: { role: "assistant", content } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
});
const contentFilter = { status: 400, body: { error: { code: "content_filter", message: "filtered" } } };

test("every provider's requests go to the one Foundry resource", async () => {
  reply = { body: {} };
  for (const setting of ["claude-opus-5-5", "openai:gpt-5.6-terra", "xai:grok-4.7", "mistral:mistral-medium-3-5"]) await structured(setting).catch(() => {});
  config.models.gate = "microsoft:Decision-1.1";
  await gate({ title: "", issue: "", question: "", supporting_data: "" }, []);
  assert.deepEqual(sent.map((s) => s.url), [
    "https://stand-in.services.ai.azure.com/anthropic/v1/messages",
    "https://stand-in.services.ai.azure.com/openai/v1/responses",
    "https://stand-in.services.ai.azure.com/openai/v1/responses",
    "https://stand-in.services.ai.azure.com/openai/v1/chat/completions",
    "https://stand-in.services.ai.azure.com/providers/microsoft/v1/systemone",
  ]);
});

test("GPT: request, answer and usage", async () => {
  reply = { body: gpt() };
  const r = await structured("openai:gpt-5.6-terra");
  assert.deepEqual(r, {
    outcome: "complete",
    data: { year: 2025, names: ["a"] },
    usage: { inputTokens: 300, cacheWriteTokens: 100, cacheReadTokens: 600, outputTokens: 50, webSearches: 0 },
  });
  const { body, headers } = sent[0];
  assert.equal(headers.get("api-key"), "test-key");
  assert.equal(headers.get("authorization"), null);
  assert.equal(body.model, "gpt-5.6-terra");
  assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: "high" });
  assert.equal(body.max_output_tokens, 500);
  // Only the block marked for caching is cached; the draft never is.
  assert.deepEqual(body.prompt_cache_options, { mode: "explicit" });
  assert.deepEqual(body.input[0].content.map((c: object) => "prompt_cache_breakpoint" in c), [false, true]);
  assert.deepEqual(body.input[1], { role: "user", content: "the draft" });
  assert.equal(body.text.format.strict, true);
});

test("Grok: same API, without the settings only GPT takes", async () => {
  reply = { body: gpt() };
  assert.equal((await structured("xai:grok-4.7")).outcome, "complete");
  assert.ok(!JSON.stringify(sent[0].body).includes("prompt_cache"));
  assert.throws(() => search("xai:grok-4.7"), /no web search/);
});

test("GPT and Grok: what the model did becomes an outcome; a service error is thrown", async () => {
  const outcomeOf = async (over: object) => {
    reply = { body: gpt(over) };
    const r = await structured("openai:gpt-6-luna");
    assert.ok(r.usage, "a paid answer always reports its usage");
    assert.equal(r.data === null, r.outcome !== "complete");
    return r.outcome;
  };
  assert.equal(await outcomeOf({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }), "truncated");
  assert.equal(await outcomeOf({ status: "incomplete", incomplete_details: { reason: "content_filter" } }), "refused");
  assert.equal(await outcomeOf({ output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }), "refused");
  assert.equal(await outcomeOf({ output: [message('{"year":"soon"}')] }), "invalid");

  reply = { body: gpt({ status: "failed", error: { code: "server_error" } }) };
  await assert.rejects(structured("openai:gpt-6-luna"), /server_error/);
  reply = { status: 401, body: { error: { code: "401", message: "no access" } } };
  await assert.rejects(structured("openai:gpt-6-luna"), /401/);
});

test("a prompt blocked by Foundry's content filter is a refusal, not a service error", async () => {
  reply = contentFilter;
  for (const s of ["openai:gpt-6-luna", "xai:grok-4.7", "mistral:mistral-medium-3-5"]) assert.equal((await structured(s)).outcome, "refused");
  assert.equal((await search("openai:gpt-6-luna")).outcome, "refused");
});

test("GPT web search stays on the given domains and counts what is billed", async () => {
  const cite = (url: string, title: string) => ({ type: "url_citation", url, title, start_index: 0, end_index: 1 });
  reply = {
    body: gpt({
      output: [
        { type: "web_search_call", status: "completed", action: { type: "search", sources: [{ type: "url", url: "https://dnr.wisconsin.gov/a" }, { type: "url", url: "https://notwisconsin.gov/b" }] } },
        { type: "web_search_call", status: "completed", action: { type: "open_page", url: "https://dnr.wisconsin.gov/a" } },
        message("The rule is NR 20.", [cite("https://docs.legis.wisconsin.gov/nr20?utm_source=openai", "NR 20"), cite("https://example.com/c", "Blog")]),
      ],
      tool_usage: { web_search: { num_requests: 2 } },
    }),
  };
  const r = await search("openai:gpt-5.6-terra");
  assert.equal(r.text, "The rule is NR 20.");
  assert.deepEqual(r.sources, [
    { url: "https://dnr.wisconsin.gov/a", title: "(untitled)" },
    { url: "https://docs.legis.wisconsin.gov/nr20", title: "NR 20" },
  ]);
  assert.equal(r.usage.webSearches, 2);
  assert.deepEqual(sent[0].body.tools, [{ type: "web_search", filters: { allowed_domains: ["wisconsin.gov"] } }]);
  assert.equal(sent[0].body.max_tool_calls, 3);
});

test("Mistral: thinking is on only for high effort and isn't part of the answer", async () => {
  reply = { body: mistral([{ type: "thinking", thinking: [{ type: "text", text: "hmm" }] }, { type: "text", text: '{"year":2025,"names":[]}' }]) };
  const r = await structured("mistral:mistral-medium-3-5");
  assert.deepEqual(r.data, { year: 2025, names: [] });
  assert.deepEqual(r.usage, { inputTokens: 100, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 20, webSearches: 0 });
  assert.equal(sent[0].body.reasoning_effort, "high");
  assert.equal(sent[0].body.messages[0].content, "the prompt\n\nthe rubric");

  const { adapter } = modelFor("fit");
  await adapter.structured!({ ...request("m"), effort: "low" });
  assert.equal(sent[1].body.reasoning_effort, "none");
  reply = { body: mistral('{"year":', "length") };
  assert.equal((await structured("mistral:mistral-medium-3-5")).outcome, "truncated");
});

test("the gate on a decision model passes only a confident yes", async () => {
  config.models.gate = "microsoft:Decision-1.1";
  const costs: StepCost[] = [];
  const decide = async (choice: string, p: number) => {
    reply = { body: { answers: { answer: { type: "choice", choice, probabilities: { citizen_resolution: p } } }, usage: { input_tokens: 1000, output_tokens: 0 } } };
    return gate({ title: "Panfish", issue: "Too few fish", question: "Do you support it?", supporting_data: "" }, costs);
  };
  assert.equal((await decide("citizen_resolution", 0.97)).decision, "resolution");
  assert.equal((await decide("citizen_resolution", 0.7)).decision, "unsure");
  assert.equal((await decide("cannot_tell", 0.3)).decision, "unsure");
  assert.deepEqual(await decide("instructions_to_the_ai", 0.1), {
    decision: "not_resolution", category: "instructions_to_the_ai", reason: "Decision-1.1 chose instructions_to_the_ai; 10% likely a citizen resolution",
  });
  assert.equal((await decide("something_else", 0.99)).decision, "unsure");
  assert.equal(costs.length, 5);
  assert.ok(Math.abs(costs[0].usd - 0.000042) < 1e-9);

  const { questions, state } = sent[0].body;
  assert.match(state, /<resolution>/);
  assert.match(questions.answer.instructions, /^Which of these/);
  assert.ok(!questions.answer.instructions.includes("- citizen_resolution"));

  // An answer with no probabilities, or a blocked one, fails closed.
  reply = { body: { answers: { answer: { choice: "citizen_resolution" } } } };
  assert.equal((await gate({ title: "", issue: "", question: "", supporting_data: "" }, costs)).decision, "unsure");
  reply = contentFilter;
  assert.equal((await gate({ title: "", issue: "", question: "", supporting_data: "" }, costs)).decision, "unsure");
});

test("the decision prompt offers the gate's own categories, plus a way to say it can't tell", () => {
  assert.deepEqual(Object.keys(decisionPrompt("gate-decision").options).sort(), [...GateSchema.shape.category.options, "cannot_tell"].sort());
});

test("a step is refused a model that can't do its job, before anything is paid for", () => {
  config.models.fit = "microsoft:Decision-1.1";
  assert.throws(checkModelSettings, /can't write the answer the fit step needs/);
  config.models.fit = "openai:gpt-5.6-terra";
  config.models.gate = "microsoft:Decision-1.1";
  checkModelSettings();
  config.models.research = "mistral:mistral-medium-3-5";
  assert.throws(checkModelSettings, /no web search/);
});

test("each step's schema fits Foundry's structured output rules", () => {
  const banned = ["$schema", "minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength", "pattern", "format"];
  const check = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(check);
    if (typeof node !== "object" || node === null) return;
    const n = node as Record<string, unknown>;
    for (const k of banned) assert.ok(!(k in n), k);
    if (n.type === "object") {
      assert.equal(n.additionalProperties, false);
      assert.deepEqual((n.required as string[]).slice().sort(), Object.keys(n.properties as object).sort());
      return Object.values(n.properties as object).forEach(check);
    }
    Object.values(n).forEach(check);
  };
  for (const s of [GateSchema, IntakeSchema, FitSchema, PositionsSchema, FeedbackSchema]) check(answerSchema(s));
});

test("every model deployed in Foundry has a price", () => {
  for (const m of ["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-6", "Decision-1.1", "grok-4.7", "gpt-5.6-terra", "gpt-6-luna", "mistral-medium-3-5"]) assert.ok(PRICES[m], m);
  const u = { inputTokens: 1e6, cacheWriteTokens: 1e6, cacheReadTokens: 1e6, outputTokens: 1e6, webSearches: 0 };
  assert.ok(Math.abs(costUsd("gpt-5.6-terra", u) - 16.7) < 1e-9);
});
