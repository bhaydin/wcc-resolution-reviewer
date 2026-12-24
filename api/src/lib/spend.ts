import { config } from "./config";
import { ipKey, table } from "./tables";

// Two small tables: daily spend (one row per UTC day) and per-IP hourly counters.
// Counters are best-effort (no ETag retry loop); at this traffic level a lost increment is harmless,
// and the budget alert in Azure is the backstop.

const today = () => new Date().toISOString().slice(0, 10);

export async function spentTodayUsd(): Promise<number> {
  const t = await table("dailyspend");
  try {
    const e = await t.getEntity<{ usd: number }>("spend", today());
    return e.usd ?? 0;
  } catch {
    return 0;
  }
}

export async function addSpend(usd: number): Promise<void> {
  const t = await table("dailyspend");
  const current = await spentTodayUsd();
  await t.upsertEntity({ partitionKey: "spend", rowKey: today(), usd: current + usd }, "Replace");
}

/** Returns true if this caller may run another review this hour, and counts it. */
export async function takeRateSlot(ip: string): Promise<boolean> {
  const t = await table("ratelimit");
  const hour = new Date().toISOString().slice(0, 13);
  const key = ipKey(ip);
  let count = 0;
  try {
    const e = await t.getEntity<{ count: number }>(hour, key);
    count = e.count ?? 0;
  } catch {
    /* first request this hour */
  }
  if (count >= config.perIpReviewsPerHour) return false;
  await t.upsertEntity({ partitionKey: hour, rowKey: key, count: count + 1 }, "Replace");
  return true;
}
