import { BlobServiceClient, ContainerClient } from "@azure/storage-blob";
import { DefaultAzureCredential } from "@azure/identity";
import { config } from "./config";

/**
 * Durable record of every request: what was submitted, who sent it (IP address and a
 * first-party cookie id), and what the site returned. Intermediate model steps are not kept.
 *
 * One JSON blob per request at audit/YYYY/MM/DD/<requestId>.json. The record is written
 * before any model runs and rewritten with the outcome at the end, so a crash still leaves
 * the input on file. Storage versioning (see infra) keeps earlier writes.
 *
 * The record is also how a review gets from the background worker to the browser: the worker
 * saves the response here and the status endpoint sends that same response back.
 */
export interface AuditRecord {
  requestId: string;
  receivedAt: string;
  /** When the background worker picked the review up. */
  startedAt?: string;
  completedAt?: string;
  ip: string;
  clientId: string;
  newClient: boolean;
  userAgent: string;
  referer: string;
  input: unknown;
  /** Version of the terms the person agreed to, as sent by the page. */
  acceptedTerms?: string;
  status:
    | "started"
    | "queued"
    | "working"
    | "paused"
    | "invalid_input"
    | "daily_cap"
    | "rate_limited"
    | "already_reviewed"
    | "not_a_resolution"
    | "reviewed"
    | "error";
  httpStatus?: number;
  /** Exactly what the site sent back to the browser. */
  response?: unknown;
  /** Random secret given only to the browser that asked, so a quoted requestId can't open the review. */
  resultKey?: string;
  /** The earlier review this one repeats, and whether the person chose to pay for another anyway. */
  repeat?: { of: string; match: "browser" | "address" | "text"; overlap: number; confirmed: boolean };
  gate?: unknown;
  models?: Record<string, string>;
  totalUsd?: number;
  error?: string;
}

let container: ContainerClient | undefined;
let ensured = false;

function client(): ContainerClient {
  if (!container) {
    const svc = config.auditBlobUrl
      ? new BlobServiceClient(config.auditBlobUrl, new DefaultAzureCredential())
      : BlobServiceClient.fromConnectionString(config.tablesConnection);
    container = svc.getContainerClient(config.auditContainer);
  }
  return container;
}

export function auditPath(r: Pick<AuditRecord, "requestId" | "receivedAt">): string {
  const d = r.receivedAt.slice(0, 10).replace(/-/g, "/");
  return `${d}/${r.requestId}.json`;
}

/** Throws if the record cannot be written; callers must not run a review without one. */
export async function writeAudit(r: AuditRecord): Promise<void> {
  const c = client();
  if (!ensured) {
    await c.createIfNotExists();
    ensured = true;
  }
  const body = JSON.stringify(r, null, 2);
  await c.getBlockBlobClient(auditPath(r)).upload(body, Buffer.byteLength(body), {
    blobHTTPHeaders: { blobContentType: "application/json" },
    metadata: { status: r.status, clientid: r.clientId },
  });
}

/** The saved record, or null if there isn't one. */
export async function readAudit(r: Pick<AuditRecord, "requestId" | "receivedAt">): Promise<AuditRecord | null> {
  try {
    const buf = await client().getBlockBlobClient(auditPath(r)).downloadToBuffer();
    return JSON.parse(buf.toString("utf8")) as AuditRecord;
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 404) return null;
    throw err;
  }
}
