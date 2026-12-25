import { app, HttpRequest, HttpResponseInit, InvocationContext, output } from "@azure/functions";
import { randomUUID } from "node:crypto";
import { config } from "../lib/config";
import { addSpend, spentTodayUsd, takeRateSlot } from "../lib/spend";
import { AuditRecord, readAudit, writeAudit } from "../lib/audit";
import { findRepeats, recentReviews, rememberReview, rememberRewrite, Repeat } from "../lib/repeats";
import { reviewResolution, totalUsd } from "../pipeline";
import type { StepCost } from "../pipeline/schemas";
import { LIMITS, ResolutionInput } from "../lib/checks";
import { TERMS_VERSION } from "../lib/terms";

// Static Web Apps ends any API request at 45 seconds and a review can take longer, so it runs in three parts:
//   POST /api/review             checks and records the request, queues it, answers 202 with where to look
//   reviewWorker (queue)         runs the pipeline and saves the response in the request's record
//   GET /api/review/{day}/{id}   answers 202 until the saved response is there, then sends exactly that

const COOKIE = "wcc_cid";
const ONE_YEAR = 60 * 60 * 24 * 365;
const QUEUE = "reviews";
const NO_STORE = { "Cache-Control": "no-store" };
const DIDNT_FINISH = { error: "The review didn't finish. Please try again in a minute." };
const PAUSED = { error: "The reviewer is paused right now. Please try again later." };
// The page looks for this reason and offers the own-AI prompt.
const CAP_REACHED = { error: "Today's review capacity is used up. Please try again tomorrow.", reason: "daily_cap" };

// Longer than functionTimeout in host.json, so a record this old has no worker behind it.
const WORKING_LIMIT_MS = 11 * 60_000;
const QUEUED_LIMIT_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

export interface ReviewJob {
  requestId: string;
  receivedAt: string;
}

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

const statusUrl = (r: ReviewJob) => `/api/review/${r.receivedAt.slice(0, 10)}/${r.requestId}`;

/** Earlier reviews of this resolution that finished or are still running. Failed ones don't count against the author. */
async function earlierReviews(input: ResolutionInput, rec: AuditRecord): Promise<{ repeat: Repeat; record: AuditRecord }[]> {
  const found: { repeat: Repeat; record: AuditRecord }[] = [];
  for (const repeat of findRepeats(await recentReviews(), input, rec).slice(0, 20)) {
    const record = await readAudit(repeat);
    if (record && (record.status === "reviewed" || (["queued", "working"].includes(record.status) && !isStale(record, Date.now())))) {
      found.push({ repeat, record });
    }
  }
  return found;
}

/** Puts the final answer in the record. Every answer goes through here so the record holds exactly what is sent back. */
function complete(rec: AuditRecord, status: AuditRecord["status"], httpStatus: number, body: Record<string, unknown>): void {
  rec.status = status;
  rec.httpStatus = httpStatus;
  rec.response = { ...body, requestId: rec.requestId };
  rec.completedAt = new Date().toISOString();
}

const reviewQueue = output.storageQueue({ queueName: QUEUE, connection: "AzureWebJobsStorage" });

/** POST /api/review: everything that can be decided without a model, then hand off to the worker. */
export async function submit(req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> {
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
    ...NO_STORE,
    "Set-Cookie": `${COOKIE}=${cid.id}; Path=/; Max-Age=${ONE_YEAR}; Secure; HttpOnly; SameSite=Strict`,
  };
  const unavailable = { status: 503, jsonBody: { error: "The reviewer is unavailable right now. Please try again later." }, headers };

  const finish = async (status: AuditRecord["status"], httpStatus: number, body: Record<string, unknown>): Promise<HttpResponseInit> => {
    complete(rec, status, httpStatus, body);
    try {
      await writeAudit(rec);
    } catch (err) {
      ctx.error(`audit write failed for ${rec.requestId}`, err);
    }
    return { status: httpStatus, jsonBody: rec.response, headers };
  };

  // Keep the raw body (capped) so the record shows what was actually sent, even if it isn't valid.
  let raw = "";
  try {
    raw = (await req.text()).slice(0, 50_000);
  } catch {
    /* empty body */
  }
  let input: ResolutionInput;
  let confirmed = false;
  try {
    const body = JSON.parse(raw) as Record<string, unknown>;
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
    input = { title: str("title"), issue: str("issue"), question: str("question"), supporting_data: str("supporting_data") };
    rec.input = input;
    confirmed = body.confirmRepeat === true;
    if (typeof body.acceptedTerms === "string") rec.acceptedTerms = body.acceptedTerms.slice(0, 20);
  } catch {
    rec.input = { raw };
    return finish("invalid_input", 400, { error: "Send JSON with title, issue, question and supporting_data." });
  }

  // Nothing reaches a model unless the request is on file first.
  try {
    await writeAudit(rec);
  } catch (err) {
    ctx.error("audit write failed; refusing to review", err);
    return unavailable;
  }

  if (config.killSwitch) return finish("paused", 503, PAUSED);
  if (rec.acceptedTerms !== TERMS_VERSION) {
    return finish("invalid_input", 400, { error: "Please agree to the terms first. If you already ticked the box, the terms have changed: refresh the page and read the new version. Your draft will still be there." });
  }
  if (!input.title || !input.issue || !input.question) {
    return finish("invalid_input", 400, { error: "Fill in the title, the issue and the proposed question. Supporting data is optional." });
  }
  if (input.issue.length < 80) return finish("invalid_input", 400, { error: "The issue is too short to review. Describe the concern and why it matters." });
  // Drafts well over the form limits are welcome, since the rewrite brings them down to size. This only stops pasted books.
  const total = input.title.length + input.issue.length + input.question.length + input.supporting_data.length;
  const ceiling = 4 * (LIMITS.title + LIMITS.issue + LIMITS.question + LIMITS.supporting_data);
  if (total > ceiling) {
    return finish("invalid_input", 413, { error: `That's ${total.toLocaleString("en-US")} characters. This site can review up to ${ceiling.toLocaleString("en-US")}, so please shorten it and try again.` });
  }

  // A repeat costs as much as a first review, so say so and offer the free ways on before running another.
  try {
    const earlier = await earlierReviews(input, rec);
    if (earlier.length) {
      const [{ repeat, record }] = earlier;
      const today = earlier.filter((e) => e.repeat.match !== "text" && Date.now() - Date.parse(e.repeat.receivedAt) < DAY_MS);
      const canReview = today.length < config.reviewsPerResolutionPerDay;
      rec.repeat = { of: repeat.requestId, match: repeat.match, overlap: repeat.overlap, confirmed: confirmed && canReview };
      if (!rec.repeat.confirmed) {
        // Only the browser that ran the earlier review may open it. An address or matching text doesn't prove who's asking.
        const mine = repeat.match === "browser" ? { statusUrl: statusUrl(record), key: record.resultKey } : {};
        return finish("already_reviewed", 409, { alreadyReviewed: true, reviewedAt: record.receivedAt, canReview, ...mine });
      }
    }
  } catch (err) {
    ctx.error(`repeat check failed for ${rec.requestId}; reviewing anyway`, err);
  }

  if ((await spentTodayUsd()) >= config.dailySpendLimitUsd) return finish("daily_cap", 503, CAP_REACHED);
  if (!(await takeRateSlot(rec.ip))) {
    return finish("rate_limited", 429, { error: "You've hit the hourly review limit. Please try again in an hour." });
  }

  rec.status = "queued";
  rec.resultKey = randomUUID();
  try {
    await writeAudit(rec);
  } catch (err) {
    ctx.error(`could not queue ${rec.requestId}`, err);
    return unavailable;
  }
  await rememberReview(rec, input).catch((err) => ctx.error(`could not remember ${rec.requestId}`, err));
  const job: ReviewJob = { requestId: rec.requestId, receivedAt: rec.receivedAt };
  ctx.extraOutputs.set(reviewQueue, job);
  return {
    status: 202,
    jsonBody: {
      working: true,
      requestId: rec.requestId,
      statusUrl: statusUrl(rec),
      key: rec.resultKey,
    },
    headers,
  };
}

/** Runs one queued review. Spends at most once per request, even if the queue delivers the message again. */
export async function work(message: unknown, ctx: InvocationContext): Promise<void> {
  const job = message as ReviewJob;
  const rec = await readAudit(job);
  if (!rec) {
    ctx.error(`no record for queued review ${job.requestId}`);
    return;
  }
  if (rec.status === "working") {
    // Delivered again, so the first attempt died partway. Its tokens are spent; don't spend them twice.
    rec.error = "The worker stopped before finishing.";
    complete(rec, "error", 502, DIDNT_FINISH);
    return writeAudit(rec);
  }
  if (rec.status !== "queued") return;

  // Look again: the switch may have been thrown, or the cap reached, while this waited in the queue.
  if (config.killSwitch) {
    complete(rec, "paused", 503, PAUSED);
    return writeAudit(rec);
  }
  if ((await spentTodayUsd()) >= config.dailySpendLimitUsd) {
    complete(rec, "daily_cap", 503, CAP_REACHED);
    return writeAudit(rec);
  }

  rec.status = "working";
  rec.startedAt = new Date().toISOString();
  await writeAudit(rec);

  const costs: StepCost[] = [];
  try {
    const result = await reviewResolution(rec.input as ResolutionInput, costs);
    rec.gate = result.gate;
    if (result.notAResolution) {
      complete(rec, "not_a_resolution", 200, {
        notAResolution: true,
        message:
          "This doesn't look like a citizen resolution, so it wasn't reviewed. Paste the title, issue and Yes or No question you plan to submit on the WCC form.",
      });
    } else {
      // Costs stay in the logs and the audit record; the public response carries only the feedback.
      complete(rec, "reviewed", 200, {
        feedback: result.feedback,
        checks: result.checks,
        suggestedChecks: result.suggestedChecks,
        priorPositions: result.priorPositions,
      });
      // Authors often come back with the rewrite we suggested, so remember that too.
      if (result.feedback) await rememberRewrite(rec, result.feedback.suggested).catch((err) => ctx.error(`could not remember ${rec.requestId}`, err));
    }
  } catch (err) {
    ctx.error("review failed", err);
    rec.error = String(err).slice(0, 2000);
    complete(rec, "error", 502, DIDNT_FINISH);
  }

  // Counts whether or not the review finished: tokens already used go against the daily limit either way.
  rec.totalUsd = totalUsd(costs);
  rec.models = Object.fromEntries(costs.map((c) => [c.step, c.model]));
  await addSpend(rec.totalUsd).catch((e) => ctx.error("spend update failed", e));
  ctx.log(`review ${rec.requestId} status=${rec.status} usd=${rec.totalUsd.toFixed(4)} steps=${JSON.stringify(costs)}`);
  await writeAudit(rec);
}

/** GET /api/review/{day}/{id}: the saved response once there is one. */
export async function status(req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> {
  const { day, id } = req.params;
  const notFound = { status: 404, jsonBody: { error: "That review wasn't found." }, headers: NO_STORE };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "") || !/^[0-9a-f-]{36}$/.test(id ?? "")) return notFound;

  const rec = await readAudit({ requestId: id, receivedAt: day });
  if (!rec?.resultKey || req.headers.get("x-review-key") !== rec.resultKey) return notFound;

  if (rec.status === "queued" || rec.status === "working") {
    if (!isStale(rec, Date.now())) return { status: 202, jsonBody: { working: true, requestId: rec.requestId }, headers: NO_STORE };
    rec.error = `Gave up waiting while ${rec.status}.`;
    complete(rec, "error", 502, DIDNT_FINISH);
    await writeAudit(rec);
    ctx.error(`review ${rec.requestId}: ${rec.error}`);
  }
  return { status: rec.httpStatus, jsonBody: rec.response, headers: NO_STORE };
}

export function isStale(rec: Pick<AuditRecord, "status" | "receivedAt" | "startedAt">, now: number): boolean {
  return rec.status === "working"
    ? now - Date.parse(rec.startedAt ?? rec.receivedAt) > WORKING_LIMIT_MS
    : now - Date.parse(rec.receivedAt) > QUEUED_LIMIT_MS;
}

app.http("review", { methods: ["POST"], authLevel: "anonymous", route: "review", extraOutputs: [reviewQueue], handler: submit });
app.http("reviewStatus", { methods: ["GET"], authLevel: "anonymous", route: "review/{day}/{id}", handler: status });
app.storageQueue("reviewWorker", { queueName: QUEUE, connection: "AzureWebJobsStorage", handler: work });
