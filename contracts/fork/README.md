# Robinhood 4663 local-fork V4 graduation tests

LOCAL FORK ONLY. These tests never broadcast. They do not deploy PairFi or a hook on public 4663.

They live in `contracts/fork/` and are excluded from the default offline `forge test` run (`foundry.toml` `skip = ["fork"]` plus `test = "test"`). A missing `ROBINHOOD_MAINNET_RPC` does **not** fall back to a mock PoolManager.

## Pinned fork

- Chain ID: `4663`
- Block: `61429842`
- Timestamp: `1789249078`
- PoolManager: `0x8366a39CC670B4001A1121B8F6A443A643e40951`

## Command

From `contracts/`. The official public RPC is not an archive node. Hold the pinned block in local Anvil, then point the suite at Anvil. Do **not** also pass Foundry `--fork-block-number` when Anvil is already pinned (Foundry 1.8 then mis-counts tests). The suite itself calls `vm.createSelectFork(rpc, 61429842)`.

```bash
anvil --fork-url <public-or-provider-rpc> --fork-block-number 61429842 --port 8546 --chain-id 4663
```

```bash
ROBINHOOD_MAINNET_RPC=http://127.0.0.1:8546 FOUNDRY_PROFILE=fork forge test -vvv
```

If a provider RPC can serve the pinned block directly:

```bash
ROBINHOOD_MAINNET_RPC=<rpc> FOUNDRY_PROFILE=fork forge test --rpc-url "$ROBINHOOD_MAINNET_RPC" --match-path 'fork/*' --fork-block-number 61429842 -vvv
```

Do not pass `--broadcast`.
Do not put an API key in this repository.

Public documentation RPC (rate-limited, not archive): `https://rpc.mainnet.chain.robinhood.com`

## Universal Router (routing milestone)

Authoritative current official 4663 Universal Router is **v2.1.1**:

`0x8876789976decbfcbbbe364623c63652db8c0904`

`0x06AfBA43Fd06227fA663b0DAecF536f6EaA6bf99` is a historical leftover. `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77` is an unofficial UR 2.0 leftover. Neither is used.

Dedicated routing proof (local Anvil only, no `--broadcast`):

```bash
# from repo root — starts or requires local Anvil; public RPC is fork source only
pnpm validate:v4-routing-fork
```

```bash
ROBINHOOD_MAINNET_RPC=http://127.0.0.1:8546 FOUNDRY_PROFILE=fork forge test --match-path 'fork/Robinhood4663V4Routing.t.sol' -vvv
```

See `docs/v4-trading-routing.md`.

## Swap indexing (this milestone)

```bash
pnpm validate:v4-swap-indexing-fork
```

```bash
ROBINHOOD_MAINNET_RPC=http://127.0.0.1:8546 FOUNDRY_PROFILE=fork forge test --match-path 'fork/Robinhood4663V4SwapIndexing.t.sol' -vvv
```

See `docs/indexer-v4-swaps.md`.
