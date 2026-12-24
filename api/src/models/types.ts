import type { ZodType } from "zod";

/** Every pipeline step that calls a model. Each one picks its own model through MODEL_<STEP>. */
export type Step = "gate" | "intake" | "fit" | "research" | "positions" | "writer";

/** How hard the model should think. Adapters map this to the provider's own setting. */
export type Effort = "low" | "medium" | "high";

export interface SystemBlock {
  text: string;
  /** Large and stable: use the provider's prompt cache if it has one. */
  cache?: boolean;
}

/** Tokens split the way they bill. inputTokens excludes cache reads and writes. */
export interface Usage {
  inputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  webSearches: number;
}

/**
 * - complete: a full answer
 * - truncated: hit the token limit
 * - refused: the provider's safety system declined
 * - invalid: an answer that doesn't match the schema
 */
export type Outcome = "complete" | "truncated" | "refused" | "invalid";

export interface StructuredRequest<T> {
  deployment: string;
  system: SystemBlock[];
  user: string;
  schema: ZodType<T>;
  effort: Effort;
  maxTokens: number;
}

/** data is set exactly when outcome is "complete". usage is null only if the provider returned none. */
export interface StructuredResult<T> {
  outcome: Outcome;
  data: T | null;
  usage: Usage | null;
}

export interface SearchRequest {
  deployment: string;
  system: SystemBlock[];
  user: string;
  effort: Effort;
  maxTokens: number;
  maxSearches: number;
  /** The search must be limited to these domains. An adapter that can't do that must not support search. */
  allowedDomains: string[];
}

export interface SearchResult {
  outcome: Outcome;
  text: string;
  /** Pages the provider actually returned, so the writer can only cite real ones. */
  sources: { title: string; url: string }[];
  usage: Usage;
}

/**
 * One adapter per provider API. Adapters translate; they hold no prompts and no review rules.
 * They throw on service errors (auth, rate limit, network) and return an outcome for everything the model did.
 */
export interface ModelAdapter {
  structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
  /** Omitted when the provider has no domain-limited web search. */
  search?(req: SearchRequest): Promise<SearchResult>;
}
