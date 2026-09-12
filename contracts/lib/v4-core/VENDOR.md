# Vendored Uniswap v4-core

- Upstream: https://github.com/Uniswap/v4-core
- Tag: `v4.0.0`
- Immutable commit: `e50237c43811bd9b526eff40f26772152a42daba`
- Date imported by PairFi: 2026-09-12 (commit `9d514580785e96c6d84b9dc85a55287260940477`)
- License: BUSL-1.1 (`src/PoolManager.sol` and most core sources); see `licenses/`
- Import method: pruned vendor tree under `contracts/lib/v4-core` (not a git submodule)

## Subtree imported

`src/` (PoolManager, interfaces, libraries, types, and `src/test` helpers), `foundry.toml`, `README.md`, `licenses/`, and nested `lib/solmate` required by remappings.

Upstream Foundry tests under `v4-core/test/` were not imported. Nested unused OZ / forge-std / duplicate v4-core submodule trees were pruned after compile.

## PairFi modifications

None to Uniswap sources. PairFi only omits unused files.

Do not bump this tree for the 4663 fork milestone. `contracts/foundry.toml` skips `lib/` tests.
