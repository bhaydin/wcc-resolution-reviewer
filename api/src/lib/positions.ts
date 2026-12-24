import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";

export interface Position {
  year: number;
  questionNo: string;
  question: string;
  position: string;
}

let cached: Position[] | undefined;

/** Minimal RFC 4180 parser: the positions file has quoted fields with commas. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export function loadPositions(file = join(__dirname, "..", "..", "..", "data", config.positionsFile)): Position[] {
  if (cached) return cached;
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  const col = (name: string) => header.indexOf(name);
  const [y, n, q, p] = [col("year"), col("question_no"), col("question"), col("wcc_position")];
  cached = rows.map((r) => ({ year: Number(r[y]), questionNo: r[n], question: r[q], position: r[p] }));
  return cached;
}

/** One line per question, oldest last, for the model's context. Stable text so it caches well. */
export function positionsForPrompt(): string {
  // Only positions from before the hearing year exist from the author's point of view.
  return loadPositions()
    .filter((p) => p.year < config.hearingYear)
    .map((p) => `${p.year} | ${p.questionNo} | ${p.position} | ${p.question}`)
    .join("\n");
}

export const withinFiveYears = (year: number) => year >= config.hearingYear - 5 && year < config.hearingYear;
