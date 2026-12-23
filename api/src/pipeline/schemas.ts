import { z } from "zod";

export const IntakeSchema = z.object({
  title: z.string().describe("Short title for the resolution, or empty if none given"),
  county: z.string().describe("County the author named, or empty"),
  topic_area: z.string().describe("e.g. fisheries, wildlife, outdoor heritage, law enforcement, land/water access"),
  species_or_resource: z.string().describe("Species, water body or resource involved, or empty"),
  problem_statement: z.string().describe("The problem the author describes, in one or two sentences"),
  requested_action: z.string().describe("What the author asks the WCC/DNR/Legislature to do, in one or two sentences"),
  missing_elements: z.array(z.string()).describe("Required parts of a resolution that are absent or empty"),
  is_resolution: z.boolean().describe("False if the text is not an attempt at a citizen resolution at all"),
});
export type Intake = z.infer<typeof IntakeSchema>;

export const FitSchema = z.object({
  verdict: z.enum(["likely_to_advance", "needs_work", "likely_rejected"]),
  verdict_reason: z.string(),
  rubric_findings: z.array(
    z.object({
      criterion: z.string(),
      status: z.enum(["meets", "partially_meets", "does_not_meet", "not_applicable"]),
      explanation: z.string(),
    }),
  ),
  mission_fit: z.string().describe("Whether the topic is within the WCC's advisory scope, and why"),
});
export type Fit = z.infer<typeof FitSchema>;

export const FeedbackSchema = z.object({
  verdict: z.enum(["likely_to_advance", "needs_work", "likely_rejected"]),
  summary: z.string().describe("Three to five plain-language sentences for the author"),
  strengths: z.array(z.string()),
  improvements: z.array(
    z.object({
      issue: z.string(),
      why_it_matters: z.string(),
      how_to_fix: z.string(),
    }),
  ),
  applicable_rules: z.array(
    z.object({
      citation: z.string().describe("e.g. Wis. Stat. s. 29.041 or Wis. Admin. Code NR 20.20"),
      url: z.string(),
      relevance: z.string(),
    }),
  ),
  suggested_rewrite: z.string().describe("A full improved version of the resolution in the standard WHEREAS / RESOLVED format"),
  open_questions: z.array(z.string()).describe("Facts only the author can supply"),
});
export type Feedback = z.infer<typeof FeedbackSchema>;

export interface StepCost {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  usd: number;
}
