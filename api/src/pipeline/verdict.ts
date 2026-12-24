import type { CheckResult } from "../lib/checks";
import type { Feedback, Fit, PriorMatch, Verdict } from "./schemas";

const SEVERITY: Record<Verdict, number> = { likely_to_advance: 0, needs_work: 1, likely_rejected: 2 };
const worse = (a: Verdict, b: Verdict) => (SEVERITY[b] > SEVERITY[a] ? b : a);

/** A WCC position on the same issue within five years is a hard rejection rule. */
export const blocks = (m: PriorMatch) => m.source === "wcc_position" && m.similarity === "same" && m.within_five_years;

const REJECTS: ReadonlySet<Fit["problems"][number]["kind"]> = new Set(["out_of_scope", "wcc_internal_business", "attacks_or_disparages", "nothing_to_vote_on"]);

/** Which problems reject a resolution is a rule, not the model's call, so the effect follows from the kind. */
export const withEffects = (fit: Fit): Fit => ({
  ...fit,
  problems: fit.problems.map((p) => ({ ...p, effect: REJECTS.has(p.kind) ? "reject" : "send_back" })),
});

/**
 * The verdict before any research: rejected if a rejection rule applies, "needs work" if there is something the review
 * team would send back, and otherwise likely to advance. Worked out in code so the same findings always give the same answer.
 */
export function startingVerdict(fit: Fit, checks: CheckResult[], prior: PriorMatch[]): Verdict {
  if (prior.some(blocks) || fit.problems.some((p) => p.effect === "reject")) return "likely_rejected";
  // The online form won't take a part that is over its limit.
  const tooLong = checks.some((c) => c.kind === "length" && !c.ok);
  return tooLong || fit.problems.length || prior.some((m) => m.needs_whats_new) ? "needs_work" : "likely_to_advance";
}

/** The writer may lower the verdict on what the research found, never raise it. "Must fix" and "ready" can't both be true. */
export function settle(written: Feedback, start: Verdict): Feedback {
  const verdict = worse(start, written.verdict);
  if (verdict !== "likely_to_advance") return { ...written, verdict };
  return { ...written, verdict, improvements: written.improvements.map((i) => (i.priority === "must" ? { ...i, priority: "should" as const } : i)) };
}
