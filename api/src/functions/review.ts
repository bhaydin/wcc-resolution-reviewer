import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { config } from "../lib/config";
import { addSpend, spentTodayUsd, takeRateSlot } from "../lib/spend";
import { reviewResolution } from "../pipeline";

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

  let text = "";
  try {
    const body = (await req.json()) as { text?: unknown };
    text = typeof body.text === "string" ? body.text.trim() : "";
  } catch {
    return json(400, { error: "Send JSON like {\"text\": \"...your resolution...\"}." });
  }
  if (text.length < 80) return json(400, { error: "That's too short to review. Paste the full resolution." });
  if (text.length > config.maxResolutionChars) {
    return json(413, { error: `Resolutions are limited to ${config.maxResolutionChars.toLocaleString()} characters.` });
  }

  if ((await spentTodayUsd()) >= config.dailySpendLimitUsd) {
    return json(503, { error: "Today's review capacity is used up. Please try again tomorrow." });
  }
  if (!(await takeRateSlot(clientIp(req)))) {
    return json(429, { error: "You've hit the hourly review limit. Please try again in an hour." });
  }

  try {
    const result = await reviewResolution(text);
    await addSpend(result.totalUsd);
    ctx.log(`review ok usd=${result.totalUsd.toFixed(4)} steps=${JSON.stringify(result.costs)}`);
    if (result.notAResolution) {
      return json(200, {
        notAResolution: true,
        message: "This doesn't look like a citizen resolution. Paste the resolution text you plan to submit.",
      });
    }
    // Costs stay in the logs; the public response carries only the feedback.
    return json(200, { feedback: result.feedback, intake: result.intake });
  } catch (err) {
    ctx.error("review failed", err);
    return json(502, { error: "The review didn't finish. Please try again in a minute." });
  }
}

app.http("review", { methods: ["POST"], authLevel: "anonymous", route: "review", handler: review });
