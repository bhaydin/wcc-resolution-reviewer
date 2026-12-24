# Test set

The reviewer is scored against real resolutions whose review outcome is known. Those are citizens' submissions, and the rejected ones were never made public, so **the test set is not stored in this repository**. Keep it in a private location and pass its path to the runner.

## Format

One JSON object per line:

```json
{"id": "230126", "year": 2026, "outcome": "approved", "title": "...", "issue": "...", "question": "...", "supporting_data": "...", "note": "optional"}
```

- `outcome` is the resolution review team's decision: `approved` or `rejected`.
- `year` is the Spring Hearing year. The runner reviews each case as of that year, so positions taken that same year don't count against it. Use one year per file.
- Remove author names and contact details, and any reviewer comments embedded in the text.

## Run

```bash
cd api
npm run build
node dist/src/eval/run.js /path/to/cases.jsonl                    # plan and worst-case cost only, calls nothing
node dist/src/eval/run.js /path/to/cases.jsonl --sample 6 --max-usd 5 --yes    # smoke run, about $3
FOUNDRY_RESOURCE=... node dist/src/eval/run.js /path/to/cases.jsonl --max-usd 20 --yes --out results.jsonl
```

**Evals cost real money, so they only run by hand.** Each case runs the whole pipeline, about $0.50, so the full private set (58 cases) costs roughly $30. The runner guards against casual runs:

- Without `--yes` it prints the plan and the worst-case cost and calls no model.
- `--max-usd` (default $3) is a hard cap. The run stops before a case that could pass it.
- `--sample N` takes N cases spread across the outcomes, for a cheap check after a small prompt edit.
- `--only fit` runs just the gate, intake and rubric steps, about $0.06 a case. `--only prior` runs the prior-positions step instead of the rubric, and `--only fit,prior` runs both. Use these after a change to one prompt.
- `--only gate` runs just the gate, for well under a cent a case. Try it on `gate-cases.jsonl` before changing the gate's model.
- `--models fit=xai:grok-4.7,gate=microsoft:Decision-1.1` tries other models for that run without touching any setting. `all=` sets every step.
- `--ids a,b` picks cases by id.
- It refuses to run when `CI` is set, and no workflow runs it.

Run the full set only when the rubric, a prompt or a model changes, and a `--sample` run for anything smaller. The gate cases in `gate-cases.jsonl` cost well under a cent each when the gate stops them.

A case is flat wrong when an approved resolution is called "likely rejected" or a rejected one "likely to advance". "Needs work" is never counted as wrong, so a reviewer that says it every time would look perfect. Read the table of outcome against verdict: approved resolutions should land in the first column.

## Comparing models for one step

`run.ts` scores whole reviews. To choose a model for a single step, `compare.ts` runs that step on several models with exactly the same inputs:

```bash
node dist/src/eval/compare.js /path/to/cases.jsonl --step fit --models claude-opus-5-5,openai:gpt-5.6-terra --dir /private/folder --cap 15 --yes
```

- The model the app uses for the step is the reference. Its answers are saved as the inputs for the later steps, so include it, and run the steps in order: gate, intake, fit, positions, research, writer.
- `--dir` holds the answers and a ledger of every call. `--cap` is the limit for everything ever spent in that folder, and a call that could pass it isn't made.
- Answers already on file aren't bought again. `--repeat 3` asks each question three times, to see how steady a model is.
- The answers quote citizens' resolutions, so keep the folder out of this repository.

## What the private set covers

- 2026: rejected resolutions as submitted, approved resolutions in their final text, and the original version of most approved resolutions (Box keeps every version). A good reviewer calls the finals likely to advance and the originals needs work.
- 2025: 28 cases. 13 rejected and 15 approved, chosen for variety and paired where they teach a contrast (statewide versus single-lake panfish limits, thin versus well-argued deer registration, a coyote contest ban approved in 2025 and rejected as a repeat in 2026). Includes the resolutions the project owner reviewed, one original as first entered, and examples that quote the NR rule they change. Repeated like resolutions (mostly the house-cat ones filed in several counties) are left out.
