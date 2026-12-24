import { readFileSync } from "node:fs";

export interface Case {
  id: string;
  year: number;
  outcome: "approved" | "rejected" | "not_resolution";
  title: string;
  issue: string;
  question: string;
  supporting_data: string;
  note?: string;
}

/** The value after a command-line flag. */
export function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

/** One case per line, narrowed to --ids if given. */
export function readCases(file: string): Case[] {
  const ids = arg("--ids")?.split(",");
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Case).filter((c) => !ids || ids.includes(c.id));
}
