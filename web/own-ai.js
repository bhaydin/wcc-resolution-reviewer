// Builds the prompt for "Use your own AI" in the browser, so the draft never leaves the page.

// Chat boxes cut off or refuse very long pastes; ChatGPT's limit is reported to be about 25,000 characters.
const MAX_PROMPT = 24_000;
// A very long draft still gets the closest positions, even if that makes the prompt too long to paste. It can be attached.
const MIN_POSITIONS = 5_000;
const COUNTY_LINES = 12;
const PARTS = [
  ["title", "Title"],
  ["issue", "Issue"],
  ["question", "Proposed resolution"],
  ["supporting_data", "Supporting data"],
];
const BLANK = {
  title: "[blank]",
  issue: "[blank: I'll describe my idea here]",
  question: "[blank]",
  supporting_data: "[none yet]",
};

const COMMON = new Set("a an and are as at be been but by do does for from had has have if in is it its more no not of on or our should so support than that the their them there these they this to under up was we were what when which who will with would you your wisconsin wcc dnr".split(" "));
const words = (text) => new Set((text.toLowerCase().match(/[a-z0-9]+/g) || []).map((w) => w.replace(/(?<=\w{3})s$/, "")).filter((w) => !COMMON.has(w)));

/**
 * Positions in order of how many of the draft's words they share. Rare words (a lake's name) count for more, and so do
 * words from the title and question. Long questions, which often list many lakes, lose a little for their length.
 */
export function closestPositions(positions, draft) {
  const sets = positions.map((p) => words(p));
  const seenIn = new Map();
  for (const s of sets) for (const w of s) seenIn.set(w, (seenIn.get(w) || 0) + 1);
  const ask = words(`${draft.title} ${draft.question}`);
  const mine = words(`${draft.title} ${draft.question} ${draft.issue}`);
  return positions
    .map((p, i) => {
      let score = 0;
      for (const w of sets[i]) if (mine.has(w)) score += (ask.has(w) ? 2 : 1) * Math.log(positions.length / seenIn.get(w));
      return { p, score: score / sets[i].size ** 0.25 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);
}

/** kit is own-ai.json; draft holds the four form fields; the links are to the full lists. */
export function buildPrompt(kit, draft, positionsUrl, countyUrl) {
  const resolution = PARTS.map(([id, name]) => `${name}: ${draft[id].trim() || BLANK[id]}`).join("\n\n");
  const filled = (list) =>
    kit.prompt
      .replace("{{POSITIONS_URL}}", () => positionsUrl)
      .replace("{{COUNTY_URL}}", () => countyUrl)
      .replace("{{COUNTY}}", () => closestPositions(kit.county, draft).slice(0, COUNTY_LINES).join("\n") || "(none)")
      .replace("{{COUNT}}", () => String(list.length))
      .replace("{{POSITIONS}}", () => list.join("\n") || "(none)")
      .replace("{{RESOLUTION}}", () => resolution);

  let room = Math.max(MAX_PROMPT - filled([]).length, MIN_POSITIONS);
  const list = [];
  for (const p of closestPositions(kit.positions, draft)) {
    room -= p.length + 1;
    if (room < 0) break;
    list.push(p);
  }
  return filled(list);
}
