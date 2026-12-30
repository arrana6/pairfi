# Invalid self-pair RC

Previous accepted RC: `5a3cc2fbe0e13d342c29ef33e9ae8a67d4664714`.

## Root cause and flow

`assetsFromPools` / `observeAssets` enumerate both pool sides, correctly making native ETH available as an observed asset. `createRobinhoodObservationProvider` then maps each asset in `toChainObservation`. Previously it selected a pool with `baseToken === current.token`, falling back to `related[0]`, and unconditionally copied `quote.quoteToken` and `quote.quoteSymbol`. For an asset seen only on the quote side of TOKEN/ETH pools, `current.token` and `quote.quoteToken` are both native ETH. That fallback is the exact ETH/ETH construction point.

The strategy loop built signals and scored that observation without checking identity. `chooseAction` checked that both addresses were valid but not distinct, so Pair Hunter could choose `PROPOSE_PAIR`. `toStrategySuggestion` copied both addresses. `PrismaStrategyStore.saveSuggestion` inserted the suggestion and its qualifying notification in one transaction. Only then did `createPairBuilderGateway.submit` compare the addresses and throw `Pair proposals require two different assets.` The acceptance evidence records precisely this sequence: score/confidence 100, one suggestion, one notification, zero proposals, failed scheduled run.

This is quote-side fallback mapping, not an ETH/WETH merge, a Pair Scout quote-enumeration defect, or an incorrect proposal guard. Pair Scout already excluded its own base asset; it now uses the shared identity rule. Pair Hunter consumes the malformed observation; it does not create it.

The adapter now prefers a valid base-side pool and otherwise takes the opposite side of a valid related pool, including its matching symbol. It limits related pools to the asset's chain and rejects self-pools. An asset whose only related pools are invalid is omitted. Token-only observations with no pool retain their existing behavior.

## Canonical equality

`lib/agents/asset-identity.ts` is the single equality rule: a positive safe-integer chain ID plus a valid EVM address, trimmed and lowercased by the existing `normalizeDiscoveryAddress`. Two assets are equal only when both their chain IDs and canonical addresses match. Symbols and names never establish identity. Same addresses on different chains are distinct identities; this does not authorize cross-chain pair creation.

The discovery constants and engine use `0x0000000000000000000000000000000000000000` for native ETH. WETH keeps its own ERC20 address. They may share quote ranking/pricing but are distinct market identities. This fix introduces no new native aliases and never merges WETH into ETH.

Observations explicitly supply their chain ID. Existing persisted suggestion/proposal records contain two addresses on a single chain, without separate per-side chain columns. Their self-pair checks use the active chain context for both sides; the equality result cannot confuse assets across chains. Strategy suggestions also retain their observed chain ID in `signalData` for provenance. No schema change is needed.

## Rejection and notification order

The shared check applies to candidate generation, the run loop before signal persistence/scoring, action selection, suggestion mapping, both strategy stores, Pair Scout generation/persistence, notification qualification, the existing proposal gateway guard, Builder creation/review, and secondary-pair links. Mapping rechecks the final addresses, including existing zero-address fallbacks. The distinct-assets proposal error remains intact and now rejects case variants too.

The durable store rejects a self-pair before opening its transaction. A notification/outbox row is considered only after a valid suggestion is newly inserted, inside that same transaction. Duplicate IDs do not create a notification from a different incoming draft. Invalid candidates produce no suggestion, notification, email outbox entry, proposal, or handoff. Existing invalid suggestions from the previous RC also cannot be reviewed into Builder proposals. No cleanup or other change to an existing database is part of this release.

## Startup guard packaging

Node resolves `import.meta.url` to the immutable release path, while `process.argv[1]` retains `/current/`. Comparing the literal URL strings silently skipped API/worker startup and the read-only DB verifier. The shared `entrypoint.mjs` compares `realpathSync` results instead. It is copied into the release for runtime files and bundled into the verifier. Imports remain inert. The versioned releases, `current` symlink, systemd units, resource limits, credential isolation, and worker approval marker are preserved.

`INSTALL.md` names the new archive/staging paths and requires reviewing the temporary old-RC path-pin drop-ins during a future authorized upgrade. This release performs no installation or service start.

## Offline regression coverage

- `node --import tsx scripts/validate-agent-self-pairs.ts`: ETH/ETH, identical ERC20, casing, chain separation, distinct ETH/WETH, ETH/USDG, token/WETH, token/USDG; actual ObservationProvider fallback reproduction; manual and scheduled invalid-only/mixed runs; actual durable suggestion and notification code and Builder gateway using in-memory database/chain fixtures; no invalid signals, persistence, notification, outbox, proposal or link; duplicate-ID and legacy-row checks.
- `node scripts/agents/aws/validate-startup-guards.mjs [RELEASE]`: real versioned path, `current` directory symlink, file symlink, relative path, `--preserve-symlinks-main`, valid config-only bootstraps, invalid isolation configs, DB verifier rejection and inert imports. No service starts.
- Existing strategy, scheduler/runtime, notification, Pair Builder, observation, wallet, transport, AWS isolation and DB-verifier fixture suites remain required. Live database/concurrency tests are outside this offline release task.

The release validation uses the network-denying Node preload and cached local font fixtures. The release's validation summary and source/archive checksums record the final clean RC and command results. Live AWS worker acceptance is a separate step.
