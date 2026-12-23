import { TableClient } from "@azure/data-tables";
import { DefaultAzureCredential } from "@azure/identity";
import { createHash } from "node:crypto";
import { config } from "./config";

// Two small tables: daily spend (one row per UTC day) and per-IP hourly counters.
// Counters are best-effort (no ETag retry loop); at this traffic level a lost increment is harmless,
// and the budget alert in Azure is the backstop.

let spendTable: TableClient | undefined;
let rateTable: TableClient | undefined;

function tables() {
  if (!spendTable || !rateTable) {
    // In Azure: account URL + managed identity (no secrets). Locally: Azurite connection string.
    const make = (name: string) =>
      config.tablesAccountUrl
        ? new TableClient(config.tablesAccountUrl, name, new DefaultAzureCredential())
        : TableClient.fromConnectionString(config.tablesConnection, name, { allowInsecureConnection: true });
    spendTable = make("dailyspend");
    rateTable = make("ratelimit");
  }
  return { spendTable: spendTable!, rateTable: rateTable! };
}

async function ensure(t: TableClient) {
  try {
    await t.createTable();
  } catch {
    /* already exists */
  }
}

const today = () => new Date().toISOString().slice(0, 10);

export async function spentTodayUsd(): Promise<number> {
  const { spendTable } = tables();
  await ensure(spendTable);
  try {
    const e = await spendTable.getEntity<{ usd: number }>("spend", today());
    return e.usd ?? 0;
  } catch {
    return 0;
  }
}

export async function addSpend(usd: number): Promise<void> {
  const { spendTable } = tables();
  await ensure(spendTable);
  const current = await spentTodayUsd();
  await spendTable.upsertEntity({ partitionKey: "spend", rowKey: today(), usd: current + usd }, "Replace");
}

/** Returns true if this caller may run another review this hour, and counts it. */
export async function takeRateSlot(ip: string): Promise<boolean> {
  const { rateTable } = tables();
  await ensure(rateTable);
  const hour = new Date().toISOString().slice(0, 13);
  // Store a salted hash, never the raw IP.
  const key = createHash("sha256").update(`wcc:${ip}`).digest("hex").slice(0, 32);
  let count = 0;
  try {
    const e = await rateTable.getEntity<{ count: number }>(hour, key);
    count = e.count ?? 0;
  } catch {
    /* first request this hour */
  }
  if (count >= config.perIpReviewsPerHour) return false;
  await rateTable.upsertEntity({ partitionKey: hour, rowKey: key, count: count + 1 }, "Replace");
  return true;
}
