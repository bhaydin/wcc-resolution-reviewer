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
 */
export interface AuditRecord {
  requestId: string;
  receivedAt: string;
  completedAt?: string;
  ip: string;
  clientId: string;
  newClient: boolean;
  userAgent: string;
  referer: string;
  input: unknown;
  status:
    | "started"
    | "paused"
    | "invalid_input"
    | "daily_cap"
    | "rate_limited"
    | "not_a_resolution"
    | "reviewed"
    | "error";
  httpStatus?: number;
  /** Exactly what the site sent back to the browser. */
  response?: unknown;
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
