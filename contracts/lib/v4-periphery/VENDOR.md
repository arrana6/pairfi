# Vendored Uniswap v4-periphery (pruned)

- Upstream: https://github.com/Uniswap/v4-periphery
- Pin used by PairFi: commit `dce236d4e2057422d0791d9a973a58765eb46f65` (last `main` commit on/before 2026-09-12)
- Date imported by PairFi: 2026-09-12 (commit `9d514580785e96c6d84b9dc85a55287260940477`)
- License: MIT (`LICENSE`)
- Import method: two-file extract only (not a git submodule; not "main at install")

## Files imported

- `src/libraries/LiquidityAmounts.sol`
- `test/shared/HookMiner.sol`
- `LICENSE`, `README.md` (upstream readme; describes the full repo, not this extract)

## Not imported (do not claim these exist)

`IPositionManager`, `PositionManager`, `BaseHook`, and the rest of the periphery tree are **not vendored**. Graduation uses direct PoolManager ownership by `GraduationLocker`.

## PairFi modifications

None to the two Solidity files.

Do not bump this extract for the 4663 fork milestone.
