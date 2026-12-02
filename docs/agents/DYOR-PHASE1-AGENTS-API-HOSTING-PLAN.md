# DYOR Phase 1: read-only Agents API hosting plan (PROPOSAL, NOT EXECUTED)

Nothing in this document has been performed. Each step that touches AWS, DNS/Cloudflare, Vercel, the database or a running service needs its own explicit approval (section 6).
The public URL `https://pairfi-funding-demo.vercel.app` and every internal PairFi identifier stay unchanged.

## 1. Target shape

```
Browser ── same-origin ──▶ Vercel (pairfi-funding-demo)  /api/intel/dyor?format=research-passport-v1, /api/intel/ask
                               │  server-only: PAIRFI_AGENTS_API_URL, PAIRFI_AGENTS_API_TOKEN (Bearer, ≥32), public rate limit
                               ▼  HTTPS only, redirect:error, 12 s timeout, 2 MB cap, x-pairfi-preview-host = request host
                     Durable HTTPS ingress (named tunnel or TLS proxy)  ── no inbound app port on the instance
                               ▼
EC2 (existing) ── pairfi-terminal-agents-api.service ── 127.0.0.1:4194 (existing packaging, scripts/agents/aws/*)
                     │  bearer (systemd LoadCredential api-bearer), Origin refused, exact-host allowlist, build cap, optional cache
                     ├─▶ Discovery API (existing service, separate unit) via its durable HTTPS base + Discovery bearer
                     ├─▶ Native API (Oracle) via HTTPS + Native bearer (46630; unavailable → honest SOURCE_UNAVAILABLE)
                     └─▶ PostgreSQL 127.0.0.1:5432, role pairfi_terminal_agents, DB pairfi_terminal_agents_preview (read-only check)
pairfi-terminal-agents-worker.service: NOT installed / NOT enabled (no scheduler, no monitoring, no notifications)
```

- The Agents API stays a separate service from Discovery: separate unit, port, credential and DynamicUser.
- Discovery is consumed only through its authenticated HTTPS API. The Agents API has no direct Discovery DB access.
- The existing AWS packaging (`scripts/agents/aws/build.mjs`, `config.mjs`, `*.service`, `INSTALL.md`, `ROLLBACK.md`) is reused unchanged except for the optional validated keys added in Phase 1.

## 2. Components

| Concern | Plan (existing mechanism unless noted) |
| --- | --- |
| Process supervision | systemd `pairfi-terminal-agents-api.service`: `Restart=on-failure`, `RestartSec=60`, `StartLimitBurst=3/900s`, `ExecStartPre` headroom, isolation and read-only db-check gates; `DynamicUser`, `ProtectSystem=strict`, `NoNewPrivileges`, `SocketBindAllow=ipv4:tcp:4194` only. The worker unit is not installed. |
| Private DB access | PostgreSQL on `127.0.0.1:5432` only. Role `pairfi_terminal_agents` must be read-only (db-check asserts `readonly=on`, exact migration checksums and table inventory). No public 5432, no migration, no backfill. |
| Bearer authentication | New 64-hex bearer generated on the instance, stored at `/etc/pairfi-terminal-next/api-bearer` (root 0600, `LoadCredential`), never printed. The same value goes into Vercel `PAIRFI_AGENTS_API_TOKEN` (server-only). It must differ from the Discovery and Native tokens (`config.mjs` enforces this). Rotate on any suspected exposure. |
| HTTPS ingress | Preferred: a Cloudflare named tunnel (outbound-only, no security-group change) mapping a dedicated hostname to `http://127.0.0.1:4194`. Alternative: a TLS reverse proxy (Caddy) on 443 with an AWS security-group rule. Either way: a stable hostname (not a Quick Tunnel), HTTPS only, no path rewriting, request body ≤ 512 KB (server cap), and `/health` as the only unauthenticated path. |
| Allowlisted hosts | `runtime.json`: `PAIRFI_AGENTS_ALLOWED_HOSTS=pairfi-funding-demo.vercel.app` plus any specifically approved Preview host (exact names, ≤ 16). `PAIRFI_AGENTS_PREVIEW_HOST` stays the existing terminal-next value required by `config.mjs`, so that host is also allowed. No wildcard. The legacy team pattern cannot be enabled on AWS. |
| Load / cost limits | `PAIRFI_AGENTS_DYOR_MAX_INFLIGHT=4` (distinct concurrent builds), `PAIRFI_DYOR_CACHE_TTL_MS=60000` (historical evidence; recent evidence ≤ 20 s). Vercel public limits: `research` 30/min, `ask` and `dyor` 240/min per client per instance. Global Vercel limiting requires `REDIS_URL` (optional, separate approval). External providers: Blockscout/CoinGecko only when `external=1`; CMC/X keys are stripped by `applyConfig`. |
| Resource limits | Existing unit values: `MemoryHigh=256M`, `MemoryMax=320M`, heap 192 MiB, `CPUQuota=60%`, `TasksMax=64`, `LimitNOFILE=1024`, `MemorySwapMax=0`. Precondition: ≥ 768 MiB MemAvailable and low PSI before start. Confirm Discovery API and PostgreSQL headroom on the instance first. |
| Health checks | `GET /health` (no auth, no secrets) from the instance (`health-check.mjs`) and through the HTTPS hostname. Authenticated smoke test with a fixed 4663 token and the funding host, expecting 200 or an honest 503 (never 403). Then confirm 403 for a non-allowlisted host and 401 without the bearer. |
| Logging | journald only. Do not log request headers. Bearer-in-response is already rejected (502). |

## 3. Required Vercel server-only variables (not set yet)

| Variable | Value | Notes |
| --- | --- | --- |
| `PAIRFI_AGENTS_API_URL` | `https://<approved-agents-hostname>` | Must be https (http is accepted only for loopback). No path, query or credentials. |
| `PAIRFI_AGENTS_API_TOKEN` | the instance bearer (64 hex) | Server-only. Never `NEXT_PUBLIC_`. |
| `REDIS_URL` (optional) | managed Redis URL | Only to make public rate limits global across instances. |

Scope: first the specific protected Preview deployment or branch only. The funding host is a separate approval because `pairfi-funding-demo.vercel.app` is the public URL. Do not change the project's domain or alias.

## 4. Order of operations (each step gated)

1. **Discovery durable HTTPS:** replace the Quick Tunnel with a stable hostname for the existing Discovery API (Gate G1). Verify the authenticated `/status` and `assets/{token}`.
2. **Confirm the agents DB:** check that `pairfi_terminal_agents_preview` exists with the 17 expected migrations and a read-only role (read-only check, Gate G2). If it is missing, STOP: creating it is a migration and needs separate approval.
3. **Build the release** from a clean `git archive` of the approved commit (`build.mjs`), verify checksums, and copy it to the instance without starting anything (Gate G3).
4. **Write `runtime.json` and the bearer** on the instance (Gate G3), including `PAIRFI_AGENTS_ALLOWED_HOSTS`, `PAIRFI_DYOR_CACHE_TTL_MS` and `PAIRFI_AGENTS_DYOR_MAX_INFLIGHT`.
5. **Start the API unit only** (Gate G4). Leave the worker uninstalled. Run the health and smoke checks from section 2.
6. **Agents HTTPS ingress hostname** (Gate G5) and an external `/health` check.
7. **Vercel Preview env** (Gate G6): set the two server-only variables on the protected Preview. Redeploy that Preview only. Run passport acceptance (section 5).
8. **Funding host** (Gate G7): only after Preview acceptance and explicit approval.

## 5. Acceptance on protected Preview

- Passports for 3 known 4663 tokens return 200, `recency.label: "historical"` with the real `metricsAsOf`, explicit unknowns, and ledger links on `robinhoodchain.blockscout.com`.
- A 46630 request returns a Native passport, or `503 SOURCE_UNAVAILABLE` if Native is not connected. It never returns Discovery data.
- Burst traffic returns 429 with `Retry-After`. A non-allowlisted host returns 503 to the browser (the upstream 403 is masked). No secrets appear in any response.
- No "live", buy/sell or "AI-powered" copy. The trading lock stays visible.

## 6. Rollback

- Fastest: remove `PAIRFI_AGENTS_API_URL` from the Preview env and redeploy. The BFF returns `503 AGENTS_UNAVAILABLE` and the UI degrades.
- Service: `systemctl stop` then `disable pairfi-terminal-agents-api.service` (existing `ROLLBACK.md`). Restore the previous `current` symlink if one exists. The DB stays untouched.
- Ingress: remove the tunnel or proxy route for the Agents hostname. The Discovery route is unaffected.
- Credentials: rotate `api-bearer` and the Vercel token together if exposure is suspected.
- Code: revert the single Phase 1 commit locally (no force-push). The legacy and ask-v1 formats are unaffected by the passport format.

## 7. Approval gates (separate, explicit)

| Gate | Action | Touches |
| --- | --- | --- |
| G0 | Push the Phase 1 commit to a remote branch | GitHub |
| G1 | Durable HTTPS hostname for the existing Discovery API | Cloudflare/DNS or AWS SG |
| G2 | Read-only inspection of the agents DB on EC2 (no writes) | AWS instance, PostgreSQL (read) |
| G2b | Create or migrate the agents DB, only if G2 finds it missing | PostgreSQL migration |
| G3 | Copy the release, write `runtime.json` and the bearer | AWS instance |
| G4 | Install and start the API unit (worker stays off) | AWS systemd |
| G5 | Agents API HTTPS hostname (named tunnel or TLS proxy) | Cloudflare/DNS or AWS SG |
| G6 | Set Vercel Preview server-only variables and redeploy that Preview | Vercel Preview |
| G7 | Enable on `pairfi-funding-demo.vercel.app` | Vercel (public URL environment) |
| G8 (optional) | Managed Redis for global rate limits | New service + Vercel env |
| Never in Phase 1 | Worker/scheduler/monitoring start, indexer/backfill, trading/signing, LLM provider | n/a |
