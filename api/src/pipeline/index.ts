import { fit, intake, research, writer } from "./steps";
import type { Feedback, Intake, StepCost } from "./schemas";

export interface ReviewResult {
  feedback: Feedback | null;
  intake: Intake;
  notAResolution: boolean;
  costs: StepCost[];
  totalUsd: number;
}

/**
 * Fixed pipeline: intake -> (rubric fit || rules research) -> writer.
 * Each step's model is set by app settings; see lib/config.ts.
 */
export async function reviewResolution(text: string): Promise<ReviewResult> {
  const costs: StepCost[] = [];

  const i = await intake(text);
  costs.push(i.cost);
  if (!i.data.is_resolution) {
    return { feedback: null, intake: i.data, notAResolution: true, costs, totalUsd: sum(costs) };
  }

  const [f, r] = await Promise.all([fit(text, i.data), research(i.data)]);
  costs.push(f.cost, r.cost);

  const w = await writer(text, i.data, f.data, r.notes);
  costs.push(w.cost);

  return { feedback: w.data, intake: i.data, notAResolution: false, costs, totalUsd: sum(costs) };
}

const sum = (c: StepCost[]) => c.reduce((a, b) => a + b.usd, 0);
