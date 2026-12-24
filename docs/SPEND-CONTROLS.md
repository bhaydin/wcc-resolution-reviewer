# Spend controls

An Azure budget sends alerts; it does not stop resources, and cost data can lag by several hours. Token-per-minute quotas throttle requests but do not cap total spend. So spend is limited in layers, from fastest to slowest.

| Layer | Where | What it does | Default |
|---|---|---|---|
| Kill switch | Function app setting `KILL_SWITCH` | `true` makes every review return "paused" immediately, including those still waiting in the queue | `false` |
| Daily dollar cap | Function, `DAILY_SPEND_LIMIT_USD` | Each review's token and search cost is added to a per-day total in Table Storage; once the total reaches the cap, reviews are refused until midnight UTC | $10 |
| Per-visitor limit | Function, `PER_IP_REVIEWS_PER_HOUR` | Hashed IP counter per hour | 5 |
| Input size | Function | Rejects submissions more than twice the form's combined limits before any model call | 7,500 characters |
| Output size | Code | `max_tokens` per step; web search limited to 3 searches | |
| Instance cap | Bicep, `maxFunctionInstances`; `batchSize` in `host.json` | At most 5 worker instances with 2 reviews each, so 10 reviews at once. That bounds how far reviews already running can overshoot the daily cap | 5 |
| Model quota | Foundry deployment | Set a low TPM on each deployment as a burst brake | set in Foundry |
| Budget alerts | Bicep, `monthlyBudgetUsd` | Email at 50%, 80%, 100% actual and 100% forecast | $150/month |
| Log cap | Bicep | Log Analytics daily ingestion cap of 1 GB | 1 GB |

## Cost per review (measured)

Five live tests on December 23, 2026: a full review cost $0.51 to $0.73 with six searches, and a submission stopped at the gate cost $0.0002. With research held to three searches, the first retest cost **$0.49**: research $0.23, prior positions $0.12 (about $0.03 when the cached positions list is reused within minutes), rubric fit $0.08, writer $0.07, gate and intake under $0.001. These use the US Data Zone deployments, which cost 10% more than Global. At about $0.50 a review, the $10 daily cap covers roughly 20 reviews a day and the $150 monthly budget roughly 300 a month. Real numbers are in the `review <id> status=reviewed usd=` log lines.

Keep the price table in `api/src/lib/config.ts` in step with the models actually deployed. Unknown model names are priced at a deliberately high fallback so the cap errs on the safe side.

## Emergency stop

```bash
az functionapp config appsettings set -g <rg> -n <function-app> --settings KILL_SWITCH=true
```

A possible later addition: wire the 100% budget alert's action group to a Logic App that sets `KILL_SWITCH=true` automatically.
