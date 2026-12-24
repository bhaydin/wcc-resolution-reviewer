import { buildPrompt } from "./own-ai.js";

const $ = (id) => document.getElementById(id);
const FIELDS = ["title", "issue", "question", "supporting_data"];
const NAMES = { title: "Title", issue: "Issue", question: "Proposed resolution", supporting_data: "Supporting data", all: "Format" };
const LABELS = {
  likely_to_advance: "Likely to be accepted",
  needs_work: "Needs work before submitting",
  likely_rejected: "Likely to be rejected",
};
const PRIORITY = { must: "Must fix: ", should: "Should fix: ", could: "Could improve: " };
const SIMILARITY = { same: "Same issue", similar: "Similar issue", related: "Related" };

// Everything from the API is rendered as text, never as HTML.
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of children) if (c != null) n.append(c);
  return n;
}
const card = (title, ...body) => el("div", { className: "card" }, title ? el("h2", { textContent: title }) : null, ...body);

function updateCount(id) {
  const f = $(id);
  const max = Number(f.dataset.max);
  const c = document.querySelector(`.count[data-for="${id}"]`);
  const over = f.value.length > max;
  c.textContent = `${over ? "Longer than the official form allows. You can still get it reviewed, and the suggested rewrite will fit. " : ""}${f.value.length.toLocaleString()} / ${max.toLocaleString()}`;
  c.classList.toggle("over", over);
}
for (const id of FIELDS) {
  $(id).addEventListener("input", () => updateCount(id));
  updateCount(id);
}

const POLL_MS = 3000;
const GIVE_UP_MS = 16 * 60 * 1000; // The API answers for good before this.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sends the resolution, then checks back until the review is done. Returns the final response. */
async function runReview(body) {
  const res = await fetch("/api/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return res.status === 202 ? waitForReview(data) : { res, data };
}

/** Checks on a review until it's done. An earlier review that has finished comes back at once. */
async function waitForReview({ statusUrl, key, requestId }) {
  let res, data;
  const started = Date.now();
  let misses = 0;
  while (Date.now() - started < GIVE_UP_MS) {
    if (Date.now() - started > 90_000) $("status").textContent = "Still working. Some reviews take a few minutes. Keep this page open.";
    try {
      res = await fetch(statusUrl, { headers: { "x-review-key": key } });
      data = await res.json();
      misses = 0;
    } catch {
      // A dropped connection isn't a failed review. Keep asking unless it stays down.
      if (++misses >= 10) throw new Error(`Lost the connection while waiting for your review. Reference: ${requestId}`);
    }
    if (!misses && res.status !== 202) return { res, data };
    await sleep(POLL_MS);
  }
  throw new Error(`The review is taking too long. Please try again later. Reference: ${requestId}`);
}

const draft = () => Object.fromEntries(FIELDS.map((f) => [f, $(f).value]));

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const body = draft();
  show("Reviewing. This can take a minute or two while it checks the rubric, prior WCC positions and current rules. Keep this page open.", () => runReview(body), body);
});

/** Runs one request and shows its outcome. `body` is what was sent, in case the author wants to send it again. */
async function show(message, request, body) {
  const status = $("status");
  const result = $("result");
  status.className = "";
  status.textContent = message;
  result.hidden = true;
  result.replaceChildren();
  $("own-ai").hidden = true;
  $("submit").disabled = true;
  try {
    const { res, data } = await request();
    if (data.alreadyReviewed) {
      status.textContent = "";
      renderRepeat(data, body);
      return;
    }
    if (!res.ok) throw new Error((data.error || `Something went wrong (${res.status}).`) + (data.requestId ? ` Reference: ${data.requestId}` : ""));
    if (data.notAResolution) {
      status.textContent = data.message;
      return;
    }
    status.textContent = data.requestId ? `Reference: ${data.requestId}` : "";
    render(data);
  } catch (err) {
    status.className = "error";
    status.replaceChildren(err.message, " ", ownAiButton("Use your own AI instead"));
  } finally {
    $("submit").disabled = false;
  }
}

function button(text, onClick, className = "") {
  const b = el("button", { type: "button", textContent: text, className });
  b.addEventListener("click", onClick);
  return b;
}
const ownAiButton = (text) => button(text, openOwnAi, "secondary");

/** Shown instead of a review when this resolution has already had one. */
function renderRepeat({ reviewedAt, canReview, statusUrl, key, requestId }, body) {
  const day = new Date(reviewedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const mine = Boolean(statusUrl);
  const option = (title, text, action) => el("div", { className: "option" }, el("h3", { textContent: title }), el("p", { textContent: text }), action);
  $("result").append(card("This resolution has already been reviewed",
    el("p", { textContent: mine
      ? `You had a resolution very close to this one reviewed here on ${day}. Another full review costs this site as much as the first, and it uses up part of a daily limit that everyone shares.`
      : `A resolution very close to this one was reviewed here on ${day}. If that was you on another device, your feedback is still on that device. Another full review costs this site as much as the first, and it uses up part of a daily limit that everyone shares.` }),
    mine ? option("Go back to your feedback", "Opens the review you already have.",
      button("Show my earlier review", () => show("Opening your earlier review.", () => waitForReview({ statusUrl, key, requestId }), body))) : null,
    option("Check your changes with your own AI", "Get a prompt with your latest text, the same rubric and the prior WCC positions. You can run it as often as you like.",
      ownAiButton("Get the prompt")),
    canReview
      ? option("Run another full review here", "Please do this only if you've made real changes, or if this is a different resolution.",
        button("Yes, review it again", () => show("Reviewing again. This can take a minute or two. Keep this page open.", () => runReview({ ...body, confirmRepeat: true }), body), "secondary"))
      : el("p", { className: "hint", textContent: "This resolution has had all the full reviews it can get here today. You can run another one tomorrow." })));
  $("result").hidden = false;
  $("result").scrollIntoView({ behavior: "smooth" });
}

let kit;
async function openOwnAi() {
  try {
    kit ??= await fetch("own-ai.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
  } catch {
    $("status").className = "error";
    $("status").textContent = "The prompt didn't load. Please refresh the page and try again.";
    return;
  }
  $("own-ai").hidden = false;
  refreshPrompt();
  $("own-ai").scrollIntoView({ behavior: "smooth" });
  $("own-ai").querySelector("h2").focus({ preventScroll: true });
}
function refreshPrompt() {
  if (!$("own-ai").hidden) $("own-ai-prompt").value = buildPrompt(kit, draft(), new URL("wcc-positions.txt", location.href).href, new URL("county-resolutions.txt", location.href).href);
}
$("own-ai-open").addEventListener("click", openOwnAi);
$("form").addEventListener("input", refreshPrompt);
$("own-ai-copy").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  try {
    await navigator.clipboard.writeText($("own-ai-prompt").value);
    b.textContent = "Copied";
  } catch {
    $("own-ai-prompt").select();
    b.textContent = "Press Ctrl+C to copy";
  }
  setTimeout(() => (b.textContent = "Copy the prompt"), 3000);
});
$("own-ai-save").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([$("own-ai-prompt").value], { type: "text/plain" }));
  el("a", { href: url, download: "wcc-resolution-prompt.txt" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

function checkList(checks) {
  return el("ul", {}, ...checks.map((c) =>
    el("li", { className: `check ${c.ok ? "" : "fail"}`, textContent: `${NAMES[c.field] || c.field}: ${c.message}` })));
}

function render({ feedback: fb, checks, suggestedChecks, priorPositions }) {
  const r = $("result");
  r.append(card(null,
    el("span", { className: `verdict v-${fb.verdict}`, textContent: LABELS[fb.verdict] || fb.verdict }),
    el("p", { textContent: fb.summary })));

  const failed = checks.filter((c) => !c.ok);
  if (failed.length) r.append(card("Form checks", checkList(failed)));

  const relevant = priorPositions.filter((p) => p.similarity !== "related");
  const blocking = relevant.filter((p) => p.source !== "county_resolution");
  const county = relevant.filter((p) => p.source === "county_resolution");
  if (blocking.length) {
    r.append(card("Prior WCC positions",
      el("p", { className: "hint", textContent: "The WCC rejects a resolution on the same issue it has taken a position on within the last five years. Similar questions don't block yours, and one it supported elsewhere can help your case." }),
      ...blocking.map((p) => el("div", { className: `prior ${p.similarity === "same" && p.within_five_years ? "blocking" : ""}` },
        el("strong", { textContent: `${p.year}, question ${p.question_no}: ${p.position}` }),
        el("div", { textContent: p.question }),
        el("div", { className: "hint", textContent: `${SIMILARITY[p.similarity]}${p.within_five_years ? ", within five years" : ", older than five years"}. ${p.explanation}` })))));
  }

  if (county.length) {
    r.append(card("Earlier county resolutions",
      el("p", { className: "hint", textContent: "Citizen resolutions voted on at county Spring Hearings in the last five years. A county vote isn't a WCC position, so it doesn't block yours. But if an earlier one asked for the same thing, reviewers will want to know what's new." }),
      ...county.map((p) => el("div", { className: "prior" },
        el("strong", { textContent: `${p.year}, resolution ${p.question_no}: ${p.position}` }),
        el("div", { textContent: p.question }),
        el("div", { className: "hint", textContent: `${SIMILARITY[p.similarity]}. ${p.explanation}${p.needs_whats_new ? " Say what has changed since then." : ""}` })))));
  }

  if (fb.improvements?.length) {
    r.append(card("What to improve",
      el("ol", {}, ...fb.improvements.map((i) =>
        el("li", {},
          el("strong", { textContent: `${PRIORITY[i.priority] || ""}${i.issue}` }), el("br"),
          el("span", { textContent: `Why it matters: ${i.why_it_matters}` }), el("br"),
          el("span", { textContent: `How to fix it: ${i.how_to_fix}` }))))));
  }
  if (fb.strengths?.length) r.append(card("What already works", el("ul", {}, ...fb.strengths.map((s) => el("li", { textContent: s })))));

  if (fb.applicable_rules?.length) {
    r.append(card("Rules that apply",
      el("ul", {}, ...fb.applicable_rules.map((a) => {
        const safe = /^https:\/\//.test(a.url) ? a.url : null;
        return el("li", {},
          safe ? el("a", { href: safe, target: "_blank", rel: "noopener noreferrer", textContent: a.citation })
               : el("strong", { textContent: a.citation }),
          el("span", { textContent: ` ${a.relevance}` }));
      }))));
  }
  if (fb.open_questions?.length) r.append(card("Questions only you can answer", el("ul", {}, ...fb.open_questions.map((q) => el("li", { textContent: q })))));

  const parts = FIELDS.filter((f) => fb.suggested[f]).map((f) => {
    const copy = el("button", { type: "button", textContent: "Copy" });
    copy.addEventListener("click", () => navigator.clipboard.writeText(fb.suggested[f]));
    const check = suggestedChecks.find((c) => c.field === f);
    return el("div", { className: "part" },
      el("h3", {}, el("span", { textContent: `${NAMES[f]}${check ? ` (${check.message})` : ""}` }), copy),
      el("pre", { textContent: fb.suggested[f] }));
  });
  r.append(card("Suggested rewrite", el("p", { className: "hint", textContent: "Fill in anything in [brackets] before you submit. Each part matches a field on the official form." }), ...parts));

  if (fb.process_reminders?.length) r.append(card("Before you submit", el("ul", {}, ...fb.process_reminders.map((s) => el("li", { textContent: s })))));

  r.append(card("Checking your next draft",
    el("p", { textContent: "Once you've made changes, your own AI can check them against the same rubric as often as you like. Each full review here costs this site money." }),
    ownAiButton("Get the prompt")));

  r.hidden = false;
  r.scrollIntoView({ behavior: "smooth" });
}
