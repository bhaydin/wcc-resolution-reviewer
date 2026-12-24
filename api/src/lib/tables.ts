import { TableClient } from "@azure/data-tables";
import { DefaultAzureCredential } from "@azure/identity";
import { createHash } from "node:crypto";
import { config } from "./config";

const open = new Map<string, Promise<TableClient>>();

/** Opens a table, creating it the first time. In Azure: account URL and managed identity. Locally: Azurite. */
export function table(name: string): Promise<TableClient> {
  let t = open.get(name);
  if (!t) {
    const client = config.tablesAccountUrl
      ? new TableClient(config.tablesAccountUrl, name, new DefaultAzureCredential())
      : TableClient.fromConnectionString(config.tablesConnection, name, { allowInsecureConnection: true });
    t = client.createTable().then(
      () => client,
      (err: { statusCode?: number }) => {
        if (err.statusCode !== 409) open.delete(name); // Not just "already exists", so try again next time.
        return client;
      },
    );
    open.set(name, t);
  }
  return t;
}

/** Tables hold a salted hash of the caller's address, never the address itself. */
export const ipKey = (ip: string) => createHash("sha256").update(`wcc:${ip}`).digest("hex").slice(0, 32);
