# Citizen Resolution Reviewer

An independent volunteer tool that helps Wisconsin residents improve a citizen resolution before submitting it for the Wisconsin Conservation Congress (WCC) spring hearings.

**This is not an official WCC or Wisconsin DNR tool**, and it is not reviewed or endorsed by either. Its feedback is AI-generated and can be wrong. Authors should verify every rule it cites and follow the official WCC submission instructions.

## What it does

An author fills in the same four fields as the 2027 online submittal form (title, issue, proposed Yes/No question, supporting data) and gets back:

- a likely outcome: likely to be accepted, needs work, or likely to be rejected
- form checks: character limits, Yes/No question, no "whereas" wording
- any WCC position on the same issue in the last five years, which the WCC treats as grounds for rejection
- earlier county resolutions that asked for the same thing, and how the counties voted
- the most important improvements, with why each matters and how to fix it
- the Wisconsin statutes and administrative code sections that apply, with links to the primary source
- a suggested rewrite split into the four form fields, within the form's limits
- questions only the author can answer

An author with their own Claude, ChatGPT, Gemini or Grok account can instead copy a prompt that carries their draft, the rubric and the closest prior positions, and run the review there with deep research on. The prompt is built in the browser, so the draft never reaches this site and costs it nothing.

## How it works

```
Browser (Static Web App)
   │  POST /api/review, then GET /api/review/{day}/{id} until it's done
   ▼
Azure Functions (linked backend)
   ├─ record: request saved (input, IP, cookie id) before any model runs
   ├─ guards: kill switch, size limit, daily spend cap, per-IP hourly limit
   ├─ repeats       code            seen this before? show the earlier review or the own-AI prompt first
   ├─ queue: the review runs in the background, since Static Web Apps ends any request at 45 seconds
   ├─ 0. Checks     code            form limits, Yes/No question, "whereas" wording
   ├─ G. Gate       decision model is this a resolution at all? no or unsure = stop
   ├─ 1. Intake     small model     pulls out the facts, flags missing parts (must agree)
   ├─ 2. Rubric fit strong model    judges against the rubric             ┐
   ├─ 3. Positions  mid model       prior WCC positions, county votes    ├ parallel
   ├─ 4. Research   grounded model  web search on Wisconsin gov sites     ┘
   ├─ 5. Writer     mid model       feedback + four-field rewrite
   └─ record: response saved with the request, then sent to the browser (see docs/RECORDS.md)
   ▼
Models in Microsoft Foundry (managed identity, no API keys)
```

Each step's model is an app setting (`MODEL_GATE`, `MODEL_INTAKE`, `MODEL_FIT`, `MODEL_POSITIONS`, `MODEL_RESEARCH`, `MODEL_WRITER`), so models can be swapped in Foundry without code changes. The value is `<provider>:<deployment>`, or just the deployment name for Claude. Prompts live in [`api/prompts/`](api/prompts) as Markdown so they can be edited without touching code.

### Using other models

Every model call goes to one Microsoft Foundry resource, whoever made the model. The steps don't know which model they run on. They call one small interface, [`ModelAdapter`](api/src/models/types.ts), and each adapter covers one Foundry API:

| Setting | Models | Can run |
|---|---|---|
| `<deployment>` | Claude | every step |
| `openai:<deployment>` | GPT-5.6 and later | every step |
| `xai:<deployment>` | Grok | every step but research |
| `mistral:<deployment>` | Mistral | every step but research |
| `microsoft:<deployment>` | Microsoft's decision models | the gate |

Research needs a web search that can be limited to Wisconsin government sites. In Foundry, only Claude and GPT have one. A decision model picks a category and says how sure it is, but writes nothing, so it can only be the gate. It passes a draft at 90% sure or more (`GATE_MIN_PROBABILITY`), and the intake step must still agree.

The live site runs the gate on Microsoft's Decision-1.1, prior positions on GPT-5.6 Terra, and the other steps on Claude. Each was picked by comparing models on past resolutions. To change a step's model:

1. Deploy the model in Foundry. For the live site, use a US Data Zone deployment named `<model>-us`, so the 10% surcharge is counted.
2. Check that the model is in `PRICES` in `api/src/lib/config.ts`. Unlisted models count against the daily limit at a high fallback price.
3. Compare models for the step with [`compare.ts`](samples/README.md#comparing-models-for-one-step), or run the evals with `--models <step>=<provider>:<deployment>`. Then change the step's app setting.

A setting that names an unknown provider, or a model that can't do the step's job, fails before any model is called. To add another provider, write an adapter in `api/src/models/` that translates requests, answers, stop reasons and token usage, with no prompts or review rules in it, and register it in [`index.ts`](api/src/models/index.ts).

| Folder | Contents |
|---|---|
| `sources/` | The WCC documents the rules come from, versioned: originals, text, positions CSV |
| `web/` | The public site (plain HTML/CSS/JS, no build step): front page, review form, sample review, terms and privacy. The header and footer are repeated in each page, and a test keeps them the same. The sample review in `sample-review.json` is written by hand. `own-ai.json`, `wcc-positions.txt` and `county-resolutions.txt` are written by `npm run build` in `api/`; commit them when the rubric, the own-AI prompt or the positions change |
| `api/` | Azure Functions v4 app in TypeScript; the review pipeline |
| `api/prompts/` | System prompts and the rubric |
| `infra/` | Bicep for every Azure resource plus the budget |
| `docs/` | Plan, deployment steps, spend controls |

## What it's built against

The rubric and prompts come from the documents in [`sources/`](sources): the 2027 submission process, the 2027 submittal form, the WCC Code of Procedures, the WCC positions list and county resolution results for 2021-2026, and an earlier evaluation prompt. [`sources/README.md`](sources/README.md) lists the version of each and how to update them. When the WCC publishes new versions, replace them there and the history shows exactly what changed.

## Spend controls

Azure budgets alert but do not stop spending, so the hard cap lives in the app. See [docs/SPEND-CONTROLS.md](docs/SPEND-CONTROLS.md).

## Run locally

Requires Node 24, Azure Functions Core Tools v4 and Azurite.

```bash
cd api
cp local.settings.sample.json local.settings.json   # set FOUNDRY_RESOURCE and FOUNDRY_API_KEY
npm install
npm run build && npm start   # build copies sources/*.csv into api/data
npm test                      # form checks and positions loader
```

Serve `web/` with the Static Web Apps CLI so `/api` proxies to the Function:

```bash
npx @azure/static-web-apps-cli start web --api-devserver-url http://localhost:7071
```

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md).
