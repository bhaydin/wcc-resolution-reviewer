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

/** One question with a fixed set of answers, for models that choose an option instead of writing text. */
export interface DecisionRequest {
  deployment: string;
  /** The text to decide about. */
  state: string;
  instructions: string;
  /** Option name -> what it means. */
  options: Record<string, string>;
}

/** choice is set exactly when outcome is "complete". */
export interface DecisionResult {
  outcome: Outcome;
  choice: string | null;
  /** Option name -> how likely the model thinks it is, 0 to 1. */
  probabilities: Record<string, number>;
  usage: Usage | null;
}

/**
 * One adapter per provider API in Microsoft Foundry. Adapters translate; they hold no prompts and no review rules.
 * They throw on service errors (auth, rate limit, network) and return an outcome for everything the model did.
 * Each leaves out what its models can't do, and modelFor refuses a step that needs it.
 */
export interface ModelAdapter {
  /** An answer that fits a schema. Every step but research can run on this alone. */
  structured?<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
  /** Enough for the gate, and nothing else. */
  decide?(req: DecisionRequest): Promise<DecisionResult>;
  /** Omitted when the provider has no domain-limited web search. */
  search?(req: SearchRequest): Promise<SearchResult>;
}
