/**
 * Scores the reviewer against resolutions with known review outcomes.
 *
 *   node dist/src/eval/run.js <cases.jsonl> [--ids a,b] [--sample N] [--limit N] [--max-usd 3] [--out results.jsonl] [--only gate|fit,prior] [--models fit=xai:grok-4.7] [--yes]
 *
 * Each line: {id, year, outcome: "approved"|"rejected"|"not_resolution", title, issue, question, supporting_data}.
 * "not_resolution" cases test the gate: they must be stopped before any analysis.
 * The real test set holds citizens' resolutions, so it lives outside this public repo.
 * Calls Foundry for real and costs money: about $0.50 per case, or about $0.10 for each part named with --only.
 *
 * Cost guards, so evals don't run casually:
 * - Without --yes it only prints the plan and the worst-case cost, and calls nothing.
 * - --ids picks cases by id. --sample N picks N cases spread evenly across the outcomes, for a cheap smoke run.
 * - --only gate runs just the gate, for a small fraction of a cent.
 * - --only fit runs just the gate, intake and rubric steps. --only prior swaps the rubric for the prior-positions step.
 *   --only fit,prior runs both. The verdict is then the one the writer would start from, before any research.
 * - --max-usd (default 3) is a hard cap: the run stops before a case that could pass it.
 * - --models tries other models without touching any setting: --models fit=openai:gpt-5.6-terra,gate=microsoft:Decision-1.1.
 *   "all" sets every step, and a step named after it overrides that.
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

function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const ONLY = arg("--only")?.split(",");
const GATE_ONLY = ONLY?.join() === "gate";
// Full review: the highest seen so far is $0.73. Prior: about 35K uncached tokens in, plus the 8K output limit.
// Fit: about 7K uncached tokens in, plus the 16K output limit. Gate: the longest draft in, plus the 2K output limit.
const WORST_CASE_USD_PER_CASE = GATE_ONLY ? 0.04 : ONLY ? (ONLY.includes("fit") ? 0.4 : 0) + (ONLY.includes("prior") ? 0.2 : 0) : 0.75;

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node dist/src/eval/run.js <cases.jsonl> [--ids a,b] [--sample N] [--limit N] [--max-usd 3] [--out file] [--only gate|fit,prior] [--models step=provider:deployment,...] [--yes]");
  if (ONLY && !GATE_ONLY && ONLY.some((p) => p !== "fit" && p !== "prior")) throw new Error("--only takes gate, fit, prior, or fit,prior");
  if (process.env.CI) throw new Error("Evals call paid models and are run by hand, never in CI.");
  const models = modelSettings(arg("--models"));
  const ids = arg("--ids")?.split(",");
  const all = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Case).filter((c) => !ids || ids.includes(c.id));
  const sample = arg("--sample");
  const limit = Number(arg("--limit", String(all.length)));
  const cases = (sample ? stratified(all, Number(sample)) : all).slice(0, limit);
  const maxUsd = Number(arg("--max-usd", "3"));
  const out = arg("--out", "eval-results.jsonl")!;

  const worst = cases.length * WORST_CASE_USD_PER_CASE;
  const counts = ["approved", "rejected", "not_resolution"].map((o) => `${cases.filter((c) => c.outcome === o).length} ${o}`).join(", ");
  console.log(`${cases.length} cases (${counts}). Worst case about $${worst.toFixed(2)}; cap $${maxUsd.toFixed(2)}.`);
  for (const [setting, model] of Object.entries(models)) console.log(`  ${setting}=${model}`);
  if (worst > maxUsd) console.log("The run stops before any case that could pass the cap, so it may not reach them all.");
  if (!process.argv.includes("--yes")) {
    console.log("Nothing was run. Add --yes to call the models and spend the money.");
    return;
  }

  // Review each case as of its own hearing year, so that year's own positions don't count against it.
  const years = new Set(cases.map((c) => c.year));
  if (years.size !== 1) throw new Error("Run one hearing year per file.");
  process.env.HEARING_YEAR = String([...years][0]);
  Object.assign(process.env, models); // before config loads
  const { annotate, reviewResolution, totalUsd } = await import("../pipeline");
  const { fit, gate, intake, priorPositions } = await import("../pipeline/steps");
  const { startingVerdict } = await import("../pipeline/verdict");
  const { runChecks } = await import("../lib/checks");

  /** Runs the parts named with --only and works out the verdict the writer would start from. */
  async function partial(c: Case, costs: StepCost[]) {
    const checks = runChecks(c);
    const g = await gate(c, costs);
    if (GATE_ONLY) return { verdict: g.decision === "resolution" ? "passed" : "not_a_resolution", gate: g };
    const facts = g.decision === "resolution" ? await intake(c, costs) : null;
    if (!facts?.is_resolution) return { verdict: "not_a_resolution", gate: g };
    const rubric = ONLY!.includes("fit") ? await fit(c, facts, checks, costs) : null;
    const prior = ONLY!.includes("prior") ? annotate(await priorPositions(c, facts, costs)) : [];
    const verdict = startingVerdict(rubric ?? { rubric_findings: [], mission_fit: "", problems: [] }, checks, prior);
    return { verdict, problems: rubric?.problems, findings: rubric?.rubric_findings, prior };
  }

  async function full(c: Case, costs: StepCost[]) {
    const r = await reviewResolution(c, costs);
    return {
      verdict: r.notAResolution ? "not_a_resolution" : r.feedback!.verdict,
      gate: r.gate,
      summary: r.feedback?.summary,
      improvements: r.feedback?.improvements,
      prior: r.priorPositions.filter((p) => p.similarity !== "related"),
      rules: r.feedback?.applicable_rules,
      failedChecks: r.checks.filter((x) => !x.ok),
    };
  }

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
      const r = await (ONLY ? partial(c, costs) : full(c, costs));
      // Flat wrong: a non-resolution that got through, a real one that was stopped, an approved one called
      // likely_rejected, or a rejected one called likely_to_advance.
      const wrong =
        c.outcome === "not_resolution"
          ? r.verdict !== "not_a_resolution"
          : r.verdict === "not_a_resolution" || r.verdict === (c.outcome === "approved" ? "likely_rejected" : "likely_to_advance");
      const usd = totalUsd(costs);
      rows.push({
        id: c.id,
        outcome: c.outcome,
        wrong,
        usd,
        seconds: (Date.now() - started) / 1000,
        models: Object.fromEntries(costs.map((x) => [x.step, x.model])),
        steps: costs,
        ...r,
      });
      console.log(`${wrong ? "MISS" : "    "} ${c.id.padEnd(11)} ${c.outcome.padEnd(8)} -> ${r.verdict.padEnd(17)} $${usd.toFixed(3)}`);
    } catch (e) {
      rows.push({ id: c.id, outcome: c.outcome, error: String(e) });
      console.log(`ERR  ${c.id} ${String(e)}`);
    } finally {
      spent += totalUsd(costs);
    }
  }
  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

  const scored = rows.filter((r) => "verdict" in r);
  if (GATE_ONLY) {
    console.log(`\n${scored.filter((r) => r.wrong).length} of ${scored.length} wrong, $${spent.toFixed(4)} spent. details: ${out}`);
    return;
  }
  const tally = (o: string, v: string) => scored.filter((r) => r.outcome === o && r.verdict === v).length;
  console.log(`\n${scored.filter((r) => r.wrong).length} of ${scored.length} flat wrong, $${spent.toFixed(2)} spent. "needs_work" never counts as wrong, so read the table too:`);
  console.log("outcome          advance  needs_work  rejected  gated");
  for (const o of ["approved", "rejected", "not_resolution"]) {
    if (!scored.some((r) => r.outcome === o)) continue;
    console.log(
      `${o.padEnd(16)} ${String(tally(o, "likely_to_advance")).padStart(7)}  ${String(tally(o, "needs_work")).padStart(10)}  ${String(tally(o, "likely_rejected")).padStart(8)}  ${String(tally(o, "not_a_resolution")).padStart(5)}`,
    );
  }
  console.log(`details: ${out}`);
}

/** "all=xai:grok-4.7,research=openai:gpt-6-luna" -> the MODEL_<STEP> settings it stands for. */
function modelSettings(value: string | undefined): Record<string, string> {
  const steps = ["gate", "intake", "fit", "research", "positions", "writer"];
  const settings: Record<string, string> = {};
  for (const pair of value?.split(",") ?? []) {
    const [step, model] = pair.split("=");
    if (!model || (step !== "all" && !steps.includes(step))) throw new Error(`--models: can't read "${pair}". Steps: all, ${steps.join(", ")}`);
    for (const s of step === "all" ? steps : [step]) settings[`MODEL_${s.toUpperCase()}`] = model;
  }
  return settings;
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
