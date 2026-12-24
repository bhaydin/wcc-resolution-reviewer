import { z } from "zod";
import { blockedByFilter, COGNITIVE_SCOPE, foundryClient } from "./foundry";
import type { DecisionRequest, DecisionResult, ModelAdapter } from "./types";

const Answer = z.object({ answers: z.object({ answer: z.object({ choice: z.string(), probabilities: z.record(z.string(), z.number()) }) }) });
const TokenCounts = z.object({ usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }) });

/**
 * Microsoft's decision models. They pick one option and say how sure they are; they write no text, so they can only
 * run the gate. https://learn.microsoft.com/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision
 */
export const decisionAdapter: ModelAdapter = {
  async decide(req: DecisionRequest): Promise<DecisionResult> {
    let res: unknown;
    try {
      res = await foundryClient("providers/microsoft/v1", COGNITIVE_SCOPE).post("/systemone", {
        body: {
          model: req.deployment,
          state: req.state,
          questions: { answer: { type: "choice", instructions: req.instructions, criteria: req.options } },
        },
      });
    } catch (e) {
      if (blockedByFilter(e)) return { outcome: "refused", choice: null, probabilities: {}, usage: null };
      throw e;
    }
    const counts = TokenCounts.safeParse(res).data?.usage;
    const usage = counts
      ? { inputTokens: counts.input_tokens, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: counts.output_tokens, webSearches: 0 }
      : null;
    const answer = Answer.safeParse(res).data?.answers.answer;
    if (!answer || !Object.hasOwn(req.options, answer.choice)) return { outcome: "invalid", choice: null, probabilities: {}, usage };
    return { outcome: "complete", choice: answer.choice, probabilities: answer.probabilities, usage };
  },
};
