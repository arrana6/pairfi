# PairFi V4 trading routing

Technical boundary for post-graduation Uniswap V4 exact-input swaps on Robinhood Chain.

PairFi is **not** publicly deployed on Robinhood 4663. This milestone implements routing code and proves it on a **local Anvil fork**. Public trading stays off.

```
V4 SWAP ROUTING CODE: IMPLEMENTED
V4 ROUTING FORK VALIDATION: IMPLEMENTED
V4 SWAP INDEXING: IMPLEMENTED
V4 PORTFOLIO HISTORY SUPPORT: IMPLEMENTED
PUBLIC PAIRFI 4663 DEPLOYMENT: NOT DONE
PUBLIC PAIRFI 4663 V4 TRADING: NOT ENABLED
```

## Official Robinhood 4663 Uniswap infrastructure

These are Uniswap deployments, not PairFi contracts. Stored in `lib/chain/uniswap.ts`, separate from PairFi `ProtocolAddresses`.

| Role | Address | Version / note |
| --- | --- | --- |
| Universal Router | `0x8876789976decbfcbbbe364623c63652db8c0904` | **v2.1.1** |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | Canonical AllowanceTransfer |
| PoolManager | `0x8366a39CC670B4001A1121B8F6A443A643e40951` | Official V4 |
| Quoter | `0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94` | Official V4 Quoter |
| StateView | `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b` | Read helper |
| WETH | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` | Canonical ERC20 WETH |

Sources that agree on the current Universal Router (verified 2026-09-13):

- Uniswap/sdks `universal-router-sdk` `CHAIN_CONFIGS[4663].V2_1_1`
- Uniswap/contracts `deployments/4663.md`
- Uniswap v3/v4 deployment docs
- Uniswap Trading API supported-chains (no UR 2.0 on 4663)
- Live read-only 4663 RPC: router `poolManager()` returns the official PoolManager
- Blockscout verified name `UniversalRouter`, briefcase Uniswap/contracts `023196a`, UR tag `2.1.1`

Do **not** mix v2.0 or v2.2 command encodings.

### Previous router ambiguity

| Address | What it is |
| --- | --- |
| `0x8876789976decbfcbbbe364623c63652db8c0904` | **Current official** Universal Router v2.1.1 |
| `0x06AfBA43Fd06227fA663b0DAecF536f6EaA6bf99` | Historical leftover Universal Router still on-chain (same bytecode size). Old `deployments.json` listing. Not selected. |
| `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77` | Later unofficial / PR Universal Router 2.0 leftover. Not selected. |

Bytecode existence alone is not enough. Current official Uniswap sources agree on `0x8876…0904`.

## Router version and encoding

Pinned: Universal Router **v2.1.1** (tag `2.1.1`, briefcase commit `023196a`).

No `@uniswap/universal-router-sdk` dependency (ethers). The app uses viem + a small encoder in `lib/trading/v4/encode.ts` derived from that pinned source:

- Command `V4_SWAP = 0x10`
- Actions `SWAP_EXACT_IN_SINGLE = 0x06`, `SETTLE_ALL = 0x0c`, `TAKE_ALL = 0x0f`
- `ExactInputSingleParams`: `poolKey, zeroForOne, amountIn, amountOutMinimum, minHopPriceX36, hookData`
- `minHopPriceX36 = 0` is valid (per-hop price check skipped)
- `execute(bytes commands, bytes[] inputs, uint256 deadline)` — deadline is Unix seconds, not a block number

ABIs are minimum-surface and documented in:

- `lib/abis/UniversalRouter.ts`
- `lib/abis/V4Quoter.ts`
- `lib/abis/Permit2.ts`

## PoolKey reconstruction and poolId safety

A V4 `poolId` alone is not a route. PairFi reconstructs the Uniswap `PoolKey` from pair + sidecar data:

- `currency0` / `currency1` = address-sorted base and quote (never assume base = currency0)
- `fee`, `tickSpacing`, `hooks` from indexed graduation metadata
- Token decimals: launched PairFi tokens are 18; quote assets use registry/on-chain decimals (USDG is 6)

Then:

1. Derive `poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))` (Uniswap V4 `PoolId.toId`)
2. Compare to `market.v4.poolId`
3. If they differ, or any required field is missing: **fail closed**. No quote, no approval, no transaction.

Users cannot edit fee, tick spacing, or hook.

## Exact-input route

This milestone is **single-pool exact-input only**:

- Quote asset → launched token
- Launched token → quote asset

No multihop. No exact-output. No native ETH sentinel. WETH is ERC20 WETH.

Quotes call the official V4 Quoter `quoteExactInputSingle` against the reconstructed PairFi pool only.

`amountOutMinimum` uses integer bigint bps: `quoted * (10000 - slippageBps) / 10000`. Zero minimum is rejected. Default UI slippage remains 1% (0.5 / 1 / 3 presets). Price impact is shown as **—** (not fabricated). The V4 pool fee is the PoolKey fee; PairFi does not add a post-graduation trading fee.

Deadline: 600 Unix seconds, same convention as curve / V2.

## Permit2 approval model

Universal Router v2.1.1 pays ERC20 input from `msgSender()` via Permit2 (`V4SwapRouter._pay` → `payOrPermit2Transfer`).

Implemented for this milestone:

1. ERC20 `approve` **Permit2** (bounded spend)
2. On-chain Permit2 `approve(token, UniversalRouter, amount, expiration)` with a 1-hour expiry
3. `UniversalRouter.execute`

Signed EIP-712 Permit2 permits are **not** implemented. The existing RainbowKit/wagmi stack does not make typed-data Permit2 safe enough to ship here. On-chain Permit2 allowance is the honest fallback.

User copy says `Approve {symbol}` and `Allow this {symbol} swap`. It never says “Approve router”.

## Simulation

`useTransaction` simulates every write (`simulateContract`) before the wallet prompt. If simulation fails, the swap is not submitted.

## Feature gate

`PAIRFI_ENABLE_V4_TRADING` (`true` / `1` / `yes`). **Default false.**

Even with the flag on, execution also requires:

- App chain 4663
- Wallet chain 4663
- Valid V4 sidecar + reconstructed PoolKey
- Derived poolId = indexed poolId
- Official router configured
- Quote success
- Simulation success
- Preview lock off (`PAIRFI_PREVIEW_LOCK_TRADING` still overrides every venue)
- Protocol configured and not live-discovery-only

46630 stays on the legacy V2 router. The Universal Router path is not activated there. PFTL is untouched.

Flag off keeps the existing “V4 liquidity live” informational panel.

## Indexer / portfolio boundary

`V4 SWAP INDEXING = IMPLEMENTED`. PairFi PoolManager Swap logs are ingested by poolId after graduation. See `docs/indexer-v4-swaps.md`.

Wallet balances still come from indexed ERC-20 Transfer events. Indexed trade history / portfolio Trade rows are **not** fabricated client-side.

## Local fork proof

```bash
pnpm validate:v4-routing-fork
```

- Uses a read-only 4663 RPC only as Anvil `--fork-url` source (default `https://rpc.mainnet.chain.robinhood.com`, override `ROBINHOOD_FORK_SOURCE`)
- Requires a provider that can serve pinned block `61429842` (the public docs RPC is not archive)
- Starts or requires local Anvil (`web3_clientVersion` contains `anvil` or `anvil_nodeInfo` succeeds) — not hostname-only
- Refuses `--broadcast` / `--private-key`
- Unsets `PRIVATE_KEY` / `MNEMONIC` for the Foundry child
- Sends transactions only to local Anvil / Foundry
- `FOUNDRY_PROFILE=fork forge test --match-path fork/Robinhood4663V4Routing.t.sol`

Do **not** also pass Foundry `--fork-block-number` when Anvil is already pinned (Foundry 1.8 test-count bug). Prefer `ROBINHOOD_FORK_BLOCK=0` so Foundry uses the Anvil head instead of rewinding; Anvil is not an archive node for its own history. The default pin remains `61429842` when the RPC can serve that block.

Manual equivalent (from `contracts/`):

```bash
anvil --fork-url <archive-or-held-rpc> --fork-block-number 61429842 --port 8546 --chain-id 4663
ROBINHOOD_MAINNET_RPC=http://127.0.0.1:8546 FOUNDRY_PROFILE=fork forge test --match-path fork/Robinhood4663V4Routing.t.sol -vvv
```

Offline helper checks (no RPC):

```bash
pnpm validate:v4-routing
```

## Public safety

- No `contracts/deployments/4663.json`
- `contracts/deployments/46630.json` unchanged
- `contracts/src/**` unchanged
- No public PairFi 4663 deployment
- No public 4663 / 46630 swap
- Feature flag remains off in production / Vercel
- Do not claim PairFi V4 mainnet trading is live
