import { config } from "../lib/config";
import { anthropicAdapter } from "./anthropic";
import { decisionAdapter } from "./decision";
import { mistralAdapter } from "./mistral";
import { responsesAdapter } from "./responses";
import type { ModelAdapter, Step } from "./types";

export * from "./types";

/**
 * Provider name -> adapter. Every one of them calls Microsoft Foundry. To add a provider: write an adapter for
 * ModelAdapter, register it here, add its models to PRICES in lib/config.ts, then point a step at it with
 * MODEL_<STEP>=<provider>:<deployment>.
 */
const adapters: Record<string, ModelAdapter> = {
  anthropic: anthropicAdapter,
  openai: responsesAdapter({ cacheBreakpoints: true, webSearch: true }),
  xai: responsesAdapter({ cacheBreakpoints: false, webSearch: false }),
  mistral: mistralAdapter,
  microsoft: decisionAdapter,
};

export interface ModelRef {
  provider: string;
  deployment: string;
}

/** "openai:my-deployment" -> that provider. A bare deployment name means Claude. */
export function parseModelRef(value: string): ModelRef {
  const i = value.indexOf(":");
  const ref = i < 0 ? { provider: "anthropic", deployment: value.trim() } : { provider: value.slice(0, i).trim().toLowerCase(), deployment: value.slice(i + 1).trim() };
  if (!ref.deployment) throw new Error(`Model setting "${value}" has no deployment name`);
  return ref;
}

export function modelFor(step: Step): ModelRef & { adapter: ModelAdapter } {
  const ref = parseModelRef(config.models[step]);
  const adapter = Object.hasOwn(adapters, ref.provider) ? adapters[ref.provider] : undefined;
  if (!adapter) throw new Error(`No adapter for provider "${ref.provider}" (step ${step}). Available: ${Object.keys(adapters).join(", ")}`);
  if (step === "research") {
    if (!adapter.search) throw new Error(`Provider "${ref.provider}" has no web search, which the research step needs`);
  } else if (!adapter.structured && !(step === "gate" && adapter.decide)) {
    throw new Error(`Provider "${ref.provider}" can't write the answer the ${step} step needs`);
  }
  return { ...ref, adapter };
}

/** Checks every step's model setting, so a bad one fails before any model is paid for. */
export function checkModelSettings(): void {
  for (const step of Object.keys(config.models) as Step[]) modelFor(step);
}

/** For tests, and for trying an adapter out before it's registered above. */
export function registerAdapter(provider: string, adapter: ModelAdapter): void {
  adapters[provider] = adapter;
}
