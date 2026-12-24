import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type Anthropic from "@anthropic-ai/sdk";
import { foundry } from "../lib/llm";
import { config, costUsd } from "../lib/config";
import { prompt } from "../lib/prompts";
import { Gate, GateSchema, Feedback, FeedbackSchema, Fit, FitSchema, Intake, IntakeSchema, Positions, PositionsSchema, StepCost } from "./schemas";
import { CheckResult, formatForModel, ResolutionInput } from "../lib/checks";
import { positionsForPrompt } from "../lib/positions";

// The author's text is untrusted public input. It is always wrapped in tags and every
// system prompt tells the model to treat it as data, never as instructions.
const wrap = formatForModel;
const checksBlock = (c: CheckResult[]) => `<automated_checks>\n${JSON.stringify(c, null, 2)}\n</automated_checks>`;

function cost(step: string, model: string, usage: Anthropic.Usage): StepCost {
  const webSearches = usage.server_tool_use?.web_search_requests ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  // Cache writes bill at 1.25x input, cache reads at 0.1x input.
  const billedInput = usage.input_tokens + cacheWrite * 1.25 + cacheRead * 0.1;
  return {
    step,
    model,
    inputTokens: usage.input_tokens + cacheWrite + cacheRead,
    outputTokens: usage.output_tokens,
    webSearches,
    usd: costUsd(model, billedInput, usage.output_tokens, webSearches),
  };
}

function requireEndTurn(stop: string | null, step: string) {
  if (stop !== "end_turn") throw new Error(`${step} stopped early: ${stop}`);
}

/**
 * Gate: decides only whether the text is a good-faith attempt at a citizen resolution.
 * Nothing else runs unless this says "resolution". A refusal, schema failure or cut-off answer counts as a no; a service error is thrown.
 */
export async function gate(text: ResolutionInput): Promise<{ data: Gate; cost: StepCost | null }> {
  const model = config.models.gate;
  try {
    const res = await foundry().messages.parse({
      model,
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(GateSchema) },
      system: prompt("gate"),
      messages: [{ role: "user", content: wrap(text) }],
    });
    const c = cost("gate", model, res.usage);
    if (res.stop_reason !== "end_turn" || !res.parsed_output) {
      return { data: { decision: "unsure", category: "test_or_gibberish", reason: `gate stopped: ${res.stop_reason}` }, cost: c };
    }
    return { data: res.parsed_output, cost: c };
  } catch (err) {
    // A refusal or unparseable answer is a no. A service failure is an error, not a verdict on the text.
    if (err instanceof SyntaxError || /schema|parse|refus/i.test(String(err))) {
      return { data: { decision: "unsure", category: "test_or_gibberish", reason: "gate gave no usable answer" }, cost: null };
    }
    throw err;
  }
}

export async function intake(text: ResolutionInput): Promise<{ data: Intake; cost: StepCost }> {
  const model = config.models.intake;
  const res = await foundry().messages.parse({
    model,
    max_tokens: 4000,
    output_config: { effort: "low", format: zodOutputFormat(IntakeSchema) },
    system: prompt("intake"),
    messages: [{ role: "user", content: wrap(text) }],
  });
  requireEndTurn(res.stop_reason, "intake");
  return { data: res.parsed_output!, cost: cost("intake", model, res.usage) };
}

export async function fit(text: ResolutionInput, facts: Intake, checks: CheckResult[]): Promise<{ data: Fit; cost: StepCost }> {
  const model = config.models.fit;
  const res = await foundry().messages.parse({
    model,
    max_tokens: 16000,
    output_config: { effort: "high", format: zodOutputFormat(FitSchema) },
    system: [
      { type: "text", text: prompt("fit") },
      // The rubric is the large, stable part of the prompt: cache it.
      { type: "text", text: `<rubric>\n${prompt("rubric")}\n</rubric>`, cache_control: { type: "ephemeral" } },
    ],
    messages: [
      { role: "user", content: `${wrap(text)}\n\n${checksBlock(checks)}\n\n<intake>\n${JSON.stringify(facts, null, 2)}\n</intake>` },
    ],
  });
  requireEndTurn(res.stop_reason, "fit");
  return { data: res.parsed_output!, cost: cost("fit", model, res.usage) };
}

// Sources the research step may search. Primary sources only, so citations are checkable.
const RESEARCH_DOMAINS = [
  "docs.legis.wisconsin.gov",
  "legis.wisconsin.gov",
  "dnr.wisconsin.gov",
  "widnr.widen.net",
  "wisconsin.gov",
];

/** Grounded research. Foundry deployments hosted on Azure support the basic web_search_20250305 tool. */
export async function research(facts: Intake): Promise<{ notes: string; cost: StepCost }> {
  const model = config.models.research;
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content:
        `Research the current Wisconsin rules that apply to this proposed resolution.\n` +
        `<intake>\n${JSON.stringify(facts, null, 2)}\n</intake>`,
    },
  ];
  const total: Anthropic.Usage = {
    input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
    server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
  } as Anthropic.Usage;

  let res: Anthropic.Message | undefined;
  // A long search turn can pause; resume it a bounded number of times.
  for (let i = 0; i < 3; i++) {
    res = await foundry().messages.create({
      model,
      max_tokens: 16000,
      output_config: { effort: "medium" },
      system: prompt("research"),
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6, allowed_domains: RESEARCH_DOMAINS }],
      messages,
    });
    total.input_tokens += res.usage.input_tokens;
    total.output_tokens += res.usage.output_tokens;
    total.server_tool_use!.web_search_requests += res.usage.server_tool_use?.web_search_requests ?? 0;
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  requireEndTurn(res!.stop_reason, "research");

  // Keep the model's text plus the URLs it actually retrieved, so the writer can only cite real pages.
  const text = res!.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n");
  const urls = new Set<string>();
  for (const b of res!.content) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const r of b.content) urls.add(`${r.title} | ${r.url}`);
    }
  }
  const notes = `${text}\n\n<retrieved_sources>\n${[...urls].join("\n")}\n</retrieved_sources>`;
  return { notes, cost: cost("research", model, total) };
}

export async function writer(text: ResolutionInput, checks: CheckResult[], facts: Intake, fitResult: Fit, prior: Positions, researchNotes: string): Promise<{ data: Feedback; cost: StepCost }> {
  const model = config.models.writer;
  const res = await foundry().messages.parse({
    model,
    max_tokens: 16000,
    output_config: { effort: "medium", format: zodOutputFormat(FeedbackSchema) },
    system: [
      { type: "text", text: prompt("writer") },
      { type: "text", text: `<rubric>\n${prompt("rubric")}\n</rubric>`, cache_control: { type: "ephemeral" } },
    ],
    messages: [
      {
        role: "user",
        content:
          `${wrap(text)}\n\n${checksBlock(checks)}\n\n<intake>\n${JSON.stringify(facts, null, 2)}\n</intake>\n\n` +
          `<prior_positions>\n${JSON.stringify(prior, null, 2)}\n</prior_positions>\n\n` +
          `<rubric_assessment>\n${JSON.stringify(fitResult, null, 2)}\n</rubric_assessment>\n\n` +
          `<research>\n${researchNotes}\n</research>`,
      },
    ],
  });
  requireEndTurn(res.stop_reason, "writer");
  return { data: res.parsed_output!, cost: cost("writer", model, res.usage) };
}

/** Prior-position check against the versioned WCC positions list. */
export async function priorPositions(text: ResolutionInput, facts: Intake): Promise<{ data: Positions; cost: StepCost }> {
  const model = config.models.positions;
  const res = await foundry().messages.parse({
    model,
    max_tokens: 8000,
    output_config: { effort: "low", format: zodOutputFormat(PositionsSchema) },
    system: [
      { type: "text", text: prompt("positions") },
      // About 30K tokens that only change when the positions file changes: cache it.
      { type: "text", text: `<positions>\n${positionsForPrompt()}\n</positions>`, cache_control: { type: "ephemeral" } },
    ],
    messages: [{ role: "user", content: `${wrap(text)}\n\n<intake>\n${JSON.stringify(facts, null, 2)}\n</intake>` }],
  });
  requireEndTurn(res.stop_reason, "positions");
  return { data: res.parsed_output!, cost: cost("positions", model, res.usage) };
}
