import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LIMITS } from "../src/lib/checks";
import { TERMS_VERSION } from "../src/lib/terms";

const WEB = join(__dirname, "../../../web");
const pages = Object.fromEntries(readdirSync(WEB).filter((f) => f.endsWith(".html")).map((f) => [f, readFileSync(join(WEB, f), "utf8")]));

test("every page has the same notice, header and footer", () => {
  for (const part of [/<aside class="notice".*?<\/aside>/s, /<header class="site">.*?<\/header>/s, /<footer class="site">.*?<\/footer>/s]) {
    const found = Object.values(pages).map((html) => html.match(part)?.[0]);
    assert.ok(found[0]);
    assert.equal(new Set(found).size, 1);
  }
});

test("links between pages lead somewhere", () => {
  for (const [name, html] of Object.entries(pages)) {
    for (const [, target] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https:|mailto:|\/$)/.test(target)) continue;
      const [file, id] = target.split("#");
      assert.ok(existsSync(join(WEB, file)), `${name} links to ${target}`);
      if (id) assert.ok((file ? pages[file] : html).includes(`id="${id}"`), `${name} links to ${target}`);
    }
  }
});

test("the pages and the API agree on the version of the terms", () => {
  assert.match(pages["review.html"], new RegExp(`<input id="agree" type="checkbox" value="${TERMS_VERSION}" required>`));
  const day = new Date(`${TERMS_VERSION}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  for (const p of ["terms.html", "privacy.html"]) assert.ok(pages[p].includes(`Version of ${day}`), p);
});

test("the form's limits match the ones the review checks", () => {
  for (const [id, max] of Object.entries(LIMITS)) assert.match(pages["review.html"], new RegExp(`id="${id}"[^>]* data-max="${max}"`));
});

test("the sample rewrite fits the official form", () => {
  const { review } = JSON.parse(readFileSync(join(WEB, "sample-review.json"), "utf8"));
  for (const [id, max] of Object.entries(LIMITS)) assert.ok(review.feedback.suggested[id].length <= max, id);
});
