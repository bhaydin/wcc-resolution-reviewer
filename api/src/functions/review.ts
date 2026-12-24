import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { randomUUID } from "node:crypto";
import { config } from "../lib/config";
import { addSpend, spentTodayUsd, takeRateSlot } from "../lib/spend";
import { AuditRecord, writeAudit } from "../lib/audit";
import { reviewResolution, totalUsd } from "../pipeline";
import type { StepCost } from "../pipeline/schemas";
import { LIMITS, ResolutionInput } from "../lib/checks";

const COOKIE = "wcc_cid";
const ONE_YEAR = 60 * 60 * 24 * 365;

function clientIp(req: HttpRequest): string {
  // Static Web Apps forwards the caller's address in x-forwarded-for.
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0].trim().replace(/:\d+$/, "") || "unknown";
}

/** First-party cookie id so repeat use by one browser can be seen in the audit records. */
function clientId(req: HttpRequest): { id: string; isNew: boolean } {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f-]{36})`));
  return m ? { id: m[1], isNew: false } : { id: randomUUID(), isNew: true };
}

export async function review(req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> {
  const cid = clientId(req);
  const rec: AuditRecord = {
    requestId: randomUUID(),
    receivedAt: new Date().toISOString(),
    ip: clientIp(req),
    clientId: cid.id,
    newClient: cid.isNew,
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 400),
    referer: (req.headers.get("referer") ?? "").slice(0, 400),
    input: null,
    status: "started",
  };

  const headers = {
    "Set-Cookie": `${COOKIE}=${cid.id}; Path=/; Max-Age=${ONE_YEAR}; Secure; HttpOnly; SameSite=Strict`,
  };

  // Every answer goes through here so the record holds exactly what was sent back.
  const finish = async (status: AuditRecord["status"], httpStatus: number, body: Record<string, unknown>): Promise<HttpResponseInit> => {
    const jsonBody = { ...body, requestId: rec.requestId };
    rec.status = status;
    rec.httpStatus = httpStatus;
    rec.response = jsonBody;
    rec.completedAt = new Date().toISOString();
    try {
      await writeAudit(rec);
    } catch (err) {
      ctx.error(`audit write failed for ${rec.requestId}`, err);
    }
    return { status: httpStatus, jsonBody, headers };
  };

  // Keep the raw body (capped) so the record shows what was actually sent, even if it isn't valid.
  let raw = "";
  try {
    raw = (await req.text()).slice(0, 50_000);
  } catch {
    /* empty body */
  }
  let input: ResolutionInput;
  try {
    const body = JSON.parse(raw) as Record<string, unknown>;
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
    input = { title: str("title"), issue: str("issue"), question: str("question"), supporting_data: str("supporting_data") };
    rec.input = input;
  } catch {
    rec.input = { raw };
    return finish("invalid_input", 400, { error: "Send JSON with title, issue, question and supporting_data." });
  }

  // Nothing reaches a model unless the request is on file first.
  try {
    await writeAudit(rec);
  } catch (err) {
    ctx.error("audit write failed; refusing to review", err);
    return { status: 503, jsonBody: { error: "The reviewer is unavailable right now. Please try again later." }, headers };
  }

  if (config.killSwitch) return finish("paused", 503, { error: "The reviewer is paused right now. Please try again later." });
  if (!input.title || !input.issue || !input.question) {
    return finish("invalid_input", 400, { error: "Fill in the title, the issue and the proposed question. Supporting data is optional." });
  }
  if (input.issue.length < 80) return finish("invalid_input", 400, { error: "The issue is too short to review. Describe the concern and why it matters." });
  // Allow some slack over the form limits so authors can get help trimming, but refuse anything far larger.
  const total = input.title.length + input.issue.length + input.question.length + input.supporting_data.length;
  const ceiling = 2 * (LIMITS.title + LIMITS.issue + LIMITS.question + LIMITS.supporting_data);
  if (total > ceiling) return finish("invalid_input", 413, { error: "That's far longer than the form allows. Trim it closer to the limits and try again." });

  if ((await spentTodayUsd()) >= config.dailySpendLimitUsd) {
    return finish("daily_cap", 503, { error: "Today's review capacity is used up. Please try again tomorrow." });
  }
  if (!(await takeRateSlot(rec.ip))) {
    return finish("rate_limited", 429, { error: "You've hit the hourly review limit. Please try again in an hour." });
  }

  const costs: StepCost[] = [];
  // Runs whether or not the review finished: tokens already used count against the daily limit either way.
  const settle = async () => {
    rec.totalUsd = totalUsd(costs);
    rec.models = Object.fromEntries(costs.map((c) => [c.step, c.model]));
    await addSpend(rec.totalUsd);
  };
  try {
    const result = await reviewResolution(input, costs);
    await settle();
    rec.gate = result.gate;
    ctx.log(`review ${rec.requestId} usd=${result.totalUsd.toFixed(4)} steps=${JSON.stringify(result.costs)}`);
    if (result.notAResolution) {
      return finish("not_a_resolution", 200, {
        notAResolution: true,
        message:
          "This doesn't look like a citizen resolution, so it wasn't reviewed. Paste the title, issue and Yes or No question you plan to submit on the WCC form.",
      });
    }
    // Costs stay in the logs and the audit record; the public response carries only the feedback.
    return finish("reviewed", 200, {
      feedback: result.feedback,
      checks: result.checks,
      suggestedChecks: result.suggestedChecks,
      priorPositions: result.priorPositions,
    });
  } catch (err) {
    ctx.error("review failed", err);
    if (rec.totalUsd === undefined) await settle().catch((e) => ctx.error("spend update failed", e));
    rec.error = String(err).slice(0, 2000);
    return finish("error", 502, { error: "The review didn't finish. Please try again in a minute." });
  }
}

app.http("review", { methods: ["POST"], authLevel: "anonymous", route: "review", handler: review });
