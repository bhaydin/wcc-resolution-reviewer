import { readFileSync } from "node:fs";
import { join } from "node:path";

// Prompts live in api/prompts/*.md so non-developers can edit them in GitHub.
const dir = join(__dirname, "..", "..", "..", "prompts");
const cache = new Map<string, string>();

export function prompt(name: "gate" | "gate-decision" | "intake" | "fit" | "research" | "writer" | "rubric" | "positions"): string {
  if (!cache.has(name)) cache.set(name, readFileSync(join(dir, `${name}.md`), "utf8"));
  return cache.get(name)!;
}

/** A prompt for a decision model: a question, then one "- option: what it means" line for each answer it can pick. */
export function decisionPrompt(name: "gate-decision"): { instructions: string; options: Record<string, string> } {
  const options: Record<string, string> = {};
  const instructions: string[] = [];
  for (const line of prompt(name).split(/\r?\n/)) {
    const m = /^- (\w+): (.+)$/.exec(line);
    if (m) options[m[1]] = m[2];
    else instructions.push(line);
  }
  return { instructions: instructions.join("\n").trim(), options };
}
