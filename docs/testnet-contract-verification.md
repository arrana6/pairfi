# PairFi Robinhood Testnet contract verification

Source verification on Blockscout proves published Solidity matches deployed bytecode. It is **not** token-metadata listing, and it is **not** a legitimacy or audit claim.

This branch adds an asynchronous, post-deploy workflow for Robinhood Chain Testnet (`46630`):

- Explorer: `https://explorer.testnet.chain.robinhood.com/`
- **Working method:** Blockscout v2 `POST /api/v2/smart-contracts/{address}/verification/via/standard-input`
- Multipart field `files[0]` = Foundry Solidity standard JSON
- `license_type=none`
- `contract_name` = Solidity name only (`PairFiToken`), not `path:name`
- `outputSelection` must be `{"*":{"":["*"],"*":["*"]}}` (the star form used by other verified 0.8.26 contracts on this explorer)
- Constructor arguments: ABI-encoded hex **without** `0x`
- Fallback (diagnostic, pollable GUID): instance API `module=contract&action=verifysourcecode`

Sourcify is not listed in this explorer's `verification_options`. Do not depend on it.

No wallet, private key, or chain transaction is required.

## Why launched tokens appeared unverified

PairFi tokens are **not** clones or ERC-1967 proxies. `TokenFactory.createToken` deploys a fresh `PairFiToken` with `new PairFiToken(...)` (plain EVM **CREATE**).

Each token therefore has:

- its own runtime bytecode (the `creator` immutable differs per launch)
- its own constructor arguments (`name`, `symbol`, `totalSupply`, `creator`, `recipient`)

Blockscout does not infer source from TokenFactory. PairFi previously had **no** explorer verification job.

The instance `verifysourcecode` API and Foundry `forge verify-contract --verifier blockscout` accepted jobs for this bytecode, then returned `Fail - Unable to verify`, even when local creation/runtime matched. The v2 standard-input endpoint succeeds when the payload matches the explorer's working 0.8.26 shape above.

Verifying TokenFactory does **not** verify tokens. Each launched token must be submitted separately.

## Authoritative build settings

From `contracts/foundry.toml` and the Foundry `PairFiToken` artifact:

| Setting | Value |
| --- | --- |
| Solidity | `0.8.26+commit.8a97fa7a` (`v0.8.26+commit.8a97fa7a` on Blockscout) |
| Optimizer | enabled, 200 runs |
| viaIR | false |
| EVM | cancun |
| Metadata hash | ipfs |
| Source | `src/tokens/PairFiToken.sol:PairFiToken` |
| Libraries | none |

Do not guess compiler flags. Recompile with Foundry and compare runtime bytecode after copying on-chain immutable words into the artifact template. Metadata must match before submission.

## Command

```bash
pnpm verify:testnet-token -- --address 0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030
```

Behavior:

1. Refuses any chain other than `46630` (including mainnet `4663`)
2. Detects CREATE / CREATE2 / EIP-1167 / ERC1967
3. Loads Foundry artifact + standard JSON input
4. Confirms TokenFactory `isPairFiToken` and bytecode reproducibility
5. Submits source to Blockscout v2 (HTTP only)
6. Polls `is_verified` (instance `checkverifystatus` is fallback)
7. Prints `VERIFIED`, `ALREADY_VERIFIED`, or `FAILED`

The command does **not** use a private key and does **not** send a chain transaction. Repeated runs are safe: already-verified contracts are success.

Dry run (match bytecode, do not submit):

```bash
pnpm verify:testnet-token -- --address 0x... --dry-run
```

Offline tests:

```bash
pnpm validate:testnet-contract-verification
```

## Token creation must not wait on Blockscout

Launch transactions must succeed or fail only on-chain. Explorer verification is later infrastructure.

Recommended states (store off-chain, never as a token-creation revert):

- `PENDING`
- `VERIFIED`
- `FAILED_RETRYABLE` (`BLOCKSCOUT_UNAVAILABLE`, `RATE_LIMITED`)
- `FAILED_PERMANENT` (`BYTECODE_MISMATCH`, `COMPILER_MISMATCH`, `CONSTRUCTOR_ARGS_MISMATCH`, `UNSUPPORTED_PROXY`)

Suggested flow:

1. Token creation tx succeeds and receipt includes the token address
2. PairFi indexing proceeds independently (`upsertLaunchedToken`)
3. The 46630 indexer then fire-and-forgets `notifyTokenCreatedForVerification(address)`
4. The job calls `verifyTestnetPairFiToken({ address, submit: true })` off the ingest path
5. Retry retryable failures (`BLOCKSCOUT_UNAVAILABLE`, `RATE_LIMITED`) with backoff
6. Already-verified contracts return `ALREADY_VERIFIED` without a second submit
7. Display explorer verification state, never “Verified” merely because TokenFactory created the token

A Blockscout outage must not fail token creation or indexing. Disable with `PAIRFI_AUTO_VERIFY_TOKENS=false`.

This is HTTP-only. No wallet, private key, or chain transaction.


## UI recommendation (later)

Near the token contract address:

- Contract `0x…`
- Explorer link
- `Verified` only when Blockscout `is_verified` is true
- otherwise `Verification pending` or `Verification failed`

## Admin recommendation (later)

Admin → Contracts / Assets:

- Token, address, verification status, last attempt
- optional Retry (calls the same command)

Do not show Verified because the factory emitted `TokenCreated`.
