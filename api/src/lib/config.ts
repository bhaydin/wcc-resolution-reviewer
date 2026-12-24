import type { Usage } from "../models/types";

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
  // One setting per step: "<provider>:<deployment>", or just "<deployment>" for Claude. Providers: models/index.ts.
  models: {
    gate: process.env.MODEL_GATE ?? "microsoft:Decision-1.1",
    intake: process.env.MODEL_INTAKE ?? "claude-haiku-5-5",
    fit: process.env.MODEL_FIT ?? "openai:gpt-5.6-terra",
    research: process.env.MODEL_RESEARCH ?? "claude-sonnet-5-6",
    writer: process.env.MODEL_WRITER ?? "claude-sonnet-5-6",
    positions: process.env.MODEL_POSITIONS ?? "openai:gpt-5.6-terra",
  },
  // When a decision model runs the gate: how sure it must be that the text is a citizen resolution, 0 to 1.
  gateMinProbability: num("GATE_MIN_PROBABILITY", 0.9),
  // The Spring Hearing year being reviewed for; prior positions from (hearingYear - 5) onward block a resolution.
  hearingYear: num("HEARING_YEAR", 2027),
  positionsFile: process.env.POSITIONS_FILE ?? "wcc-positions-2021-2026.csv",
  countyFile: process.env.COUNTY_FILE ?? "county-resolutions-2021-2026.csv",
  dailySpendLimitUsd: num("DAILY_SPEND_LIMIT_USD", 10),
  perIpReviewsPerHour: num("PER_IP_REVIEWS_PER_HOUR", 5),
  // Full reviews of one resolution, first one included, that one person can run in 24 hours. See lib/repeats.ts.
  reviewsPerResolutionPerDay: num("REVIEWS_PER_RESOLUTION_PER_DAY", 3),
  repeatLookbackDays: num("REPEAT_LOOKBACK_DAYS", 120),
  killSwitch: (process.env.KILL_SWITCH ?? "false").toLowerCase() === "true",
  tablesAccountUrl: process.env.TABLES_ACCOUNT_URL ?? "",
  // Audit records of every request: blob endpoint in Azure (managed identity), connection string locally.
  auditBlobUrl: process.env.AUDIT_BLOB_URL ?? "",
  auditContainer: process.env.AUDIT_CONTAINER ?? "audit",
  tablesConnection: process.env.TABLES_CONNECTION ?? process.env.AzureWebJobsStorage ?? "",
};

interface Price {
  input: number;
  output: number;
  /** Default 1.25x and 0.1x the input price, which is at or above what Claude models charge. */
  cacheWrite?: number;
  cacheRead?: number;
}

// USD per 1M tokens, by deployment name. These are Global Standard prices.
// A US Data Zone deployment costs 10% more: name it "<model>-us" and the surcharge is added.
// Keep in sync with Foundry/Marketplace pricing for the deployed models.
// Unknown names fall back to a high price so the cap errs on the safe side.
export const PRICES: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5-6": { input: 4, output: 20 },
  // GPT input prices double for a request over 272K input tokens. No step sends that much.
  "gpt-5.6-terra": { input: 2, output: 12, cacheWrite: 2.5, cacheRead: 0.2 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  "grok-4.7": { input: 2, output: 6, cacheRead: 0.5 },
  // No cached price is published, so cached tokens count in full.
  "mistral-medium-3-5": { input: 1.5, output: 7.5, cacheRead: 1.5 },
  // Charges for input only.
  "Decision-1.1": { input: 0.042, output: 0 },
};
const US_DATA_ZONE = 1.1;
const FALLBACK_PRICE: Price = { input: 10, output: 50 };
export const WEB_SEARCH_USD_PER_CALL = 0.01;

export function costUsd(deployment: string, u: Usage): number {
  const us = PRICES[deployment] === undefined && deployment.endsWith("-us");
  const p = PRICES[us ? deployment.slice(0, -3) : deployment] ?? FALLBACK_PRICE;
  const tokens =
    u.inputTokens * p.input +
    u.cacheWriteTokens * (p.cacheWrite ?? p.input * 1.25) +
    u.cacheReadTokens * (p.cacheRead ?? p.input * 0.1) +
    u.outputTokens * p.output;
  return (tokens / 1_000_000) * (us ? US_DATA_ZONE : 1) + u.webSearches * WEB_SEARCH_USD_PER_CALL;
}
