import { readFileSync } from "node:fs";
import { join } from "node:path";

// Prompts live in api/prompts/*.md so non-developers can edit them in GitHub.
const dir = join(__dirname, "..", "..", "..", "prompts");
const cache = new Map<string, string>();

export function prompt(name: "gate" | "intake" | "fit" | "research" | "writer" | "rubric" | "positions"): string {
  if (!cache.has(name)) cache.set(name, readFileSync(join(dir, `${name}.md`), "utf8"));
  return cache.get(name)!;
}
