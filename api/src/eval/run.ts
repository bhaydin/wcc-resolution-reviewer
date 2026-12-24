/**
 * Scores the reviewer against resolutions with known review outcomes.
 *
 *   node dist/src/eval/run.js <cases.jsonl> [--limit N] [--max-usd 5] [--out results.jsonl]
 *
 * Each line: {id, year, outcome: "approved"|"rejected"|"not_resolution", title, issue, question, supporting_data}.
 * "not_resolution" cases test the gate: they must be stopped before any analysis.
 * The real test set holds citizens' resolutions, so it lives outside this public repo.
 * Calls Foundry for real and costs money: roughly $0.20 to $0.35 per case.
 */
import { readFileSync, writeFileSync } from "node:fs";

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

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: node dist/src/eval/run.js <cases.jsonl> [--limit N] [--max-usd 5] [--out file]");
  const cases: Case[] = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const limit = Number(arg("--limit", String(cases.length)));
  const maxUsd = Number(arg("--max-usd", "5"));
  const out = arg("--out", "eval-results.jsonl")!;

  // Review each case as of its own hearing year, so that year's own positions don't count against it.
  const years = new Set(cases.map((c) => c.year));
  if (years.size !== 1) throw new Error("Run one hearing year per file.");
  process.env.HEARING_YEAR = String([...years][0]);
  const { reviewResolution } = await import("../pipeline");

  let spent = 0;
  const rows: Record<string, unknown>[] = [];
  for (const c of cases.slice(0, limit)) {
    if (spent >= maxUsd) {
      console.log(`stopping: spent $${spent.toFixed(2)} of the $${maxUsd} cap`);
      break;
    }
    const started = Date.now();
    try {
      const r = await reviewResolution(c);
      spent += r.totalUsd;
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
        seconds: (Date.now() - started) / 1000,
        gate: r.gate,
        summary: r.feedback?.summary,
        prior: r.priorPositions.filter((p) => p.similarity !== "related"),
        failedChecks: r.checks.filter((x) => !x.ok),
      });
      console.log(`${agrees ? "ok  " : "MISS"} ${c.id} ${c.outcome.padEnd(8)} -> ${verdict.padEnd(17)} $${r.totalUsd.toFixed(3)}`);
    } catch (e) {
      rows.push({ id: c.id, outcome: c.outcome, error: String(e) });
      console.log(`ERR  ${c.id} ${String(e)}`);
    }
  }
  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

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

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
