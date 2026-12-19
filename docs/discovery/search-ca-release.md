# DEXOMO search-only contract-address release

Template only. Do not push. Do not deploy. Do not enable `DISCOVERY_CA_CHAIN_LOOKUP` from this document.

The running dApp is not fixed until an approved release is deployed and live read-only contract identification is verified.

## Release identity

| Field | Value |
|---|---|
| Repository | `arrana6/pairfi` |
| Worktree | `/Users/arcrypto/Documents/Projects/pairfi-dexomo-search-ca-release` |
| Branch | `feat/dexomo-search-ca-release` |
| Base | `b23537ba547a8bd7f0966d447267c3b80ac4fe5e` |
| Search-only commit | `376737425572c2d805f660e14f4017815ad07fa0` |
| Follow-up | Default `/api/search` keeps contract identity when native search is unavailable |
| Writer / migrations | Not included |
| Feature gate default | `DISCOVERY_CA_CHAIN_LOOKUP` unset. Lookup stays off unless the value is exactly `1` |
| Public RPC fallback | Used only when no primary RPC is set and `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED=1` |

## What this release does

Exact Robinhood Chain (4663) contract-address search can identify a deployed contract even when the Discovery index has no market. Identification does not prove liquidity, legitimacy, or trading eligibility. Only confirmed empty bytecode may produce `no_deployed_contract`. RPC failure stays `rpc_unavailable`.

With the gate off, `/api/search` and `/api/discovery/search` stay index-only and do not construct an RPC reader.

## Offline validation

```bash
pnpm exec tsx scripts/validate-contract-identification.ts
pnpm exec tsx scripts/validate-discovery-search-identity.ts
pnpm exec tsx scripts/validate-dapp-contract-search.ts
pnpm exec tsx scripts/validate-discovery-search-endpoints.ts
pnpm exec tsx scripts/validate-terminal-markets-phase2.ts
pnpm exec tsc --noEmit
git diff --check
```

These checks use fixtures and mocked RPC. They do not open a live chain socket, PostgreSQL, or a wallet.

## Operator sequence, later

Each step needs separate approval.

1. Push `feat/dexomo-search-ca-release` after the identity-fix commit is approved for release.
2. Create a Preview deployment of the approved commit. Keep `DISCOVERY_CA_CHAIN_LOOKUP` unset.
3. Confirm ordinary terminal and indexed-market search still work with the gate off.
4. Set an approved read-only Robinhood RPC URL on the Preview. Do not set `DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED` unless public RPC is explicitly approved.
5. Set `DISCOVERY_CA_CHAIN_LOOKUP=1` on that Preview only.
6. Live read-only verification: indexed market search, unindexed deployed contract identification, empty-bytecode absence, RPC failure distinct from absence, and `liquidityVerified: false`.
7. Production deploy and the same live checks only after Preview acceptance.

Hosted Discovery reads still need the existing `PAIRFI_DISCOVERY_API_URL` and bearer. Do not put `DISCOVERY_DATABASE_URL` on Vercel.

## Rollback

| Step | Action |
|---|---|
| 1 | Unset `DISCOVERY_CA_CHAIN_LOOKUP`. Search returns to index-only behavior without a code rollback. |
| 2 | If the deployment itself must be withdrawn, restore the previous accepted dApp deployment of `b23537ba547a8bd7f0966d447267c3b80ac4fe5e` or another accepted successor. Do not invent a deployment id. |
| 3 | Leave writer activation, migrations, and indexer processes unchanged. This release does not touch them. |
| 4 | Record the reverted deployment id and whether the gate was unset. |

## Safety locks

- `CONTRACT_SEARCH_READER_CONFIGURED` remains `false` in source.
- The reader allows only `eth_chainId`, `eth_blockNumber`, `eth_getCode`, and a 4-byte `eth_call`.
- Lookup budget: 800 ms, 6 calls, 1 in flight, 24,576 code bytes.
- Identification never sets liquidity verification.
- This release does not enable contract scanning, head publication, or writer fencing.
