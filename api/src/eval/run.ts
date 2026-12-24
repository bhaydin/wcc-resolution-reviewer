/**
 * Scores the reviewer against resolutions with known review outcomes.
 *
 *   node dist/src/eval/run.js <cases.jsonl> [--sample N] [--limit N] [--max-usd 3] [--out results.jsonl] [--prior-only] [--yes]
 *
 * Each line: {id, year, outcome: "approved"|"rejected"|"not_resolution", title, issue, question, supporting_data}.
 * "not_resolution" cases test the gate: they must be stopped before any analysis.
 * The real test set holds citizens' resolutions, so it lives outside this public repo.
 * Calls Foundry for real and costs money: about $0.50 per case, or about $0.12 with --prior-only.
 *
 * Cost guards, so evals don't run casually:
 * - Without --yes it only prints the plan and the worst-case cost, and calls nothing.
 * - --sample N picks N cases spread evenly across the outcomes, for a cheap smoke run.
 * - --prior-only runs just the gate, intake and prior-positions steps, and reports what they found without a verdict.
 * - --max-usd (default 3) is a hard cap: the run stops before a case that could pass it.
 * - It refuses to run in CI. Run it by hand when prompts, rubric or models change.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { StepCost } from "../pipeline/schemas";

interface Case {
  id: string;
  year: number;
  outcome: "approved" | "rejected" | "not_resolution";
  title: string;
  issue: string;
  question: string;
  supporting_data: string;
  note?: string;
}

const PRIOR_ONLY = process.argv.includes("--prior-only");
// Full review: the highest seen so far is $0.73. Prior only: about 32K uncached tokens in, plus the 8K output limit.
const WORST_CASE_USD_PER_CASE = PRIOR_ONLY ? 0.2 : 0.75;

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node dist/src/eval/run.js <cases.jsonl> [--sample N] [--limit N] [--max-usd 3] [--out file] [--prior-only] [--yes]");
  if (process.env.CI) throw new Error("Evals call paid models and are run by hand, never in CI.");
  const all: Case[] = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const sample = arg("--sample");
  const limit = Number(arg("--limit", String(all.length)));
  const cases = (sample ? stratified(all, Number(sample)) : all).slice(0, limit);
  const maxUsd = Number(arg("--max-usd", "3"));
  const out = arg("--out", "eval-results.jsonl")!;

  const worst = cases.length * WORST_CASE_USD_PER_CASE;
  const counts = ["approved", "rejected", "not_resolution"].map((o) => `${cases.filter((c) => c.outcome === o).length} ${o}`).join(", ");
  console.log(`${cases.length} cases (${counts}). Worst case about $${worst.toFixed(2)}; cap $${maxUsd.toFixed(2)}.`);
  if (worst > maxUsd) console.log(`The cap will stop the run after about ${Math.floor(maxUsd / WORST_CASE_USD_PER_CASE)} cases. Raise --max-usd to run them all.`);
  if (!process.argv.includes("--yes")) {
    console.log("Nothing was run. Add --yes to call the models and spend the money.");
    return;
  }

  // Review each case as of its own hearing year, so that year's own positions don't count against it.
  const years = new Set(cases.map((c) => c.year));
  if (years.size !== 1) throw new Error("Run one hearing year per file.");
  process.env.HEARING_YEAR = String([...years][0]);
  const { annotate, reviewResolution, totalUsd } = await import("../pipeline");
  const { gate, intake, priorPositions } = await import("../pipeline/steps");

  let spent = 0;
  const rows: Record<string, unknown>[] = [];
  for (const c of cases) {
    if (spent + WORST_CASE_USD_PER_CASE > maxUsd) {
      console.log(`stopping: spent $${spent.toFixed(2)}; another case could pass the $${maxUsd} cap`);
      break;
    }
    const started = Date.now();
    const costs: StepCost[] = [];
    try {
      if (PRIOR_ONLY) {
        const g = await gate(c, costs);
        const facts = g.decision === "resolution" ? await intake(c, costs) : null;
        const prior = facts?.is_resolution ? annotate(await priorPositions(c, facts, costs)) : [];
        const found = !facts?.is_resolution ? "gated" : prior.some((p) => p.similarity === "same" && p.within_five_years) ? "blocked" : "not_blocked";
        rows.push({ id: c.id, outcome: c.outcome, found, prior, steps: costs });
        console.log(`${c.id} ${c.outcome.padEnd(8)} -> ${found.padEnd(11)} $${totalUsd(costs).toFixed(3)}`);
        continue;
      }
      const r = await reviewResolution(c, costs);
      const verdict = r.notAResolution ? "not_a_resolution" : r.feedback!.verdict;
      // Agreement: non-resolutions must be gated; a real resolution must never be gated; an approved case
      // shouldn't be called likely_rejected; a rejected one shouldn't be called likely_to_advance.
      const agrees =
        c.outcome === "not_resolution"
          ? verdict === "not_a_resolution"
          : verdict !== "not_a_resolution" && (c.outcome === "approved" ? verdict !== "likely_rejected" : verdict !== "likely_to_advance");
      rows.push({
        id: c.id,
        outcome: c.outcome,
        verdict,
        agrees,
        usd: r.totalUsd,
        models: Object.fromEntries(costs.map((x) => [x.step, x.model])),
        seconds: (Date.now() - started) / 1000,
        gate: r.gate,
        summary: r.feedback?.summary,
        improvements: r.feedback?.improvements,
        prior: r.priorPositions.filter((p) => p.similarity !== "related"),
        steps: costs,
        rules: r.feedback?.applicable_rules,
        failedChecks: r.checks.filter((x) => !x.ok),
      });
      console.log(`${agrees ? "ok  " : "MISS"} ${c.id} ${c.outcome.padEnd(8)} -> ${verdict.padEnd(17)} $${r.totalUsd.toFixed(3)}`);
    } catch (e) {
      rows.push({ id: c.id, outcome: c.outcome, error: String(e) });
      console.log(`ERR  ${c.id} ${String(e)}`);
    } finally {
      spent += totalUsd(costs);
    }
  }
  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

  if (PRIOR_ONLY) {
    console.log(`$${spent.toFixed(2)} spent, details: ${out}`);
    return;
  }

  const scored = rows.filter((r) => "verdict" in r);
  const tally = (o: string, v: string) => scored.filter((r) => r.outcome === o && r.verdict === v).length;
  console.log(`\n${scored.filter((r) => r.agrees).length}/${scored.length} agree with the review outcome, $${spent.toFixed(2)} spent`);
  console.log("outcome          advance  needs_work  rejected  gated");
  for (const o of ["approved", "rejected", "not_resolution"]) {
    if (!scored.some((r) => r.outcome === o)) continue;
    console.log(
      `${o.padEnd(16)} ${String(tally(o, "likely_to_advance")).padStart(7)}  ${String(tally(o, "needs_work")).padStart(10)}  ${String(tally(o, "likely_rejected")).padStart(8)}  ${String(tally(o, "not_a_resolution")).padStart(5)}`,
    );
  }
  console.log(`details: ${out}`);
}

/** Up to n cases, taken in turn from each outcome and spread evenly through each outcome's list. */
function stratified(all: Case[], n: number): Case[] {
  const groups = ["approved", "rejected", "not_resolution"].map((o) => all.filter((c) => c.outcome === o)).filter((g) => g.length);
  const picked: Case[] = [];
  const share = groups.map((g, i) => Math.min(g.length, Math.floor(n / groups.length) + (i < n % groups.length ? 1 : 0)));
  // Hand any share a small group can't use to the others.
  let spare = n - share.reduce((a, b) => a + b, 0);
  for (let i = 0; spare > 0 && i < groups.length; i++) {
    const add = Math.min(spare, groups[i].length - share[i]);
    share[i] += add;
    spare -= add;
  }
  groups.forEach((g, i) => {
    for (let k = 0; k < share[i]; k++) picked.push(g[Math.floor((k * g.length) / share[i])]);
  });
  return picked;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
