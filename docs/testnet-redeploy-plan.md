# PairFi 46630 public-ready redeployment plan

**Verdict: TESTNET REDEPLOYMENT REQUIRED.** Do not broadcast until the user explicitly approves.

Existing Robinhood Chain Testnet (`46630`) contracts at `contracts/deployments/46630.json` already support:

- Configurable trading fees (`FeeManager.setTradingFee`) and a **0** launch fee
- Creator claimable fees (`BondingCurve.claimCreatorFees`)
- Protocol fee sweep to `TreasuryManager` (`sweepProtocolFees`)
- Role-gated treasury withdrawals
- Super Admin `grantRole` / `revokeRole` (unbounded wallets)

They do **not** support:

- `launchSecondaryPair` (same token CA, second quote)
- Secondary-pair activation fee (USD → quote, 100% treasury)
- Primary-pair graduation gating for additional markets
- FeeManager `secondaryPairActivationFeeUsd` + 30/95 bps deploy defaults
- Treasury destination allowlist

Live factory/registry bytecode is also older than this repo (no `v4LiquidityManager()` / `getV4Graduation` on 46630).

## What this branch implements locally

1. **PairFiFactory.launchSecondaryPair** — reuses `TokenFactory.isPairFiToken`; no mint; creator-seeded bonding curve; activation fee in the selected quote asset → treasury.
2. **PairRegistry** — `primaryPairOf` / `pairCountOf` / uniqueness still `(base, quote)`.
3. **FeeManager** — deploy defaults **30 / 95 / 0 / $1** with caps 300 bps, 0.5 ETH launch, $10,000 activation.
4. **TreasuryManager** — optional destination allowlist (off by default).
5. **Indexer / Prisma** — Token 1→N Pair, `isPrimary`, unique `(baseToken, quoteAsset)`, `ProtocolFeeEvent`.
6. **UI** — asset vs pair pages, search, creator claimables, admin roles/fees/treasury, testnet beta banner, category labels without REGISTRY/THEME.

## Recommended secondary-market model (implemented)

- **Timing:** primary market must be **GRADUATED** (configurable via `setSecondaryRequiresPrimaryGraduation`).
- **Bootstrap:** creator (or Asset Manager / Super Admin) deposits **existing** base tokens into a new Standard Launch curve. No new ABC mint. Graduation USD target scales with seed / total supply. Buyers bring quote.
- **Activation fee:** USD-configured, charged in the **selected quote asset** (WETH or USDG on 46630) so treasury balances match the market. 100% PairFi treasury. Creator gets none.

## Redeploy steps (after explicit approval)

1. Set `PAIRFI_I_INTEND_TO_REDEPLOY_46630=true`.
2. Keep `PAIRFI_GRADUATION_MODE=V2_LEGACY_TEST` on 46630 (no public V4).
3. `pnpm contracts:deploy:testnet` with `DEPLOY_TEST_ASSETS=true` so official WETH/USDG stay registered.
4. Replace `contracts/deployments/46630.json` (new `startBlock`).
5. Grant testnet roles to separate owner wallets: Super Admin, Treasury Admin, Emergency Admin. Do not commit keys.
6. `FeeManager` should already be 30/95/0/$1 from the constructor; optionally set activation fee to a chosen test value.
7. Restart indexer from the new `startBlock`. Existing PFTL (`0x2F44…`) will **not** migrate automatically.
8. Hosted app: `NEXT_PUBLIC_CHAIN_ID=46630`, `PAIRFI_PREVIEW_LOCK_TRADING=false`, `PAIRFI_ENABLE_V4_TRADING=false`. Vercel Preview only. No 4663. No Production promotion.

## Mainnet direction (out of scope)

- Super Admin → timelocked Safe
- Treasury Admin → separate Safe
- Emergency Admin → distinct guarded wallet / Safe (no timelock)

## Not done on this branch

- No 46630 broadcast
- No 4663 deployment
- No merge to `main`
- No modification of `release/v4-preview-rc1`
