# Spend controls

An Azure budget sends alerts; it does not stop resources, and cost data can lag by several hours. Token-per-minute quotas throttle requests but do not cap total spend. So spend is limited in layers, from fastest to slowest.

| Layer | Where | What it does | Default |
|---|---|---|---|
| Kill switch | Function app setting `KILL_SWITCH` | `true` makes every review return "paused" immediately | `false` |
| Daily dollar cap | Function, `DAILY_SPEND_LIMIT_USD` | Each review's token and search cost is added to a per-day total in Table Storage; once the total reaches the cap, reviews are refused until midnight UTC | $10 |
| Per-visitor limit | Function, `PER_IP_REVIEWS_PER_HOUR` | Hashed IP counter per hour | 5 |
| Input size | Function, `MAX_RESOLUTION_CHARS` | Rejects oversized submissions before any model call | 12,000 |
| Output size | Code | `max_tokens` per step; web search limited to 6 searches | |
| Instance cap | Bicep, `maxFunctionInstances` | Flex Consumption cannot scale past this | 5 |
| Model quota | Foundry deployment | Set a low TPM on each deployment as a burst brake | set in Foundry |
| Budget alerts | Bicep, `monthlyBudgetUsd` | Email at 50%, 80%, 100% actual and 100% forecast | $150/month |
| Log cap | Bicep | Log Analytics daily ingestion cap of 1 GB | 1 GB |

## Cost per review (estimate)

Rough, at list prices, for a typical one-page resolution: intake (Haiku) under $0.01, rubric fit (Opus) about $0.05 to $0.10, research (Sonnet plus up to 6 searches) about $0.05 to $0.12, writer (Sonnet) about $0.03 to $0.06. Call it **$0.15 to $0.30 per review**, so a $10 daily cap covers roughly 35 to 65 reviews a day. Measure real numbers from the `review ok usd=` log lines after launch and adjust.

Keep the price table in `api/src/lib/config.ts` in step with the models actually deployed. Unknown model names are priced at a deliberately high fallback so the cap errs on the safe side.

## Emergency stop

```bash
az functionapp config appsettings set -g <rg> -n <function-app> --settings KILL_SWITCH=true
```

A possible later addition: wire the 100% budget alert's action group to a Logic App that sets `KILL_SWITCH=true` automatically.
