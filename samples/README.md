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

## Known bias in the 2026 set

The approved cases are the review team's final text, after reviewers worked with the authors. The rejected cases are as submitted. So the set checks that clean resolutions pass and weak ones get flagged; it doesn't yet check how the reviewer handles a fixable first draft. Adding original submissions of approved resolutions would close that gap.
