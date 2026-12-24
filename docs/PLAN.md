# Plan

## Goal

Give any Wisconsin resident a free, public tool that reviews a draft WCC citizen resolution and tells them how to improve its chance of advancing at the spring hearings.

## Scope

**MVP (now):** review a resolution the author has already written.

**Stage 2 (later):** guided authoring from scratch ("help me write a resolution about Lake Michigan perch limits"), reusing the same rubric, research step and output format, with a step-by-step interview in front.

## Steps

1. **Review spec.** Turn the source documents in `sources/` into the rubric and prompts in `api/prompts/`. *(Done.)* Collect past resolutions with known outcomes as a test set in `samples/`.
2. **MVP site.** Static front end, Function pipeline, spend controls, Bicep. *(Skeleton done.)*
3. **Test, tune, launch.** Run the test set, compare verdicts with actual outcomes, tighten prompts, then deploy.
4. **Guided authoring.** Stage 2 above.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Hosting | Azure Static Web Apps (Standard) + linked Function App (Flex Consumption) | Managed identity to Foundry and storage, so no keys anywhere |
| Models | Claude, GPT and Microsoft models in Microsoft Foundry, one model per step | Right-sized model per job; swappable by app setting |
| Orchestration | Fixed pipeline in Function code, not autonomous agents | Cheaper, predictable, easy to cap; can move to Foundry Agent Service later |
| Rules source | Versioned WCC documents in `sources/` | Reviewers can see exactly what the app judges against |
| Research grounding | Claude web search restricted to Wisconsin government domains | Citations must be real and checkable |
| Spend | App-enforced daily cap + per-IP limit + budget alerts + kill switch | Azure budgets alone do not stop spend |
| Positioning | Independent volunteer project, clearly labeled | Not an official WCC or DNR tool |

## Open items

- [x] Rubric built from the 2027 submission process, form and Code of Procedures (`api/prompts/rubric.md`)
- [x] Earlier GPT instructions folded into `fit.md` and `writer.md`
- [x] Five-year prior-position check against the WCC positions list
- [ ] Add past resolutions with known outcomes to `samples/`
- [ ] Create the Foundry project and model deployments
- [ ] Choose a domain name
- [ ] Support .docx and .pdf upload (text paste and .txt only for now)
