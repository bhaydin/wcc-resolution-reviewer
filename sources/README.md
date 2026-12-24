# Source documents

Everything the reviewer judges against comes from these documents. When a document changes, add the new version here, update the table, and commit, so the history shows exactly which rules any version of the app was built against.

| Document | File | Version | Used for |
|---|---|---|---|
| 2027 Spring Hearing Citizen Resolution Submission Process | [original](original/2027-spring-hearing-citizen-resolution-submission-process.pdf), [text](text/2027-submission-process.txt) | Updated 8/1/2026 | Acceptance criteria, content rules, deadlines |
| 2027 Citizen Resolution Submittal Form | [snapshot](2027-submittal-form.md) | Captured 2026-12-23 | Field structure and character limits |
| WCC Code of Procedures | [original](original/wcc-code-of-procedures-2026-11-11.pdf), [text](text/code-of-procedures-2026-11-11.txt) | 11/11/2026 | Mission, vision, Section XI Local Resolutions, advisory committees |
| WCC Positions 2021-2026 | [original](original/wcc-positions-2021-2026.pdf), [CSV](wcc-positions-2021-2026.csv) | Updated 8/25/2026 | Five-year prior-position check |
| WCC Resolution Evaluation Prompt | [original](original/wcc-resolution-evaluation-prompt.docx), [text](text/evaluation-prompt.md) | Earlier GPT version | Reviewer role, tone, checklist |
| Reviewer practice | [notes](reviewer-practice.md) | 2026-12-23 | How the 2025 and 2026 review team applied the rules (cited RP in the rubric) |

SHA-256 of the originals:

```
1f7ee5e8931d15a974c794d0277d786ff0657b3c80689ea2fbcd1d4abb10c5ca  2027-spring-hearing-citizen-resolution-submission-process.pdf
e3b47f48c5c6d9023367f822492d88d8055589f2cd2d447ee61df41532f34c46  wcc-code-of-procedures-2026-11-11.pdf
12b82795f9cc2d2a9e74dec2b4b15aa32aa4a8dec708ce48446351686b0076f0  wcc-positions-2021-2026.pdf
3e4ff0b00366931bd59530f1d558bbf7cd4714f05a22051972c499cb3c93b6d3  wcc-resolution-evaluation-prompt.docx
```

## How the app uses them

- [`api/prompts/rubric.md`](../api/prompts/rubric.md) is written from the submission process, the form and Code of Procedures Section XI, and cites the source of each criterion.
- [`api/prompts/fit.md`](../api/prompts/fit.md) carries the role, tone and checklist from the evaluation prompt.
- The positions CSV is loaded by the Function and given to the prior-position step.

## Notes on the positions CSV

Extracted from the PDF's tables: 365 rows, 2021 through 2026. Row 2026 question 19 was added by hand because the table extractor missed it; check it against the PDF if the CSV is regenerated.

## Where the documents disagree

- **Statewide impact.** The submission process and form say the concern must be of statewide impact. Code of Procedures XI.A.1 also allows a concern that has "proven irresolvable at a local county level or district level". The evaluation prompt adds that a local issue can have statewide impact, for example heavily fished lakes. The reviewer treats statewide impact as the standard and mentions the local-irresolvable route as a possible argument, not a guarantee.
