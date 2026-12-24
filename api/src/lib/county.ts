import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { parseCsv, withinFiveYears } from "./positions";

/** A citizen resolution voted on at one or more counties' Spring Hearings in one year. The same text is often filed in several. */
export interface CountyResolution {
  year: number;
  /** The first number it was filed under. */
  number: string;
  title: string;
  counties: string[];
  supported: number;
  /** One line on how the vote went, for the model and the author. */
  outcome: string;
}

let cached: CountyResolution[] | undefined;

export function loadCountyResolutions(file = join(__dirname, "..", "..", "..", "data", config.countyFile)): CountyResolution[] {
  if (cached) return cached;
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  const groups = new Map<string, Record<string, string>[]>();
  for (const r of rows) {
    const row = Object.fromEntries(header.map((name, i) => [name, r[i]]));
    if (row.result === "Not voted") continue;
    const key = `${row.year}|${row.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  cached = [...groups.values()].map((g) => {
    const won = g.filter((r) => /^(pass|advanced)$/i.test(r.result));
    return {
      year: Number(g[0].year),
      number: g[0].number,
      title: g[0].title,
      counties: g.map((r) => r.county),
      supported: won.length,
      outcome:
        g.length > 1
          ? won.length === g.length ? `Supported in all ${g.length} counties that voted on it` : `Supported in ${won.length} of the ${g.length} counties that voted on it`
          : `${won.length ? "Supported" : "Voted down"} in ${g[0].county} County, ${g[0].yes} yes to ${g[0].no} no`,
    };
  });
  return cached;
}

const COMMON = new Set(
  ("a an and are as at be been but by do does for from had has have if in into is it its more no not of on or our should so support than that " +
    "the their them there these they this to under up was we were what when which who will with would you your wisconsin wcc dnr legislation " +
    "require required resolution change current regulation rule law state statewide").split(" "),
);
const words = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) => w.replace(/(?<=\w{3})s$/, "")).filter((w) => !COMMON.has(w)));

/**
 * The resolutions from the five years before the hearing whose titles share the most with this one, closest first.
 * Rare words, such as a lake's name, count for more. This narrows about a thousand titles to the few the model should
 * compare, and costs nothing.
 */
export function closestCountyResolutions(text: string, limit = 60, all = loadCountyResolutions()): CountyResolution[] {
  const rows = all.filter((r) => withinFiveYears(r.year));
  const sets = rows.map((r) => words(r.title));
  const seenIn = new Map<string, number>();
  for (const s of sets) for (const w of s) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  const mine = words(text);
  return rows
    .map((r, i) => {
      let score = 0;
      for (const w of sets[i]) if (mine.has(w)) score += Math.log(rows.length / seenIn.get(w)!);
      return { r, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.r.year - a.r.year)
    .slice(0, limit)
    .map((x) => x.r);
}

export const countyForPrompt = (rows: CountyResolution[]) => rows.map((r) => `${r.year} | ${r.number} | ${r.outcome} | ${r.title}`).join("\n");

export const findCountyResolution = (year: number, number: string) => loadCountyResolutions().find((r) => r.year === year && r.number === number);
