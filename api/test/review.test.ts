import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { HttpRequest, InvocationContext } from "@azure/functions";
import { config } from "../src/lib/config";
import * as audit from "../src/lib/audit";
import * as spend from "../src/lib/spend";
import * as repeats from "../src/lib/repeats";
import * as pipeline from "../src/pipeline";
import { ipKey } from "../src/lib/tables";
import { TERMS_VERSION } from "../src/lib/terms";
import { isStale, ReviewJob, status, submit, work } from "../src/functions/review";

const good = { title: "Panfish limit", issue: "x".repeat(200), question: "Would you support a limit?", supporting_data: "" };
const rewrite = { title: "Bag limit", issue: "y".repeat(200), question: "Shall we?", supporting_data: "" };
const result = { feedback: { verdict: "needs_work", suggested: rewrite }, checks: [], suggestedChecks: [], priorPositions: [], gate: { decision: "resolution" }, notAResolution: false };

let store: Map<string, string>;
let rows: repeats.ReviewRow[];
let spent: number;
let runs: number;

const path = (r: { requestId: string; receivedAt: string }) => `${r.receivedAt.slice(0, 10)}/${r.requestId}`;
const only = () => JSON.parse([...store.values()][0]) as audit.AuditRecord;

beforeEach(() => {
  mock.restoreAll();
  store = new Map();
  rows = [];
  spent = 0;
  runs = 0;
  config.killSwitch = false;
  mock.method(audit, "writeAudit", async (r: audit.AuditRecord) => void store.set(path(r), JSON.stringify(r)));
  mock.method(audit, "readAudit", async (r: ReviewJob) => (store.has(path(r)) ? JSON.parse(store.get(path(r))!) : null));
  mock.method(spend, "spentTodayUsd", async () => spent);
  mock.method(spend, "addSpend", async (usd: number) => void (spent += usd));
  mock.method(spend, "takeRateSlot", async () => true);
  mock.method(repeats, "recentReviews", async () => rows);
  mock.method(repeats, "rememberReview", async (r: audit.AuditRecord, d: typeof good) =>
    void rows.push({ requestId: r.requestId, receivedAt: r.receivedAt, clientId: r.clientId, ipKey: ipKey(r.ip), submitted: repeats.fingerprint(d) }));
  mock.method(repeats, "rememberRewrite", async (r: audit.AuditRecord, d: typeof good) =>
    void (rows.find((x) => x.requestId === r.requestId)!.suggested = repeats.fingerprint(d)));
  mock.method(pipeline, "reviewResolution", async (_input: unknown, costs: { step: string; model: string; usd: number }[]) => {
    runs++;
    costs.push({ step: "gate", model: "fake:gate", usd: 0.25 });
    return result;
  });
});

function ctx() {
  const jobs: ReviewJob[] = [];
  const c = { log() {}, error() {}, extraOutputs: { set: (_: unknown, job: ReviewJob) => jobs.push(job) } };
  return { c: c as unknown as InvocationContext, jobs };
}
const post = (body: object, from: { ip?: string; cookie?: string } = {}) =>
  new HttpRequest({ method: "POST", url: "https://x/api/review", headers: { "x-forwarded-for": `${from.ip ?? "203.0.113.9"}:1234`, ...(from.cookie ? { cookie: from.cookie } : {}) }, body: { string: JSON.stringify({ acceptedTerms: TERMS_VERSION, ...body }) } });
function poll(url: string, key?: string) {
  const [day, id] = url.split("/").slice(-2);
  return status(new HttpRequest({ method: "GET", url: `https://x${url}`, params: { day, id }, headers: key ? { "x-review-key": key } : {} }), ctx().c);
}
async function queued() {
  const { c, jobs } = ctx();
  const res = await submit(post(good), c);
  assert.equal(res.status, 202);
  assert.equal(jobs.length, 1);
  const cookie = String((res.headers as Record<string, string>)["Set-Cookie"]).split(";")[0];
  return { job: jobs[0], cookie, ...(res.jsonBody as { statusUrl: string; key: string; requestId: string }) };
}

test("a review is queued, worked, then sent back exactly as saved", async () => {
  const q = await queued();
  assert.equal(runs, 0);
  assert.equal((await poll(q.statusUrl, q.key)).status, 202);

  await work(q.job, ctx().c);
  const res = await poll(q.statusUrl, q.key);
  assert.equal(res.status, 200);
  const rec = only();
  assert.deepEqual(res.jsonBody, rec.response);
  assert.equal(rec.status, "reviewed");
  assert.equal(rec.ip, "203.0.113.9");
  assert.deepEqual(rec.input, good);
  assert.equal(rec.acceptedTerms, TERMS_VERSION);
  assert.equal(rec.totalUsd, 0.25);
  assert.equal(spent, 0.25);
  assert.ok(!("key" in (res.jsonBody as object)));
});

test("only the browser holding the key can open a review", async () => {
  const q = await queued();
  await work(q.job, ctx().c);
  assert.equal((await poll(q.statusUrl)).status, 404);
  assert.equal((await poll(q.statusUrl, "wrong")).status, 404);
  assert.equal((await poll("/api/review/2026-12-24/..%2f..%2fsecret", q.key)).status, 404);
});

test("invalid input is answered at once and never queued", async () => {
  const { c, jobs } = ctx();
  assert.equal((await submit(post({ ...good, issue: "short" }), c)).status, 400);
  assert.equal(jobs.length, 0);
  assert.equal(only().status, "invalid_input");
});

test("a draft far over the form's limits is still reviewed, up to a point", async () => {
  assert.equal((await submit(post({ ...good, issue: "Panfish are small. ".repeat(270) }), ctx().c)).status, 202);
  const { c, jobs } = ctx();
  assert.equal((await submit(post({ ...good, issue: "Deer are many. ".repeat(1100) }), c)).status, 413);
  assert.equal(jobs.length, 0);
});

test("no record on file means no review", async () => {
  mock.method(audit, "writeAudit", async () => { throw new Error("storage down"); });
  const { c, jobs } = ctx();
  assert.equal((await submit(post(good), c)).status, 503);
  assert.equal(jobs.length, 0);
});

test("a message delivered twice is reviewed once", async () => {
  const q = await queued();
  await work(q.job, ctx().c);
  await work(q.job, ctx().c);
  assert.equal(runs, 1);
  assert.equal(only().status, "reviewed");
});

test("a worker that died partway is reported, not run again", async () => {
  const q = await queued();
  store.set(path(q.job), JSON.stringify({ ...only(), status: "working", startedAt: new Date().toISOString() }));
  await work(q.job, ctx().c);
  assert.equal(runs, 0);
  assert.equal((await poll(q.statusUrl, q.key)).status, 502);
});

test("the kill switch and the daily cap also stop reviews already in the queue", async () => {
  const a = await queued();
  config.killSwitch = true;
  await work(a.job, ctx().c);
  assert.equal(only().status, "paused");

  store.clear();
  config.killSwitch = false;
  const b = await queued();
  spent = config.dailySpendLimitUsd;
  await work(b.job, ctx().c);
  assert.equal(only().status, "daily_cap");
  assert.equal(runs, 0);
});

test("a failed review still counts what it spent", async () => {
  mock.method(pipeline, "reviewResolution", async (_: unknown, costs: { step: string; model: string; usd: number }[]) => {
    costs.push({ step: "fit", model: "fake:fit", usd: 0.1 });
    throw new Error("model unavailable");
  });
  const q = await queued();
  await work(q.job, ctx().c);
  assert.equal(spent, 0.1);
  const res = await poll(q.statusUrl, q.key);
  assert.equal(res.status, 502);
  assert.ok(!JSON.stringify(res.jsonBody).includes("model unavailable"));
});

test("a review with no worker behind it goes stale", () => {
  const now = Date.now();
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  assert.equal(isStale({ status: "working", receivedAt: ago(20), startedAt: ago(5) }, now), false);
  assert.equal(isStale({ status: "working", receivedAt: ago(20), startedAt: ago(12) }, now), true);
  assert.equal(isStale({ status: "queued", receivedAt: ago(5) }, now), false);
  assert.equal(isStale({ status: "queued", receivedAt: ago(16) }, now), true);
});

interface RepeatBody { alreadyReviewed: true; canReview: boolean; statusUrl?: string; key?: string }

test("a repeat isn't queued; its own browser gets the earlier review back", async () => {
  const q = await queued();
  await work(q.job, ctx().c);
  const { c, jobs } = ctx();
  const res = await submit(post(good, { cookie: q.cookie }), c);
  const body = res.jsonBody as RepeatBody;
  assert.equal(res.status, 409);
  assert.equal(body.canReview, true);
  assert.equal(jobs.length, 0);
  assert.equal((await poll(body.statusUrl!, body.key)).status, 200);
  const rec = [...store.values()].map((r) => JSON.parse(r) as audit.AuditRecord).find((r) => r.status === "already_reviewed")!;
  assert.deepEqual(rec.repeat, { of: q.requestId, match: "browser", overlap: 1, confirmed: false });
  assert.deepEqual(rec.input, good);
});

test("coming back with our rewrite is a repeat too", async () => {
  const q = await queued();
  await work(q.job, ctx().c);
  assert.equal((await submit(post(rewrite, { cookie: q.cookie }), ctx().c)).status, 409);
});

test("someone else with the same text is told, but can't open the review", async () => {
  const q = await queued();
  await work(q.job, ctx().c);
  for (const from of [{}, { ip: "198.51.100.1" }]) {
    const res = await submit(post(good, from), ctx().c);
    assert.equal(res.status, 409);
    assert.ok(!("key" in (res.jsonBody as object)) && !("statusUrl" in (res.jsonBody as object)));
  }
});

test("a confirmed repeat is reviewed, up to the daily number per person", async () => {
  const again = { ...good, confirmRepeat: true };
  const first = await queued();
  for (let i = 1; i < config.reviewsPerResolutionPerDay; i++) assert.equal((await submit(post(again, { cookie: first.cookie }), ctx().c)).status, 202);
  const { c, jobs } = ctx();
  const res = await submit(post(again, { cookie: first.cookie }), c);
  assert.equal(res.status, 409);
  assert.equal((res.jsonBody as RepeatBody).canReview, false);
  assert.equal(jobs.length, 0);
  assert.equal((await submit(post(again, { ip: "198.51.100.1" }), ctx().c)).status, 202);
});

test("a review that failed doesn't count as reviewed", async () => {
  mock.method(pipeline, "reviewResolution", async () => { throw new Error("model unavailable"); });
  const q = await queued();
  await work(q.job, ctx().c);
  assert.equal((await submit(post(good, { cookie: q.cookie }), ctx().c)).status, 202);
});

test("if the repeat check itself fails, the review still runs", async () => {
  mock.method(repeats, "recentReviews", async () => { throw new Error("table down"); });
  assert.equal((await submit(post(good), ctx().c)).status, 202);
});

test("nothing is reviewed until the current terms are agreed to", async () => {
  for (const acceptedTerms of [undefined, true, "2020-01-01"]) {
    const { c, jobs } = ctx();
    const res = await submit(post({ ...good, acceptedTerms }), c);
    assert.equal(res.status, 400);
    assert.match((res.jsonBody as { error: string }).error, /agree to the terms/);
    assert.equal(jobs.length, 0);
  }
});

test("a full day is marked so the page can offer another way", async () => {
  spent = config.dailySpendLimitUsd;
  const res = await submit(post(good), ctx().c);
  assert.equal(res.status, 503);
  assert.equal((res.jsonBody as { reason: string }).reason, "daily_cap");
});
