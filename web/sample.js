import { FIELDS, NAMES, el, render } from "./render.js";

const { draft, review } = await fetch("sample-review.json").then((r) => r.json());
for (const f of FIELDS) {
  document.getElementById("draft").append(el("dt", { textContent: NAMES[f] }), el("dd", { textContent: draft[f] || "(left blank)" }));
}
const result = document.getElementById("result");
result.replaceChildren();
render(result, review, el("a", { className: "button plain", href: "review.html#own-ai", textContent: "Get the prompt" }));
