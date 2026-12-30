# Local trading release checklist

This checklist is for local review only. It does not authorize signing, submission, deployment, mainnet use, or production activation.

## Gates that must remain false

- `LIVE_TRADING_ENABLED`
- `AUTOPILOT_ENABLED`
- `TESTNET_EXECUTION_ENABLED`
- `MAINNET_EXECUTION_ENABLED`
- `TESTNET_RPC_APPROVED`
- `WALLET_SIGNING_APPROVED`
- `LIVE_PRODUCTION_ACTIVATION_APPROVED`

## Local validators

```bash
./node_modules/.bin/tsx scripts/validate-trading-safety.ts
./node_modules/.bin/tsx scripts/validate-trading-execution.ts
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/tsx scripts/verify-testnet-engineering-eligibility.ts
./node_modules/.bin/tsx scripts/prepare-unsigned-testnet-swap.ts
./node_modules/.bin/tsx scripts/simulate-unsigned-testnet-swap.ts
```

## Eligibility

- Identification of a 46630 market is not production eligibility.
- Observed V3 liquidity is not a USD floor and does not grant production eligibility.
- Committed 46630 oracle feeds are TEST_MOCK PairFi quote feeds. They do not price the identified V3 WETH/tUSDG tokens and are not independent USD verification.
- Testnet fixtures cannot authorize mainnet 4663.
- Production liquidity thresholds remain unconfigured.
- The 46630 V3 WETH/tUSDG pool may be testnet-engineering eligible only after executable-liquidity verification. That status is not an established production market and cannot authorize mainnet.
- Pool token balances alone are not executable V3 liquidity.
- Testnet engineering uses token-denominated limits: WETH input of at most 0.0001 WETH, 1% slippage, exact approvals, allowlisted pool and router, fresh quotes, and a deadline. The first controlled swap rejects non-WETH input.
- Engineering authorization and preparation require `proof.verifiedAt` within the 30-second quote-age cap relative to `eligibility.now`. `testnetEngineering.now` must equal `eligibility.now`.
- Unsigned prepare must keep the stored `proof.verifiedAt`. A proof older than 30 seconds fails closed and requires a new bounded read-only 46630 verification. Restamping `verifiedAt` to `now` is forbidden.
- Engineering authorization requires `testnetRisk.nowSeconds` to equal `floor(eligibility.now / 1000)`. A backdated risk clock cannot make an expired deadline look valid.
- The exported V3 encoder fails closed unless tokenIn is allowlisted V3 WETH and `amountIn` is at most 0.0001 WETH. Pipeline remains the authorized prepare path.
- Default fixtures must not grant production eligibility or fabricated USD liquidity for the allowlisted 46630 V3 pool. Preparation of that pool requires the testnet-engineering policy.

## Execution

- Unsigned plans may be encoded for review.
- Safety authorization is required before a plan is treated as prepared.
- Signing and submission stay refused until a named funded 46630 wallet is approved.

## Out of scope without separate approval

Wallet signing, testnet submission, contract deployment, token approvals, mainnet RPC, live trading, autopilot activation, git push, and hosted deploys.
