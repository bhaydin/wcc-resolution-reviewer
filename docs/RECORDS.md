# Request records

Every call to `/api/review` leaves a record, including requests that were refused, rate-limited or not reviewed. The site tells users this on the form, where they have to agree before sending anything, and in [`web/privacy.html`](../web/privacy.html).

## What is kept

One JSON file per request in the storage account's `audit` container, at `YYYY/MM/DD/<requestId>.json` (UTC date):

| Field | What it holds |
|---|---|
| `requestId` | Also returned to the browser, so a user can quote it |
| `receivedAt`, `startedAt`, `completedAt` | UTC timestamps: request in, review begun, response ready |
| `ip` | The caller's IP address as forwarded by Static Web Apps |
| `clientId`, `newClient` | A random id from the `wcc_cid` cookie (one year, first-party, HttpOnly), so repeat use by one browser shows up |
| `userAgent`, `referer` | Browser details |
| `input` | The four fields exactly as submitted (or the raw body, capped at 50 KB, if it wasn't valid) |
| `acceptedTerms` | The version of the terms the person agreed to. A review only runs if it matches `TERMS_VERSION` in `api/src/lib/terms.ts` |
| `status`, `httpStatus` | `reviewed`, `not_a_resolution`, `invalid_input`, `already_reviewed`, `rate_limited`, `daily_cap`, `paused` or `error`; `queued` or `working` while a review is under way |
| `response` | Exactly what the site sent back. A review runs in the background, so if the user closes the page early, the response is saved but may never have been shown |
| `resultKey` | Random secret that lets the browser that asked, and no one else, fetch the response |
| `repeat` | If this looked like a resolution reviewed before: that review's `requestId`, how it was matched (`browser`, `address` or `text`), how much of the wording overlaps, and whether the person confirmed another full review |
| `gate` | The gate's decision, category and one-line reason |
| `models`, `totalUsd` | Which model ran each step and what the request cost |

Intermediate model output (the rubric assessment, research notes, positions search) is not kept.

The record is written before any model runs. If it can't be written, the request is refused, so no review happens without a record. It is rewritten with the outcome at the end. Blob versioning keeps every write, and deleted blobs and containers can be recovered for 365 days.

The `reviews` table in the same storage account is an index for spotting repeats. Each row holds a request's id, time, cookie id, a hash of the IP address, and hashed word lists of the submission and the suggested rewrite. It holds nothing that isn't already in the record.

The "Use your own AI" prompt is built in the browser. Nothing about it is sent to the site, so there is no record of it.

## Finding records

```bash
ACCOUNT=<storage account name>
# One day's requests
az storage blob list --account-name $ACCOUNT --container-name audit --prefix 2027/02/08/ --auth-mode login -o table
# One request
az storage blob download --account-name $ACCOUNT --container-name audit --name 2027/02/08/<requestId>.json --file - --auth-mode login
```

Each blob also carries `status` and `clientid` metadata. To see everything from one browser or one IP, download a date range and filter with `jq`, for example `jq 'select(.clientId=="...")'`.

Reading records needs a Storage Blob Data Reader role on the account. Only the Function App's identity can write.

## Retention

Records are kept indefinitely, IP addresses included. The site owner decided this on 2026-12-25. Nothing is deleted automatically, and the storage account has no lifecycle rule.

If this changes, add a lifecycle management rule to the storage account rather than deleting by hand, note the new decision here, and change `web/privacy.html`, the form's checkbox and the terms version to match.
