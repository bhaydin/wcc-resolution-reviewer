# Source documents

Everything the reviewer judges against comes from these documents. When a document changes, add the new version here, update the table, and commit, so the history shows exactly which rules any version of the app was built against.

| Document | File | Version | Used for |
|---|---|---|---|
| 2027 Spring Hearing Citizen Resolution Submission Process | [original](original/2027-spring-hearing-citizen-resolution-submission-process.pdf), [text](text/2027-submission-process.txt) | Updated 8/1/2026 | Acceptance criteria, content rules, deadlines |
| 2027 Citizen Resolution Submittal Form | [snapshot](2027-submittal-form.md) | Captured 2026-12-23 | Field structure and character limits |
| WCC Code of Procedures | [original](original/wcc-code-of-procedures-2026-11-11.pdf), [text](text/code-of-procedures-2026-11-11.txt) | 11/11/2026 | Mission, vision, Section XI Local Resolutions, advisory committees |
| WCC Positions 2021-2026 | [original](original/wcc-positions-2021-2026.pdf), [CSV](wcc-positions-2021-2026.csv) | Updated 8/25/2026 | Five-year prior-position check |
| County resolution results 2021-2026 | [originals](original/county-resolutions), [CSV](county-resolutions-2021-2026.csv) | Captured 2026-12-24 | Earlier citizen resolutions on the same issue |
| WCC Resolution Evaluation Prompt | [original](original/wcc-resolution-evaluation-prompt.docx), [text](text/evaluation-prompt.md) | Earlier GPT version | Reviewer role, tone, checklist |
| Reviewer practice | [notes](reviewer-practice.md) | 2026-12-23 | How the 2025 and 2026 review team applied the rules (cited RP in the rubric) |

SHA-256 of the originals:

```
1f7ee5e8931d15a974c794d0277d786ff0657b3c80689ea2fbcd1d4abb10c5ca  2027-spring-hearing-citizen-resolution-submission-process.pdf
e3b47f48c5c6d9023367f822492d88d8055589f2cd2d447ee61df41532f34c46  wcc-code-of-procedures-2026-11-11.pdf
12b82795f9cc2d2a9e74dec2b4b15aa32aa4a8dec708ce48446351686b0076f0  wcc-positions-2021-2026.pdf
3e4ff0b00366931bd59530f1d558bbf7cd4714f05a22051972c499cb3c93b6d3  wcc-resolution-evaluation-prompt.docx
d0d612ea5604691cee011bfb388faef558169773fd56ab71525865c4bbcb18a9  county-resolutions/2021-resolutions-by-county.pdf
94ef0a8b633cdd48636d3d1a3b8efa71a687ef7c98df89e7f4d8bea71e615b43  county-resolutions/2022-resolutions-by-title.pdf
b8fb8690c10a8950f538d893f461d070dfb7f811b40e92cb775df1525e0d3c06  county-resolutions/2023-resolutions-by-title.pdf
c30e92064e3123093bf2d0a6d4aa71e418f8bf296300ae0a133111ecec0c0e10  county-resolutions/2024-resolutions-by-title.pdf
```

## How the app uses them

- [`api/prompts/rubric.md`](../api/prompts/rubric.md) is written from the submission process, the form and Code of Procedures Section XI, and cites the source of each criterion.
- [`api/prompts/fit.md`](../api/prompts/fit.md) carries the role, tone and checklist from the evaluation prompt.
- The positions CSV is loaded by the Function and given to the prior-position step.
- The county resolutions CSV goes to the same step, cut to the 60 closest titles from the last five years. A county vote never blocks a resolution. One that repeats an earlier, supported county resolution without saying what is new gets "needs work".

## Notes on the positions CSV

Extracted from the PDF's tables: 365 rows, 2021 through 2026. Row 2026 question 19 was added by hand because the table extractor missed it; check it against the PDF if the CSV is regenerated.

## Notes on the county resolutions CSV

One row per resolution per county: 1,454 rows, 2021 through 2026. The DNR publishes only titles and votes as a list, not the text.

- 2021 to 2023 come from the DNR's PDFs, because the web pages for those years are gone. For 2022 and 2023 the by-title and by-committee PDFs were both read and gave the same rows.
- 2024, 2025 and 2026 come from the DNR's web pages ([2024](https://dnr.wisconsin.gov/about/wcc/2024_Resolutions), [2025](https://dnr.wisconsin.gov/about/wcc/2025Resolutions), [2026](https://dnr.wisconsin.gov/about/wcc/2026Resolutions)). Two 2024 rows marked "not introduced" are only in the PDF.
- `result` keeps the DNR's word for that year: Pass or Failed through 2024, Advanced or Rejected from 2025. Four resolutions that were never voted on are "Not voted" and the app skips them. In every other row the result matches the vote count.
- Committee names are spelled one way throughout.

## Where the documents disagree

- **Statewide impact.** The submission process and form say the concern must be of statewide impact. Code of Procedures XI.A.1 also allows a concern that has "proven irresolvable at a local county level or district level". The evaluation prompt adds that a local issue can have statewide impact, for example heavily fished lakes. The reviewer treats statewide impact as the standard and mentions the local-irresolvable route as a possible argument, not a guarantee.
