import { fit, gate, intake, priorPositions, research, writer } from "./steps";
import type { Feedback, Gate, Intake, Positions, PriorMatch, StepCost } from "./schemas";
import { CheckResult, LIMITS, ResolutionInput, runChecks } from "../lib/checks";
import { citationUrl } from "../lib/citations";
import { withinFiveYears } from "../lib/positions";
import { checkModelSettings } from "../models";

export interface ReviewResult {
  feedback: Feedback | null;
  checks: CheckResult[];
  suggestedChecks: CheckResult[];
  priorPositions: PriorMatch[];
  gate: Gate;
  intake: Intake | null;
  notAResolution: boolean;
  costs: StepCost[];
  totalUsd: number;
}

/**
 * Fixed pipeline: checks -> gate -> intake -> (rubric fit || prior positions || rules research) -> writer.
 * The gate and intake must both agree the text is a resolution before any analysis runs.
 * Each step's provider and model are set by app settings; see lib/config.ts and models/index.ts.
 * Pass your own `costs` array to see what was spent even when this throws.
 */
export async function reviewResolution(input: ResolutionInput, costs: StepCost[] = []): Promise<ReviewResult> {
  checkModelSettings();
  const checks = runChecks(input);

  const g = await gate(input, costs);
  const stop = (intakeData: Intake | null): ReviewResult => ({
    feedback: null, checks, suggestedChecks: [], priorPositions: [], gate: g, intake: intakeData, notAResolution: true, costs, totalUsd: totalUsd(costs),
  });
  if (g.decision !== "resolution") return stop(null);

  const i = await intake(input, costs);
  if (!i.is_resolution) return stop(i);

  // Wait for all three even if one fails, so the cost of the others is counted.
  const [f, p, r] = await Promise.allSettled([fit(input, i, checks, costs), priorPositions(input, i, costs), research(i, costs)]);
  if (f.status === "rejected") throw f.reason;
  if (p.status === "rejected") throw p.reason;
  if (r.status === "rejected") throw r.reason;
  const prior = annotate(p.value);

  const written = await writer(input, checks, i, f.value, { matches: prior }, r.value.notes, costs);

  const { urls } = r.value;
  const feedback = {
    ...written,
    applicable_rules: written.applicable_rules.map((a) => ({ ...a, url: citationUrl(a.citation, a.url, urls) })),
  };
  // A WCC position on the same issue within five years is a hard rejection rule, so enforce it in code.
  if (prior.some((m) => m.similarity === "same" && m.within_five_years)) feedback.verdict = "likely_rejected";

  return {
    feedback,
    checks,
    suggestedChecks: runChecks(feedback.suggested),
    priorPositions: prior,
    gate: g,
    intake: i,
    notAResolution: false,
    costs,
    totalUsd: totalUsd(costs),
  };
}

/** Adds the five-year window, and holds "same" to its definition: a position on another lake isn't a position on this one. */
export function annotate(p: Positions): PriorMatch[] {
  return p.matches
    .map(({ place, ...m }) => ({
      ...m,
      similarity: m.similarity === "same" && place !== "same_place" ? ("similar" as const) : m.similarity,
      within_five_years: withinFiveYears(m.year),
    }))
    .sort((a, b) => rank(a.similarity) - rank(b.similarity) || b.year - a.year);
}
const rank = (s: string) => ({ same: 0, similar: 1, related: 2 })[s] ?? 3;
export const totalUsd = (c: StepCost[]) => c.reduce((a, b) => a + b.usd, 0);
export { LIMITS };
