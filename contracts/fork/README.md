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

## Universal Router

Official Uniswap sources currently disagree on the 4663 Universal Router address:

- v4 deployments page: `0x8876789976decbfcbbbe364623c63652db8c0904`
- deployments.json feed: `0x06AfBA43Fd06227fA663b0DAecF536f6EaA6bf99`

Both have code on-chain. This suite does **not** pick one. Universal Router is not required for this milestone.
