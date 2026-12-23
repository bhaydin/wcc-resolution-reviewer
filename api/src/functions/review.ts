import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { config } from "../lib/config";
import { addSpend, spentTodayUsd, takeRateSlot } from "../lib/spend";
import { reviewResolution } from "../pipeline";
import { LIMITS, ResolutionInput } from "../lib/checks";

function clientIp(req: HttpRequest): string {
  // Static Web Apps forwards the caller's address in x-forwarded-for.
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0].trim().replace(/:\d+$/, "") || "unknown";
}

const json = (status: number, body: unknown): HttpResponseInit => ({ status, jsonBody: body });

export async function review(req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> {
  if (config.killSwitch) {
    return json(503, { error: "The reviewer is paused right now. Please try again later." });
  }

  let input: ResolutionInput;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
    input = { title: str("title"), issue: str("issue"), question: str("question"), supporting_data: str("supporting_data") };
  } catch {
    return json(400, { error: "Send JSON with title, issue, question and supporting_data." });
  }
  if (!input.title || !input.issue || !input.question) {
    return json(400, { error: "Fill in the title, the issue and the proposed question. Supporting data is optional." });
  }
  if (input.issue.length < 80) return json(400, { error: "The issue is too short to review. Describe the concern and why it matters." });
  // Allow some slack over the form limits so authors can get help trimming, but refuse anything far larger.
  const total = input.title.length + input.issue.length + input.question.length + input.supporting_data.length;
  const ceiling = 2 * (LIMITS.title + LIMITS.issue + LIMITS.question + LIMITS.supporting_data);
  if (total > ceiling) return json(413, { error: "That's far longer than the form allows. Trim it closer to the limits and try again." });

  if ((await spentTodayUsd()) >= config.dailySpendLimitUsd) {
    return json(503, { error: "Today's review capacity is used up. Please try again tomorrow." });
  }
  if (!(await takeRateSlot(clientIp(req)))) {
    return json(429, { error: "You've hit the hourly review limit. Please try again in an hour." });
  }

  try {
    const result = await reviewResolution(input);
    await addSpend(result.totalUsd);
    ctx.log(`review ok usd=${result.totalUsd.toFixed(4)} steps=${JSON.stringify(result.costs)}`);
    if (result.notAResolution) {
      return json(200, {
        notAResolution: true,
        message: "This doesn't look like a citizen resolution. Paste the resolution text you plan to submit.",
      });
    }
    // Costs stay in the logs; the public response carries only the feedback.
    return json(200, {
      feedback: result.feedback,
      checks: result.checks,
      suggestedChecks: result.suggestedChecks,
      priorPositions: result.priorPositions,
    });
  } catch (err) {
    ctx.error("review failed", err);
    return json(502, { error: "The review didn't finish. Please try again in a minute." });
  }
}

app.http("review", { methods: ["POST"], authLevel: "anonymous", route: "review", handler: review });
