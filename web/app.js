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
  c.textContent = `${f.value.length.toLocaleString()} / ${max.toLocaleString()}`;
  c.classList.toggle("over", f.value.length > max);
}
for (const id of FIELDS) {
  $(id).addEventListener("input", () => updateCount(id));
  updateCount(id);
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("status");
  const result = $("result");
  status.className = "";
  status.textContent = "Reviewing. This usually takes under a minute while it checks the rubric, prior WCC positions and current rules.";
  result.hidden = true;
  result.replaceChildren();
  $("submit").disabled = true;
  try {
    const body = Object.fromEntries(FIELDS.map((f) => [f, $(f).value]));
    const res = await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error || `Something went wrong (${res.status}).`) + (data.requestId ? ` Reference: ${data.requestId}` : ""));
    if (data.notAResolution) {
      status.textContent = data.message;
      return;
    }
    status.textContent = data.requestId ? `Reference: ${data.requestId}` : "";
    render(data);
  } catch (err) {
    status.className = "error";
    status.textContent = err.message;
  } finally {
    $("submit").disabled = false;
  }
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

  const blocking = priorPositions.filter((p) => p.similarity !== "related");
  if (blocking.length) {
    r.append(card("Prior WCC positions",
      el("p", { className: "hint", textContent: "The WCC rejects a resolution on an issue it has taken a position on within the last five years." }),
      ...blocking.map((p) => el("div", { className: `prior ${p.similarity === "same" && p.within_five_years ? "blocking" : ""}` },
        el("strong", { textContent: `${p.year}, question ${p.question_no}: ${p.position}` }),
        el("div", { textContent: p.question }),
        el("div", { className: "hint", textContent: `${SIMILARITY[p.similarity]}${p.within_five_years ? ", within five years" : ", older than five years"}. ${p.explanation}` })))));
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

  r.hidden = false;
  r.scrollIntoView({ behavior: "smooth" });
}
