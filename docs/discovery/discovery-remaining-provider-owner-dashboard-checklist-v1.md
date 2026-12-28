# Remaining-provider owner dashboard checklist v1

Owner-only. Browser and dashboard actions are manual. Do not paste endpoint URLs, API keys, webhook secrets, or full connection strings into chat, tickets, or source control.

This checklist contains only facts that current documentation and existing inventory cannot establish. No live probe, stream, or pipeline is authorized by completing it.

## dRPC

1. Confirm the existing key type is Free, not Pay as You Go or another paid plan.
2. Confirm whether that Free key lists Robinhood Mainnet and Robinhood Testnet as usable networks. Chainlist currently marks both Premium, and Free is documented as public nodes only.
3. Record remaining Free CU and the displayed reset date or 30-day window. Do not spend the pool to test reset.
4. Confirm whether the dashboard shows a Free hard stop, a daily key limit, or overage from balance. If a daily limit is shown, record the number only.
5. Confirm Archive, WebSocket, Debug, and Trace are unavailable on this Free key.
6. If the dashboard shows a Robinhood `eth_getLogs` range or log-result cap, record the number only.
7. Confirm billing balance remains zero and that no paid plan or auto-top-up is enabled.

Stop if the key is paid, the balance can fund overage, or Robinhood is unavailable on Free.

## Validation Cloud

1. Confirm the team plan is Free, with no Scale upgrade and no payment method that could enable overage. Record payment-method yes/no only.
2. Record remaining CU, used CU, and the current billing-cycle start and end. Do not copy endpoint URLs.
3. Confirm what the dashboard says happens at 50M CU: requests stop, keys disable, upgrade prompt, continued usage, or unknown.
4. Confirm the existing Robinhood mainnet endpoint is enabled. Do not reveal the URL.
5. Confirm whether a testnet endpoint already exists. Do not create one in this pass unless separately approved.
6. If the usage page shows method-level CU that differ from the documented Robinhood weights, record the differing method and number only. Do not export logs that contain URLs.
7. If the UI shows a rate-limit figure that is not 120 RPS, record the displayed number only.

Stop if the team is on Scale or a card is on file for overage. If Free cutoff is not shown, record `unknown` and keep the probe refused.

## QuickNode

1. Record the current plan name: trial, Build, Accelerate, Scale, Business, Enterprise, or legacy.
2. Record remaining API credits and the credit-period end or trial expiry.
3. Record whether overage / auto-scaling is enabled.
4. Record whether any hard spending cap, usage limit, or endpoint disable-at-limit control exists and is on.
5. Record the Streams billing version and the displayed Robinhood Block with Receipts credit rate if shown. Do not create or start a stream.
6. Record whether Restream on reorg is available on this plan. Do not enable it.
7. Record whether a Robinhood mainnet endpoint exists, and separately whether a testnet endpoint exists. Do not copy URLs or tokens.
8. Record the active stream count and whether any stream is running. Do not create, activate, or resume a stream.
9. Record whether Trace & Debug is included on the current plan.

Stop if the plan can bill overage and no hard cap is enabled.

## Goldsky

1. Record remaining Starter credits. Do not start a pipeline to measure consumption.
2. Record whether the dashboard shows an expiry date for unused Starter credits.
3. Confirm the account is still Starter, not Scale. Adding a card upgrades to Scale.
4. Confirm the running Turbo pipeline limit shown for this account.
5. Confirm Raw Blocks and Raw Logs are still listed, and record dataset versions if shown. Do not create a pipeline or sink.
6. Record whether any spending cap or pause-at-zero control is visible.
7. Confirm no pipeline is running. Do not start, resume, or apply one.
8. If usage meters are already non-zero, record worker hours and records written only.

Stop if the account can incur Scale charges or a pipeline is already running.

## After the checklist

Return only plan name, remaining allowance, reset or expiry, cutoff or overage behavior, and yes/no capability flags. Agent 5 can then update refusal conditions. Live probes still need a separate approval.
