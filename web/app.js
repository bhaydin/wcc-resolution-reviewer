const $ = (id) => document.getElementById(id);
const MAX = 12000;
const LABELS = {
  likely_to_advance: "Likely to advance",
  needs_work: "Needs work",
  likely_rejected: "Likely to be rejected",
};

// Everything from the API is rendered as text, never as HTML.
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of children) n.append(c);
  return n;
}

$("text").addEventListener("input", () => {
  $("count").textContent = `${$("text").value.length.toLocaleString()} / ${MAX.toLocaleString()}`;
});

$("file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $("text").value = (await f.text()).slice(0, MAX);
  $("text").dispatchEvent(new Event("input"));
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("status");
  const result = $("result");
  status.className = "";
  status.textContent = "Reviewing. This usually takes 30 to 60 seconds while it checks the rubric and looks up current rules.";
  result.hidden = true;
  result.replaceChildren();
  $("submit").disabled = true;
  try {
    const res = await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: $("text").value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    if (data.notAResolution) {
      status.textContent = data.message;
      return;
    }
    status.textContent = "";
    render(data.feedback);
  } catch (err) {
    status.className = "error";
    status.textContent = err.message;
  } finally {
    $("submit").disabled = false;
  }
});

function render(fb) {
  const r = $("result");
  r.append(
    el("div", { className: "card" },
      el("span", { className: `verdict v-${fb.verdict}`, textContent: LABELS[fb.verdict] || fb.verdict }),
      el("p", { textContent: fb.summary })),
  );
  if (fb.improvements?.length) {
    r.append(el("div", { className: "card" },
      el("h2", { textContent: "What to improve" }),
      el("ol", {}, ...fb.improvements.map((i) =>
        el("li", {},
          el("strong", { textContent: i.issue }), el("br"),
          el("span", { textContent: `Why it matters: ${i.why_it_matters}` }), el("br"),
          el("span", { textContent: `How to fix it: ${i.how_to_fix}` }))))));
  }
  if (fb.strengths?.length) {
    r.append(el("div", { className: "card" },
      el("h2", { textContent: "What already works" }),
      el("ul", {}, ...fb.strengths.map((s) => el("li", { textContent: s })))));
  }
  if (fb.applicable_rules?.length) {
    r.append(el("div", { className: "card" },
      el("h2", { textContent: "Rules that apply" }),
      el("ul", {}, ...fb.applicable_rules.map((a) => {
        const safe = /^https:\/\//.test(a.url) ? a.url : null;
        return el("li", {},
          safe ? el("a", { href: safe, target: "_blank", rel: "noopener noreferrer", textContent: a.citation })
               : el("strong", { textContent: a.citation }),
          el("span", { textContent: ` ${a.relevance}` }));
      }))));
  }
  if (fb.open_questions?.length) {
    r.append(el("div", { className: "card" },
      el("h2", { textContent: "Questions only you can answer" }),
      el("ul", {}, ...fb.open_questions.map((q) => el("li", { textContent: q })))));
  }
  const copy = el("button", { type: "button", textContent: "Copy rewrite" });
  copy.addEventListener("click", () => navigator.clipboard.writeText(fb.suggested_rewrite));
  r.append(el("div", { className: "card" },
    el("h2", { textContent: "Suggested rewrite" }),
    el("pre", { textContent: fb.suggested_rewrite }),
    copy));
  r.hidden = false;
  r.scrollIntoView({ behavior: "smooth" });
}
