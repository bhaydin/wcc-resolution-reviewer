// Turns a review into page elements. The review page and the sample page share it, so the sample always looks like the real thing.

export const FIELDS = ["title", "issue", "question", "supporting_data"];
export const NAMES = { title: "Title", issue: "Issue", question: "Proposed resolution", supporting_data: "Supporting data", all: "Format" };
const LABELS = {
  likely_to_advance: "Likely to be accepted",
  needs_work: "Needs work before submitting",
  likely_rejected: "Likely to be rejected",
};
const PRIORITY = { must: "Must fix", should: "Should fix", could: "Could improve" };
const SIMILARITY = { same: "Same issue", similar: "Similar issue", related: "Related" };
const OFFICIAL_FORM = "https://survey123.arcgis.com/share/695385b738df44459d9cd0856b27a87e";

// Everything from the API is rendered as text, never as HTML.
export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of children) if (c != null) n.append(c);
  return n;
}
export const card = (title, ...body) => el("div", { className: "card" }, title ? el("h2", { textContent: title }) : null, ...body);
export function button(text, onClick, className = "") {
  const b = el("button", { type: "button", textContent: text, className });
  b.addEventListener("click", onClick);
  return b;
}

function checkList(checks) {
  return el("ul", {}, ...checks.map((c) =>
    el("li", { className: `check ${c.ok ? "" : "fail"}`, textContent: `${NAMES[c.field] || c.field}: ${c.message}` })));
}

/** Shows a finished review in `r`. `ownAi` is the button or link that leads to the own-AI prompt. */
export function render(r, { feedback: fb, checks, suggestedChecks, priorPositions }, ownAi) {
  const outcome = card(LABELS[fb.verdict] || fb.verdict, el("p", { textContent: fb.summary }));
  outcome.classList.add("outcome", `v-${fb.verdict}`);
  r.append(outcome);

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
      el("ol", { className: "fixes" }, ...fb.improvements.map((i) =>
        el("li", {},
          el("h3", {}, PRIORITY[i.priority] ? el("span", { className: `tag ${i.priority}`, textContent: PRIORITY[i.priority] }) : null, i.issue),
          el("p", {}, el("strong", { textContent: "Why it matters: " }), i.why_it_matters),
          el("p", {}, el("strong", { textContent: "How to fix it: " }), i.how_to_fix))))));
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
    const copy = button("Copy", async () => {
      try {
        await navigator.clipboard.writeText(fb.suggested[f]);
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Select the text to copy it";
      }
      setTimeout(() => (copy.textContent = "Copy"), 3000);
    }, "secondary");
    copy.setAttribute("aria-label", `Copy the suggested ${NAMES[f].toLowerCase()}`);
    const check = suggestedChecks.find((c) => c.field === f);
    return el("div", { className: "part" },
      el("h3", {}, el("span", { textContent: `${NAMES[f]}${check ? ` (${check.message})` : ""}` }), copy),
      el("pre", { textContent: fb.suggested[f] }));
  });
  r.append(card("Suggested rewrite", el("p", { className: "hint", textContent: "Fill in anything in [brackets] before you submit. Each part matches a field on the official form." }), ...parts));

  r.append(card("When you're ready to submit",
    fb.process_reminders?.length ? el("ul", {}, ...fb.process_reminders.map((s) => el("li", { textContent: s }))) : null,
    el("p", {}, "This site doesn't submit anything for you. Send your final version through the ",
      el("a", { href: OFFICIAL_FORM, target: "_blank", rel: "noopener noreferrer", textContent: "official WCC form" }), ".")));

  const next = card("Checking your next draft",
    el("p", { textContent: "Once you've made changes, your own AI can check them against the same criteria as often as you like. Each full review here costs this site money." }),
    ownAi);
  next.classList.add("no-print");
  r.append(next);
}
