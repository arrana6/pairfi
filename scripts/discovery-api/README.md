# Oracle discovery API for the isolated visual Preview

The API is a separate localhost HTTP process. A free Cloudflare Quick Tunnel provides HTTPS; Vercel calls it server-side using a branch-scoped bearer token. PostgreSQL stays on localhost. Database credentials are loaded by systemd from the existing VM-only configuration through `LoadCredential`; they are never copied to Vercel.

Build with `node scripts/discovery-api/build.mjs server`. The generated bundle is ignored under `.local/discovery-api`. The bundle aliases Prisma's generated module to SQL tags only. It reuses the existing catalog ranking query, rolling metric SQL, market view, swap/candle serialization, pricing and change calculations, without starting Prisma's query engine or hydrating the catalog.

The two systemd files are installation templates, not automatic installers. API limits: 128 MiB RAM, no swap, 64 MiB Node old space, one PostgreSQL connection, read-only transactions, 3.5-second SQL timeout, 4.8-second request deadline, two admitted requests, 240 authenticated requests/minute, 64 KiB body limit and bounded query results. Cloudflared is separately capped at 80 MiB. Only the new services may be stopped/restarted during Preview work. No worker or PostgreSQL restart is required.

## Read surface

- `GET /health`: non-sensitive process health.
- `GET /home`: external-only page.
- `POST /home`: **read-only federation query**. Vercel supplies bounded native ranking records; they are used as SQL parameters for this request and are never persisted. This POST avoids putting native row data into URLs and access logs. Oracle returns native IDs for Vercel to hydrate from its authoritative native source.
- `GET /search?q=...`, `/markets`, `/markets/4663/:venue/:pool`, `.../swaps`, `.../candles`, `/assets/:address`, `/status`.

All data routes require the token. Browser Origin headers are rejected; no cross-origin browser access is granted. There are no write/admin routes, arbitrary SQL endpoints, directory listings or detailed public errors. Pool addresses and IDs are validated. Unknown read paths return 404. Hidden Graph/Passport page and API routes are gated in the isolated frontend branch.

## Bounded queries and truthful data

Existing indexes select bounded candidate IDs before the shared SQL ranking. The top K of partitioned sources is contained in the union of each partition's top K; final ranking still occurs in PostgreSQL. Text prefixes use case variants of the first two characters as index ranges, followed by the original case-insensitive predicate. Only the requested page and bounded related records are hydrated. No catalog-sized Node arrays or caches are used.

One look-ahead row determines `nextOffset`; per-request exact totals are intentionally unavailable. Do not substitute estimates or zero. The UI displays “Live market catalog.” The status endpoint reports checkpoints and shard coverage without expensive table-wide counts. Metrics remain unavailable unless the existing continuous 24-hour coverage predicate is satisfied. Complete-metric rankings use the shared full SQL path; their performance must be rechecked as coverage changes.

Preview guards currently allow up to 200 native ranking records, 50 returned rows and offsets through 5,000. Oversized federation/pagination requests fail explicitly; they are not silently truncated. Offset ordering is deterministic for a fixed snapshot, but active catalog/metric changes between requests can move rows, as on the source branch.

## Vercel isolation and native source

Only `codex/latest-hosted-preview` may receive these settings:

- `PAIRFI_DISCOVERY_API_URL`: current Quick Tunnel HTTPS origin.
- `PAIRFI_DISCOVERY_API_TOKEN`: sensitive server-only token, never `NEXT_PUBLIC_*`.
- Existing authoritative native `DATABASE_URL` and public 46630 configuration.

Do not copy Oracle database credentials. Native Pair/Token/Asset reads, the current-factory guard, wallet configuration and Buy/Sell remain on the existing native path. If Oracle is unavailable, the homepage preserves native rows and shows an external-feed error. If native reads fail, the native-feed error is visible.

`vercel.json` bypasses the hosted migration/seed script. Automatic Git deployment for this isolated branch is disabled until its native configuration is verified; an explicit Preview deployment can then be made. Never change Production or another branch's variables. Never accept an older Ready deployment as this result.

Quick Tunnel hostnames change when the tunnel restarts. API restarts are deliberately not coupled to tunnel restarts. After an actual tunnel restart, update only this branch's URL and create a fresh Preview. No paid Cloudflare account or domain is required.

## Evidence and operational checks

The 128 MiB preflight passed with approximately 58.4 MiB idle / 63.0 MiB peak RSS. Oracle-local reads in that run: homepage boards 14–217 ms, search 122–1000 ms, sampled V4/V2 details 8–103 ms. Separate HTTPS acceptance is recorded in the ignored audit directory. These are measurements, not latency guarantees.

Inspect `journalctl -u pairfi-discovery-api` and `journalctl -u pairfi-discovery-tunnel`. During validation check live PID/restart count, checkpoint lag against the public head, memory availability, swap, CPU and database connections. Stop only these new Preview services if live lag persists above 2,000, memory becomes unsafe, swap grows materially or database health degrades. Do not alter historical workers.
