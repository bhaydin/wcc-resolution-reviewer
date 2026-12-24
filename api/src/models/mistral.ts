import type { ChatCompletion } from "openai/resources/chat/completions";
import { answerSchema, parseAnswer } from "./answer";
import { blockedByFilter, foundryClient } from "./foundry";
import type { ModelAdapter, Outcome, StructuredRequest, StructuredResult, Usage } from "./types";

/** Mistral models in Foundry, which serves them only through Chat Completions. They have no web search there. */
export const mistralAdapter: ModelAdapter = {
  async structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    let res: ChatCompletion;
    try {
      res = await foundryClient("openai/v1").chat.completions.create({
        model: req.deployment,
        messages: [
          { role: "system", content: req.system.map((b) => b.text).join("\n\n") },
          { role: "user", content: req.user },
        ],
        response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: answerSchema(req.schema) } },
        // Mistral has two settings: think, or don't.
        reasoning_effort: req.effort === "high" ? "high" : "none",
        max_tokens: req.maxTokens,
      });
    } catch (e) {
      if (blockedByFilter(e)) return { outcome: "refused", data: null, usage: null };
      throw e;
    }
    const usage = res.usage ? toUsage(res.usage) : null;
    const choice = res.choices[0];
    const outcome = choice?.message.refusal ? "refused" : toOutcome(choice?.finish_reason);
    if (outcome !== "complete") return { outcome, data: null, usage };
    return { ...parseAnswer(textOf(choice.message.content), req.schema), usage };
  },
};

function toOutcome(reason: string | undefined): Outcome {
  switch (reason) {
    case "stop":
      return "complete";
    case "length":
    case "model_length":
      return "truncated";
    case "content_filter":
      return "refused";
    default:
      return "invalid";
  }
}

function toUsage(u: NonNullable<ChatCompletion["usage"]>): Usage {
  const read = u.prompt_tokens_details?.cached_tokens ?? 0;
  return { inputTokens: u.prompt_tokens - read, cacheWriteTokens: 0, cacheReadTokens: read, outputTokens: u.completion_tokens, webSearches: 0 };
}

/** A string, or a list of chunks when the model was thinking. The thinking isn't part of the answer. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c?.type === "text" && typeof c.text === "string" ? c.text : "")).join("");
}
