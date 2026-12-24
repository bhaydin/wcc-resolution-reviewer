// All tunables come from app settings so models and limits change without a redeploy of code.

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  foundryResource: process.env.FOUNDRY_RESOURCE ?? "",
  // Leave empty to use managed identity (recommended in Azure).
  foundryApiKey: process.env.FOUNDRY_API_KEY ?? "",
  models: {
    gate: process.env.MODEL_GATE ?? "claude-haiku-5-5",
    intake: process.env.MODEL_INTAKE ?? "claude-haiku-5-5",
    fit: process.env.MODEL_FIT ?? "claude-opus-5-5",
    research: process.env.MODEL_RESEARCH ?? "claude-sonnet-5-6",
    writer: process.env.MODEL_WRITER ?? "claude-sonnet-5-6",
    positions: process.env.MODEL_POSITIONS ?? "claude-sonnet-5-6",
  },
  // The Spring Hearing year being reviewed for; prior positions from (hearingYear - 5) onward block a resolution.
  hearingYear: num("HEARING_YEAR", 2027),
  positionsFile: process.env.POSITIONS_FILE ?? "wcc-positions-2021-2026.csv",
  dailySpendLimitUsd: num("DAILY_SPEND_LIMIT_USD", 10),
  perIpReviewsPerHour: num("PER_IP_REVIEWS_PER_HOUR", 5),
  killSwitch: (process.env.KILL_SWITCH ?? "false").toLowerCase() === "true",
  tablesAccountUrl: process.env.TABLES_ACCOUNT_URL ?? "",
  // Audit records of every request: blob endpoint in Azure (managed identity), connection string locally.
  auditBlobUrl: process.env.AUDIT_BLOB_URL ?? "",
  auditContainer: process.env.AUDIT_CONTAINER ?? "audit",
  tablesConnection: process.env.TABLES_CONNECTION ?? process.env.AzureWebJobsStorage ?? "",
};

// USD per 1M tokens. Keep in sync with Foundry/Marketplace pricing for the deployed models.
// Unknown models fall back to the most expensive row so the cap errs on the safe side.
export const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5-6": { input: 4, output: 20 },
};
const FALLBACK_PRICE = { input: 10, output: 50 };
export const WEB_SEARCH_USD_PER_CALL = 0.01;

export function costUsd(model: string, inputTokens: number, outputTokens: number, webSearches = 0): number {
  const p = PRICES[model] ?? FALLBACK_PRICE;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000 + webSearches * WEB_SEARCH_USD_PER_CALL;
}
