import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { parseCsv, withinFiveYears } from "./positions";

/** A citizen resolution from an earlier Spring Hearing, with how the vote in its county went. */
export interface CountyResolution {
  year: number;
  county: string;
  number: string;
  title: string;
  /** Words the DNR used that year: Pass or Failed, later Advanced or Rejected. */
  result: string;
  committee: string;
}

let cached: CountyResolution[] | undefined;

export function loadCountyResolutions(file = join(__dirname, "..", "..", "..", "data", config.countyFile)): CountyResolution[] {
  if (cached) return cached;
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  const at = (r: string[], name: string) => r[header.indexOf(name)];
  cached = rows.map((r) => ({
    year: Number(at(r, "year")),
    county: at(r, "county"),
    number: at(r, "number"),
    title: at(r, "title"),
    result: at(r, "result"),
    committee: at(r, "committee"),
  }));
  return cached;
}

export const supported = (r: Pick<CountyResolution, "result">) => /^(pass|advance)/i.test(r.result);

const COMMON = new Set(
  ("a an and are as at be been but by do does for from had has have if in into is it its more no not of on or our should so support than that " +
    "the their them there these they this to under up was we were what when which who will with would you your wisconsin wcc dnr legislation " +
    "requires require resolution change current regulation rule law state").split(" "),
);
const words = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) => w.replace(/(?<=\w{3})s$/, "")).filter((w) => !COMMON.has(w)));

/**
 * The resolutions from the five years before the hearing whose titles share the most with this one, closest first.
 * Rare words, such as a lake's name, count for more. Only titles are published as a list, so this narrows about a
 * thousand of them to the few the model should compare, and costs nothing.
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

export const countyForPrompt = (rows: CountyResolution[]) =>
  rows.map((r) => `${r.year} | ${r.number} | ${r.county} County | ${r.result} | ${r.title}`).join("\n");
