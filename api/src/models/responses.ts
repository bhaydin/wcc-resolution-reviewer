import type { Response, ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { answerSchema, parseAnswer } from "./answer";
import { blockedByFilter, foundryClient } from "./foundry";
import type { Effort, ModelAdapter, Outcome, SearchRequest, SearchResult, StructuredRequest, StructuredResult, SystemBlock, Usage } from "./types";

const NO_USAGE: Usage = { inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, webSearches: 0 };

interface Options {
  /** GPT-5.6 and later take explicit cache breakpoints. Other models reject the setting. */
  cacheBreakpoints: boolean;
  /** Only Azure OpenAI models have Foundry's web search, which can be limited to given domains. */
  webSearch: boolean;
}

/** Models served by Foundry's Responses API: GPT and Grok. */
export function responsesAdapter({ cacheBreakpoints, webSearch }: Options): ModelAdapter {
  const send = (
    req: { deployment: string; system: SystemBlock[]; user: string; effort: Effort; maxTokens: number },
    extra: Partial<ResponseCreateParamsNonStreaming>,
  ): Promise<Response> =>
    foundryClient("openai/v1").responses.create({
      model: req.deployment,
      input: [
        {
          role: "system",
          content: req.system.map((b) => ({
            type: "input_text",
            text: b.text,
            ...(cacheBreakpoints && b.cache ? { prompt_cache_breakpoint: { mode: "explicit" as const } } : {}),
          })),
        },
        { role: "user", content: req.user },
      ],
      reasoning: { effort: req.effort },
      max_output_tokens: req.maxTokens,
      // Foundry would otherwise keep each request and answer for 30 days. The app keeps its own records.
      store: false,
      // Without this, every prompt is written to the cache, at a surcharge, up to and including the author's own text.
      ...(cacheBreakpoints ? { prompt_cache_options: { mode: "explicit" as const } } : {}),
      ...extra,
    });

  const adapter: ModelAdapter = {
    async structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
      let res: Response;
      try {
        res = await send(req, { text: { format: { type: "json_schema", name: "answer", strict: true, schema: answerSchema(req.schema) } } });
      } catch (e) {
        if (blockedByFilter(e)) return { outcome: "refused", data: null, usage: null };
        throw e;
      }
      const usage = toUsage(res);
      const outcome = toOutcome(res);
      if (outcome !== "complete") return { outcome, data: null, usage };
      return { ...parseAnswer(textOf(res), req.schema), usage };
    },
  };

  if (webSearch) {
    adapter.search = async (req: SearchRequest): Promise<SearchResult> => {
      let res: Response;
      try {
        res = await send(req, {
          tools: [{ type: "web_search", filters: { allowed_domains: req.allowedDomains } }],
          // Counts opening a page as well as searching, so it can only be stricter than the limit asked for.
          max_tool_calls: req.maxSearches,
          include: ["web_search_call.action.sources"],
        });
      } catch (e) {
        if (blockedByFilter(e)) return { outcome: "refused", text: "", sources: [], usage: NO_USAGE };
        throw e;
      }
      return { outcome: toOutcome(res), text: textOf(res), sources: sourcesOf(res, req.allowedDomains), usage: toUsage(res) };
    };
  }
  return adapter;
}

const parts = (res: Response) => res.output.flatMap((item) => (item.type === "message" ? item.content : []));
const textOf = (res: Response) => parts(res).map((p) => (p.type === "output_text" ? p.text : "")).join("");

function toOutcome(res: Response): Outcome {
  if (res.status === "incomplete") return res.incomplete_details?.reason === "content_filter" ? "refused" : "truncated";
  if (res.status !== "completed") throw new Error(`Foundry response ${res.status}: ${res.error?.code ?? "no error code"}`);
  return parts(res).some((p) => p.type === "refusal") ? "refused" : "complete";
}

/** input_tokens counts every input token; the cached ones bill at their own rates, so they're split out. */
function toUsage(res: Response): Usage {
  const u = res.usage;
  const read = u?.input_tokens_details?.cached_tokens ?? 0;
  const write = u?.input_tokens_details?.cache_write_tokens ?? 0;
  const searches = res.output.filter((item) => item.type === "web_search_call" && item.action?.type === "search").length;
  return {
    inputTokens: Math.max(0, (u?.input_tokens ?? 0) - read - write),
    cacheWriteTokens: write,
    cacheReadTokens: read,
    outputTokens: u?.output_tokens ?? 0,
    // The billed count. Counting search calls is only a stand-in for when it's missing.
    webSearches: res.tool_usage?.web_search?.num_requests ?? searches,
  };
}

/** Pages the search returned or the answer cited. Only citations carry a title. */
function sourcesOf(res: Response, domains: string[]): SearchResult["sources"] {
  const found = new Map<string, string>();
  const add = (raw: string, title = "") => {
    const url = raw.replace(/[?&]utm_source=openai$/, "");
    if (onDomain(url, domains)) found.set(url, title || found.get(url) || "");
  };
  for (const item of res.output) {
    if (item.type === "web_search_call" && item.action?.type === "search") for (const s of item.action.sources ?? []) add(s.url);
  }
  for (const p of parts(res)) {
    if (p.type === "output_text") for (const a of p.annotations ?? []) if (a.type === "url_citation") add(a.url, a.title);
  }
  return [...found].map(([url, title]) => ({ url, title: title || "(untitled)" }));
}

function onDomain(url: string, domains: string[]): boolean {
  if (!URL.canParse(url)) return false;
  const host = new URL(url).hostname;
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}
