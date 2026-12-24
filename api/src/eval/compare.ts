/**
 * Runs one step on several models with the same inputs, to pick the best model for that step.
 *
 *   node dist/src/eval/compare.js <cases.jsonl> --step fit --models claude-opus-5-5,openai:gpt-5.6-terra --dir <folder> --cap 15 [--ids a,b] [--repeat N] [--parallel 4] [--yes]
 *
 * The model the app uses for the step is the reference: its first answer is saved in <folder>/inputs.json and handed to
 * every model in the later steps. So run the steps in this order, with that model in the list each time: gate, intake,
 * fit, positions, research, writer.
 * Answers go to <folder>/<step>.jsonl. They quote citizens' resolutions, so keep the folder out of this public repo.
 *
 * Calls Foundry for real and costs money. Without --yes it only prints the plan. Every call is written to
 * <folder>/ledger.jsonl, and a call that could take the folder's total past --cap isn't made. Answers already on file
 * aren't bought again, so a stopped run can be started again.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../lib/checks";
import { citationUrl } from "../lib/citations";
import { config, costUsd } from "../lib/config";
import { modelFor, parseModelRef, Step } from "../models";
import { annotate, totalUsd } from "../pipeline";
import type { Fit, Intake, PriorMatch, StepCost } from "../pipeline/schemas";
import { fit, gate, intake, priorPositions, research, writer } from "../pipeline/steps";
import { settle, startingVerdict } from "../pipeline/verdict";
import { arg, Case, readCases } from "./cases";

/** The reference answers that later steps start from. */
interface Inputs {
  facts?: Intake;
  fit?: Fit;
  prior?: PriorMatch[];
  research?: { notes: string; urls: string[] };
}

interface Row {
  step: Step;
  model: string;
  id: string;
  run: number;
  outcome: Case["outcome"];
  seconds: number;
  usd: number;
  tokens?: { input: number; output: number; searches: number };
  /** One word for the tally: the verdict or decision this answer leads to. */
  result?: string;
  answer?: unknown;
  error?: string;
}

// The most each step can send and write in one review: generous input sizes, and the output limits set in steps.ts.
const MOST: Record<Step, { input: number; output: number; searches: number }> = {
  gate: { input: 6_000, output: 2_000, searches: 0 },
  intake: { input: 6_000, output: 4_000, searches: 0 },
  fit: { input: 12_000, output: 16_000, searches: 0 },
  positions: { input: 45_000, output: 8_000, searches: 0 },
  research: { input: 150_000, output: 8_000, searches: 3 },
  writer: { input: 30_000, output: 16_000, searches: 0 },
};

function worstUsd(step: Step, model: string): number {
  const m = MOST[step];
  return costUsd(parseModelRef(model).deployment, { inputTokens: m.input, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: m.output, webSearches: m.searches });
}

const readLines = <T>(file: string): T[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);

async function main() {
  const file = process.argv[2];
  const step = arg("--step") as Step;
  const models = arg("--models")?.split(",") ?? [];
  const dir = arg("--dir");
  const cap = Number(arg("--cap"));
  if (!file || !MOST[step] || !models.length || !dir || !(cap > 0)) {
    throw new Error("usage: node dist/src/eval/compare.js <cases.jsonl> --step gate|intake|fit|positions|research|writer --models a,provider:b --dir <folder> --cap <usd> [--ids a,b] [--repeat N] [--parallel 4] [--yes]");
  }
  if (process.env.CI) throw new Error("Evals call paid models and are run by hand, never in CI.");
  const cases = readCases(file);
  const repeat = Number(arg("--repeat", "1"));
  const parallel = Number(arg("--parallel", "4"));
  const reference = config.models[step];
  for (const m of models) {
    config.models[step] = m;
    modelFor(step); // throws if the model can't run this step
  }

  mkdirSync(dir, { recursive: true });
  const ledger = join(dir, "ledger.jsonl");
  const out = join(dir, `${step}.jsonl`);
  const inputsFile = join(dir, "inputs.json");
  const inputs: Record<string, Inputs> = existsSync(inputsFile) ? JSON.parse(readFileSync(inputsFile, "utf8")) : {};
  const done = new Set(readLines<Row>(out).filter((r) => !r.error).map((r) => `${r.model}|${r.id}|${r.run}`));
  let spent = readLines<{ usd: number }>(ledger).reduce((sum, r) => sum + r.usd, 0);
  let reserved = 0;
  let stopped = false;

  console.log(`${step}: ${models.length} models x ${cases.length} cases x ${repeat}. $${spent.toFixed(2)} of $${cap.toFixed(2)} already spent.`);
  if (!process.argv.includes("--yes")) {
    console.log("Nothing was run. Add --yes to call the models and spend the money.");
    return;
  }

  async function one(model: string, c: Case, run: number) {
    if (stopped || done.has(`${model}|${c.id}|${run}`)) return;
    const worst = worstUsd(step, model);
    if (spent + reserved + worst > cap) {
      stopped = true;
      console.log(`stopping: $${spent.toFixed(2)} spent, and another call could pass the $${cap} cap`);
      return;
    }
    reserved += worst;
    const costs: StepCost[] = [];
    const started = Date.now();
    const row: Row = { step, model, id: c.id, run, outcome: c.outcome, seconds: 0, usd: 0 };
    try {
      Object.assign(row, await runStep(step, c, inputs[c.id] ?? {}, costs, model === reference && run === 1 ? (saved) => (inputs[c.id] = { ...inputs[c.id], ...saved }) : undefined));
    } catch (e) {
      row.error = String(e);
    }
    row.seconds = (Date.now() - started) / 1000;
    row.usd = totalUsd(costs);
    row.tokens = { input: costs[0]?.inputTokens ?? 0, output: costs[0]?.outputTokens ?? 0, searches: costs[0]?.webSearches ?? 0 };
    reserved -= worst;
    spent += row.usd;
    appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), step, model, id: c.id, run, usd: row.usd, error: row.error }) + "\n");
    appendFileSync(out, JSON.stringify(row) + "\n");
    console.log(`${model.padEnd(28)} ${c.id.padEnd(16)} ${(row.error ?? row.result ?? "").slice(0, 300).padEnd(20)} ${row.seconds.toFixed(0).padStart(3)}s $${row.usd.toFixed(4)}`);
  }

  // One model and one hearing year at a time, because both are app settings.
  for (const model of models) {
    config.models[step] = model;
    for (const year of new Set(cases.map((c) => c.year))) {
      config.hearingYear = year; // so that year's own positions don't count against a case
      const jobs = Array.from({ length: repeat }, (_, r) => cases.filter((c) => c.year === year).map((c) => ({ c, run: r + 1 }))).flat();
      // The first call goes alone, so the rest can read the prompt from the cache.
      const first = jobs.shift()!;
      await one(model, first.c, first.run);
      await Promise.all(Array.from({ length: parallel }, async () => {
        for (let j = jobs.shift(); j; j = jobs.shift()) await one(model, j.c, j.run);
      }));
    }
    writeFileSync(inputsFile, JSON.stringify(inputs, null, 2));
  }
  summarize(readLines<Row>(out), models);
  console.log(`$${spent.toFixed(2)} of $${cap.toFixed(2)} spent. Answers: ${out}`);
}

/** Runs the step on one case. The reference model's answer goes to `save`, for the steps after this one. */
async function runStep(step: Step, c: Case, input: Inputs, costs: StepCost[], save: (i: Inputs) => void = () => {}): Promise<{ result: string; answer: unknown }> {
  const need = <K extends keyof Inputs>(key: K): NonNullable<Inputs[K]> => {
    if (!input[key]) throw new Error(`no saved "${key}" for ${c.id}: run the earlier step first`);
    return input[key];
  };
  const checks = runChecks(c);
  switch (step) {
    case "gate": {
      const answer = await gate(c, costs);
      return { result: answer.decision, answer };
    }
    case "intake": {
      const facts = await intake(c, costs);
      save({ facts });
      return { result: facts.is_resolution ? "resolution" : "not_resolution", answer: facts };
    }
    case "fit": {
      const answer = await fit(c, need("facts"), checks, costs);
      save({ fit: answer });
      return { result: startingVerdict(answer, checks, []), answer };
    }
    case "positions": {
      const raw = await priorPositions(c, need("facts"), costs);
      const prior = annotate(raw);
      save({ prior });
      return { result: startingVerdict({ rubric_findings: [], mission_fit: "", problems: [] }, checks, prior), answer: { raw: raw.matches, prior } };
    }
    case "research": {
      const answer = await research(need("facts"), costs);
      save({ research: answer });
      return { result: `${answer.urls.length} sources`, answer };
    }
    case "writer": {
      const [facts, rubric, matches, found] = [need("facts"), need("fit"), need("prior"), need("research")];
      const start = startingVerdict(rubric, checks, matches);
      const raw = await writer(c, checks, facts, rubric, { matches }, start, found.notes, costs);
      const settled = settle(raw, start);
      const rules = settled.applicable_rules.map((r) => ({ ...r, link: citationUrl(r.citation, r.url, found.urls) }));
      return {
        result: settled.verdict,
        answer: { ...settled, applicable_rules: rules, start, rawVerdict: raw.verdict, failedChecks: runChecks(settled.suggested).filter((x) => !x.ok) },
      };
    }
  }
}

function summarize(rows: Row[], models: string[]) {
  const median = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;
  for (const model of models) {
    const mine = rows.filter((r) => r.model === model);
    const ok = mine.filter((r) => !r.error);
    console.log(`\n${model}: ${ok.length} answers, ${mine.length - ok.length} errors, median ${median(ok.map((r) => r.seconds)).toFixed(0)}s, average $${(ok.reduce((a, r) => a + r.usd, 0) / (ok.length || 1)).toFixed(4)}`);
    const tally = new Map<string, number>();
    for (const r of ok) tally.set(`${r.outcome} -> ${r.result}`, (tally.get(`${r.outcome} -> ${r.result}`) ?? 0) + 1);
    for (const [k, n] of [...tally].sort()) console.log(`  ${String(n).padStart(3)}  ${k}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
