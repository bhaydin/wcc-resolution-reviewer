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
FOUNDRY_RESOURCE=... node dist/src/eval/run.js /path/to/cases.jsonl --max-usd 10 --out results.jsonl
```

A case agrees with the outcome when an approved resolution isn't called "likely rejected" and a rejected one isn't called "likely to advance". The runner prints each case, a 2x3 table of outcome against verdict, and the total cost.

## What the private set covers

- 2026: rejected resolutions as submitted, approved resolutions in their final text, and the original version of most approved resolutions (Box keeps every version). A good reviewer calls the finals likely to advance and the originals needs work.
- 2025: the resolutions the project owner reviewed, with outcomes from the review record.

Approved originals count as agreement unless they're called "likely rejected", so the runner doesn't yet separate "needs work" from "likely to advance". Read the per-case lines for that.
