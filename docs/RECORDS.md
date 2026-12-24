# Request records

Every call to `/api/review` leaves a record, including requests that were refused, rate-limited or not reviewed. The site tells users this on the form.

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
| `status`, `httpStatus` | `reviewed`, `not_a_resolution`, `invalid_input`, `rate_limited`, `daily_cap`, `paused` or `error`; `queued` or `working` while a review is under way |
| `response` | Exactly what the site sent back. A review runs in the background, so if the user closes the page early, the response is saved but may never have been shown |
| `resultKey` | Random secret that lets the browser that asked, and no one else, fetch the response |
| `gate` | The gate's decision, category and one-line reason |
| `models`, `totalUsd` | Which model ran each step and what the request cost |

Intermediate model output (the rubric assessment, research notes, positions search) is not kept.

The record is written before any model runs. If it can't be written, the request is refused, so no review happens without a record. It is rewritten with the outcome at the end. Blob versioning keeps every write, and deleted blobs and containers can be recovered for 365 days.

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

Nothing is deleted automatically. If a retention period is decided later, add a lifecycle management rule to the storage account rather than deleting by hand, and note the decision here.
