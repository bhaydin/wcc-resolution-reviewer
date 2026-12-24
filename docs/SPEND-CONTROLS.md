# Spend controls

An Azure budget sends alerts; it does not stop resources, and cost data can lag by several hours. Token-per-minute quotas throttle requests but do not cap total spend. So spend is limited in layers, from fastest to slowest.

| Layer | Where | What it does | Default |
|---|---|---|---|
| Kill switch | Function app setting `KILL_SWITCH` | `true` makes every review return "paused" immediately, including those still waiting in the queue | `false` |
| Daily dollar cap | Function, `DAILY_SPEND_LIMIT_USD` | Each review's token and search cost is added to a per-day total in Table Storage; once the total reaches the cap, reviews are refused until midnight UTC | $10 |
| Per-visitor limit | Function, `PER_IP_REVIEWS_PER_HOUR` | Hashed IP counter per hour | 5 |
| Repeat check | Function, `REVIEWS_PER_RESOLUTION_PER_DAY` | A resolution close to one already reviewed gets a notice instead of a review: open the earlier feedback, use the own-AI prompt, or confirm another full review. One person can run at most this many reviews of one resolution in 24 hours, the first included. Uses word overlap, not a model, so it costs nothing | 3 |
| Input size | Function | Rejects submissions more than four times the form's combined limits before any model call. Longer drafts than the form allows are welcome; the longest adds a few cents to a review | 15,000 characters |
| Output size | Code | `max_tokens` per step; web search limited to 3 searches | |
| Instance cap | Bicep, `maxFunctionInstances`; `batchSize` in `host.json` | At most 5 worker instances with 2 reviews each, so 10 reviews at once. That bounds how far reviews already running can overshoot the daily cap | 5 |
| Model quota | Foundry deployment | Set a low TPM on each deployment as a burst brake | set in Foundry |
| Budget alerts | Bicep, `monthlyBudgetUsd` | Email at 50%, 80%, 100% actual and 100% forecast | $150/month |
| Log cap | Bicep | Log Analytics daily ingestion cap of 1 GB | 1 GB |

## Repeats

Authors tend to edit and resubmit, and each round costs as much as the first. `api/src/lib/repeats.ts` compares the words in each submission with every review from the last 120 days (`REPEAT_LOOKBACK_DAYS`), and with the rewrite this site suggested in each.

- The same browser (cookie) or the same IP address counts as a repeat at 60% word overlap. Anyone else needs a near copy, 75% of all words shared, which still catches one person moving between home, work and phone.
- Only the browser that ran the earlier review can open it from the notice. An IP address or matching text isn't proof of who is asking.
- It isn't proof against someone determined: a full rewrite in new words from a new device gets through. The hourly limit and the daily cap still apply.
- The same wording about a different lake looks like a repeat. The author can confirm it's a new resolution and carry on.

## Cost per review (measured)

Five live tests on December 23, 2026: a full review cost $0.51 to $0.73 with six searches, and a submission stopped at the gate cost $0.0002. With research held to three searches, the first retest cost **$0.49**: research $0.23, prior positions $0.12 (about $0.03 when the cached positions list is reused within minutes), rubric fit $0.08, writer $0.07, gate and intake under $0.001. These use the US Data Zone deployments, which cost 10% more than Global. At about $0.50 a review, the $10 daily cap covers roughly 20 reviews a day and the $150 monthly budget roughly 300 a month. Real numbers are in the `review <id> status=reviewed usd=` log lines.

Keep the price table in `api/src/lib/config.ts` in step with the models actually deployed. Unknown model names are priced at a deliberately high fallback so the cap errs on the safe side.

## Emergency stop

```bash
az functionapp config appsettings set -g <rg> -n <function-app> --settings KILL_SWITCH=true
```

A possible later addition: wire the 100% budget alert's action group to a Logic App that sets `KILL_SWITCH=true` automatically.
