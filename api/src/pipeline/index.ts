import { fit, intake, priorPositions, research, writer } from "./steps";
import type { Feedback, Intake, Positions, StepCost } from "./schemas";
import { CheckResult, LIMITS, ResolutionInput, runChecks } from "../lib/checks";
import { withinFiveYears } from "../lib/positions";

export interface PriorMatch {
  year: number;
  question_no: string;
  position: string;
  question: string;
  similarity: "same" | "similar" | "related";
  explanation: string;
  within_five_years: boolean;
}

export interface ReviewResult {
  feedback: Feedback | null;
  checks: CheckResult[];
  suggestedChecks: CheckResult[];
  priorPositions: PriorMatch[];
  intake: Intake;
  notAResolution: boolean;
  costs: StepCost[];
  totalUsd: number;
}

/**
 * Fixed pipeline: checks -> intake -> (rubric fit || prior positions || rules research) -> writer.
 * Each step's model is set by app settings; see lib/config.ts.
 */
export async function reviewResolution(input: ResolutionInput): Promise<ReviewResult> {
  const costs: StepCost[] = [];
  const checks = runChecks(input);

  const i = await intake(input);
  costs.push(i.cost);
  if (!i.data.is_resolution) {
    return { feedback: null, checks, suggestedChecks: [], priorPositions: [], intake: i.data, notAResolution: true, costs, totalUsd: sum(costs) };
  }

  const [f, p, r] = await Promise.all([fit(input, i.data, checks), priorPositions(input, i.data), research(i.data)]);
  costs.push(f.cost, p.cost, r.cost);
  const prior = annotate(p.data);

  const w = await writer(input, checks, i.data, f.data, { matches: prior }, r.notes);
  costs.push(w.cost);

  // A WCC position on the same issue within five years is a hard rejection rule, so enforce it in code.
  const feedback = { ...w.data };
  if (prior.some((m) => m.similarity === "same" && m.within_five_years)) feedback.verdict = "likely_rejected";

  return {
    feedback,
    checks,
    suggestedChecks: runChecks(feedback.suggested),
    priorPositions: prior,
    intake: i.data,
    notAResolution: false,
    costs,
    totalUsd: sum(costs),
  };
}

function annotate(p: Positions): PriorMatch[] {
  return p.matches
    .map((m) => ({ ...m, within_five_years: withinFiveYears(m.year) }))
    .sort((a, b) => rank(a.similarity) - rank(b.similarity) || b.year - a.year);
}
const rank = (s: string) => ({ same: 0, similar: 1, related: 2 })[s] ?? 3;
const sum = (c: StepCost[]) => c.reduce((a, b) => a + b.usd, 0);
export { LIMITS };
