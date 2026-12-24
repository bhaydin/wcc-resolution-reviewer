// Builds the static files behind "Use your own AI" in /web from the same rubric and positions list the API uses.
// The site has no build step of its own, so commit the results: `npm run build` refreshes them.
const fs = require("node:fs");
const path = require("node:path");
const { loadPositions, withinFiveYears } = require("../dist/src/lib/positions");
const { loadCountyResolutions, countyForPrompt } = require("../dist/src/lib/county");
const { config } = require("../dist/src/lib/config");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "prompts", `${name}.md`), "utf8").replace(/\r\n/g, "\n").trim(); // Windows checkouts may use CRLF
const web = path.join(__dirname, "..", "..", "web");

const positions = loadPositions()
  .filter((p) => p.year < config.hearingYear)
  .sort((a, b) => b.year - a.year)
  .map((p) => `${p.year} | ${p.questionNo} | ${p.position} | ${p.question.replace(/\s+/g, " ").trim()}`);
const county = countyForPrompt(loadCountyResolutions().filter((r) => withinFiveYears(r.year))).split("\n");
// The prompt has its own heading for the rubric.
const rubric = read("rubric").replace(/^# .*\n+/, "");
const prompt = read("own-ai")
  .replace("{{RUBRIC}}", () => rubric)
  .replace("{{WINDOW}}", `${config.hearingYear - 5} to ${config.hearingYear - 1}`)
  .replace("{{TOTAL}}", String(positions.length))
  .replace("{{FIRST_YEAR}}", String(Math.min(...positions.map((p) => Number(p.slice(0, 4))))));

fs.writeFileSync(path.join(web, "own-ai.json"), JSON.stringify({ prompt, positions, county }, null, 1) + "\n");
fs.writeFileSync(
  path.join(web, "wcc-positions.txt"),
  `Wisconsin Conservation Congress positions on Spring Hearing questions\nyear | question number | WCC position | question\n\n${positions.join("\n")}\n`,
);
fs.writeFileSync(
  path.join(web, "county-resolutions.txt"),
  `Citizen resolutions voted on at county Spring Hearings, ${config.hearingYear - 5} to ${config.hearingYear - 1}\nThe same text filed in several counties is one line. These are county votes, not WCC positions.\nyear | first resolution number | how the counties voted | title\n\n${county.join("\n")}\n`,
);
console.log(`own-ai.json: ${prompt.length} character prompt, ${positions.length} positions, ${county.length} county resolutions`);
