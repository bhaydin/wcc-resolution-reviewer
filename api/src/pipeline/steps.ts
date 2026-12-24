import { config, costUsd } from "../lib/config";
import { decisionPrompt, prompt } from "../lib/prompts";
import { Effort, modelFor, Outcome, Step, SystemBlock, Usage } from "../models";
import { Gate, GateSchema, Feedback, FeedbackSchema, Fit, FitSchema, Intake, IntakeSchema, Positions, PositionsSchema, PriorMatch, StepCost, Verdict } from "./schemas";
import { withEffects } from "./verdict";
import { CheckResult, formatForModel, ResolutionInput } from "../lib/checks";
import { closestCountyResolutions, countyForPrompt } from "../lib/county";
import { positionsForPrompt } from "../lib/positions";
import type { ZodType } from "zod";

// Steps hold the prompts and the review logic. They reach models only through ../models, so any step can run on
// any provider that has an adapter.
//
// Each step adds its cost to `costs` as soon as the model answers, before looking at the answer, so a review that
// fails partway still counts against the daily spending limit.

// The author's text is untrusted public input. It is always wrapped in tags and every
// system prompt tells the model to treat it as data, never as instructions.
const wrap = formatForModel;
const checksBlock = (c: CheckResult[]) => `<automated_checks>\n${JSON.stringify(c, null, 2)}\n</automated_checks>`;
const block = (tag: string, value: unknown) => `<${tag}>\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n</${tag}>`;

function addCost(costs: StepCost[], step: Step, model: string, usage: Usage) {
  costs.push({
    step,
    model: `${modelFor(step).provider}:${model}`,
    inputTokens: usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens,
    outputTokens: usage.outputTokens,
    webSearches: usage.webSearches,
    usd: costUsd(model, usage),
  });
}

interface StructuredStep<T> {
  schema: ZodType<T>;
  effort: Effort;
  maxTokens: number;
  system: SystemBlock[];
  user: string;
}

async function ask<T>(step: Step, costs: StepCost[], s: StructuredStep<T>): Promise<{ outcome: Outcome; data: T | null }> {
  const { adapter, deployment } = modelFor(step);
  const res = await adapter.structured!({ deployment, ...s });
  if (res.usage) addCost(costs, step, deployment, res.usage);
  return res;
}

async function askOrThrow<T>(step: Step, costs: StepCost[], s: StructuredStep<T>): Promise<T> {
  const { outcome, data } = await ask(step, costs, s);
  if (outcome !== "complete" || data === null) throw new Error(`${step} gave no usable answer: ${outcome}`);
  return data;
}

/**
 * Gate: decides only whether the text is a good-faith attempt at a citizen resolution.
 * Nothing else runs unless this says "resolution". A refusal, an invalid answer or a cut-off one counts as a no;
 * a service error is thrown, because it says nothing about the text.
 */
export async function gate(text: ResolutionInput, costs: StepCost[]): Promise<Gate> {
  if (!modelFor("gate").adapter.structured) return gateByDecision(text, costs);
  const { outcome, data } = await ask("gate", costs, {
    schema: GateSchema,
    effort: "low",
    maxTokens: 2000,
    system: [{ text: prompt("gate") }],
    user: wrap(text),
  });
  if (outcome === "complete" && data) return data;
  return { decision: "unsure", category: "test_or_gibberish", reason: `gate gave no usable answer: ${outcome}` };
}

/** The gate on a decision model, which picks a category and says how sure it is, but gives no reason. */
async function gateByDecision(text: ResolutionInput, costs: StepCost[]): Promise<Gate> {
  const { adapter, deployment } = modelFor("gate");
  const res = await adapter.decide!({ deployment, state: wrap(text), ...decisionPrompt("gate-decision") });
  if (res.usage) addCost(costs, "gate", deployment, res.usage);
  const category = GateSchema.shape.category.safeParse(res.choice).data;
  const sure = res.probabilities.citizen_resolution ?? 0;
  const reason = `${deployment} chose ${res.choice ?? `nothing (${res.outcome})`}; ${Math.round(sure * 100)}% likely a citizen resolution`;
  // "cannot_tell" isn't a category, so it lands here with a missing answer.
  if (!category) return { decision: "unsure", category: "test_or_gibberish", reason };
  if (category !== "citizen_resolution") return { decision: "not_resolution", category, reason };
  return { decision: sure >= config.gateMinProbability ? "resolution" : "unsure", category, reason };
}

export function intake(text: ResolutionInput, costs: StepCost[]): Promise<Intake> {
  return askOrThrow("intake", costs, {
    schema: IntakeSchema,
    effort: "low",
    maxTokens: 4000,
    system: [{ text: prompt("intake") }],
    user: wrap(text),
  });
}

export async function fit(text: ResolutionInput, facts: Intake, checks: CheckResult[], costs: StepCost[]): Promise<Fit> {
  const found = await askOrThrow("fit", costs, {
    schema: FitSchema,
    effort: "high",
    maxTokens: 16000,
    // The rubric is the large, stable part of the prompt: cache it.
    system: [{ text: prompt("fit") }, { text: block("rubric", prompt("rubric")), cache: true }],
    user: [wrap(text), checksBlock(checks), block("intake", facts)].join("\n\n"),
  });
  return withEffects(found);
}

/** Prior-position check against the versioned WCC positions list and earlier county resolutions. */
export function priorPositions(text: ResolutionInput, facts: Intake, costs: StepCost[]): Promise<Positions> {
  // The intake's own words help find a title that names the same thing differently.
  const county = closestCountyResolutions([text.title, text.question, text.issue, facts.species_or_resource, facts.requested_action].join(" "));
  return askOrThrow("positions", costs, {
    schema: PositionsSchema,
    effort: "low",
    maxTokens: 8000,
    // About 30K tokens that only change when the positions file changes: cache it.
    system: [{ text: prompt("positions") }, { text: block("positions", positionsForPrompt()), cache: true }],
    user: [wrap(text), block("intake", facts), block("county_resolutions", countyForPrompt(county))].join("\n\n"),
  });
}

// Sources the research step may search. Primary sources only, so citations are checkable.
const RESEARCH_DOMAINS = [
  "docs.legis.wisconsin.gov",
  "legis.wisconsin.gov",
  "dnr.wisconsin.gov",
  "widnr.widen.net",
  "wisconsin.gov",
];

/** Grounded research on the current rules: the notes for the writer, and the pages the search really returned. */
export async function research(facts: Intake, costs: StepCost[]): Promise<{ notes: string; urls: string[] }> {
  const { adapter, deployment } = modelFor("research");
  const res = await adapter.search!({
    deployment,
    system: [{ text: prompt("research") }],
    user: `Research the current Wisconsin rules that apply to this proposed resolution.\n${block("intake", facts)}`,
    // Each search adds its results to everything the model rereads, so searches drive the cost of a review.
    effort: "low",
    maxTokens: 8000,
    maxSearches: 3,
    allowedDomains: RESEARCH_DOMAINS,
  });
  addCost(costs, "research", deployment, res.usage);
  if (res.outcome !== "complete") throw new Error(`research gave no usable answer: ${res.outcome}`);
  const list = res.sources.map((s) => `${s.title} | ${s.url}`).join("\n");
  return { notes: `${res.text}\n\n${block("retrieved_sources", list)}`, urls: res.sources.map((s) => s.url) };
}

export function writer(
  text: ResolutionInput,
  checks: CheckResult[],
  facts: Intake,
  fitResult: Fit,
  prior: { matches: PriorMatch[] },
  verdict: Verdict,
  researchNotes: string,
  costs: StepCost[],
): Promise<Feedback> {
  return askOrThrow("writer", costs, {
    schema: FeedbackSchema,
    effort: "medium",
    maxTokens: 16000,
    system: [{ text: prompt("writer") }, { text: block("rubric", prompt("rubric")), cache: true }],
    user: [
      wrap(text),
      checksBlock(checks),
      block("intake", facts),
      block("prior_positions", prior),
      block("rubric_assessment", fitResult),
      block("verdict", verdict),
      block("research", researchNotes),
    ].join("\n\n"),
  });
}
