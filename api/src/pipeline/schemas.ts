import { z } from "zod";

export const GateSchema = z.object({
  decision: z.enum(["resolution", "not_resolution", "unsure"]),
  category: z.enum([
    "citizen_resolution",
    "question_or_help_request",
    "unrelated_content",
    "instructions_to_the_ai",
    "test_or_gibberish",
    "abusive_or_harmful",
  ]),
  reason: z.string().describe("One sentence explaining the decision"),
});
export type Gate = z.infer<typeof GateSchema>;

export const IntakeSchema = z.object({
  title: z.string().describe("Short title for the resolution, or empty if none given"),
  topic_area: z.string().describe("e.g. fisheries, wildlife, outdoor heritage, law enforcement, land/water access"),
  species_or_resource: z.string().describe("Species, water body or resource involved, or empty"),
  problem_statement: z.string().describe("The problem the author describes, in one or two sentences"),
  requested_action: z.string().describe("The change the author asks for, in one or two sentences"),
  likely_change_route: z.enum(["administrative_rule", "legislation", "dnr_policy_or_program", "unclear"]),
  missing_elements: z.array(z.string()).describe("Required parts of a resolution that are absent or empty"),
  is_resolution: z.boolean().describe("False if the text is not an attempt at a citizen resolution at all"),
});
export type Intake = z.infer<typeof IntakeSchema>;

const VerdictSchema = z.enum(["likely_to_advance", "needs_work", "likely_rejected"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const FitSchema = z.object({
  rubric_findings: z.array(
    z.object({
      criterion: z.string(),
      status: z.enum(["meets", "partially_meets", "does_not_meet", "not_applicable"]),
      explanation: z.string(),
    }),
  ),
  mission_fit: z.string().describe("Whether the topic is within the WCC's advisory scope, and why"),
  // The verdict is worked out from this list in code (pipeline/verdict.ts), so every "needs work" has a stated reason.
  problems: z
    .array(
      z.object({
        effect: z.enum(["reject", "send_back"]),
        kind: z.enum([
          "out_of_scope",
          "wcc_internal_business",
          "attacks_or_disparages",
          "nothing_to_vote_on",
          "unclear_change",
          "not_one_yes_no_question",
          "more_than_one_issue",
          "question_does_not_match_issue",
          "opinion_without_facts",
          "wrong_about_current_rule",
          "form_rule_broken",
        ]),
        explanation: z.string().describe("One or two sentences that quote or point to the wording"),
      }),
    )
    .describe("Only problems that would make the review team reject the resolution or send it back. Empty if there are none"),
});
export type Fit = z.infer<typeof FitSchema>;

export const FeedbackSchema = z.object({
  verdict: VerdictSchema,
  summary: z.string().describe("Three to five plain-language sentences for the author"),
  strengths: z.array(z.string()),
  improvements: z.array(
    z.object({
      priority: z.enum(["must", "should", "could"]).describe("must: required to be accepted; should: clearly improves it; could: makes it stronger"),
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
  suggested: z.object({
    title: z.string(),
    issue: z.string(),
    question: z.string(),
    supporting_data: z.string(),
  }).describe("Improved resolution in the four parts of the 2027 online form"),
  open_questions: z.array(z.string()).describe("Facts only the author can supply"),
  process_reminders: z.array(z.string()),
});
export type Feedback = z.infer<typeof FeedbackSchema>;

export const PositionsSchema = z.object({
  matches: z.array(
    z.object({
      source: z.enum(["wcc_position", "county_resolution"]),
      year: z.number().int(),
      question_no: z.string(),
      position: z.string(),
      question: z.string(),
      place: z.enum(["same_place", "different_place", "statewide_and_local"]),
      similarity: z.enum(["same", "similar", "related"]),
      says_whats_new: z.boolean().describe("True if the draft mentions this earlier entry, or says what has changed or been learned since"),
      explanation: z.string(),
    }),
  ),
});
export type Positions = z.infer<typeof PositionsSchema>;

/** A prior position as the writer and the author see it. */
export interface PriorMatch {
  source: "wcc_position" | "county_resolution";
  year: number;
  question_no: string;
  position: string;
  question: string;
  similarity: "same" | "similar" | "related";
  explanation: string;
  within_five_years: boolean;
  /** An earlier county resolution asked for the same thing and was supported, and the draft doesn't say what is new. */
  needs_whats_new: boolean;
}

export interface StepCost {
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  usd: number;
}
