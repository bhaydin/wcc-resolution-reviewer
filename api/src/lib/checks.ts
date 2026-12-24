// Deterministic checks that don't need a model. Limits match the 2027 online form.
export const LIMITS = { title: 250, issue: 2000, question: 1000, supporting_data: 500 } as const;

export interface ResolutionInput {
  title: string;
  issue: string;
  question: string;
  supporting_data: string;
}

export interface CheckResult {
  field: keyof ResolutionInput | "all";
  kind: "length" | "yes_no" | "whereas";
  ok: boolean;
  message: string;
}

const YES_NO_START = /^(would|do|does|should|shall|will|are|is|can|could|did|have|has)\b/i;
const WHEREAS = /\bwhereas\b|\bbe it (further )?resolved\b|\bnow,? therefore\b/i;

export function runChecks(r: ResolutionInput): CheckResult[] {
  const out: CheckResult[] = [];
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const len = r[k].length;
    const max = LIMITS[k];
    out.push({
      field: k,
      kind: "length",
      ok: len <= max,
      message: len <= max ? `${len} of ${max} characters.` : `${len} characters; the form allows ${max}. Cut ${len - max}.`,
    });
  }
  const q = r.question.trim();
  const isYesNo = YES_NO_START.test(q) && q.endsWith("?") && (q.match(/\?/g) ?? []).length === 1;
  out.push({
    field: "question",
    kind: "yes_no",
    ok: isYesNo,
    message: isYesNo
      ? "Reads as a single Yes or No question."
      : "Must be a single Yes or No question, for example one that starts with \"Would you support\" and ends with a question mark.",
  });
  const hasWhereas = WHEREAS.test(`${r.title}\n${r.issue}\n${r.question}`);
  out.push({
    field: "all",
    kind: "whereas",
    ok: !hasWhereas,
    message: hasWhereas
      ? "Remove \"whereas\" and \"be it resolved\" wording; the WCC asks for plain statements of the issue, background and solution."
      : "No \"whereas\" or \"be it resolved\" wording.",
  });
  return out;
}

export const formatForModel = (r: ResolutionInput) =>
  `<resolution>\n<title>${r.title}</title>\n<issue>${r.issue}</issue>\n<question>${r.question}</question>\n<supporting_data>${r.supporting_data}</supporting_data>\n</resolution>`;
