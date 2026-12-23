# Citizen Resolution Reviewer

An independent volunteer tool that helps Wisconsin residents improve a citizen resolution before submitting it for the Wisconsin Conservation Congress (WCC) spring hearings.

**This is not an official WCC or Wisconsin DNR tool**, and it is not reviewed or endorsed by either. Its feedback is AI-generated and can be wrong. Authors should verify every rule it cites and follow the official WCC submission instructions.

## What it does

An author pastes a draft resolution and gets back:

- a likely outcome: likely to advance, needs work, or likely to be rejected
- the most important improvements, with why each matters and how to fix it
- the Wisconsin statutes and administrative code sections that apply, with links to the primary source
- a suggested rewrite in the standard WHEREAS / RESOLVED format
- questions only the author can answer

## How it works

```
Browser (Static Web App)
   │  POST /api/review
   ▼
Azure Function (linked backend)
   ├─ checks: kill switch, daily spend cap, per-IP hourly limit, length limit
   ├─ 1. Intake     small model     pulls out the facts, flags missing parts
   ├─ 2. Rubric fit strong model    judges the draft against the rubric   ┐ run in
   ├─ 3. Research   grounded model  web search on Wisconsin gov sites     ┘ parallel
   └─ 4. Writer     mid model       merges 2 and 3 into feedback + rewrite
   ▼
Claude models in Microsoft Foundry (managed identity, no API keys)
```

Each step's model is an app setting (`MODEL_INTAKE`, `MODEL_FIT`, `MODEL_RESEARCH`, `MODEL_WRITER`), so models can be swapped in Foundry without code changes. Prompts live in [`api/prompts/`](api/prompts) as Markdown so they can be edited without touching code.

| Folder | Contents |
|---|---|
| `web/` | Static front end (plain HTML/CSS/JS, no build step) |
| `api/` | Azure Functions v4 app in TypeScript; the review pipeline |
| `api/prompts/` | System prompts and the rubric |
| `infra/` | Bicep for every Azure resource plus the budget |
| `docs/` | Plan, deployment steps, spend controls |

## Spend controls

Azure budgets alert but do not stop spending, so the hard cap lives in the app. See [docs/SPEND-CONTROLS.md](docs/SPEND-CONTROLS.md).

## Run locally

Requires Node 20, Azure Functions Core Tools v4 and Azurite.

```bash
cd api
cp local.settings.sample.json local.settings.json   # set FOUNDRY_RESOURCE and FOUNDRY_API_KEY
npm install
npm run build && npm start
```

Serve `web/` with the Static Web Apps CLI so `/api` proxies to the Function:

```bash
npx @azure/static-web-apps-cli start web --api-devserver-url http://localhost:7071
```

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md).
