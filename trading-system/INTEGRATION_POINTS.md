# Integration points

This trading system does not import the Next.js app, Prisma, or the root lockfile. Where the main repository already documents a read interface, the HTTP adapter speaks that interface. Where the interface does not exist yet, the adapter is fixture-backed and the fixture label is stored on the evidence, market, or event row.

## 1. Discovery (read-only)

Documented today in the main app:

- `GET /api/markets` → `{ markets, count, meta }` (`app/api/markets/route.ts`, `Market` in `lib/api/types.ts`)
- `GET /api/markets/:pairId` → `{ market, meta, ... }` (`MarketDetailResult` in `lib/data/types.ts`)
- `GET /api/pairs/:pairId/chart?bucket=1h` → `{ candles, meta }` with `cUsd`
- `GET /api/pairs/:pairId/trades` → `{ trades, meta }`
- `GET /api/data/status` → `{ mode, chainId, warnings, ... }`

Implementation:

- `src/adapters/discovery/http.ts` — `HttpDiscoveryClient`. Missing metrics stay `null`. It does not fill gaps from the local book.
- `src/adapters/discovery/fixture.ts` — used when `PAIRFI_TS_DISCOVERY_SOURCE=fixture` (the default). Every market is labeled `discovery.robinhood-testnet.v1` and `dataSource: "fixture"`.

To point Copilot and the worker at the running DApp:

```bash
PAIRFI_TS_DISCOVERY_SOURCE=http
PAIRFI_TS_DISCOVERY_BASE_URL=http://127.0.0.1:4173
```

Quotes and paper settlement still use the local test book. A Discovery row that is not on that book can be analyzed, but it cannot be executed until the venue knows the pool. Live Robinhood pools in the main DApp are discovery-only (`README.md`).

Chain and address constants copied for naming, not for broadcasting:

- Chain ids `4663` / `46630` / `31337` from `lib/chain/config.ts`
- Uniswap V2 factory `0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f`
- Uniswap V2 router `0x89e5DB8B5aA49aA85AC63f691524311AEB649eba`
- WETH `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73`
- USDG `0x5fc5360d0400a0fd4f2af552add042d716f1d168`

from `lib/data/config.ts`. The test pair ids `0x46630…0001` and `0x46630…0002` are fixture ids.

## 2. Evidence Engine (read-only)

No Evidence Engine route exists in this repository. The pending contract this system will call is:

```
GET {PAIRFI_TS_EVIDENCE_BASE_URL}/api/evidence/markets/:pairId
```

Expected JSON:

```json
{
  "marketId": "0x…",
  "generatedAt": "2026-11-24T00:00:00.000Z",
  "metrics": { "priceUsd": "2500", "change24h": 3.5, "volume24hUsd": "5000000", "liquidityUsd": "5000000" },
  "signals": [{ "id": "sig", "kind": "momentum", "summary": "…", "strength": "medium", "asOf": "…" }],
  "citations": [{ "id": "cite", "title": "…", "url": null, "observedAt": "…" }],
  "riskNotes": ["…"]
}
```

`src/adapters/evidence/http.ts` uses that path and **does not** fall back to fixtures. A 404 or network failure becomes `EVIDENCE_UNAVAILABLE`.

`src/adapters/evidence/fixture.ts` is the default. Bundles in `fixtures/evidence-bundles.json` carry `fixtureLabel: "evidence.engine.pending.v1"`. Copilot copies that label onto the proposal and the settled order.

## 3. Robinhood Chain execution venue / router

| Piece | Milestone 1 behavior |
| --- | --- |
| Quote and route | Constant-product quote, 30 bps, path through the documented Uniswap V2 router and factory. Route object is stored on the quote. |
| Paper venue | `src/adapters/venue/paper.ts`. Label `venue.paper.robinhood-testnet.v1`. Fills use `txRef` `paper:46630:<uuid>`. Reserves and balances live in this system's SQLite file. |
| Live venue | `src/adapters/venue/live.ts`. Reached only by `attemptLiveAutonomous`. No RPC broadcast, no wallet RPC, no router call. |

The paper book is still fixture-backed. The wallet swap page verifies a separate Uniswap V3 venue on chain 46630 (`trading-system/testnet`). Turning the live flags on returns `DELEGATION_NOT_ONCHAIN` until `PAIRFI_TS_DELEGATION_REGISTRY` answers `isDelegated(address,bytes32)`, and even then returns `LIVE_BROADCAST_UNAVAILABLE` without a live signer. A config mistake cannot settle a paper fill and call it live.

Later wiring should:

1. Verify the router address and pool against chain 46630 (or 4663) instead of the fixture pair ids.
2. Build the same min-out / deadline fields the main trading panel uses (`quoteBuy` / `quoteSell` or `getAmountsOut` in `components/trading-panel.tsx`).
3. Submit only after `liveAutonomousGate()` returns ok **and** a real broadcaster exists.
4. Keep the paper venue for tests.

## 4. Wallet signing and scoped delegation

Manual and Copilot orders use EIP-191 `personal_sign` over `orderIntentMessage()` in `src/domain/messages.ts`. The API recovers the address and rejects mismatches before any fill. The server does not hold the key; the demo signer is the Anvil dev account and is used only by the CLI and tests.

Autonomous authority is a separate signed message, `PairFi Scoped Delegation`, stored on `permissions.delegation_signature`. It binds:

- allowed markets and sides
- max notional per order
- total spend cap and daily spend cap
- max slippage
- expiry and nonce

Revocation is a second signed message, `PairFi Revoke Delegation`. After `revoked_at` is set, the next qualifying signal is stored as `BLOCKED` with `PERMISSION_REVOKED` and `venue.submit` is not called.

`PAIRFI_TS_SCOPED_WALLET_DELEGATION_VERIFIED` is false until an on-chain or session-key delegation (the main app does not have one yet) is reviewed. The signed delegation in this database is the Milestone 1 paper permission, not that production check.

## 5. Event inbox

Chart state comes from Discovery. Event conditions come from this system's `events` table. There is no KOL, listing, or wallet-sale feed in the main app. `fixtures/events.examples.json` documents the shape. Rows inserted by the demo and tests use `source_label` `fixture:events.inbox.v1`. Unverified rows never satisfy a condition.

A later ingest worker can insert the same rows once a real feed exists. The strategy schema does not need to change.

## 6. What is fixture-backed today

| Component | Default source | Label |
| --- | --- | --- |
| Market book, candles, paper reserves | fixture | `discovery.robinhood-testnet.v1` |
| Evidence bundles | fixture | `evidence.engine.pending.v1` |
| Listing / KOL / wallet-sale events | fixture inbox | `events.inbox.v1` |
| Execution | paper venue | `venue.paper.robinhood-testnet.v1` |
| Discovery HTTP adapter | off unless `PAIRFI_TS_DISCOVERY_SOURCE=http` | `http:pairfi-discovery` |
| Evidence HTTP adapter | off unless `PAIRFI_TS_EVIDENCE_SOURCE=http` | none; fails closed |
| Live chain broadcast | not implemented | `robinhood-chain-execution.unwired` |

## 6b. Paper terminal

`web/` is served by this process at `GET /`. It does not call the Next.js app. Copilot proposals, manual orders, and agent delegation all go through the signed-intent routes above. The terminal badges fixture-backed markets, evidence, and demo event replay. Live execution stays disabled.

## 7. Database

SQLite file from `PAIRFI_TS_DATABASE_PATH` (default `trading-system/data/trading.sqlite`). Migrations in `migrations/` are applied by `src/db/store.ts` and recorded in `schema_migrations`. This schema is not the main Prisma schema and must not be applied to the DApp database.

Idempotency key uniqueness on `orders` and `fills` is what makes a worker restart safe. Entry keys include agent, cycle, permission revision, and the fired condition fingerprint. Exit keys are one per open position and permission revision.
