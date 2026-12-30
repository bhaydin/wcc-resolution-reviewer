import { buildPrompt } from "./own-ai.js";
import { FIELDS, button, card, el, render } from "./render.js";

const $ = (id) => document.getElementById(id);
function updateCount(id) {
  const f = $(id);
  const max = Number(f.dataset.max);
  const c = document.querySelector(`.count[data-for="${id}"]`);
  const over = f.value.length > max;
  c.textContent = `${over ? "Longer than the official form allows. You can still get it reviewed, and the suggested rewrite will fit. " : ""}${f.value.length.toLocaleString()} / ${max.toLocaleString()}`;
  c.classList.toggle("over", over);
}

// Keeps the draft in this tab, so a refresh or a look at the terms doesn't lose it. Storage can be turned off; then it just isn't kept.
const DRAFT = "wcc-draft";
const store = {
  load() { try { return JSON.parse(sessionStorage.getItem(DRAFT)) || {}; } catch { return {}; } },
  save(d) { try { sessionStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* not kept */ } },
};
const draft = () => Object.fromEntries(FIELDS.map((f) => [f, $(f).value]));

const saved = store.load();
for (const id of FIELDS) {
  if (typeof saved[id] === "string" && !$(id).value) $(id).value = saved[id];
  $(id).addEventListener("input", () => {
    updateCount(id);
    store.save(draft());
  });
  updateCount(id);
}
$("clear").addEventListener("click", () => {
  for (const id of FIELDS) {
    $(id).value = "";
    updateCount(id);
  }
  store.save(draft());
  refreshPrompt();
  $("title").focus();
});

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
    if (Date.now() - started > 90_000) setBusyText("Still working. Some reviews take a few minutes. Keep this page open.");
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

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const body = { ...draft(), acceptedTerms: $("agree").value };
  show("Reviewing. This usually takes a minute or two while it checks the WCC's criteria, earlier positions and current rules. Keep this page open.", () => runReview(body), body);
});

let ticking;
/** Shows that a review is under way, with the time so far. Only the message is read out by screen readers. */
function busy(message) {
  const time = el("span", { className: "time", textContent: "0:00" });
  time.setAttribute("aria-hidden", "true");
  const started = Date.now();
  ticking = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
  $("status").className = "busy";
  $("status").replaceChildren(el("span", { className: "spin" }), el("p", { textContent: message }), time);
  $("status").scrollIntoView({ block: "center" });
}
const setBusyText = (text) => {
  const p = $("status").querySelector("p");
  if (p && p.textContent !== text) p.textContent = text;
};
const TITLE = document.title;

/** Runs one request and shows its outcome. `body` is what was sent, in case the author wants to send it again. */
async function show(message, request, body) {
  const status = $("status");
  const result = $("result");
  busy(message);
  document.title = "Reviewing…";
  result.hidden = true;
  result.replaceChildren();
  $("own-ai").hidden = true;
  $("submit").disabled = true;
  try {
    const { res, data } = await request();
    document.title = "Done: your review";
    idle();
    if (data.reason === "daily_cap") {
      renderFull();
      return;
    }
    if (data.alreadyReviewed) {
      renderRepeat(data, body);
      return;
    }
    if (!res.ok) throw new Error((data.error || `Something went wrong (${res.status}).`) + (data.requestId ? ` Reference: ${data.requestId}` : ""));
    if (data.notAResolution) {
      status.textContent = data.message;
      return;
    }
    render(result, data, ownAiButton("Get the prompt"));
    result.append(el("p", { className: "buttons" }, button("Print or save as PDF", () => window.print(), "secondary")),
      el("p", { className: "hint", textContent: `Print or save this now if you want to keep it. Reference: ${data.requestId}` }));
    reveal();
  } catch (err) {
    idle();
    document.title = TITLE;
    status.className = "error";
    status.replaceChildren(err.message, " ", ownAiButton("Use your own AI instead"));
  } finally {
    $("submit").disabled = false;
  }
}

const idle = () => {
  clearInterval(ticking);
  $("status").className = "";
  $("status").replaceChildren();
};
function reveal() {
  $("result").hidden = false;
  $("result").scrollIntoView();
}
const ownAiButton = (text) => button(text, openOwnAi, "secondary");

const option = (title, text, action) => el("div", { className: "option" }, el("h3", { textContent: title }), el("p", { textContent: text }), action);

/** Shown instead of a review when this resolution has already had one. */
function renderRepeat({ reviewedAt, canReview, statusUrl, key, requestId }, body) {
  const day = new Date(reviewedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const mine = Boolean(statusUrl);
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
  reveal();
}

/** Shown when today's shared limit is used up. The limit starts over at midnight UTC, so say when that is for the reader. */
function renderFull() {
  const now = new Date();
  const opens = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const when = `${opens.toLocaleTimeString("en-US", { hour: "numeric", timeZoneName: "short" })} ${opens.getDate() === now.getDate() ? "today" : "tomorrow"}`;
  $("result").append(card("This site is full for today",
    el("p", { textContent: "Each review costs money to run, so there's a daily limit that everyone shares, and it's used up. Your draft is still in the form above." }),
    option("Check it now with your own AI", "Get a prompt with your text, the same criteria and the closest earlier WCC positions. It works in Claude, ChatGPT, Gemini or Grok.", ownAiButton("Get the prompt")),
    option("Come back later", `Reviews open again at ${when}. Copy your draft somewhere safe if you're closing this tab.`)));
  reveal();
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
  $("own-ai").scrollIntoView();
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
const openFromLink = () => location.hash === "#own-ai" && openOwnAi();
addEventListener("hashchange", openFromLink);
openFromLink();
