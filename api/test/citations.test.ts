import assert from "node:assert/strict";
import { test } from "node:test";
import { citationUrl } from "../src/lib/citations";

const wrong = "https://docs.legis.wisconsin.gov/code/misc/chr/cr_15_023.pdf";

test("statute and code citations link to their own section, whatever page the model named", () => {
  assert.equal(citationUrl("Wis. Stat. ss. 29.014(1) and 29.053(2)", wrong, [wrong]), "https://docs.legis.wisconsin.gov/document/statutes/29.014");
  assert.equal(citationUrl("Wisconsin Statutes section 23.33", "", []), "https://docs.legis.wisconsin.gov/document/statutes/23.33");
  assert.equal(citationUrl("Wis. Admin. Code NR 20.20(44)", wrong, []), "https://docs.legis.wisconsin.gov/document/administrativecode/NR%2020.20");
});

test("other citations keep only links the search returned", () => {
  assert.equal(citationUrl("Clearinghouse Rule 25-032", wrong, [wrong]), wrong);
  assert.equal(citationUrl("Clearinghouse Rule 25-032", "https://example.com/made-up", [wrong]), "");
});
