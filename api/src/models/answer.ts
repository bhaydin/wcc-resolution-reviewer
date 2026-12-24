import { z, type ZodType } from "zod";
import type { Outcome } from "./types";

/** Checks the model's JSON against the step's schema. */
export function parseAnswer<T>(text: string, schema: ZodType<T>): { outcome: Outcome; data: T | null } {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? { outcome: "complete", data: parsed.data } : { outcome: "invalid", data: null };
  } catch {
    return { outcome: "invalid", data: null };
  }
}

// Foundry's structured outputs reject these: https://learn.microsoft.com/azure/foundry/openai/how-to/structured-outputs
const UNSUPPORTED = new Set(["minimum", "maximum", "multipleOf", "minLength", "maxLength", "pattern", "format", "minItems", "maxItems"]);

/** The step's schema as JSON Schema, without the keywords Foundry rejects. parseAnswer still checks the full schema. */
export function answerSchema(schema: ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, {
    target: "draft-7",
    override: ({ jsonSchema }) => {
      for (const k of UNSUPPORTED) delete (jsonSchema as Record<string, unknown>)[k];
    },
  });
  return rest;
}
