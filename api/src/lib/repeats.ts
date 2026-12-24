import type { ResolutionInput } from "./checks";
import { config } from "./config";
import { ipKey, table } from "./tables";

// Spots a resolution that has been reviewed before, using word overlap instead of a model, so the check is free.
//
// Each review leaves a row with a fingerprint of what was submitted and of the rewrite the site suggested, because
// authors often come back with that rewrite. A fingerprint is the set of distinct words, each hashed to 32 bits.
//
// The limits come from 58 real resolutions from 2025 and 2026, 11 of them in both first and edited form. By share of
// the shorter text's words found in the other, 10 of the 11 edited pairs scored 0.80 or more, and unrelated pairs 0.42
// or less. By words shared out of all words used, 9 of 11 scored 0.77 or more, and unrelated pairs 0.22 or less. (Two
// 2025 resolutions filed again in 2026 scored like edited pairs, as they should.) One known miss in the other direction:
// the same text about a different lake looks like a repeat, which is why the author can always say it's a new one.
const SAME_PERSON_OVERLAP = 0.6;
const ANYONE_SHARED = 0.75;

const STOP = new Set(
  ("a an and are as at be been being but by can could do does for from had has have if in into is it its more not of on or our over " +
    "should so than that the their them then there these they this those to too under up was we were what when which while who will " +
    "with would you your support wisconsin wcc dnr resolution").split(" "),
);

type Draft = Pick<ResolutionInput, "title" | "issue" | "question">;

function hash(word: string): number {
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export function fingerprint(d: Draft): string {
  const words = `${d.title} ${d.issue} ${d.question}`.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
  const set = new Set(words.filter((w) => !STOP.has(w)).map(hash));
  const bytes = Buffer.alloc(set.size * 4);
  [...set].forEach((h, i) => bytes.writeUInt32LE(h, i * 4));
  return bytes.toString("base64");
}

function read(fp: string): Set<number> {
  const bytes = Buffer.from(fp, "base64");
  const set = new Set<number>();
  for (let i = 0; i + 4 <= bytes.length; i += 4) set.add(bytes.readUInt32LE(i));
  return set;
}

/** overlap: share of the shorter text's words found in the other. shared: words in both, out of all words in either. */
export function compare(a: string, b: string): { overlap: number; shared: number } {
  const [x, y] = [read(a), read(b)];
  let both = 0;
  for (const h of x) if (y.has(h)) both++;
  if (!both) return { overlap: 0, shared: 0 };
  return { overlap: both / Math.min(x.size, y.size), shared: both / (x.size + y.size - both) };
}

export interface ReviewRow {
  requestId: string;
  receivedAt: string;
  clientId: string;
  ipKey: string;
  submitted: string;
  suggested?: string;
}

export interface Repeat {
  requestId: string;
  receivedAt: string;
  /** How the earlier review is tied to this caller: the same cookie, the same address, or only the text. */
  match: "browser" | "address" | "text";
  overlap: number;
}

/** Earlier reviews of the same resolution, this caller's own first, then newest first. */
export function findRepeats(rows: ReviewRow[], draft: Draft, caller: { clientId: string; ip: string }): Repeat[] {
  const fp = fingerprint(draft);
  const ip = ipKey(caller.ip);
  const order = { browser: 0, address: 1, text: 2 };
  return rows
    .flatMap((r): Repeat[] => {
      const scores = [r.submitted, r.suggested].filter((f): f is string => !!f).map((f) => compare(fp, f));
      const overlap = Math.max(0, ...scores.map((s) => s.overlap));
      const shared = Math.max(0, ...scores.map((s) => s.shared));
      const match = r.clientId === caller.clientId ? "browser" : r.ipKey === ip ? "address" : "text";
      const isRepeat = match === "text" ? shared >= ANYONE_SHARED : overlap >= SAME_PERSON_OVERLAP;
      return isRepeat ? [{ requestId: r.requestId, receivedAt: r.receivedAt, match, overlap: Math.round(overlap * 100) / 100 }] : [];
    })
    .sort((a, b) => order[a.match] - order[b.match] || b.receivedAt.localeCompare(a.receivedAt));
}

const TABLE = "reviews";
const DAY_MS = 86_400_000;

/** Every review in the lookback window. The daily spending cap keeps this to a few thousand small rows at most. */
export async function recentReviews(): Promise<ReviewRow[]> {
  const from = new Date(Date.now() - config.repeatLookbackDays * DAY_MS).toISOString().slice(0, 10);
  const rows: ReviewRow[] = [];
  const list = (await table(TABLE)).listEntities<ReviewRow>({ queryOptions: { filter: `PartitionKey ge '${from}'` } });
  for await (const r of list) {
    rows.push({ requestId: r.requestId, receivedAt: r.receivedAt, clientId: r.clientId, ipKey: r.ipKey, submitted: r.submitted, suggested: r.suggested });
  }
  return rows;
}

type Reviewed = { requestId: string; receivedAt: string; clientId: string; ip: string };
const keys = (r: Reviewed) => ({ partitionKey: r.receivedAt.slice(0, 10), rowKey: r.requestId });

export async function rememberReview(r: Reviewed, draft: Draft): Promise<void> {
  const row: ReviewRow = { requestId: r.requestId, receivedAt: r.receivedAt, clientId: r.clientId, ipKey: ipKey(r.ip), submitted: fingerprint(draft) };
  await (await table(TABLE)).upsertEntity({ ...keys(r), ...row }, "Merge");
}

export async function rememberRewrite(r: Reviewed, rewrite: Draft): Promise<void> {
  await (await table(TABLE)).upsertEntity({ ...keys(r), suggested: fingerprint(rewrite) }, "Merge");
}
