import { AnthropicFoundry } from "@anthropic-ai/foundry-sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { DefaultAzureCredential, getBearerTokenProvider } from "@azure/identity";
import { config } from "../lib/config";
import type { ModelAdapter, Outcome, SearchRequest, SearchResult, StructuredRequest, StructuredResult, SystemBlock, Usage } from "./types";

let client: AnthropicFoundry | undefined;

/** One shared Foundry client. Uses managed identity unless FOUNDRY_API_KEY is set (local dev). */
function foundry(): AnthropicFoundry {
  if (client) return client;
  if (!config.foundryResource) throw new Error("FOUNDRY_RESOURCE is not set");
  client = config.foundryApiKey
    ? new AnthropicFoundry({ apiKey: config.foundryApiKey, resource: config.foundryResource })
    : new AnthropicFoundry({
        azureADTokenProvider: getBearerTokenProvider(new DefaultAzureCredential(), "https://ai.azure.com/.default"),
        resource: config.foundryResource,
      });
  return client;
}

const toSystem = (blocks: SystemBlock[]): Anthropic.TextBlockParam[] =>
  blocks.map((b) => ({ type: "text", text: b.text, ...(b.cache ? { cache_control: { type: "ephemeral" } } : {}) }));

export function toUsage(u: Anthropic.Usage): Usage {
  return {
    inputTokens: u.input_tokens,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    outputTokens: u.output_tokens,
    webSearches: u.server_tool_use?.web_search_requests ?? 0,
  };
}

export function toOutcome(stop: string | null): Outcome {
  switch (stop) {
    case "end_turn":
      return "complete";
    case "refusal":
      return "refused";
    case "max_tokens":
    case "model_context_window_exceeded":
    case "pause_turn":
      return "truncated";
    default:
      return "invalid"; // includes schema_enforcement_failed
  }
}

/** Claude models in Foundry, through the Messages API. */
export const anthropicAdapter: ModelAdapter = {
  async structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    // create, not parse: parse throws on an answer that misses the schema, and with it goes the usage we have to bill.
    const res = await foundry().messages.create({
      model: req.deployment,
      max_tokens: req.maxTokens,
      output_config: { effort: req.effort, format: zodOutputFormat(req.schema) },
      system: toSystem(req.system),
      messages: [{ role: "user", content: req.user }],
    });
    const usage = toUsage(res.usage);
    const outcome = toOutcome(res.stop_reason);
    if (outcome !== "complete") return { outcome, data: null, usage };
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return { ...parseAnswer(text, req.schema), usage };
  },

  async search(req: SearchRequest): Promise<SearchResult> {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: req.user }];
    const usage: Usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, webSearches: 0 };
    const text: string[] = [];
    const sources = new Map<string, string>();
    let outcome: Outcome = "truncated";

    // A long search turn can pause; resume it a bounded number of times and keep what every part returned.
    for (let i = 0; i < 3; i++) {
      const res = await foundry().messages.create({
        model: req.deployment,
        max_tokens: req.maxTokens,
        output_config: { effort: req.effort },
        system: toSystem(req.system),
        // Azure-hosted Claude deployments support only this version of the tool.
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: req.maxSearches, allowed_domains: req.allowedDomains }],
        messages,
      });
      const u = toUsage(res.usage);
      for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += u[k];
      for (const b of res.content) {
        if (b.type === "text") text.push(b.text);
        if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          for (const r of b.content) sources.set(r.url, r.title);
        }
      }
      outcome = toOutcome(res.stop_reason);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    return { outcome, text: text.join("\n"), sources: [...sources].map(([url, title]) => ({ url, title })), usage };
  },
};

/** Shared by adapters: checks the model's JSON against the step's schema. */
export function parseAnswer<T>(text: string, schema: StructuredRequest<T>["schema"]): { outcome: Outcome; data: T | null } {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? { outcome: "complete", data: parsed.data } : { outcome: "invalid", data: null };
  } catch {
    return { outcome: "invalid", data: null };
  }
}
